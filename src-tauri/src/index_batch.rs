//! Managed-space jobs keep identities, not all document bodies, between pages.
//! An interruption can start over cheaply because complete documents are skipped.
use super::*;
use std::collections::VecDeque;

pub type Queue = VecDeque<(String, String)>;
type Sources = HashMap<String, (String, String)>;

pub fn pending(sources: &Sources, scope: Option<&str>) -> Queue {
    let mut entries = sources
        .iter()
        .filter(|(path, _)| {
            scope.map_or_else(
                || !path.to_ascii_lowercase().ends_with(".json"),
                |value| value == path.as_str(),
            )
        })
        .map(|(path, (id, _))| (path.clone(), id.clone()))
        .collect::<Vec<_>>();
    entries.sort();
    entries.into()
}

fn page(ws: &Workspace, sources: &Sources, queue: &mut Queue) -> (Vec<IndexDocument>, Vec<String>) {
    let mut docs = vec![];
    let mut warnings = vec![];
    let mut bytes = 0;
    while docs.len() + warnings.len() < 256 {
        let Some((path, id)) = queue.pop_front() else {
            break;
        };
        let Some((_, title)) = sources.get(&path).filter(|(current, _)| *current == id) else {
            warnings.push(format!("{path} 已移除或更换，跳过"));
            continue;
        };
        let content =
            match files::resolve(&ws.root, &path, false).and_then(|p| files::read_text(&p)) {
                Ok(content) => content,
                Err(e) => {
                    warnings.push(format!("{title}：{e}"));
                    continue;
                }
            };
        bytes += content.len();
        // Keep oversized but valid single notes on their own page. A first
        // document returned to an empty queue page can never make progress.
        if !docs.is_empty() && bytes > 8 * 1024 * 1024 {
            queue.push_front((path, id));
            break;
        }
        docs.push(IndexDocument {
            path,
            hash: files::hash(&content),
            content,
        });
    }
    (docs, warnings)
}

pub fn build(
    ws: &Workspace,
    config: &Provider,
    job: &mut Job,
    sources: Option<&Sources>,
    scope: Option<&str>,
) -> Result<IndexPlan, String> {
    let (mut documents, warnings) = match sources {
        Some(sources) => page(ws, sources, &mut job.pending),
        None => files::scan(ws, scope)?,
    };
    let conn = db::inspect(&ws.db)?;
    let count = documents.len();
    documents.retain(|d| {
        !db::keyword_complete(&conn, &d.path, &d.hash)
            || !(if config.enabled {
                db::vectors_complete(&conn, &d.path, &d.hash, &job.profile)
            } else {
                db::indexed(&conn, &d.path, &d.hash, &job.profile)
            })
            || !db::chunk_manifest(&conn, &d.path)
                .ok()
                .flatten()
                .is_some_and(|m| {
                    (m.strategy == "structured" || chunk_manager::is_configured(&conn, &d.path))
                        && m.version == 1
                        && m.source_hash == d.hash
                })
    });
    Ok(IndexPlan {
        job_id: job.id.clone(),
        skipped: count - documents.len(),
        documents,
        warnings,
        remaining: job.pending.len(),
        max_chunk_chars: config.max_input_chars,
        remote: config.enabled
            && !config.base_url.contains("localhost")
            && !config.base_url.contains("127.0.0.1"),
    })
}

#[tauri::command]
pub async fn next_index_batch(
    state: State<'_, AppState>,
    job_id: String,
) -> Result<IndexPlan, String> {
    let ws = workspace(&state)?;
    let config = settings(&state)?.embedding;
    let profile = providers::fingerprint(&config);
    validate_job(&state, &job_id, &ws, &profile)?;
    chunk_manager::writable(&state.data_dir, &ws)?;
    let sources = managed_sources(&state.data_dir, &ws)?.ok_or("请选择文档空间")?;
    let mut guard = state.job.lock().map_err(|_| "内部状态不可用")?;
    let job = guard
        .as_mut()
        .filter(|j| {
            j.id == job_id && j.root == ws.root && j.profile == profile && !j.pending.is_empty()
        })
        .ok_or("本次建库已结束")?;
    build(&ws, &config, job, Some(&sources), None)
}

#[tauri::command]
pub async fn clear_space_vectors(state: State<'_, AppState>, root: String) -> Result<(), String> {
    check_idle(&state)?;
    let ws = workspace(&state)?;
    if ws.root.to_string_lossy() != root {
        return Err("当前空间已切换，请重新选择".into());
    }
    chunk_manager::writable(&state.data_dir, &ws)?;
    let _permit = maintenance::mutation_scope(
        &state.data_dir,
        maintenance::is_managed_root(&state.data_dir, &ws.root),
    )?;
    let mut conn = db::open(&ws.db)?;
    chunk_manager::clear_vectors(&mut conn)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn one_large_note_cannot_starve_the_next_page(){
        let dir=tempfile::tempdir().unwrap();
        let root=dir.path().canonicalize().unwrap();
        let ws=Workspace{root:root.clone(),db:root.join("test.sqlite3")};
        let mut sources=Sources::new();
        for (name,value) in [("a.md","x".repeat(8*1024*1024+1)),("b.md","end".to_owned())]{
            fs::write(root.join(name),value).unwrap();
            sources.insert(name.into(),(name.into(),name.into()));
        }
        let mut q=pending(&sources,None);
        for name in ["a.md","b.md"]{
            let (items,warnings)=page(&ws,&sources,&mut q);
            assert!(warnings.is_empty());assert_eq!(items.len(),1);assert_eq!(items[0].path,name);
        }
        assert!(q.is_empty());
    }
    #[test]
    fn two_thousand_and_first_document_is_included_without_expanding_scope() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().canonicalize().unwrap();
        let ws = Workspace {
            root: root.clone(),
            db: root.join("cache.db"),
        };
        let mut sources = Sources::new();
        for i in 0..2001 {
            let path = format!("{i:04}.md");
            fs::write(root.join(&path), format!("正文{i}")).unwrap();
            sources.insert(path.clone(), (i.to_string(), path));
        }
        sources.insert("skip.json".into(), ("skip".into(), "skip".into()));
        let mut queue = pending(&sources, None);
        assert_eq!(queue.len(), 2001);
        sources.insert("new.md".into(), ("new".into(), "new".into()));
        sources.remove("1999.md");
        let mut found = vec![];
        let mut errors = vec![];
        while !queue.is_empty() {
            let (mut docs, mut warnings) = page(&ws, &sources, &mut queue);
            assert!(docs.len() <= 256);
            found.append(&mut docs);
            errors.append(&mut warnings);
        }
        assert_eq!(found.len(), 2000);
        assert_eq!(errors.len(), 1);
        assert_eq!(found.last().unwrap().content, "正文2000");
    }
}

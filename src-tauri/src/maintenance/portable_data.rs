//! A capacity estimate reads metadata only. Exact coverage is calculated only
//! from extracted, validated bytes, never from the user's current library.
use super::*;
use pulldown_cmark::{Event, Parser, Tag};

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Estimate {
    location: String,
    files: usize,
    total_bytes: u64,
    max_total: u64,
    max_file: u64,
    max_files: usize,
    projects: usize,
    documents: usize,
    drafts: usize,
    issues: Vec<String>,
}

impl Estimate {
    fn issue(&mut self, issue: String) {
        if self.issues.len() < 20 {
            self.issues.push(issue);
        }
    }
    fn add(&mut self, name: &str, bytes: u64) {
        self.files += 1;
        self.total_bytes = self.total_bytes.saturating_add(bytes);
        if bytes > MAX_FILE {
            self.issue(format!("{name} · 单项超过 128 MiB"));
        }
        if self.files == MAX_FILES + 1 {
            self.issue(format!("文件数超过 50,000 · {name}"));
        }
        if self.total_bytes > MAX_TOTAL && self.total_bytes - bytes <= MAX_TOTAL {
            self.issue(format!("合计超过 2 GiB · {name}"));
        }
    }
}

#[cfg(test)]
fn estimate(data: &Path) -> Result<Estimate, String> {
    estimate_selection(data, Default::default())
}

fn estimate_selection(data: &Path, work: portable_work::Options) -> Result<Estimate, String> {
    let mut report = Estimate {
        location: library::base(data).display().to_string(),
        max_total: MAX_TOTAL,
        max_files: MAX_FILES,
        max_file: MAX_FILE,
        ..Default::default()
    };
    if let Some(bytes) = portable_work::export(data, work)? {
        report.add(portable_work::ENTRY, bytes.len() as u64);
    }
    let mut paths = vec![];
    add_source(&mut paths, data, &data.join("library/projects"))?;
    add_source(&mut paths, data, &data.join("library/history"))?;
    for (name, path) in paths {
        report.add(&name, fs::symlink_metadata(&path).map_err(err)?.len());
    }
    // The final backup uses VACUUM INTO. Page counts include committed WAL
    // changes; exclude free pages. This is a forecast, not a publish decision.
    let catalog = "library/catalog.sqlite3";
    for name in std::iter::once(catalog.to_owned()).chain(auxiliary_members(data)?) {
        let conn = open_snapshot_db(&data.join(&name))?;
        let bytes:u64=conn.query_row(
            "SELECT (page_count-freelist_count)*page_size FROM pragma_page_count, pragma_freelist_count, pragma_page_size",
            [],|r|r.get(0)).map_err(err)?;
        report.add(&name, bytes);
        if name != catalog {
            continue;
        }
        report.projects = conn
            .query_row("SELECT COUNT(*) FROM projects", [], |r| r.get(0))
            .map_err(err)?;
        let mut statement = conn
            .prepare("SELECT project,path,title FROM documents WHERE status!='pending'")
            .map_err(err)?;
        for row in statement
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            })
            .map_err(err)?
        {
            let (project, path, title) = row.map_err(err)?;
            if project != "inbox" && uuid::Uuid::parse_str(&project).is_err() {
                return Err("空间身份无效".into());
            }
            files::validate_relative(&path)?;
            report.documents += 1;
            let ws = Workspace {
                root: data.join("library/projects").join(project),
                db: PathBuf::new(),
            };
            if !ws.root.join(&path).is_file() {
                report.issue(format!("正文缺失 · {title} · {path}"))
            }
            let draft = files::draft_path(data, &ws, &path);
            match draft.symlink_metadata() {
                Ok(m) if m.is_file() => {
                    report.add(&format!("恢复草稿 · {title}"), m.len());
                    report.drafts += 1;
                }
                Ok(_) => report.issue(format!("草稿不是普通文件 · {title}")),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(e) => return Err(err(e)),
            }
        }
    }
    Ok(report)
}

#[tauri::command]
pub async fn library_backup_estimate(
    state: tauri::State<'_, crate::AppState>,
    work: Option<portable_work::Options>,
) -> Result<Estimate, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        estimate_selection(&data, work.unwrap_or_default())
    })
    .await
    .map_err(err)?
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Coverage {
    projects: usize,
    documents: usize,
    trashed: usize,
    assets: usize,
    versions: usize,
    drafts: usize,
    personal_tasks: usize,
    assistant: bool,
    companion: bool,
    wiki: bool,
    chunk_rules: bool,
    work_runs: Option<usize>,
    work_templates: Option<usize>,
    desks: usize,
    desk_refs: usize,
    desk_missing: usize,
    reading_links: usize,
    reading_changed: usize,
    reading_missing: usize,
    unreadable: usize,
}

pub(super) fn coverage(stage: &Path, manifest: &Manifest) -> Result<Coverage, String> {
    let c = open_snapshot_db(&stage.join("library/catalog.sqlite3"))?;
    let count = |table: &str| -> Result<usize, String> {
        let exists: bool = c
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1)",
                [table],
                |r| r.get(0),
            )
            .map_err(err)?;
        if !exists {
            return Ok(0);
        }
        c.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
            .map_err(err)
    };
    let (desks, desk_refs, desk_missing) = crate::desks::coverage(stage, &c)?;
    let store = |name: &str| manifest.stores.iter().any(|s| s.path == name);
    let (work_runs, work_templates) = portable_work::counts(stage, manifest)?;
    let mut out = Coverage {
        work_runs,
        work_templates,
        projects: count("projects")?,
        versions: count("document_history")?,
        personal_tasks: count("personal_tasks_v1")?,
        assets: manifest
            .files
            .iter()
            .filter(|f| f.path.starts_with("library/projects/") && f.path.contains("/assets/"))
            .count(),
        drafts: manifest.drafts.len(),
        assistant: store("assistant.sqlite3"),
        companion: store("companion.sqlite3"),
        wiki: store("wiki.sqlite3"),
        chunk_rules: manifest
            .files
            .iter()
            .any(|f| f.path == crate::chunk_manager::portable::ENTRY),
        desks,
        desk_refs,
        desk_missing,
        ..Default::default()
    };
    let hashes: HashMap<_, _> = manifest
        .files
        .iter()
        .map(|e| (e.path.as_str(), e.sha256.as_str()))
        .collect();
    let mut docs = HashMap::new();
    let mut q = c
        .prepare("SELECT id,project,path,status FROM documents WHERE status IN ('ready','trashed')")
        .map_err(err)?;
    for row in q
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(err)?
    {
        let (id, project, path, status) = row.map_err(err)?;
        if status == "trashed" {
            out.trashed += 1;
            continue;
        }
        docs.insert(
            (project.clone(), id),
            format!("library/projects/{project}/{path}"),
        );
    }
    out.documents = docs.len();
    for ((project, _), path) in &docs {
        // Paths have already passed restored_catalog_check and manifest validation.
        let Ok(text) = files::read_text(&stage.join(path)) else {
            out.unreadable += 1;
            continue;
        };
        if !text.contains("inkstone-source:v2/") {
            continue;
        }
        for event in Parser::new(&text) {
            let Event::Start(Tag::Link { dest_url, .. }) = event else {
                continue;
            };
            if !dest_url.starts_with("inkstone-source:v2/") {
                continue;
            }
            out.reading_links += 1;
            let target = crate::reading_notes::reading_link(&dest_url).and_then(|(id, hash)| {
                let source = docs.get(&(project.clone(), id.to_owned()))?;
                Some((*hashes.get(source.as_str())?, hash))
            });
            match target {
                Some((actual, expected)) if actual != expected => out.reading_changed += 1,
                None => out.reading_missing += 1,
                _ => (),
            }
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn capacity_and_reading_links_belong_to_the_inspected_package() {
        let data = tempfile::tempdir().unwrap();
        let output = tempfile::tempdir().unwrap();
        let doc = library::create_document(data.path(), "inbox", "计划.md", "北门").unwrap();
        let excerpt = format!(
            "> 北门\n[回到原文](inkstone-source:v2/{}/{}/1-1/0-2/{}/{}/{})",
            doc.id,
            files::hash("北门"),
            files::hash("北门"),
            files::hash(""),
            files::hash("")
        );
        library::create_document(data.path(), "inbox", "摘录.md", &excerpt).unwrap();
        let info = estimate(data.path()).unwrap();
        assert_eq!(info.documents, 2);
        let wire = serde_json::to_value(&info).unwrap();
        assert_eq!(wire["totalBytes"], info.total_bytes);
        assert_eq!(wire["maxTotal"], info.max_total);
        assert_eq!(wire["maxFiles"], info.max_files);
        assert_eq!(wire["maxFile"], info.max_file);
        assert!(wire["issues"].is_array());
        assert!(info.issues.is_empty());
        let target = output.path().join("checked.zip");
        let report = create_backup(data.path(), &target).unwrap();
        assert_eq!(report.coverage.unwrap().reading_links, 1);
        fs::write(
            library::project_root(data.path(), "inbox")
                .unwrap()
                .join(doc.path),
            "西门",
        )
        .unwrap();
        let original = validate_backup(&target).unwrap().coverage.unwrap();
        assert_eq!(original.reading_changed, 0);
        let second = create_backup(data.path(), &output.path().join("changed.zip")).unwrap();
        assert_eq!(second.coverage.unwrap().reading_changed, 1);
    }
    #[test]
    fn preflight_reports_the_exact_item_without_skipping_it() {
        let mut info = Estimate::default();
        info.add("assets/a.mov", MAX_FILE + 1);
        assert!(info.issues[0].contains("assets/a.mov"));
        assert_eq!(info.files, 1);
    }
}

use crate::{db, files, library, models::*};
use serde::Serialize;
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock, Weak},
    time::Duration,
};

/// Serialize application-originated check/write transactions for the same canonical file.
pub fn with_write_lock<T>(
    path: &Path,
    action: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let key = path
        .canonicalize()
        .map_err(|_| "原文件无法访问，请核对路径")?;
    with_lock_key(key, action)
}
fn with_lock_key<T>(key: PathBuf, action: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    static LOCKS: OnceLock<Mutex<HashMap<PathBuf, Weak<Mutex<()>>>>> = OnceLock::new();
    let lock = {
        let mut map = LOCKS
            .get_or_init(|| Mutex::new(HashMap::new()))
            .lock()
            .map_err(|_| "文件保存状态不可用")?;
        if map.len() > 4096 {
            map.retain(|_, v| v.strong_count() > 0);
        }
        if let Some(lock) = map.get(&key).and_then(Weak::upgrade) {
            lock
        } else {
            let lock = Arc::new(Mutex::new(()));
            map.insert(key, Arc::downgrade(&lock));
            lock
        }
    };
    let _guard = lock.lock().map_err(|_| "文件保存状态不可用")?;
    action()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub hash: String,
    pub index_stale: bool,
    pub warning: Option<String>,
}
pub fn read(ws: &Workspace, data_dir: &Path, path: &str) -> Result<FileData, String> {
    library::lifecycle::require_ready(data_dir, ws, path)?;
    files::validate_relative(path)?;
    if !files::supported(Path::new(path)) {
        return Err("文件格式不支持".into());
    }
    let draft = fs::read(files::draft_path(data_dir, ws, path))
        .ok()
        .and_then(|b| serde_json::from_slice::<Draft>(&b).ok());
    let disk = files::resolve(&ws.root, path, false).and_then(|p| files::read_text(&p));
    match disk {
        Ok(content) => Ok(FileData {
            path: path.into(),
            hash: files::hash(&content),
            draft: draft.filter(|d| d.content != content),
            content,
            missing: false,
        }),
        Err(error) => {
            // A recovery draft is usable even when the original directory is gone.
            if let Some(draft) = draft {
                Ok(FileData {
                    path: path.into(),
                    content: String::new(),
                    hash: String::new(),
                    draft: Some(draft),
                    missing: true,
                })
            } else {
                Err(error)
            }
        }
    }
}
// The lock file is deliberately outside drafts/. Backup and restore must continue
// to see only the existing 4.6 JSON draft format. The OS releases it on exit.
fn with_draft_lock<T>(target: &Path, action: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    with_lock_key(target.to_owned(), || {
        let parent = target.parent().ok_or("草稿目录不可用")?;
        let data = if parent.ends_with("drafts") {
            parent.parent().ok_or("草稿目录不可用")?
        } else {
            parent
        };
        let file = fs::OpenOptions::new().read(true).write(true).create(true)
            .truncate(false).open(data.join(".inkstone-drafts.lock")).map_err(|e| e.to_string())?;
        file.lock().map_err(|e| e.to_string())?;
        action()
    })
}

pub(crate) const DRAFT_CHANGED: &str = "DRAFT_CHANGED:恢复草稿已变化，请保留当前输入并重新核对。";

fn read_draft_slot(target: &Path) -> Result<Option<Draft>, String> {
    match fs::read(target) {
        Ok(bytes) => serde_json::from_slice::<Draft>(&bytes)
            .map(Some).map_err(|_| DRAFT_CHANGED.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

// Existing native fixtures intentionally replace a previous synthetic draft.
#[cfg(test)]
pub fn draft(
    ws: &Workspace,
    data_dir: &Path,
    path: &str,
    content: String,
    base_hash: String,
) -> Result<(), String> {
    let previous = read_draft_slot(&files::draft_path(data_dir, ws, path))?;
    draft_checked(ws, data_dir, path, content, base_hash, previous)
}

/// None means the editor observed an empty slot. A different draft is never
/// permission to overwrite it, even when it was made from the same disk bytes.
pub fn draft_checked(
    ws: &Workspace,
    data_dir: &Path,
    path: &str,
    content: String,
    base_hash: String,
    expected: Option<Draft>,
) -> Result<(), String> {
    let _permit = crate::maintenance::mutation_scope(
        data_dir,
        crate::maintenance::is_managed_root(data_dir, &ws.root),
    )?;
    library::lifecycle::require_ready(data_dir, ws, path)?;
    files::validate_relative(path)?;
    if !files::supported(Path::new(path)) {
        return Err("文件格式不支持".into());
    }
    if content.len() as u64 > files::MAX_FILE {
        return Err("草稿超过 32 MiB 限制".into());
    }
    let target = files::draft_path(data_dir, ws, path);
    fs::create_dir_all(target.parent().ok_or("草稿目录不可用")?).map_err(|e| e.to_string())?;
    with_draft_lock(&target, || {
        let actual = read_draft_slot(&target)?;
        match (actual.as_ref(), expected.as_ref()) {
            (None, None) => {}
            (Some(a), Some(b)) if a.content == b.content && a.base_hash == b.base_hash => {}
            // read() suppresses an obsolete draft identical to the saved document.
            // The check must still hold now, with the draft lock acquired.
            (Some(a), None) if files::hash(&a.content) == base_hash
                && files::resolve(&ws.root, path, false).and_then(|p| files::read_text(&p))
                    .is_ok_and(|disk| disk == a.content) => {}
            _ => return Err(DRAFT_CHANGED.to_string()),
        }
        files::write_atomic(
            &target,
            &serde_json::to_vec(&Draft { content, base_hash }).map_err(|e| e.to_string())?,
        )
    })
}
pub fn discard_draft_checked(target: PathBuf, expected: &Draft) -> Result<(), String> {
    with_draft_lock(&target, || {
        let Some(current) = read_draft_slot(&target)? else { return Ok(()) };
        if current.base_hash != expected.base_hash || current.content != expected.content {
            return Err(DRAFT_CHANGED.to_string());
        }
        fs::remove_file(&target).map_err(|e| e.to_string())
    })
}

pub fn remove_draft(
    target: PathBuf,
    content: Option<&str>,
    base_hash: Option<&str>,
) -> Result<(), String> {
    with_draft_lock(&target, || {
        if let Some(content) = content {
            let bytes = match fs::read(&target) {
                Ok(bytes) => bytes,
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
                Err(error) => return Err(error.to_string()),
            };
            let draft: Draft = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
            if draft.content != content || base_hash.is_some_and(|hash| draft.base_hash != hash) {
                return Ok(());
            }
        }
        match fs::remove_file(&target) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(error) => Err(error.to_string()),
        }
    })
}
pub fn save(
    ws: &Workspace,
    data_dir: &Path,
    path: &str,
    content: &str,
    expected: &str,
) -> Result<SaveResult, String> {
    save_inner(ws, data_dir, path, content, expected, false)
}
/// Calendar and chat actions cannot resolve an outstanding editor recovery draft.
pub fn save_if_clean(
    ws: &Workspace,
    data_dir: &Path,
    path: &str,
    content: &str,
    expected: &str,
) -> Result<SaveResult, String> {
    save_inner(ws, data_dir, path, content, expected, true)
}

/// Last step of a write, after catalogue checks. Never open a database or
/// re-enter the draft lock here. A clean-only action must hold the same OS
/// lock as draft_checked until the body has actually been replaced.
pub(crate) fn commit_text(
    path: &Path,
    content: &[u8],
    expected: &str,
    clean_draft: Option<&Path>,
) -> Result<(), String> {
    let commit = || {
        let changed = "CONFLICT:磁盘文件已被其他应用修改，请核对原文或另存为。";
        let original = files::read_text(path).map_err(|_| changed)?;
        if files::hash(&original) != expected {
            return Err(changed.into());
        }
        if let Some(slot) = clean_draft {
            match read_draft_slot(slot) {
                Ok(None) => {}
                // This exact duplicate is hidden by read(). Retire it while
                // the original is still on disk so it cannot reappear as an
                // apparent recovery draft after the clean-only write.
                Ok(Some(draft)) if draft.content == original => {
                    fs::remove_file(slot).map_err(|e| e.to_string())?;
                }
                _ => return Err("原文有待恢复的编辑草稿，请先打开并保存。".into()),
            }
        }
        files::write_atomic(path, content)
    };
    match clean_draft {
        Some(slot) => with_draft_lock(slot, commit),
        None => commit(),
    }
}

fn save_inner(
    ws: &Workspace,
    data_dir: &Path,
    path: &str,
    content: &str,
    expected: &str,
    require_clean: bool,
) -> Result<SaveResult, String> {
    let managed = crate::maintenance::is_managed_root(data_dir, &ws.root);
    let _permit = crate::maintenance::mutation_scope(data_dir, managed)?;
    let document = if managed {
        let (id, _) = library::title_for(data_dir, &ws.root, path)
            .ok_or("SOURCE_UNAVAILABLE:文档不在当前空间、已移入回收站或正在彻底删除")?;
        Some(id)
    } else {
        None
    };
    if content.len() as u64 > files::MAX_FILE {
        return Err("内容超过 32 MiB，无法保存".into());
    }
    let p = files::resolve(&ws.root, path, false)?;
    with_write_lock(&p, || {
        let draft_path = files::draft_path(data_dir, ws, path);
        let clean_draft = require_clean.then_some(draft_path.as_path());
        if let Some(document) = document {
            if files::hash(files::read_text(&p)?) != expected {
                return Err("CONFLICT:磁盘文件已被其他应用修改，请核对原文或另存为。".into());
            }
            let project = library::project_at_root(data_dir, &ws.root).ok_or("文档不在当前空间")?;
            #[cfg(test)]
            managed_write_tests::pause_before_commit();
            crate::organization::write_project_file(
                &mut library::conn(data_dir)?,
                data_dir,
                crate::organization::FileVersion {
                    project: &project,
                    document: &document,
                    relative: path,
                    hash: expected,
                    clean_draft,
                },
                &p,
                content.as_bytes(),
            )?;
        } else {
            commit_text(&p, content.as_bytes(), expected, clean_draft)?;
        }
        // File persistence is authoritative. A disposable index cannot turn success into failure.
        let invalidation = refresh_local(ws, data_dir, path, content);
        let calendar = crate::calendar::refresh_saved(data_dir, &ws.root, path, content);
        let warning = if invalidation.is_err() || calendar.is_err() {
            Some("正文已保存；本地索引暂不可用，稍后刷新或更新索引即可。".into())
        } else {
            None
        };
        if !require_clean {
            // A newer autosave may already contain text typed while this save was pending.
            let _ = remove_draft(draft_path, Some(content), Some(expected));
        }
        library::saved(data_dir, &ws.root, path);
        Ok(SaveResult {
            hash: files::hash(content),
            index_stale: true,
            warning,
        })
    })
}

/// Local keyword refresh never contacts a model and never blocks the primary save on index errors.
pub fn refresh_local(
    ws: &Workspace,
    data_dir: &Path,
    path: &str,
    content: &str,
) -> Result<(), String> {
    library::lifecycle::require_ready(data_dir, ws, path)?;
    let mut conn = db::open_with_timeout(&ws.db, Duration::from_millis(80))?;
    if path.to_lowercase().ends_with(".json") {
        let selected: bool = conn
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM documents WHERE path=?)",
                [path],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !selected {
            return Ok(());
        }
    }
    let title = library::title_for(data_dir, &ws.root, path)
        .map(|(_, t)| t)
        .unwrap_or_else(|| {
            Path::new(path)
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned()
        });
    if crate::chunk_manager::refresh(&mut conn, path, &title, content)? {
        return Ok(());
    }
    let chunks = db::local_chunks(content, path, 1800);
    db::refresh_lexical(&mut conn, path, &files::hash(content), &chunks, &title)?;
    Ok(())
}
pub fn library_workspace(data_dir: &Path, project: &str) -> Result<Workspace, String> {
    let root = library::project_root(data_dir, project)?;
    let dir = data_dir.join("workspaces");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(Workspace {
        db: dir.join(format!(
            "{}.sqlite3",
            files::hash(root.to_string_lossy().as_bytes())
        )),
        root,
    })
}
pub fn refresh_project(data_dir: &Path, project: &str) -> Result<(), String> {
    let missed=reconcile(data_dir,project,||false)?;
    if missed>0 {return Err(format!("有 {missed} 篇资料未能完成更新"));}
    Ok(())
}

// Metadata only. Never a source of evidence or permission to send a document.
#[derive(PartialEq, Eq)]
struct Stamp {
    time:std::time::SystemTime, bytes:u64, title:String, id:String,
    #[cfg(unix)]
    inode:(u64,i64,i64),
}
fn stamp(path:&Path,doc:&library::Document)->Option<Stamp>{
    #[cfg(unix)]
    use std::os::unix::fs::MetadataExt;
    let m=fs::metadata(path).ok()?;
    Some(Stamp{time:m.modified().ok()?,bytes:m.len(),title:doc.title.clone(),id:doc.id.clone(),
        #[cfg(unix)]
        inode:(m.ino(),m.ctime(),m.ctime_nsec()),
    })
}

pub fn reconcile(data:&Path,project:&str,cancelled:impl Fn()->bool)->Result<usize,String>{
    static SEEN:OnceLock<Mutex<HashMap<PathBuf,(Stamp,String)>>>=OnceLock::new();
    let cache=SEEN.get_or_init(Default::default);
    let ws=library_workspace(data,project)?;
    let docs=library::project_documents(data,project)?;
    let conn=db::open(&ws.db)?;
    let mut missed=0;
    for doc in docs {
        if cancelled(){break;}
        if doc.path.to_lowercase().ends_with(".json"){continue;}
        let Ok(path)=files::resolve(&ws.root,&doc.path,false) else{missed+=1;continue};
        let result=with_write_lock(&path,||{
            let current=stamp(&path,&doc);
            let stored=conn.query_row("SELECT hash FROM documents WHERE path=?",[&doc.path],|r|r.get::<_,String>(0)).ok();
            if let (Some(now),Some(hash))=(&current,&stored) {
                if cache.lock().ok().is_some_and(|m|m.get(&path).is_some_and(|(s,h)|s==now && h==hash)) {return Ok(())}
            }
            let content=files::read_text(&path)?;
            let hash=files::hash(&content);
            if stored.as_ref()==Some(&hash){
                db::update_title(&conn,&doc.path,&doc.title)?;
            }else{
                refresh_local(&ws,data,&doc.path,&content)?;
            }
            // The open path used to read the whole space again for the calendar.
            // Defer unrelated Markdown; imported event blocks still project immediately.
            if crate::calendar::might_have_calendar(&content) || content.contains("<!--inkstone-task:"){
                crate::calendar::refresh_saved(data,&ws.root,&doc.path,&content)?;
            }
            if let Some(s)=current {
                if let Ok(mut m)=cache.lock(){
                    if m.len()>=32000 {m.clear();}
                    m.insert(path.clone(),(s,hash));
                }
            }
            Ok(())
        });
        if result.is_err(){missed+=1;}
    }
    Ok(missed)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn draft_slot_requires_the_exact_observed_text_and_base_after_restart() {
        let data = tempfile::tempdir().unwrap();
        let doc = library::create_document(data.path(), "inbox", "A.md", "disk").unwrap();
        let ws = library_workspace(data.path(), "inbox").unwrap();
        let store = |text: &str, previous: Option<Draft>| {
            draft_checked(&ws, data.path(), &doc.path, text.into(), "base".into(), previous)
        };
        let read_back = || read(&ws, data.path(), &doc.path).unwrap().draft.unwrap();
        store("old", None).unwrap();
        let old = read_back();
        let wrong = Draft { base_hash: "different".into(), ..old.clone() };
        assert!(store("lost", None).is_err());
        assert!(store("lost", Some(wrong.clone())).is_err());
        let slot = files::draft_path(data.path(), &ws, &doc.path);
        assert!(discard_draft_checked(slot.clone(), &wrong).is_err());
        assert_eq!(read_back().content, "old");
        store("new", Some(old.clone())).unwrap();
        assert!(store("lost", Some(old.clone())).is_err());
        assert!(discard_draft_checked(slot.clone(), &old).is_err());
        let new = read_back();
        assert_eq!(new.content, "new");
        discard_draft_checked(slot.clone(), &new).unwrap();
        assert!(store("stale", Some(new)).is_err());
        fs::write(&slot, "not JSON").unwrap();
        assert!(store("lost", None).is_err());
        assert_eq!(fs::read_to_string(slot).unwrap(), "not JSON");
    }

    #[test]
    fn copied_draft_is_removed_only_when_its_text_and_base_still_match() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("draft.json");
        let draft = Draft {
            content: "new edit".into(),
            base_hash: "current".into(),
        };
        fs::write(&target, serde_json::to_vec(&draft).unwrap()).unwrap();
        remove_draft(target.clone(), Some("earlier edit"), Some("current")).unwrap();
        remove_draft(target.clone(), Some("new edit"), Some("older base")).unwrap();
        assert!(target.exists());
        remove_draft(target.clone(), Some("new edit"), Some("current")).unwrap();
        assert!(!target.exists());
        remove_draft(target, Some("new edit"), Some("current")).unwrap();
    }

    #[test]
    fn runtime_catalog_failure_does_not_write_body_or_draft() {
        let data = tempfile::tempdir().unwrap();
        let doc = library::create_document(data.path(), "inbox", "原稿.md", "原始正文").unwrap();
        let ws = library_workspace(data.path(), "inbox").unwrap();
        let c = rusqlite::Connection::open(data.path().join("library/catalog.sqlite3")).unwrap();
        c.pragma_update(None, "user_version", 999).unwrap();
        drop(c);
        assert!(save(
            &ws,
            data.path(),
            &doc.path,
            "不能写入",
            &files::hash("原始正文")
        )
        .is_err());
        assert!(draft(
            &ws,
            data.path(),
            &doc.path,
            "不能写入草稿".into(),
            files::hash("原始正文")
        )
        .is_err());
        assert_eq!(
            fs::read_to_string(ws.root.join(&doc.path)).unwrap(),
            "原始正文"
        );
        assert!(!files::draft_path(data.path(), &ws, &doc.path).exists());
    }
    #[test]
    fn locked_index_does_not_fail_file_save_or_create_false_conflict() {
        let d = tempfile::tempdir().unwrap();
        let ws = Workspace {
            root: d.path().canonicalize().unwrap(),
            db: d.path().join("index.sqlite3"),
        };
        let p = d.path().join("文档.md");
        fs::write(&p, "原文").unwrap();
        let conn = db::open(&ws.db).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        let first = save(&ws, d.path(), "文档.md", "新内容", &files::hash("原文")).unwrap();
        assert!(first.warning.is_some());
        assert_eq!(fs::read_to_string(&p).unwrap(), "新内容");
        let second = save(&ws, d.path(), "文档.md", "继续编辑", &first.hash).unwrap();
        assert_eq!(second.hash, files::hash("继续编辑"));
        conn.execute_batch("ROLLBACK").unwrap();
    }
    #[test]
    fn drafts_recover_after_source_and_parent_are_removed() {
        let d = tempfile::tempdir().unwrap();
        let ws = Workspace {
            root: d.path().canonicalize().unwrap(),
            db: d.path().join("index.sqlite3"),
        };
        draft(
            &ws,
            d.path(),
            "已移走/文档.md",
            "不能丢失".into(),
            "old".into(),
        )
        .unwrap();
        let file = read(&ws, d.path(), "已移走/文档.md").unwrap();
        assert!(file.missing);
        assert_eq!(file.draft.unwrap().content, "不能丢失");
        assert!(draft(&ws, d.path(), "../文档.md", "越界".into(), "".into()).is_err());
    }
    #[test]
    fn competing_saves_are_serialized_and_keep_newer_draft() {
        let d = tempfile::tempdir().unwrap();
        let ws = Workspace {
            root: d.path().canonicalize().unwrap(),
            db: d.path().join("index.sqlite3"),
        };
        fs::write(d.path().join("文档.md"), "原文").unwrap();
        draft(
            &ws,
            d.path(),
            "文档.md",
            "更新的草稿".into(),
            files::hash("原文"),
        )
        .unwrap();
        let results = std::thread::scope(|s| {
            let first = s.spawn(|| save(&ws, d.path(), "文档.md", "版本一", &files::hash("原文")));
            let second = s.spawn(|| save(&ws, d.path(), "文档.md", "版本二", &files::hash("原文")));
            [first.join().unwrap(), second.join().unwrap()]
        });
        assert_eq!(results.iter().filter(|r| r.is_ok()).count(), 1);
        assert_eq!(
            results
                .iter()
                .filter(|r| r.as_ref().is_err_and(|e| e.starts_with("CONFLICT:")))
                .count(),
            1
        );
        assert_eq!(
            read(&ws, d.path(), "文档.md")
                .unwrap()
                .draft
                .unwrap()
                .content,
            "更新的草稿"
        );
    }
}

#[cfg(test)]
mod managed_write_tests;

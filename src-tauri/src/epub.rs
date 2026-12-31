//! EPUBs are opaque files. No book-supplied path is ever used on the host.
//! Keep the active archive in memory; only an explicit import copies its bytes.
use crate::{files, library, maintenance, AppState};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashSet, VecDeque},
    fs,
    io::{Cursor, Read},
    path::{Path, PathBuf},
    sync::{Arc, Mutex, OnceLock},
};
use tauri::State;
use zip::ZipArchive;

const MIB: u64 = 1024 * 1024;
const INVALID: &str = "文件损坏或不是支持的 EPUB。 / Invalid EPUB.";
const MISSING: &str =
    "原书不可用，请重新打开相同版本。摘录仍保留。 / Reopen the original EPUB. Notes are preserved.";
const LIMIT: &str = "书籍或章节过大，请使用较小的 EPUB。 / EPUB or chapter too large.";
const PRIVATE: &str = "书籍文件路径无效。 / Invalid EPUB file path.";
const ENCRYPTED: &str = "此书包含加密资源，暂不支持。 / Encrypted EPUB resources are unsupported.";
const CHANGED: &str = "读书记录已变化，请重新打开。 / Reading notes changed. Reopen the book.";
type R<T> = Result<T, String>;
type Zip = ZipArchive<Cursor<Arc<[u8]>>>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn hash_id(s: &str) -> bool {
    s.len() == 64
        && s.as_bytes()
            .iter()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}
pub(crate) fn backup_entry(name: &str) -> bool {
    name.strip_prefix("library/books/")
        .and_then(|s| s.strip_suffix(".epub"))
        .is_some_and(hash_id)
}
fn check_name(name: &str) -> bool {
    name.len() <= 2048
        && !name
            .chars()
            .any(|c| c.is_control() || matches!(c, '\\' | ':'))
        && name
            .split('/')
            .all(|c| !c.is_empty() && c != "." && c != "..")
}
fn checked_file(path: &Path) -> R<Vec<u8>> {
    if !path.is_absolute()
        || !path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("epub"))
    {
        return Err(PRIVATE.into());
    }
    let meta = path.symlink_metadata().map_err(|_| MISSING)?;
    if !meta.file_type().is_file() {
        return Err(PRIVATE.into());
    }
    if meta.len() > 96 * MIB {
        return Err(LIMIT.into());
    }
    let mut bytes = vec![];
    fs::File::open(path)
        .map_err(|_| MISSING)?
        .take(96 * MIB + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| MISSING)?;
    if bytes.len() as u64 > 96 * MIB {
        return Err(LIMIT.into());
    }
    Ok(bytes)
}
fn part(zip: &mut Zip, name: &str, limit: u64) -> R<Vec<u8>> {
    if !check_name(name) {
        return Err(INVALID.into());
    }
    let file = zip.by_name(name).map_err(|_| INVALID)?;
    let len = file.size();
    if len > limit {
        return Err(LIMIT.into());
    }
    let mut out = vec![];
    file.take(limit + 1)
        .read_to_end(&mut out)
        .map_err(|_| INVALID)?;
    if out.len() as u64 != len {
        return Err(INVALID.into());
    }
    Ok(out)
}
fn inspect(bytes: Arc<[u8]>) -> R<(Zip, String)> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|_| INVALID)?;
    if zip.len() > 16000 {
        return Err(LIMIT.into());
    }
    let mut inflated = 0u64;
    let mut names = HashSet::new();
    for i in 0..zip.len() {
        let file = zip.by_index_raw(i).map_err(|_| INVALID)?;
        let name = file.name().map_err(|_| INVALID)?;
        if !check_name(name.trim_end_matches('/')) || !names.insert(name.into_owned()) {
            return Err(INVALID.into());
        }
        if file.encrypted() {
            return Err(ENCRYPTED.into());
        }
        inflated = inflated.saturating_add(file.size());
        if inflated > 384 * MIB {
            return Err(LIMIT.into());
        }
    }
    if part(&mut zip, "mimetype", 96)? != b"application/epub+zip" {
        return Err(INVALID.into());
    }
    if names.contains("META-INF/encryption.xml") {
        // Font obfuscation is common in otherwise readable books. Never load embedded fonts.
        let encrypted = part(&mut zip, "META-INF/encryption.xml", MIB)?;
        let mut reader = quick_xml::Reader::from_reader(encrypted.as_slice());
        loop {
            use quick_xml::events::Event;
            match reader.read_event().map_err(|_| INVALID)? {
                Event::Start(e) | Event::Empty(e)
                    if e.local_name().as_ref() == "EncryptionMethod" =>
                {
                    let algo = e
                        .try_get_attribute("Algorithm")
                        .map_err(|_| INVALID)?
                        .ok_or(ENCRYPTED)?;
                    if !matches!(
                        algo.value.as_ref(),
                        "http://www.idpf.org/2008/embedding" | "http://ns.adobe.com/pdf/enc#RC"
                    ) {
                        return Err(ENCRYPTED.into());
                    }
                }
                Event::Eof => break,
                Event::DocType(_) => return Err(INVALID.into()),
                _ => (),
            }
        }
    }
    let xml =
        String::from_utf8(part(&mut zip, "META-INF/container.xml", MIB)?).map_err(|_| INVALID)?;
    Ok((zip, xml))
}
#[derive(Clone)]
struct Session {
    data: PathBuf,
    id: String,
    bookmark: Option<PathBuf>,
    bytes: Arc<[u8]>,
    zip: Zip,
}
static RECENT: OnceLock<Mutex<VecDeque<Session>>> = OnceLock::new();
fn cached() -> R<std::sync::MutexGuard<'static, VecDeque<Session>>> {
    RECENT
        .get_or_init(Default::default)
        .lock()
        .map_err(|_| INVALID.into())
}
fn session(data: &Path, id: &str) -> R<Session> {
    cached()?
        .iter()
        .find(|b| b.data == data && b.id == id)
        .cloned()
        .ok_or_else(|| MISSING.into())
}
fn db(data: &Path) -> R<Connection> {
    let db = library::conn(data)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS epub_v1(
 id TEXT PRIMARY KEY, summary TEXT NOT NULL, notes TEXT NOT NULL, revision INTEGER NOT NULL, seen INTEGER NOT NULL,
 hidden INTEGER NOT NULL DEFAULT 0, imported INTEGER NOT NULL DEFAULT 0);").map_err(err)?;
    Ok(db)
}
fn private_path(data: &Path, dir: &str, id: &str) -> R<PathBuf> {
    if !hash_id(id) {
        return Err(PRIVATE.into());
    }
    let root = data.join(dir);
    fs::create_dir_all(&root).map_err(err)?;
    if !root.symlink_metadata().map_err(err)?.file_type().is_dir()
        || !root
            .canonicalize()
            .map_err(err)?
            .starts_with(data.canonicalize().map_err(err)?)
    {
        return Err(PRIVATE.into());
    }
    Ok(root.join(format!("{id}.epub")))
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    id: String,
    container: String,
    notes: String,
    revision: i64,
    imported: bool,
}
fn open(data: &Path, id: Option<String>, path: Option<PathBuf>) -> R<Opened> {
    let _guard = maintenance::mutation(data)?;
    let c = db(data)?;
    let path = match (id.as_deref(), path) {
        (None, Some(p)) => p,
        (Some(id), None) if hash_id(id) => {
            let imported: bool = c
                .query_row("SELECT imported FROM epub_v1 WHERE id=?1", [id], |r| {
                    r.get(0)
                })
                .map_err(|_| MISSING)?;
            if imported {
                private_path(data, "library/books", id)?
            } else {
                // Local bookmarks live outside the portable catalogue. Never open a path supplied by a backup.
                let src = private_path(data, "epub-bookmarks", id)?;
                PathBuf::from(fs::read_to_string(src).map_err(|_| MISSING)?)
            }
        }
        _ => return Err(PRIVATE.into()),
    };
    let bytes: Arc<[u8]> = checked_file(&path)?.into();
    let key = files::hash(&bytes);
    if id.as_ref().is_some_and(|x| *x != key) {
        return Err("原书已更改，请按新版本打开。原摘录仍保留。 / The book has changed. Open the new edition separately.".into());
    }
    let (zip, container) = inspect(bytes.clone())?;
    let (notes, revision, imported) = c
        .query_row(
            "SELECT notes,revision,imported FROM epub_v1 WHERE id=?1",
            [&key],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?
        .unwrap_or_else(|| ("".into(), 0, false));
    // A valid ZIP can still be unreadable (e.g. fixed-layout). Don't remember
    // its filesystem path until the reader has accepted the book and saved.
    let bookmark = (id.is_none() && !imported).then_some(path);
    let mut recent = cached()?;
    recent.retain(|s| s.data != data || s.id != key);
    recent.push_front(Session {
        data: data.into(),
        id: key.clone(),
        bookmark,
        bytes,
        zip,
    });
    recent.truncate(2);
    Ok(Opened {
        id: key,
        container,
        notes,
        revision,
        imported,
    })
}
fn resource(data: &Path, id: &str, name: &str, image: bool) -> R<String> {
    let mut archive = session(data, id)?;
    let zip = &mut archive.zip;
    if image {
        let b = part(zip, name, 8 * MIB)?;
        let mime = if b.starts_with(b"\x89PNG\r\n\x1a\n") {
            "png"
        } else if b.starts_with(&[255, 216, 255]) {
            "jpeg"
        } else if b.starts_with(b"RIFF") && b.get(8..12) == Some(b"WEBP") {
            "webp"
        } else if b.starts_with(b"GIF89a") || b.starts_with(b"GIF87a") {
            "gif"
        } else {
            return Err(INVALID.into());
        };
        return Ok(format!("data:image/{mime};base64,{}", STANDARD.encode(b)));
    }
    String::from_utf8(part(zip, name, 5 * MIB)?).map_err(|_| INVALID.into())
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    id: String,
    title: String,
    author: String,
    chapter: usize,
    chapter_title: String,
    chapters: usize,
    progress: usize,
    #[serde(default)]
    opened: u64,
    #[serde(skip_deserializing)]
    off_shelf: bool,
    imported: bool,
}
fn shelf(data: &Path) -> R<Vec<Summary>> {
    catalog(data, false)
}

// 0 is visible, 1 is a removed file record (legacy), 2 hides only the shelf entry.
// The latter still belongs in Documents and may retain a managed copy.
fn catalog(data: &Path, include_hidden: bool) -> R<Vec<Summary>> {
    let _guard = maintenance::mutation(data)?;
    let db = db(data)?;
    let mut stmt = db
        .prepare(
            "SELECT summary, hidden FROM epub_v1 WHERE hidden=0 OR (hidden=2 AND ?1) ORDER BY seen DESC",
        )
        .map_err(err)?;
    let rows = stmt
        .query_map([include_hidden], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .map_err(err)?;
    let mut out = vec![];
    for row in rows {
        let (json, visibility) = row.map_err(err)?;
        let mut entry: Summary = serde_json::from_str(&json).map_err(err)?;
        entry.off_shelf = visibility == 2;
        if hash_id(&entry.id) {
            out.push(entry)
        }
    }
    Ok(out)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Save {
    summary: Summary,
    revision: i64,
    notes: String,
    copy: bool,
}
fn store(data: &Path, save: Save) -> R<i64> {
    let _guard = maintenance::mutation(data)?;
    let Save {
        mut summary,
        revision,
        notes,
        copy,
    } = save;
    let id = summary.id.clone();
    if !hash_id(&id)
        || summary.title.len() > 2048
        || summary.author.len() > 2048
        || summary.chapter_title.len() > 2048
        || summary.chapter >= summary.chapters
        || summary.progress > 100
        || notes.len() > 4 * MIB as usize
        || !notes.starts_with('{')
    {
        return Err(LIMIT.into());
    }
    let book = session(data, &id)?;
    let mut db = db(data)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let (latest, was): (i64, bool) = tx
        .query_row(
            "SELECT revision,imported FROM epub_v1 WHERE id=?1",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(err)?
        .unwrap_or((0, false));
    if latest != revision {
        return Err(CHANGED.into());
    }
    summary.imported = copy || was;
    summary.opened = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    if let Some(src) = book.bookmark.as_ref().filter(|_| !summary.imported) {
        let link = private_path(data, "epub-bookmarks", &id)?;
        files::write_atomic(&link, src.to_str().ok_or(PRIVATE)?.as_bytes())?;
    }
    let path = if copy && !was {
        let dest = private_path(data, "library/books", &id)?;
        files::write_atomic(&dest, &book.bytes)?;
        Some(dest)
    } else {
        None
    };
    let result = (|| {
        let next = revision.checked_add(1).ok_or(CHANGED)?;
        tx.execute("INSERT OR REPLACE INTO epub_v1(id,summary,notes,revision,seen,imported,hidden) VALUES(?1,?2,?3,?4,(SELECT COALESCE(MAX(seen),0)+1 FROM epub_v1),?5,CASE WHEN (SELECT hidden FROM epub_v1 WHERE id=?1)=2 THEN 2 ELSE 0 END)",params![id,serde_json::to_string(&summary).map_err(err)?,notes,next,summary.imported]).map_err(err)?;
        tx.commit().map_err(err)?;
        Ok(next)
    })();
    if result.is_ok() && book.bookmark.is_some() {
        if let Ok(mut cache) = cached() {
            if let Some(session) = cache
                .iter_mut()
                .find(|s| s.data == data && s.id == id && s.bookmark == book.bookmark)
            {
                session.bookmark = None;
            }
        }
    }
    if result.is_err() {
        if let Some(p) = path {
            let _ = fs::remove_file(p);
        }
    }
    result
}
fn set_visible(data: &Path, id: &str, visible: bool) -> R<()> {
    if !hash_id(id) {
        return Err(INVALID.into());
    }
    let _guard = maintenance::mutation(data)?;
    let changed = db(data)?
        .execute(
            "UPDATE epub_v1 SET hidden=?2 WHERE id=?1 AND hidden IN (0,2)",
            params![id, if visible { 0 } else { 2 }],
        )
        .map_err(err)?;
    if changed == 0 {
        return Err(MISSING.into());
    }
    Ok(())
}

fn forget(data: &Path, id: &str, imported: bool) -> R<()> {
    let _guard = maintenance::mutation(data)?;
    let mut db = db(data)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    // Reject stale dialogs. A request to remove a bookmark must never delete a
    // subsequently imported copy, or a book restored in another view.
    let changed = tx.execute(
        "UPDATE epub_v1 SET hidden=1,imported=0,revision=revision+1 WHERE id=?1 AND hidden=2 AND imported=?2",
        params![id,imported]
    ).map_err(err)?;
    if changed != 1 {
        return Err(CHANGED.into());
    }
    let bookmark = private_path(data, "epub-bookmarks", id)?;
    let mut files = vec![bookmark];
    if imported {
        files.push(private_path(data, "library/books", id)?);
    }
    // Keep the original files intact until the catalog transaction commits.
    // A concurrent writer may already have reopened this edition when we
    // reacquire the write lock. In that case its new files must be retained.
    tx.commit().map_err(err)?;
    cached()?.retain(|b| b.id != id || b.data != data);
    let cleanup = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let removed: bool = cleanup
        .query_row(
            "SELECT hidden=1 AND imported=0 FROM epub_v1 WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .map_err(err)?;
    if removed {
        for file in files {
            match fs::remove_file(file) {
                Ok(()) => (),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
                Err(_) => {
                    return Err(
                        "记录已移除，但本地文件清理失败。 / Record removed, local cleanup failed."
                            .into(),
                    )
                }
            }
        }
    }
    Ok(())
}

async fn work<T: Send + 'static>(
    state: State<'_, AppState>,
    task: impl FnOnce(PathBuf) -> R<T> + Send + 'static,
) -> R<T> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || task(data))
        .await
        .map_err(|_| INVALID.to_owned())?
}
#[tauri::command]
pub async fn epub_open(
    state: State<'_, AppState>,
    id: Option<String>,
    path: Option<PathBuf>,
) -> R<Opened> {
    work(state, move |data| open(&data, id, path)).await
}
#[tauri::command]
pub async fn epub_shelf(state: State<'_, AppState>) -> R<Vec<Summary>> {
    work(state, move |data| shelf(&data)).await
}
#[tauri::command]
pub async fn epub_resource(
    state: State<'_, AppState>,
    id: String,
    name: String,
    image: bool,
) -> R<String> {
    work(state, move |data| resource(&data, &id, &name, image)).await
}
#[tauri::command]
pub async fn epub_store(state: State<'_, AppState>, save: Save) -> R<i64> {
    work(state, move |data| store(&data, save)).await
}
#[tauri::command]
pub async fn epub_files(state: State<'_, AppState>) -> R<Vec<Summary>> {
    work(state, move |data| catalog(&data, true)).await
}
#[tauri::command]
pub async fn epub_visibility(state: State<'_, AppState>, id: String, visible: bool) -> R<()> {
    work(state, move |data| set_visible(&data, &id, visible)).await
}
#[tauri::command]
pub async fn epub_forget(state: State<'_, AppState>, id: String, imported: bool) -> R<()> {
    work(state, move |data| forget(&data, &id, imported)).await
}
#[tauri::command]
pub async fn epub_notes(state: State<'_, AppState>, id: String) -> R<String> {
    work(state, move |data| {
        let _guard = maintenance::mutation(&data)?;
        db(&data)?
            .query_row("SELECT notes FROM epub_v1 WHERE id=?1", [&id], |r| r.get(0))
            .map_err(|_| MISSING.into())
    })
    .await
}
#[tauri::command]
pub async fn epub_export(app: tauri::AppHandle, content: String) -> R<bool> {
    if content.is_empty() || content.len() > 8 * MIB as usize {
        return Err(LIMIT.into());
    }
    let Some(path) =
        crate::export_destination::choose(&app, "Inkstone-读书笔记.md", "Markdown", "md").await?
    else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || files::write_atomic(&path, content.as_bytes()))
        .await
        .map_err(|_| INVALID.to_owned())??;
    Ok(true)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    fn book(path: &Path) {
        let mut w = zip::ZipWriter::new(fs::File::create(path).unwrap());
        for (name, body) in [
            ("mimetype", "application/epub+zip"),
            ("META-INF/container.xml", "<container/>"),
            ("a.xhtml", "<p>水</p>"),
        ] {
            w.start_file(name, zip::write::SimpleFileOptions::default())
                .unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.finish().unwrap();
    }
    #[test]
    fn archive_is_bounded_and_read_only() {
        for bad in [
            "../x",
            "a/../x",
            "/etc/passwd",
            "a\\b",
            "https://item",
            "ab//d",
        ] {
            assert!(!check_name(bad))
        }
        assert!(!backup_entry("library/books/sub/aaa.epub"));
        let data = tempfile::tempdir().unwrap();
        let src = data.path().join("a.epub");
        book(&src);
        let opened = open(data.path(), None, Some(src.clone())).unwrap();
        let id = opened.id;
        assert!(backup_entry(&format!("library/books/{id}.epub")));
        assert_eq!(
            resource(data.path(), &id, "a.xhtml", false).unwrap(),
            "<p>水</p>"
        );
        assert!(resource(data.path(), &id, "a.xhtml", true).is_err());
        let make = || Save {
            summary: Summary {
                id: id.clone(),
                author: "A".into(),
                title: "Test".into(),
                chapter: 0,
                chapter_title: "Start".into(),
                chapters: 1,
                progress: 0,
                opened: 0,
                off_shelf: false,
                imported: false,
            },
            revision: 0,
            notes: "{}".into(),
            copy: true,
        };
        assert!(!data.path().join("epub-bookmarks").exists());
        assert_eq!(
            store(
                data.path(),
                Save {
                    copy: false,
                    ..make()
                }
            )
            .unwrap(),
            1
        );
        let reference = open(data.path(), Some(id.clone()), None).unwrap();
        assert!(!reference.imported);
        assert_eq!(
            store(
                data.path(),
                Save {
                    revision: 1,
                    ..make()
                }
            )
            .unwrap(),
            2
        );
        assert!(store(data.path(), make()).is_err());
        assert!(shelf(data.path()).unwrap()[0].imported);
        set_visible(data.path(), &id, false).unwrap();
        assert!(shelf(data.path()).unwrap().is_empty());
        assert!(catalog(data.path(), true).unwrap()[0].imported);
        assert!(catalog(data.path(), true).unwrap()[0].off_shelf);
        assert!(open(data.path(), Some(id.clone()), None).unwrap().imported);
        set_visible(data.path(), &id, true).unwrap();
        assert_eq!(shelf(data.path()).unwrap().len(), 1);
        let loaded = open(data.path(), Some(id.clone()), None).unwrap();
        assert_eq!(loaded.notes, "{}");
        let other = tempfile::tempdir().unwrap();
        let backup = other.path().join("reader.zip");
        maintenance::create_backup(data.path(), &backup).unwrap();
        let target = other.path().join("restored");
        maintenance::restore_backup(&backup, &target, data.path()).unwrap();
        let recovered = open(&target, Some(id.clone()), None).unwrap();
        assert!(recovered.imported);
        assert_eq!(recovered.notes, loaded.notes);
        assert!(!target.join("epub-bookmarks").exists());
        assert!(forget(data.path(), &id, true).is_err());
        set_visible(data.path(), &id, false).unwrap();
        assert!(forget(data.path(), &id, false).is_err());
        assert!(open(data.path(), Some(id.clone()), None).unwrap().imported);
        forget(data.path(), &id, true).unwrap();
        assert!(!private_path(data.path(), "library/books", &id)
            .unwrap()
            .exists());
        assert!(shelf(data.path()).unwrap().is_empty());
        assert_eq!(files::hash(fs::read(src).unwrap()), id);
    }
}

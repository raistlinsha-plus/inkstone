//! Read-only reverse lookup of explicit dependencies in a managed space.
//! A stale link can point to work to inspect. It never supplies answer text.
pub(crate) mod digest;
use crate::{
    attributes, brief, chunk_manager, db, files, library, models::Workspace, wiki, AppState,
};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    path::Path,
    sync::atomic::Ordering,
};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Affected {
    graph: bool,
    properties: usize,
    topics: BTreeSet<String>,
    notes: BTreeSet<String>,
    tasks: BTreeSet<String>,
    #[serde(skip_serializing_if = "BTreeSet::is_empty")]
    decisions: BTreeSet<String>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Report {
    changes: BTreeMap<String, Affected>,
    skipped: usize,
    checked: usize,
    #[serde(skip)]
    hashes: HashMap<String, String>,
    #[serde(skip)]
    hits: BTreeSet<String>,
}

pub(crate) fn source(url: &str) -> Option<(&str, &str)> {
    if url.starts_with("inkstone-source:v2/") {
        return crate::reading_notes::reading_link(url);
    }
    let mut parts = url.strip_prefix("inkstone-source:v1/")?.split('/');
    let (id, hash, range) = (parts.next()?, parts.next()?, parts.next()?);
    let (a, b) = range.split_once('-')?;
    let (start, end) = (a.parse::<usize>().ok()?, b.parse::<usize>().ok()?);
    if parts.next().is_some()
        || start == 0
        || end < start
        || end > 10_000_000
        || format!("{start}-{end}") != range
        || uuid::Uuid::parse_str(id).ok()?.to_string() != id
        || hash.len() != 64
        || !hash
            .bytes()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return None;
    }
    Some((id, hash))
}

type Edges = BTreeSet<(String, String, String, bool)>;
fn citations(md: &str, id: &str, edges: &mut Edges) {
    if !md.contains("inkstone-source:") {
        return;
    }
    let mut items = Vec::new();
    for event in Parser::new_ext(md, Options::ENABLE_TASKLISTS) {
        match event {
            Event::Start(Tag::Item) => items.push(false),
            Event::End(TagEnd::Item) => {
                items.pop();
            }
            Event::TaskListMarker(_) => {
                if let Some(task) = items.last_mut() {
                    *task = true
                }
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                if let Some((doc, hash)) = source(&dest_url) {
                    if doc != id {
                        edges.insert((doc.into(), hash.into(), id.into(), items.contains(&true)));
                    }
                }
            }
            _ => {}
        }
    }
}

fn err(e: impl ToString) -> String {
    e.to_string()
}
fn scan(data: &Path, ws: &Workspace, space: &str) -> Result<Report, String> {
    scan_for(data, ws, space, None)
}
fn scan_for(
    data: &Path,
    ws: &Workspace,
    space: &str,
    watch: Option<&str>,
) -> Result<Report, String> {
    if library::project_at_root(data, &ws.root).as_deref() != Some(space)
        || crate::organization::is_archived(data, space)?
    {
        return Err("空间已切换或归档，请重新打开空间管理。 / Reopen this space.".into());
    }
    let catalog = library::conn(data)?;
    let index = db::inspect(&ws.db)?;
    let version = |db: &rusqlite::Connection| {
        db.pragma_query_value(None, "data_version", |r| r.get::<_, i64>(0))
            .map_err(err)
    };
    let watch_db = |path: &Path| -> Result<_, String> {
        if path.try_exists().map_err(err)? {
            crate::maintenance::open_snapshot_db(path).map(Some)
        } else {
            Ok(None)
        }
    };
    let topics = watch_db(&data.join("wiki.sqlite3"))?;
    let journal = watch_db(&data.join("assistant.sqlite3"))?;
    let stamp = || -> Result<_, String> {
        Ok((
            version(&catalog)?,
            version(&index)?,
            topics.as_ref().map(version).transpose()?,
            journal.as_ref().map(version).transpose()?,
            ws.db.try_exists().map_err(err)?,
            data.join("wiki.sqlite3").try_exists().map_err(err)?,
            data.join("assistant.sqlite3").try_exists().map_err(err)?,
        ))
    };
    let before = stamp()?;
    let mut result = Report::default();
    let mut hashes = HashMap::new();
    let mut edges = Edges::new();
    let mut q = catalog
        .prepare("SELECT id,path FROM documents WHERE project=? AND status='ready'")
        .map_err(err)?;
    let rows = q
        .query_map([space], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .map_err(err)?;
    for row in rows {
        let (id, path) = row.map_err(err)?;
        if ![".md", ".markdown", ".txt"]
            .iter()
            .any(|ext| path.to_ascii_lowercase().ends_with(ext))
        {
            continue;
        }
        if !chunk_manager::allows_full_text(&index, &path)? {
            result.skipped += 1;
            continue;
        }
        let Ok(body) = files::resolve(&ws.root, &path, false).and_then(|p| files::read_text(&p))
        else {
            result.skipped += 1;
            continue;
        };
        if !path.to_ascii_lowercase().ends_with(".txt") {
            citations(&body, &id, &mut edges)
        }
        if watch.is_some_and(|q| {
            !q.is_empty()
                && (path.to_lowercase().contains(q)
                    || files::reading_text(&body).to_lowercase().contains(q))
        }) {
            result.hits.insert(id.clone());
        }
        hashes.insert(id, files::hash(&body));
    }
    result.checked = hashes.len();
    let changes = &mut result.changes;
    if catalog
        .table_exists(None, "knowledge_source_v1")
        .map_err(err)?
    {
        let mut q = catalog
            .prepare("SELECT document,digest FROM knowledge_source_v1 WHERE project=?")
            .map_err(err)?;
        let rows = q
            .query_map([space], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .map_err(err)?;
        for row in rows {
            let (id, old) = row.map_err(err)?;
            if hashes.get(&id).is_some_and(|hash| hash != &old) {
                changes.entry(id).or_default().graph = true
            }
        }
    }
    let table: serde_json::Value =
        serde_json::from_str(&attributes::read_sheet(&catalog, space)?).map_err(err)?;
    if let (Some(rows), Some(fields)) = (table["rows"].as_object(), table["fields"].as_array()) {
        for (id, row) in rows {
            let Some(hash) = hashes.get(id) else { continue };
            let count = fields
                .iter()
                .filter_map(|field| field["id"].as_str())
                .filter(|field| {
                    let cell = &row["cells"][*field];
                    cell["rejected"] != true
                        && cell["accepted"].as_str().is_some_and(|s| !s.is_empty())
                        && cell["hash"].as_str().is_some_and(|digest| digest != hash)
                })
                .count();
            if count > 0 {
                changes.entry(id.clone()).or_default().properties = count;
            }
        }
    }
    for (id, title) in wiki::affected::changed(data, space, &hashes)? {
        changes.entry(id).or_default().topics.insert(title);
    }
    let mut deps = brief::write::impact::dependencies(data, space, &hashes)?;
    for (id, old, target, task) in edges {
        if hashes.get(&id).is_some_and(|h| *h != old) {
            deps.insert((id, target, task));
        }
    }
    for (id, target, task) in deps {
        let row = changes.entry(id).or_default();
        if task {
            row.tasks.insert(target);
        } else {
            row.notes.insert(target);
        }
    }
    if watch.is_some() {
        if let Some(db) = journal.as_ref() {
            digest::tracked(db, space, &hashes, changes)?;
        }
        result.hashes = hashes;
    }
    if before != stamp()? || crate::organization::is_archived(data, space)? {
        return Err("资料或权限已改变，请重新检查。 / Sources changed. Please check again.".into());
    }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn source_impacts(
    state: tauri::State<'_, AppState>,
    project_id: String,
    selected: Option<Vec<String>>,
) -> Result<Report, String> {
    let generation = state.workspace_generation.load(Ordering::Acquire);
    let ws = crate::workspace(&state)?;
    let data = state.data_dir.clone();
    // Reverse references can occur in any eligible note. Return only the
    // selected source groups to the graph, never unrelated topic titles.
    let mut result = tauri::async_runtime::spawn_blocking(move || scan(&data, &ws, &project_id))
        .await
        .map_err(err)??;
    if let Some(ids) = selected {
        let keep: BTreeSet<_> = ids.into_iter().collect();
        result.changes.retain(|id, _| keep.contains(id));
    }
    if generation != state.workspace_generation.load(Ordering::Acquire) {
        return Err("空间已切换，请重试。 / Space changed. Retry.".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn stale_note_and_task_links_group_by_identity_and_disappear_on_restore() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let new = library::create_document(data, "inbox", "project.md", "budget: 1500").unwrap();
        let old = files::hash("budget: 1200");
        let link = format!("[source](inkstone-source:v1/{}/{old}/1-1)", new.id);
        let note =
            library::create_document(data, "inbox", "note.md", &format!("{link} {link}")).unwrap();
        let task =
            library::create_document(data, "inbox", "task.md", &format!("- [ ] Review {link}"))
                .unwrap();
        let conn = library::conn(data).unwrap();
        let table = json!({"fields":[{"id":"cost"},{"id":"rejected"}],"rows":{&new.id:{"cells":{"cost":{"accepted":"1200","hash":old},"rejected":{"accepted":"10","hash":old,"rejected":true}}}}});
        conn.execute(
            "INSERT INTO preferences(key,value) VALUES('inkstone.attributes.v1:inbox',?)",
            [table.to_string()],
        )
        .unwrap();
        let results = scan(data, &ws, "inbox").unwrap();
        assert_eq!(results.changes.len(), 1);
        let row = &results.changes[&new.id];
        assert_eq!(row.notes, BTreeSet::from([note.id]));
        assert_eq!(row.tasks, BTreeSet::from([task.id]));
        assert_eq!(row.properties, 1);
        assert!(scan(data, &ws, "other").is_err());
        let path = ws.root.join(&new.path);
        std::fs::write(&path, "budget: 1200").unwrap();
        assert!(scan(data, &ws, "inbox").unwrap().changes.is_empty());
        std::fs::remove_file(path).unwrap();
        let missing = scan(data, &ws, "inbox").unwrap();
        assert!(missing.changes.is_empty());
        assert!(missing.skipped > 0);
    }
    #[test]
    fn ignores_code_fences_spoofed_urls_and_unversioned_links() {
        let mut edges = Edges::new();
        let url = format!(
            "inkstone-source:v1/{}/{}/1-1",
            uuid::Uuid::new_v4(),
            files::hash("test")
        );
        assert!(source(&url).is_some());
        for bad in [
            format!("{url}/"),
            url.replace("1-1", "2-1"),
            url.replace("v1/", "v2/"),
        ] {
            assert!(source(&bad).is_none());
        }
        citations(
            &format!("~~~\n[example]({url})\n~~~\n[other](file.md)"),
            "test",
            &mut edges,
        );
        assert!(edges.is_empty());
    }
}

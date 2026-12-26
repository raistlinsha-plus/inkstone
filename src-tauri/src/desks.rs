//! Named, ordered references. The existing catalogue is copied as a unit by
//! portable backup. Titles, paths, messages and permissions never enter the group.
use crate::{library, maintenance, AppState};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};

const PREFIX: &str = "desk.groups.v1:";
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Clone, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
enum Kind {
    Document,
    Conversation,
}
#[derive(Clone, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Item {
    kind: Kind,
    id: String,
}
#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    id: String,
    name: String,
    items: Vec<Item>,
    active: Option<Item>,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Record {
    schema_version: u32,
    revision: u32,
    groups: Vec<Group>,
}
#[derive(Serialize)]
struct Entry {
    item: Item,
    title: String,
    path: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Groups {
    revision: u32,
    groups: Vec<Group>,
    entries: Vec<Entry>,
    read_only: bool,
    choices: Vec<Entry>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b))
}

fn validate(record: &Record) -> Result<(), String> {
    if record.schema_version != 1 || record.groups.len() > 100 {
        return Err("案头版本不支持或数量超过 100 组".into());
    }
    let mut seen = HashSet::new();
    for group in &record.groups {
        if !valid_id(&group.id)
            || !seen.insert(&group.id)
            || group.name.trim().is_empty()
            || group.name.chars().count() > 80
            || group.name.chars().any(char::is_control)
        {
            return Err("请检查案头名称和身份，名称限 80 字".into());
        }
        let mut items = HashSet::new();
        if !(1..=100).contains(&group.items.len())
            || group
                .items
                .iter()
                .any(|item| !valid_id(&item.id) || !items.insert(item))
            || group
                .active
                .as_ref()
                .is_some_and(|active| !group.items.contains(active))
        {
            return Err("案头需包含 1 至 100 项不同资料，当前项应属于该组".into());
        }
    }
    Ok(())
}

fn read(c: &Connection, project: &str) -> Result<(Record, bool), String> {
    let archived = c
        .query_row(
            "SELECT coalesce(json_extract(p.value,'$.archived'),0) FROM projects
         LEFT JOIN preferences p ON p.key='workspace.layout.v1:'||projects.id WHERE projects.id=?1",
            [project],
            |r| r.get::<_, bool>(0),
        )
        .map_err(|_| "请选择可用的受管空间")?;
    let raw: Option<String> = c
        .query_row(
            "SELECT value FROM preferences WHERE key=?1",
            [format!("{PREFIX}{project}")],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let record = match raw {
        None => Record {
            schema_version: 1,
            revision: 0,
            groups: vec![],
        },
        Some(text) => serde_json::from_str(&text).map_err(|_| "案头记录无法读取，未覆盖原记录")?,
    };
    validate(&record)?;
    Ok((record, archived))
}

fn chats(data: &Path, groups: &[Group]) -> Result<Option<Connection>, String> {
    let path = data.join("assistant.sqlite3");
    if !groups
        .iter()
        .flat_map(|g| &g.items)
        .any(|i| i.kind == Kind::Conversation)
        || !path.try_exists().map_err(err)?
    {
        return Ok(None);
    }
    maintenance::open_snapshot_db(&path).map(Some)
}

// Resolve by type, stable ID AND space every time. Missing objects are never
// replaced by a title/path match. A missing entry leaves the group intact.
fn resolve(
    c: &Connection,
    chat: Option<&Connection>,
    project: &str,
    item: &Item,
) -> Result<Option<Entry>, String> {
    match item.kind {
        Kind::Document => c
            .query_row(
                "SELECT title,path FROM documents WHERE id=?1 AND project=?2 AND status='ready'",
                params![item.id, project],
                |r| {
                    Ok(Entry {
                        item: item.clone(),
                        title: r.get(0)?,
                        path: Some(r.get(1)?),
                    })
                },
            )
            .optional()
            .map_err(err),
        Kind::Conversation => {
            let Some(chat) = chat else { return Ok(None) };
            chat.query_row(
                "SELECT title FROM conversations WHERE id=?1 AND workspace_id=?2 AND archived=0",
                params![item.id, format!("managed:{project}")],
                |r| {
                    Ok(Entry {
                        item: item.clone(),
                        title: r.get(0)?,
                        path: None,
                    })
                },
            )
            .optional()
            .map_err(err)
        }
    }
}

fn view(
    data: &Path,
    c: &Connection,
    project: &str,
    record: Record,
    read_only: bool,
) -> Result<Groups, String> {
    let chat = chats(data, &record.groups)?;
    let mut seen = HashSet::new();
    let mut entries = Vec::new();
    for item in record.groups.iter().flat_map(|g| &g.items) {
        if seen.insert(item) {
            if let Some(entry) = resolve(c, chat.as_ref(), project, item)? {
                entries.push(entry);
            }
        }
    }
    Ok(Groups {
        revision: record.revision,
        groups: record.groups,
        entries,
        read_only,
        choices: vec![],
    })
}

fn load(data: &Path, project: &str) -> Result<Groups, String> {
    let c = maintenance::open_snapshot_db(&library::base(data).join("catalog.sqlite3"))?;
    let (record, archived) = read(&c, project)?;
    view(data, &c, project, record, archived)
}

// Search only titles in the current managed space. Never load old branches,
// candidate responses, or the contents of a conversation draft for a picker.
fn choices(data: &Path, project: &str, query: &str) -> Result<Vec<Entry>, String> {
    if query.chars().count() > 200 {
        return Err("搜索最多 200 字".into());
    }
    let path = data.join("assistant.sqlite3");
    if !path.try_exists().map_err(err)? {
        return Ok(vec![]);
    }
    let chat = maintenance::open_snapshot_db(&path)?;
    let mut q = chat
        .prepare(
            "SELECT id,title FROM conversations WHERE workspace_id=?1 AND archived=0
         AND instr(lower(title),lower(?2))>0 ORDER BY updated_at DESC,id LIMIT 101",
        )
        .map_err(err)?;
    let rows = q
        .query_map(params![format!("managed:{project}"), query], |r| {
            Ok(Entry {
                item: Item {
                    kind: Kind::Conversation,
                    id: r.get(0)?,
                },
                title: r.get(1)?,
                path: None,
            })
        })
        .map_err(err)?;
    rows.map(|r| r.map_err(err)).collect()
}

fn update(data: &Path, project: &str, revision: u32, groups: Vec<Group>) -> Result<Groups, String> {
    let _permit = maintenance::mutation(data)?;
    let mut c = library::conn(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let (previous, archived) = read(&tx, project)?;
    if archived {
        return Err("归档空间的案头只读".into());
    }
    if previous.revision != revision {
        return Err("案头已在其他窗口修改。请重新载入后再试。".into());
    }
    let record = Record {
        schema_version: 1,
        revision: revision.checked_add(1).ok_or("案头版本超出范围")?,
        groups,
    };
    validate(&record)?;
    let text = serde_json::to_string(&record).map_err(err)?;
    let result = view(data, &tx, project, record, false)?;
    let available: HashSet<_> = result.entries.iter().map(|e| &e.item).collect();
    for group in &result.groups {
        let before = previous.groups.iter().find(|old| old.id == group.id);
        for item in &group.items {
            // Already broken links can be reordered or removed, never injected.
            if !available.contains(item) && !before.is_some_and(|old| old.items.contains(item)) {
                return Err("资料已失效或不属于此空间，请刷新后重选。".into());
            }
        }
    }
    tx.execute(
        "INSERT OR REPLACE INTO preferences(key,value) VALUES(?1,?2)",
        params![format!("{PREFIX}{project}"), text],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(result)
}

#[tauri::command]
pub async fn desk_groups(
    state: tauri::State<'_, AppState>,
    project_id: String,
    query: Option<String>,
) -> Result<Groups, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut view = load(&data, &project_id)?;
        if let Some(query) = query {
            view.choices = choices(&data, &project_id, query.trim())?;
        }
        Ok(view)
    })
    .await
    .map_err(err)?
}

#[tauri::command]
pub async fn desk_update(
    state: tauri::State<'_, AppState>,
    project_id: String,
    revision: u32,
    groups: Vec<Group>,
) -> Result<Groups, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || update(&data, &project_id, revision, groups))
        .await
        .map_err(err)?
}

// Isolated archive validation reads only the extracted databases, even when
// equivalent IDs also exist in the live library.
pub(crate) fn coverage(stage: &Path, c: &Connection) -> Result<(usize, usize, usize), String> {
    // A pre-experiment catalogue need not have a preferences table. Do not
    // migrate an archive in order to discover that it contains no desks.
    let has_preferences: bool = c
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='preferences')",
            [],
            |r| r.get(0),
        )
        .map_err(err)?;
    if !has_preferences {
        return Ok((0, 0, 0));
    }
    let mut q = c
        .prepare("SELECT key FROM preferences WHERE key GLOB 'desk.groups.v1:*'")
        .map_err(err)?;
    let mut counts = (0, 0, 0);
    for key in q.query_map([], |r| r.get::<_, String>(0)).map_err(err)? {
        let key = key.map_err(err)?;
        let project = key.strip_prefix(PREFIX).ok_or("案头空间身份无效")?;
        let (record, _) = read(c, project)?;
        let chat = chats(stage, &record.groups)?;
        counts.0 += record.groups.len();
        for item in record.groups.iter().flat_map(|g| &g.items) {
            counts.1 += 1;
            if resolve(c, chat.as_ref(), project, item)?.is_none() {
                counts.2 += 1;
            }
        }
    }
    Ok(counts)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn desk_update_matches_the_frontend_wire_sample() {
        use serde_json::json;
        let sample = json!([{
            "id":"g", "name":"Desk", "items":[{"kind":"document","id":"n"}], "active":null
        }]);
        let groups = serde_json::from_value(sample.clone()).unwrap();
        let receipt = Groups {
            revision: 3, groups, entries: vec![], read_only: false, choices: vec![],
        };
        assert_eq!(serde_json::to_value(receipt).unwrap(), json!({
            "groups":sample, "revision":3, "entries":[], "readOnly":false, "choices":[]
        }));
        assert!(serde_json::from_value::<Item>(json!({
            "kind":"document", "id":"n", "path":"untrusted.md"
        })).is_err());
    }

    fn new_group(id: &str) -> Group {
        let item = Item {
            kind: Kind::Document,
            id: id.into(),
        };
        Group {
            id: "group1".into(),
            name: "雨天".into(),
            items: vec![item.clone()],
            active: Some(item),
        }
    }
    #[test]
    fn groups_are_versioned_and_never_switch_to_another_document() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let note = library::create_document(data, "inbox", "行程.md", "会议").unwrap();
        let group = new_group(&note.id);
        let saved = update(data, "inbox", 0, vec![group.clone()]).unwrap();
        assert_eq!(saved.revision, 1);
        assert!(update(data, "inbox", 0, vec![]).is_err());
        let other = library::create_project(data, "other").unwrap();
        assert!(update(data, &other.id, 0, vec![group.clone()]).is_err());
        let c = library::conn(data).unwrap();
        c.execute(
            "UPDATE documents SET status='trashed' WHERE id=?1",
            [&note.id],
        )
        .unwrap();
        let next = library::create_document(data, "inbox", "行程.md", "其他").unwrap();
        assert_ne!(next.id, note.id);
        let state = load(data, "inbox").unwrap();
        assert!(state.entries.is_empty());
        assert_eq!(coverage(data, &c).unwrap(), (1, 1, 1));
        assert!(update(data, "inbox", 1, vec![new_group(&next.id), group]).is_err());
        update(data, "inbox", 1, vec![]).unwrap();
        assert!(library::get(data, &next.id).is_ok());
    }
    #[test]
    fn backups_check_the_copied_group_and_the_copied_chat() {
        let data = tempfile::tempdir().unwrap();
        let out = tempfile::tempdir().unwrap();
        let note = library::create_document(data.path(), "inbox", "文档.md", "内容").unwrap();
        let chat = crate::assistant::create(
            data.path(),
            "managed:inbox",
            None,
            "本空间".into(),
            Some("讨论".into()),
        )
        .unwrap();
        let mut group = new_group(&note.id);
        group.items.push(Item {
            kind: Kind::Conversation,
            id: chat.id,
        });
        update(data.path(), "inbox", 0, vec![group]).unwrap();
        let package = out.path().join("new.zip");
        maintenance::create_backup(data.path(), &package).unwrap();
        let target = out.path().join("preview");
        maintenance::restore_backup(&package, &target, data.path()).unwrap();
        let c =
            maintenance::open_snapshot_db(&library::base(&target).join("catalog.sqlite3")).unwrap();
        assert_eq!(coverage(&target, &c).unwrap(), (1, 2, 0));
        assert_eq!(load(&target, "inbox").unwrap().entries.len(), 2);
    }
}

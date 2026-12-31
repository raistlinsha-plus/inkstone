//! Personal tasks belong to the local user. Store one task per row in the
//! backed-up catalogue, separate from documents, spaces and rebuildable indexes.
//! The payload uses the existing task codec so planning edits remain identical.
use crate::{calendar, files, library, maintenance, AppState};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use std::path::Path;
use tauri::State;

#[derive(serde::Serialize)]
pub struct PersonalTask {
    pub(crate) id: String,
    pub(crate) content: String,
    pub(crate) hash: String,
}
fn err(e: rusqlite::Error) -> String {
    format!("个人任务存储暂不可用：{e}")
}
fn connection(data: &Path) -> Result<Connection, String> {
    let db = library::conn(data)?;
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS personal_tasks_v1 (
        id TEXT PRIMARY KEY NOT NULL, content TEXT NOT NULL
    )",
    )
    .map_err(err)?;
    Ok(db)
}
pub fn list(data: &Path) -> Result<Vec<PersonalTask>, String> {
    let _guard = maintenance::mutation(data)?;
    let db = connection(data)?;
    let mut query = db
        .prepare("SELECT id,content FROM personal_tasks_v1 ORDER BY rowid")
        .map_err(err)?;
    let rows = query
        .query_map([], |row| {
            let content: String = row.get(1)?;
            Ok(PersonalTask {
                id: row.get(0)?,
                hash: files::hash(&content),
                content,
            })
        })
        .map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    pub(crate) id: String,
    pub(crate) expected_hash: String,
    pub(crate) content: String,
}

fn save_one(
    tx: &rusqlite::Transaction<'_>,
    id: &str,
    expected: &str,
    content: &str,
) -> Result<String, String> {
    if uuid::Uuid::parse_str(id).is_err() || content.len() > 64 * 1024 {
        return Err("任务标识或长度不符合要求".into());
    }
    if !content.is_empty() {
        let parsed = calendar::tasks::rows(content);
        if parsed.len() != 1 || parsed[0].id() != id || parsed[0].title().trim().is_empty() {
            return Err("个人任务内容不完整，未保存".into());
        }
    }
    let old: Option<String> = tx
        .query_row(
            "SELECT content FROM personal_tasks_v1 WHERE id=?1",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    let hash = if content.is_empty() {
        String::new()
    } else {
        files::hash(content)
    };
    if old.as_deref() == Some(content) {
        return Ok(hash);
    }
    if old.as_deref().map(files::hash).unwrap_or_default() != expected
        || (content.is_empty() && old.is_none())
    {
        return Err("个人任务已更改或移除，请刷新后重试".into());
    }
    if content.is_empty() {
        tx.execute("DELETE FROM personal_tasks_v1 WHERE id=?1", [id])
            .map_err(err)?;
    } else {
        tx.execute("INSERT INTO personal_tasks_v1(id,content) VALUES(?1,?2) ON CONFLICT(id) DO UPDATE SET content=excluded.content",params![id,content]).map_err(err)?;
    }
    Ok(hash)
}
pub(crate) fn batch(data: &Path, changes: &[Change]) -> Result<Vec<String>, String> {
    if changes.is_empty() || changes.len() > 52 {
        return Err("一次最多可安排 52 项任务".into());
    }
    let _guard = maintenance::mutation(data)?;
    let mut db = connection(data)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    let mut seen = std::collections::HashSet::new();
    let mut hashes = Vec::new();
    for row in changes {
        if !seen.insert(&row.id) {
            return Err("同一任务重复修改".into());
        }
        hashes.push(save_one(&tx, &row.id, &row.expected_hash, &row.content)?);
    }
    tx.commit().map_err(err)?;
    Ok(hashes)
}
fn save(data: &Path, id: &str, expected: &str, content: &str) -> Result<String, String> {
    batch(
        data,
        &[Change {
            id: id.into(),
            expected_hash: expected.into(),
            content: content.into(),
        }],
    )
    .map(|mut h| h.remove(0))
}
#[tauri::command]
pub async fn personal_task_batch(
    state: State<'_, AppState>,
    changes: Vec<Change>,
) -> Result<Vec<String>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || batch(&data, &changes))
        .await
        .map_err(|_| "任务保存中断".to_string())?
}
#[tauri::command]
pub async fn personal_task_list(
    state: State<'_, AppState>,
    reminders: Option<bool>,
) -> Result<Vec<PersonalTask>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut items = list(&data)?;
        if reminders == Some(true) {
            items.retain(|item| item.content.contains("<!--inkstone-reminder:"));
        }
        Ok(items)
    })
    .await
    .map_err(|_| "任务读取中断".to_string())?
}
#[tauri::command]
pub async fn personal_task_save(
    state: State<'_, AppState>,
    id: String,
    expected_hash: String,
    content: String,
) -> Result<String, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || save(&data, &id, &expected_hash, &content))
        .await
        .map_err(|_| "个人任务保存中断".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recurrence_conflict_rolls_back_entire_series() {
        let temp = tempfile::tempdir().unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        let line = format!("- [ ] Test <!--inkstone-task:v1 {{\"id\":\"{id}\"}}-->");
        let changes = [
            Change {
                id,
                content: line,
                expected_hash: String::new(),
            },
            Change {
                id: uuid::Uuid::new_v4().to_string(),
                expected_hash: "stale".into(),
                content: String::new(),
            },
        ];
        assert!(batch(temp.path(), &changes).is_err());
        assert!(list(temp.path()).unwrap().is_empty());
    }
    #[test]
    fn standalone_tasks_survive_backup_without_any_document() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path().join("data");
        let id = uuid::Uuid::new_v4().to_string();
        let line = format!("- [ ] 预约理发 <!--inkstone-task:v1 {{\"id\":\"{id}\"}}-->");
        let h = save(&data, &id, "", &line).unwrap();
        assert_eq!(save(&data, &id, "", &line).unwrap(), h);
        assert!(save(&data, &id, &h, &format!("{line}\n{line}")).is_err());
        let changed = format!("{line}\n\n<!--inkstone-plan:v1 {id} 2026-12-28 2027-01-04-->\n");
        let h2 = save(&data, &id, &h, &changed).unwrap();
        assert!(save(&data, &id, &h, "").is_err());
        assert!(library::list(&data).unwrap().documents.is_empty());
        let zip = tmp.path().join("all.zip");
        maintenance::create_backup(&data, &zip).unwrap();
        let restored = tmp.path().join("restored");
        maintenance::restore_backup(&zip, &restored, &data).unwrap();
        assert_eq!(list(&restored).unwrap()[0].content, changed);
        assert_eq!(save(&data, &id, &h2, "").unwrap(), "");
        assert!(list(&data).unwrap().is_empty());
        assert_eq!(save(&data, &id, "", &changed).unwrap(), h2);
    }
}

mod tree;
#[tauri::command]
pub async fn task_tree_read(state: State<'_, AppState>) -> Result<tree::Tree, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || tree::read(&data))
        .await
        .map_err(|_| "任务结构读取中断".to_string())?
}
#[tauri::command]
pub async fn task_tree_commit(
    state: State<'_, AppState>,
    tree: tree::Tree,
    changes: Vec<Change>,
) -> Result<Vec<String>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || tree::commit(&data, tree, changes))
        .await
        .map_err(|_| "任务结构保存中断".to_string())?
}

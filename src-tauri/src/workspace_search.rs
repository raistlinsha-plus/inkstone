//! Local quick search reads the selected space without changing the active workspace.
use crate::{assistant, db, library, models::Workspace, AppState};
use serde::Serialize;
use std::path::Path;
use tauri::State;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryHit {
    id: String,
    title: String,
    general: bool,
    scope_label: String,
    updated_at: String,
    turn: Option<String>,
    candidate: Option<String>,
    excerpt: Option<String>,
}

fn target(state: &AppState, project_id: Option<&str>) -> Result<Workspace, String> {
    if let Some(id) = project_id {
        let view = library::list(&state.data_dir)?;
        if !view.projects.iter().any(|p| p.id == id && !p.archived) {
            return Err("文档空间不可用".into());
        }
        let root = library::project_root(&state.data_dir, id)?;
        return Ok(Workspace {
            db: crate::workspace_index_path(&state.data_dir, &root),
            root,
        });
    }
    crate::workspace(state)
}

fn check_query(query: &str) -> Result<&str, String> {
    let text = query.trim();
    if text.chars().count() > 200 {
        return Err("搜索最多 200 字".into());
    }
    Ok(text)
}

#[tauri::command]
pub async fn quick_search_passages(
    state: State<'_, AppState>,
    project_id: Option<String>,
    query: String,
) -> Result<Vec<crate::models::SearchResult>, String> {
    let query = check_query(&query)?.to_owned();
    if query.is_empty() {
        return Ok(vec![]);
    }
    let ws = target(&state, project_id.as_deref())?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || passages(&data, &ws, &query))
        .await
        .map_err(|e| e.to_string())?
}

fn passages(
    data: &Path,
    ws: &Workspace,
    query: &str,
) -> Result<Vec<crate::models::SearchResult>, String> {
    let conn = db::inspect(&ws.db)?;
    let ranked = db::lexical_scored(&conn, query, None)?;
    let mut hits = db::merge_candidates(&conn, ws, &ranked, &[])?;
    hits.retain(|hit| crate::chunk_manager::active_hit(&conn, hit));
    if let Some(live) = crate::managed_sources(data, ws)? {
        hits.retain_mut(|h| {
            let Some((id, title)) = live.get(&h.path) else {
                return false;
            };
            h.title = Some(title.clone());
            h.document_id = Some(id.clone());
            true
        });
    }
    hits.truncate(16);
    Ok(hits)
}

#[tauri::command]
pub async fn quick_search_history(
    state: State<'_, AppState>,
    project_id: Option<String>,
    query: String,
) -> Result<Vec<HistoryHit>, String> {
    let query = check_query(&query)?.to_owned();
    let ws = target(&state, project_id.as_deref())?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || history(&data, &ws, &query))
        .await
        .map_err(|e| e.to_string())?
}

fn history(data: &Path, ws: &Workspace, query: &str) -> Result<Vec<HistoryHit>, String> {
    let local_owner = assistant::workspace_id(data, ws);
    let mut hits = vec![];
    for (owner, general) in [(assistant::GENERAL_OWNER, true), (&local_owner, false)] {
        for row in assistant::list_page(data, owner, false, query, 0)? {
            hits.push(HistoryHit {
                id: row.id,
                title: row.title,
                scope_label: row.scope_label,
                general,
                updated_at: row.updated_at,
                turn: None,
                candidate: None,
                excerpt: None,
            });
        }
    }
    // For Resume, inspect only the active leaf of visible conversations.
    // Never use a previous branch or a raw provider response as a fallback.
    if query.trim().is_empty() {
        hits.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
        hits.truncate(32);
        let _guard = crate::maintenance::mutation(data)?;
        let db = assistant::open(data)?;
        let mut stmt = db
            .prepare(
                "SELECT t.id,a.id,substr(json_extract(a.response,'$.text'),1,96)
          FROM conversations c JOIN turns t ON c.active_leaf_id=t.id AND t.conversation_id=c.id
          JOIN candidates a ON a.id=t.selected_candidate_id AND a.turn_id=t.id
          WHERE c.id=?1 AND c.workspace_id=?2 AND c.archived=0 AND json_valid(a.response)",
            )
            .map_err(|e| e.to_string())?;
        for hit in hits.iter_mut().take(5) {
            let owner = if hit.general {
                assistant::GENERAL_OWNER
            } else {
                &local_owner
            };
            if let Ok((turn, candidate, text)) = stmt.query_row([hit.id.as_str(), owner], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                ))
            }) {
                if !text.trim().is_empty() {
                    hit.turn = Some(turn);
                    hit.candidate = Some(candidate);
                    hit.excerpt = Some(text);
                }
            }
        }
    }
    // Limit matching to the selected answer, never tool receipts, hidden branches or stored context.
    if !query.trim().is_empty() {
        let _guard = crate::maintenance::mutation(data)?;
        let db = assistant::open(data)?;
        let mut stmt=db.prepare("WITH answers AS (
          SELECT c.id,c.title,c.scope_label,c.workspace_id,c.updated_at,t.id AS turn,a.id AS candidate,
          CASE WHEN json_valid(a.response) THEN json_extract(a.response,'$.text') END AS body
          FROM conversations c JOIN turns t ON t.conversation_id=c.id
          JOIN candidates a ON a.turn_id=t.id AND a.id=t.selected_candidate_id
          WHERE c.archived=0 AND c.workspace_id IN (?1,?2))
          SELECT id,title,scope_label,workspace_id,updated_at,turn,candidate,
          substr(body,max(1,instr(lower(body),lower(?3))-24),95)
          FROM answers WHERE instr(lower(body),lower(?3))>0
          ORDER BY updated_at DESC LIMIT 24").map_err(|e|e.to_string())?;
        let rows = stmt
            .query_map(
                rusqlite::params![local_owner, assistant::GENERAL_OWNER, query.trim()],
                |r| {
                    Ok(HistoryHit {
                        id: r.get(0)?,
                        title: r.get(1)?,
                        scope_label: r.get(2)?,
                        general: r.get::<_, String>(3)? == assistant::GENERAL_OWNER,
                        updated_at: r.get(4)?,
                        turn: r.get(5)?,
                        candidate: r.get(6)?,
                        excerpt: r.get(7)?,
                    })
                },
            )
            .map_err(|e| e.to_string())?;
        for row in rows {
            hits.push(row.map_err(|e| e.to_string())?);
        }
    }
    hits.sort_by(|a, b| b.updated_at.cmp(&a.updated_at));
    hits.truncate(32);
    Ok(hits)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn selected_space_only_and_edits_invalidate_old_passages() {
        let data = tempfile::tempdir().unwrap();
        let root = tempfile::tempdir().unwrap();
        let ws = Workspace {
            root: root.path().canonicalize().unwrap(),
            db: data.path().join("space.sqlite"),
        };
        let file = root.path().join("Notes.md");
        let original = "# 项目\n核对春季预算。";
        std::fs::write(&file, original).unwrap();
        let chunks = db::local_chunks(original, "Notes.md", 1000);
        let mut conn = db::open(&ws.db).unwrap();
        db::index_text(
            &mut conn,
            "Notes.md",
            &crate::files::hash(original),
            &chunks,
        )
        .unwrap();
        drop(conn);
        let result = passages(data.path(), &ws, "预算").unwrap();
        assert!(!result.is_empty());
        assert!(result
            .iter()
            .all(|s| s.path == "Notes.md" && s.text.contains("预算")));
        std::fs::write(file, "今年重新安排").unwrap();
        assert!(passages(data.path(), &ws, "预算").unwrap().is_empty());
        let owner = assistant::workspace_id(data.path(), &ws);
        for (owner, title) in [
            (owner.as_str(), "计划审阅"),
            (assistant::GENERAL_OWNER, "计划摘要"),
            ("unrelated", "计划私人"),
        ] {
            assistant::create(data.path(), owner, None, "".into(), Some(title.into())).unwrap();
        }
        let chats = history(data.path(), &ws, "计划").unwrap();
        assert_eq!(chats.len(), 2);
        assert!(chats.iter().any(|c| c.title == "计划审阅" && !c.general));
        assert!(chats.iter().any(|c| c.title == "计划摘要" && c.general));
        assert!(check_query(&"字".repeat(201)).is_err());
    }
}

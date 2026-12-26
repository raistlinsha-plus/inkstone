//! Local quick search reads the selected space without changing the active workspace.
use crate::{assistant, db, library, models::Workspace, AppState};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
};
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

// Passage previews can run alongside a regular search. A superseded request
// may finish after its replacement, so deregister only our own token.
static QUICK: LazyLock<Mutex<HashMap<String, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

struct QuickGuard {
    id: String,
    token: Arc<AtomicBool>,
}

impl QuickGuard {
    fn start(id: Option<String>) -> Result<Self, String> {
        let id = id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let token = Arc::new(AtomicBool::new(false));
        let mut active = QUICK.lock().map_err(|_| "快捷检索状态不可用")?;
        if let Some(old) = active.insert(id.clone(), token.clone()) {
            old.store(true, Ordering::Release);
        }
        Ok(Self { id, token })
    }
}

impl Drop for QuickGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = QUICK.lock() {
            if active.get(&self.id).is_some_and(|t| Arc::ptr_eq(t, &self.token)) {
                active.remove(&self.id);
            }
        }
    }
}

pub(crate) fn cancel_quick(id: &str) -> bool {
    QUICK.lock().ok().and_then(|active| active.get(id).cloned()).is_some_and(|token| {
        token.store(true, Ordering::Release);
        true
    })
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum PassageReply {
    Legacy(Vec<crate::models::SearchResult>),
    Detailed {
        results: Vec<crate::models::SearchResult>,
        warning: Option<&'static str>,
    },
}

impl PassageReply {
    fn new(results: Vec<crate::models::SearchResult>, limited: bool, with_budget: Option<bool>) -> Self {
        if with_budget == Some(true) {
            Self::Detailed {
                results,
                warning: limited.then_some(db::candidates::LIMIT_WARNING),
            }
        } else {
            Self::Legacy(results)
        }
    }
}

#[tauri::command]
pub async fn quick_search_passages(
    state: State<'_, AppState>,
    project_id: Option<String>,
    query: String,
    with_budget: Option<bool>,
    request_id: Option<String>,
) -> Result<PassageReply, String> {
    let query = check_query(&query)?.to_owned();
    if query.is_empty() {
        return Ok(PassageReply::new(vec![], false, with_budget));
    }
    let guard = QuickGuard::start(request_id)?;
    let token = guard.token.clone();
    let ws = target(&state, project_id.as_deref())?;
    let data = state.data_dir.clone();
    let batch = tauri::async_runtime::spawn_blocking(move || passage_batch(&data, &ws, &query, &token))
        .await
        .map_err(|e| e.to_string())??;
    if guard.token.load(Ordering::Acquire) {
        return Err("操作已取消".into());
    }
    Ok(PassageReply::new(batch.results, batch.limited, with_budget))
}

fn passage_batch(
    data: &Path,
    ws: &Workspace,
    query: &str,
    cancel: &AtomicBool,
) -> Result<db::candidates::Batch, String> {
    let catalogue = crate::managed_sources(data, ws)?;
    db::candidates::Query {
        text: query,
        scope: None,
        recall: 16,
        vector: None,
        catalogue: catalogue.as_ref(),
        cancel,
    }.collect(ws)
}

#[cfg(test)]
fn passages(
    data: &Path,
    ws: &Workspace,
    query: &str,
) -> Result<Vec<crate::models::SearchResult>, String> {
    Ok(passage_batch(data, ws, query, &AtomicBool::new(false))?.results)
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerPreview {
    question: String,
    text: String,
    historical: bool,
    draft_conflict: bool,
}

// Preview the exact selected answer in its own space. No conversation load,
// draft restore, candidate switch or active workspace change is needed.
#[tauri::command]
pub async fn quick_search_answer(
    state: State<'_, AppState>,
    project_id: Option<String>,
    general: bool,
    conversation: String,
    turn: String,
    candidate: String,
) -> Result<AnswerPreview, String> {
    let ws = target(&state, project_id.as_deref())?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let owner = if general {
            assistant::GENERAL_OWNER.to_owned()
        } else {
            assistant::workspace_id(&data, &ws)
        };
        let _guard = crate::maintenance::mutation(&data)?;
        let db = assistant::open(&data)?;
        answer_preview(&db, &owner, &conversation, &turn, &candidate)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn answer_preview(
    db: &rusqlite::Connection,
    owner: &str,
    conversation: &str,
    turn: &str,
    candidate: &str,
) -> Result<AnswerPreview, String> {
    let (question, text, historical, leaf, has_text, context) = db.query_row(
        "WITH RECURSIVE lineage(id) AS (
            SELECT active_leaf_id FROM conversations WHERE id=?1 AND workspace_id=?2 AND archived=0
            UNION
            SELECT t.parent_turn_id FROM turns t JOIN lineage l ON l.id=t.id WHERE t.conversation_id=?1
         )
         SELECT t.question, json_extract(a.response,'$.text'),
                NOT EXISTS(SELECT 1 FROM lineage WHERE id=t.id),
                c.active_leaf_id, length(trim(c.draft))>0, c.draft_context
         FROM conversations c JOIN turns t ON t.conversation_id=c.id
         JOIN candidates a ON a.id=t.selected_candidate_id AND a.turn_id=t.id
         WHERE c.id=?1 AND c.workspace_id=?2 AND c.archived=0
           AND t.id=?3 AND a.id=?4 AND json_valid(a.response)",
        rusqlite::params![conversation, owner, turn, candidate],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get::<_, Option<String>>(3)?,
                r.get::<_, bool>(4)?, r.get::<_, String>(5)?)),
    ).map_err(|_| "历史回答已变化，请重新搜索。".to_owned())?;
    // An edited question has its own parent (possibly the root). Ordinary
    // drafts belong to the live leaf. Do not expose draft contents in search.
    let context: assistant::DraftContext = serde_json::from_str(&context)
        .map_err(|_| "无法核对会话草稿，请先打开原会话。".to_owned())?;
    let draft_conflict = match &context.branch {
        Some(branch) => branch.parent_turn_id.as_deref() != Some(turn),
        None => {
            (has_text || context != assistant::DraftContext::default())
                && leaf.as_deref() != Some(turn)
        }
    };
    Ok(AnswerPreview {
        question,
        text,
        historical,
        draft_conflict,
    })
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
    // Search selected answers on every branch. Opening a hit first previews it read-only.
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
    fn preview_preserves_active_parent_and_export_and_checks_ownership() {
        let data = tempfile::tempdir().unwrap();
        let owner = assistant::GENERAL_OWNER;
        let c = assistant::create(data.path(), owner, None, "".into(), None).unwrap();
        let db = assistant::open(data.path()).unwrap();
        for (turn, parent) in [
            ("first", None),
            ("current", Some("first")),
            ("other", Some("first")),
        ] {
            db.execute(
                "INSERT INTO turns(id,conversation_id,parent_turn_id,question,created_at,selected_candidate_id)
                 VALUES(?1,?2,?3,?1,'now',?1)",
                rusqlite::params![turn, c.id, parent],
            ).unwrap();
            db.execute(
                "INSERT INTO candidates(id,turn_id,request_id,status,created_at,response,process_id)
                 VALUES(?1,?1,?1,'complete','now',json_object('text',?1),'test')",
                [turn],
            ).unwrap();
        }
        db.execute(
            "UPDATE conversations SET active_leaf_id='current' WHERE id=?",
            [&c.id],
        )
        .unwrap();
        let before = assistant::export(data.path(), owner, &c.id).unwrap();
        let old = answer_preview(&db, owner, &c.id, "other", "other").unwrap();
        assert!(old.historical);
        assert!(!old.draft_conflict);
        assert_eq!(old.text, "other");
        assert!(
            !answer_preview(&db, owner, &c.id, "first", "first")
                .unwrap()
                .historical
        );
        assert!(answer_preview(&db, owner, &c.id, "other", "current").is_err());
        assert!(answer_preview(&db, "wrong", &c.id, "other", "other").is_err());
        let chat = assistant::get(data.path(), owner, &c.id).unwrap();
        assert_eq!(chat.active_leaf_id.as_deref(), Some("current"));
        assert_eq!(chat.revision, c.revision);
        assert_eq!(
            assistant::export(data.path(), owner, &c.id)
                .unwrap()
                .markdown,
            before.markdown
        );
        for (context, blocked_here, blocked_other) in [
            (serde_json::json!({}), false, true),
            (
                serde_json::json!({"branch":{"parentTurnId":"first"}}),
                true,
                true,
            ),
            (
                serde_json::json!({"branch":{"parentTurnId":null}}),
                true,
                true,
            ),
            (
                serde_json::json!({"branch":{"parentTurnId":"other"}}),
                true,
                false,
            ),
        ] {
            db.execute(
                "UPDATE conversations SET draft='unsent',draft_context=?1 WHERE id=?2",
                rusqlite::params![context.to_string(), &c.id],
            )
            .unwrap();
            for (turn, blocked) in [("current", blocked_here), ("other", blocked_other)] {
                let preview = answer_preview(&db, owner, &c.id, turn, turn).unwrap();
                assert_eq!(preview.draft_conflict, blocked);
                assert!(!serde_json::to_string(&preview).unwrap().contains("unsent"));
            }
        }
    }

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

#[cfg(test)]
mod refill_tests;

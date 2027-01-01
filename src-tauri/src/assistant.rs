//! Local knowledge conversations. Historical model text is never retrieval evidence.
use crate::{
    assistant_sources::{ExternalSource, Selection, WebAccess},
    files, library, maintenance,
    models::{ChatResponse, Workspace},
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::Path,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub(crate) const SCHEMA: i64 = 5;
pub const GENERAL_OWNER: &str = "general";
#[path = "assistant_web_policy.rs"]
pub(crate) mod web_policy;
#[path = "assistant_attachments.rs"]
pub mod attachments;
#[path = "assistant_brief.rs"]
pub(crate) mod brief;
#[path = "assistant_memory.rs"]
pub mod memory;
#[path = "assistant_cards.rs"]
pub mod cards;
#[path = "office_jobs.rs"]
pub mod office;
#[path = "assistant_tasks.rs"]
pub mod tasks;
const MAX_TURNS: i64 = 200;
const MAX_CANDIDATES: i64 = 12;

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    pub id: String,
    pub request_id: String,
    pub requested_mode: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_reference: Option<String>,
    pub status: String,
    pub created_at: String,
    pub error: Option<String>,
    pub response: Option<Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_receipt: Option<crate::request_receipt::Receipt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transport: Option<crate::chat_transport::Diagnostic>,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Turn {
    pub id: String,
    pub parent_turn_id: Option<String>,
    pub question: String,
    pub created_at: String,
    pub selected_candidate_id: Option<String>,
    pub candidates: Vec<Candidate>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sources: Option<Selection>,
    #[serde(default)]
    pub web_access: WebAccess,
}
#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftContext {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sources: Option<Selection>,
    pub web_access: WebAccess,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<DraftBranch>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DraftBranch {
    pub parent_turn_id: Option<String>,
}

impl DraftContext {
    fn is_empty(&self) -> bool {
        self == &Self::default()
    }

    fn validate(&self, c: &Connection, workspace: &str, conversation: &str) -> Result<(), String> {
        if let Some(sources) = &self.sources {
            if workspace != GENERAL_OWNER {
                return Err("附加资料只适用于通用问答".into());
            }
            sources.validate()?;
        }
        if let Some(parent) = self
            .branch
            .as_ref()
            .and_then(|branch| branch.parent_turn_id.as_deref())
        {
            owned_turn(c, conversation, parent)?;
        }
        Ok(())
    }
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub scope: Option<String>,
    pub scope_label: String,
    pub archived: bool,
    pub draft: String,
    #[serde(default, skip_serializing_if = "DraftContext::is_empty")]
    pub draft_context: DraftContext,
    pub revision: i64,
    pub created_at: String,
    pub updated_at: String,
    pub active_leaf_id: Option<String>,
    pub turns: Vec<Turn>,
}
#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub title: String,
    pub scope: Option<String>,
    pub scope_label: String,
    pub archived: bool,
    pub revision: i64,
    pub created_at: String,
    pub updated_at: String,
    pub active_leaf_id: Option<String>,
    pub turn_count: i64,
    #[serde(default)]
    pub pinned: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Export {
    pub markdown: String,
    pub all_markdown: String,
    pub json: String,
}
#[derive(Clone, Debug)]
pub struct Started {
    pub vision_consent: Option<crate::assistant_images::VisionConsent>,
    pub conversation_id: String,
    pub turn_id: String,
    pub candidate_id: String,
    pub followup_sources: Option<Vec<grounding::PriorSource>>,
    pub grounded_question: String,
    pub prompt_question: String,
    pub scope: Option<String>,
    pub sources: Option<Selection>,
    pub web_access: WebAccess,
    pub previous_answer: Option<String>,
    pub exchanges: Vec<(String, String)>,
    pub history_turn_numbers: Vec<usize>,
    pub history_seen: usize,
    pub drafting_requests: Vec<String>,
    pub previous_questions: Vec<String>,
    pub previous_local_sources: Vec<ExternalSource>,
}
fn err(e: impl std::fmt::Display) -> String {
    format!("会话存储：{e}")
}
fn now() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms)
        .unwrap()
        .to_rfc3339()
}
fn process_id() -> &'static str {
    static ID: OnceLock<String> = OnceLock::new();
    ID.get_or_init(|| Uuid::new_v4().to_string())
}
pub(crate) fn open(data: &Path) -> Result<Connection, String> {
    fs::create_dir_all(data).map_err(err)?;
    let path = data.join("assistant.sqlite3");
    if path.exists() {
        if fs::symlink_metadata(&path)
            .map_err(err)?
            .file_type()
            .is_symlink()
        {
            return Err("会话数据库不能是符号链接".into());
        }
    } else {
        let mut options = fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&path) {
            Ok(_) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
            Err(e) => return Err(err(e)),
        }
    }
    let mut c = Connection::open(path).map_err(err)?;
    c.busy_timeout(Duration::from_millis(1500)).map_err(err)?;
    let version: i64 = c
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(err)?;
    if version > SCHEMA {
        return Err("会话库版本较新，请使用对应版本应用".into());
    }
    c.execute_batch("PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS space_answer_rules(owner TEXT PRIMARY KEY,revision INTEGER NOT NULL,current_rules TEXT NOT NULL,previous_rules TEXT);
      CREATE TABLE IF NOT EXISTS conversations(id TEXT PRIMARY KEY,workspace_id TEXT NOT NULL,title TEXT NOT NULL,scope TEXT,scope_label TEXT NOT NULL,archived INTEGER NOT NULL DEFAULT 0,draft TEXT NOT NULL DEFAULT '',revision INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,active_leaf_id TEXT);
      CREATE TABLE IF NOT EXISTS conversation_pins(conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS turns(id TEXT PRIMARY KEY,conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,parent_turn_id TEXT,question TEXT NOT NULL,created_at TEXT NOT NULL,selected_candidate_id TEXT);
      CREATE TABLE IF NOT EXISTS turn_reading_policy(turn_id TEXT PRIMARY KEY REFERENCES turns(id) ON DELETE CASCADE, policy TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS candidates(id TEXT PRIMARY KEY,turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,request_id TEXT NOT NULL UNIQUE,status TEXT NOT NULL,created_at TEXT NOT NULL,error TEXT,response TEXT,process_id TEXT NOT NULL,requested_mode TEXT NOT NULL DEFAULT 'hybrid');
      CREATE TABLE IF NOT EXISTS candidate_transport(candidate_id TEXT PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,diagnostic TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS candidate_models(candidate_id TEXT PRIMARY KEY REFERENCES candidates(id) ON DELETE CASCADE,model_reference TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS assistant_workspace ON conversations(workspace_id,updated_at);
      CREATE INDEX IF NOT EXISTS assistant_turns ON turns(conversation_id);").map_err(err)?;
    c.execute_batch(cards::SCHEMA).map_err(err)?;
    let has_mode: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('candidates') WHERE name='requested_mode')", [], |r|r.get(0)).map_err(err)?;
    if !has_mode {
        c.execute(
            "ALTER TABLE candidates ADD COLUMN requested_mode TEXT NOT NULL DEFAULT 'hybrid'",
            [],
        )
        .map_err(err)?;
    }
    if version < 2 {
        memory::migrate(&mut c)?;
    }
    if version < 3 {
        attachments::migrate(&mut c)?;
    }
    if version < 4 {
        let tx = c
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(err)?;
        let current: i64 = tx
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .map_err(err)?;
        if current < 4 {
            tx.execute_batch(
                "ALTER TABLE conversations ADD COLUMN draft_context TEXT NOT NULL DEFAULT '{}';
                 ALTER TABLE turns ADD COLUMN web_access TEXT NOT NULL DEFAULT 'auto'
                 CHECK (web_access IN ('auto','local-only'));",
            )
            .map_err(err)?;
            tx.pragma_update(None, "user_version", 4)
                .map_err(err)?;
        }
        tx.commit().map_err(err)?;
    }
    if version < 5 {
        let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(err)?;
        let current: i64 = tx.pragma_query_value(None, "user_version", |r| r.get(0)).map_err(err)?;
        if current < 5 {
            let has_receipt:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('candidates') WHERE name='context_receipt')",[],|r|r.get(0)).map_err(err)?;
            if !has_receipt { tx.execute_batch("ALTER TABLE candidates ADD COLUMN context_receipt TEXT").map_err(err)?; }
            tx.execute_batch(tasks::CREATE_LINKS).map_err(err)?;
            tx.pragma_update(None, "user_version", SCHEMA).map_err(err)?;
        }
        tx.commit().map_err(err)?;
    }
    c.execute("UPDATE candidates SET status='failed',error='上次生成未完成，请重新生成。' WHERE status='generating' AND process_id<>?",[process_id()]).map_err(err)?;
    Ok(c)
}
pub fn workspace_id(data: &Path, ws: &Workspace) -> String {
    library::project_at_root(data, &ws.root)
        .map(|id| format!("managed:{id}"))
        .unwrap_or_else(|| {
            format!(
                "external:{}",
                files::hash(
                    ws.root
                        .canonicalize()
                        .unwrap_or_else(|_| ws.root.clone())
                        .to_string_lossy()
                        .as_bytes()
                )
            )
        })
}
fn authorize(c: &Connection, workspace: &str, id: &str) -> Result<(), String> {
    let owner: Option<String> = c
        .query_row(
            "SELECT workspace_id FROM conversations WHERE id=?",
            [id],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if owner.as_deref() != Some(workspace) {
        return Err("会话不存在、已删除或不属于当前资料空间".into());
    }
    Ok(())
}
fn revision(c: &Connection, workspace: &str, id: &str, expected: i64) -> Result<(), String> {
    authorize(c, workspace, id)?;
    let actual: i64 = c
        .query_row("SELECT revision FROM conversations WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(err)?;
    if actual != expected {
        return Err("REVISION_CONFLICT:会话已变化，请刷新后重试。".into());
    }
    Ok(())
}
fn clean(value: &str, max: usize, label: &str) -> Result<String, String> {
    let value = value.trim();
    if value.is_empty() || value.chars().count() > max || value.contains('\0') {
        Err(format!("{label}为空或超过{max}字限制"))
    } else {
        Ok(value.into())
    }
}
fn read(c: &Connection, workspace: &str, id: &str) -> Result<Conversation, String> {
    read_versioned(c, workspace, id, SCHEMA)
}
fn read_versioned(
    c: &Connection,
    workspace: &str,
    id: &str,
    version: i64,
) -> Result<Conversation, String> {
    authorize(c, workspace, id)?;
    let draft_column = if version >= 4 {
        "draft_context"
    } else {
        "'{}'"
    };
    let (mut out, draft_context) = c.query_row(
        &format!("SELECT id,title,scope,scope_label,archived,draft,revision,created_at,updated_at,active_leaf_id,{draft_column} FROM conversations WHERE id=?"),
        [id],
        |r| Ok((Conversation {
            id: r.get(0)?, title: r.get(1)?, scope: r.get(2)?, scope_label: r.get(3)?,
            archived: r.get(4)?, draft: r.get(5)?, draft_context: DraftContext::default(),
            revision: r.get(6)?, created_at: r.get(7)?, updated_at: r.get(8)?,
            active_leaf_id: r.get(9)?, turns: vec![],
        }, r.get::<_, String>(10)?)),
    ).map_err(err)?;
    out.draft_context = serde_json::from_str(&draft_context).map_err(err)?;
    out.draft_context.validate(c, workspace, id)?;
    let web_column = if version >= 4 { "web_access" } else { "'auto'" };
    let mut statement = c
        .prepare(&format!(
            "SELECT id,parent_turn_id,question,created_at,selected_candidate_id,{web_column}
         FROM turns WHERE conversation_id=? ORDER BY rowid"
        ))
        .map_err(err)?;
    let turns = statement
        .query_map([id], |r| {
            Ok((
                Turn {
                    id: r.get(0)?,
                    parent_turn_id: r.get(1)?,
                    question: r.get(2)?,
                    created_at: r.get(3)?,
                    selected_candidate_id: r.get(4)?,
                    candidates: vec![],
                    sources: None,
                    web_access: WebAccess::default(),
                },
                r.get::<_, String>(5)?,
            ))
        })
        .map_err(err)?;
    let has_models: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='candidate_models')", [], |r| r.get(0)).map_err(err)?;
    let model_column = if has_models { "(SELECT model_reference FROM candidate_models WHERE candidate_id=candidates.id)" } else { "NULL" };
    let has_transport: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='candidate_transport')", [], |r| r.get(0)).map_err(err)?;
    let transport_column = if has_transport { "(SELECT diagnostic FROM candidate_transport WHERE candidate_id=candidates.id)" } else { "NULL" };
    for t in turns {
        let (mut t, web_access) = t.map_err(err)?;
        t.web_access = WebAccess::from_stored(&web_access)?;
        if workspace == GENERAL_OWNER {
            t.sources = attachments::selection(c, &t.id)?;
        }
        let receipt_column = if version >= 5 { "context_receipt" } else { "NULL" };
        let mut st=c.prepare(&format!("SELECT id,request_id,status,created_at,error,response,requested_mode,{receipt_column},{model_column},{transport_column} FROM candidates WHERE turn_id=? ORDER BY rowid")).map_err(err)?;
        let rows = st
            .query_map([&t.id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, Option<String>>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, Option<String>>(7)?,
                    r.get::<_, Option<String>>(8)?,
                    r.get::<_, Option<String>>(9)?,
                ))
            })
            .map_err(err)?;
        for row in rows {
            let (id, request_id, status, created_at, error, response, requested_mode, receipt, model_reference, transport) =
                row.map_err(err)?;
            t.candidates.push(Candidate {
                id,
                request_id,
                requested_mode,
                model_reference,
                transport: transport.map(|raw| serde_json::from_str(&raw).map_err(err)).transpose()?,
                context_receipt: receipt.map(|raw| serde_json::from_str(&raw).map_err(err)).transpose()?,
                status,
                created_at,
                error,
                response: response
                    .map(|x| serde_json::from_str(&x).map_err(err))
                    .transpose()?,
            });
        }
        out.turns.push(t);
    }
    Ok(out)
}
#[cfg(any(test, feature = "desktop-e2e"))]
pub fn list(
    data: &Path,
    workspace: &str,
    include_archived: bool,
    query: &str,
) -> Result<Vec<Summary>, String> {
    list_page(data, workspace, include_archived, query, 0)
}
pub fn set_pin(data: &Path, workspace: &str, id: &str, pinned: bool) -> Result<(), String> {
    let _permit = maintenance::mutation(data)?;
    let mut conn = open(data)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(err)?;
    let exists: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM conversations WHERE id=? AND workspace_id=?)",params![id,workspace],|r|r.get(0)).map_err(err)?;
    if !exists { return Err("会话已删除或归属已变化".into()); }
    tx.execute(if pinned {"INSERT OR IGNORE INTO conversation_pins(conversation_id) VALUES(?)"}else{"DELETE FROM conversation_pins WHERE conversation_id=?"},[id]).map_err(err)?;
    tx.commit().map_err(err)
}
pub fn list_page(
    data: &Path,
    workspace: &str,
    include_archived: bool,
    query: &str,
    offset: u32,
) -> Result<Vec<Summary>, String> {
    let _permit = maintenance::mutation(data)?;
    let c = open(data)?;
    if query.chars().count() > 200 {
        return Err("会话搜索最多200字".into());
    }
    let mut st=c.prepare("SELECT c.id,c.title,c.scope,c.scope_label,c.archived,c.revision,c.created_at,c.updated_at,c.active_leaf_id,(SELECT COUNT(*) FROM turns t WHERE t.conversation_id=c.id), p.conversation_id IS NOT NULL AS pinned
     FROM conversations c LEFT JOIN conversation_pins p ON p.conversation_id=c.id
     WHERE c.workspace_id=?1 AND (?2 OR c.archived=0)
     AND (?3='' OR instr(lower(c.title),lower(?3))>0 OR EXISTS(SELECT 1 FROM turns q WHERE q.conversation_id=c.id AND instr(lower(q.question),lower(?3))>0))
     ORDER BY pinned DESC,c.updated_at DESC,c.rowid DESC LIMIT 200 OFFSET ?4").map_err(err)?;
    let rows = st
        .query_map(
            params![workspace, include_archived, query.trim(), offset],
            |r| {
                Ok(Summary {
                    id: r.get(0)?,
                    title: r.get(1)?,
                    scope: r.get(2)?,
                    scope_label: r.get(3)?,
                    archived: r.get(4)?,
                    revision: r.get(5)?,
                    created_at: r.get(6)?,
                    updated_at: r.get(7)?,
                    active_leaf_id: r.get(8)?,
                    turn_count: r.get(9)?,
                    pinned: r.get(10)?,
                })
            },
        )
        .map_err(err)?;
    rows.map(|r| r.map_err(err)).collect()
}
pub fn create(
    data: &Path,
    workspace: &str,
    scope: Option<String>,
    scope_label: String,
    title: Option<String>,
) -> Result<Conversation, String> {
    let _permit = maintenance::mutation(data)?;
    let c = open(data)?;
    let id = Uuid::new_v4().to_string();
    let time = now();
    let title = clean(title.as_deref().unwrap_or("新会话"), 80, "会话标题")?;
    c.execute("INSERT INTO conversations(id,workspace_id,title,scope,scope_label,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",params![id,workspace,title,scope,scope_label,time,time]).map_err(err)?;
    read(&c, workspace, &id)
}
pub fn get(data: &Path, workspace: &str, id: &str) -> Result<Conversation, String> {
    let _permit = maintenance::mutation(data)?;
    read(&open(data)?, workspace, id)
}
// A background conversation can still be streaming after another chat opens.
// Check inside the same transaction as the edit so a request cannot start
// between the revision check and removal of its candidate.
fn require_idle(c: &Connection, id: &str) -> Result<(), String> {
    let running: bool = c
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM turns t JOIN candidates a ON a.turn_id=t.id
             WHERE t.conversation_id=?1 AND a.status='generating' AND a.process_id=?2)",
            params![id, process_id()],
            |row| row.get(0),
        )
        .map_err(err)?;
    if running {
        return Err("此会话正在生成，请等待结束后再操作。".into());
    }
    Ok(())
}
pub fn update(
    data: &Path,
    workspace: &str,
    id: &str,
    expected: i64,
    title: Option<String>,
    archived: Option<bool>,
    draft: Option<String>,
    active_leaf_id: Option<String>,
    draft_context: Option<DraftContext>,
) -> Result<Conversation, String> {
    let _permit = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    revision(&tx, workspace, id, expected)?;
    if title.is_some() || archived.is_some() {
        require_idle(&tx, id)?;
    }
    if let Some(title) = title {
        tx.execute(
            "UPDATE conversations SET title=? WHERE id=?",
            params![clean(&title, 80, "会话标题")?, id],
        )
        .map_err(err)?;
    }
    if let Some(archived) = archived {
        tx.execute(
            "UPDATE conversations SET archived=? WHERE id=?",
            params![archived, id],
        )
        .map_err(err)?;
    }
    if draft.is_some() || draft_context.is_some() {
        if let Some(draft) = &draft {
            validate_draft(draft)?;
        }
        let draft_context = encode_draft_context(&tx, workspace, id, draft_context.as_ref())?;
        tx.execute(
            "UPDATE conversations SET draft=COALESCE(?1,draft),
               draft_context=COALESCE(?2,draft_context) WHERE id=?3",
            params![draft, draft_context, id],
        )
        .map_err(err)?;
    }
    if let Some(leaf) = active_leaf_id {
        owned_turn(&tx, id, &leaf)?;
        tx.execute(
            "UPDATE conversations SET active_leaf_id=? WHERE id=?",
            params![leaf, id],
        )
        .map_err(err)?;
    }
    bump(&tx, id)?;
    tx.commit().map_err(err)?;
    read(&c, workspace, id)
}
fn validate_draft(draft: &str) -> Result<(), String> {
    if draft.chars().count() > 16000 {
        return Err("问题草稿超过16000字限制".into());
    }
    Ok(())
}

fn encode_draft_context(
    c: &Connection,
    workspace: &str,
    id: &str,
    context: Option<&DraftContext>,
) -> Result<Option<String>, String> {
    context
        .map(|value| {
            value.validate(c, workspace, id)?;
            serde_json::to_string(value).map_err(err)
        })
        .transpose()
}

pub fn save_running_draft(
    data: &Path,
    workspace: &str,
    id: &str,
    request: &str,
    draft: &str,
    draft_context: Option<&DraftContext>,
) -> Result<bool, String> {
    validate_draft(draft)?;
    let _permit = maintenance::mutation(data)?;
    let c = open(data)?;
    let draft_context = encode_draft_context(&c, workspace, id, draft_context)?;
    // A single statement orders this write with begin and finish. A late write
    // cannot alter a finished candidate or a conversation in a different space.
    let updated = c
        .execute(
            "UPDATE conversations SET draft=?1,draft_context=COALESCE(?2,draft_context),
             revision=revision+1,updated_at=?3
         WHERE id=?4 AND workspace_id=?5 AND archived=0 AND EXISTS (
           SELECT 1 FROM turns t JOIN candidates a ON a.id=t.selected_candidate_id
           WHERE t.conversation_id=conversations.id AND t.id=conversations.active_leaf_id
             AND a.turn_id=t.id AND a.request_id=?6 AND a.status='generating' AND a.process_id=?7
         )",
            params![
                draft,
                draft_context,
                now(),
                id,
                workspace,
                request,
                process_id()
            ],
        )
        .map_err(err)?;
    Ok(updated == 1)
}

fn bump(tx: &Transaction<'_>, id: &str) -> Result<(), String> {
    tx.execute(
        "UPDATE conversations SET revision=revision+1,updated_at=? WHERE id=?",
        params![now(), id],
    )
    .map_err(err)?;
    Ok(())
}
fn owned_turn(c: &Connection, conversation: &str, turn: &str) -> Result<(), String> {
    let owner: Option<String> = c
        .query_row(
            "SELECT conversation_id FROM turns WHERE id=?",
            [turn],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if owner.as_deref() != Some(conversation) {
        Err("轮次不属于当前会话".into())
    } else {
        Ok(())
    }
}
#[cfg(test)]
pub fn delete(data: &Path, workspace: &str, id: &str, expected: i64) -> Result<(), String> {
    delete_with_cards(data,workspace,id,expected,false,None)
}
// Count rows using the same foreign keys that cascade on deletion.
fn impact_counts(db: &Connection, id: &str) -> Result<[i64; 3], String> {
    let mut counts = db.query_row(
        "SELECT count(*) FILTER (WHERE progress=0), count(*) FILTER (WHERE progress<>0)
         FROM personal_memories WHERE source IN (SELECT id FROM turns WHERE conversation_id=?)",
        [id], |r| Ok([r.get(0)?, r.get(1)?, 0]),
    ).map_err(err)?;
    let has_drafts: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='revision_drafts')",
        [], |r| r.get(0),
    ).map_err(err)?;
    if has_drafts {
        counts[2] = db.query_row(
            "SELECT count(*) FROM revision_drafts WHERE branch IN (SELECT id FROM turns WHERE conversation_id=?)",
            [id], |r| r.get(0),
        ).map_err(err)?;
    }
    Ok(counts)
}

pub fn delete_impact(data: &Path, workspace: &str, id: &str, expected: i64) -> Result<[i64; 3], String> {
    let mut db = open(data)?;
    let tx = db.transaction().map_err(err)?;
    revision(&tx, workspace, id, expected)?;
    require_idle(&tx, id)?;
    impact_counts(&tx, id)
}

pub fn delete_with_cards(data: &Path, workspace:&str, id:&str, expected:i64, keep:bool, impact:Option<[i64;3]>) -> Result<(), String> {
    let _permit = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    revision(&tx, workspace, id, expected)?;
    require_idle(&tx, id)?;
    if let Some(preview) = impact {
        if preview != impact_counts(&tx, id)? {
            return Err("关联记忆或改稿已变化，请重新核对后删除。".into());
        }
    }
    if keep {
        tx.execute("UPDATE personal_memories SET source=NULL,revision=revision+1 WHERE source IN (SELECT id FROM turns WHERE conversation_id=?)",[id]).map_err(err)?;
    }
    tx.execute("DELETE FROM conversations WHERE id=?", [id])
        .map_err(err)?;
    tx.commit().map_err(err)
}
pub fn select(
    data: &Path,
    workspace: &str,
    id: &str,
    turn: &str,
    candidate: &str,
    expected: i64,
) -> Result<Conversation, String> {
    let _permit = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    revision(&tx, workspace, id, expected)?;
    owned_turn(&tx, id, turn)?;
    let owner: Option<String> = tx
        .query_row(
            "SELECT turn_id FROM candidates WHERE id=?",
            [candidate],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if owner.as_deref() != Some(turn) {
        return Err("候选不属于此轮问题".into());
    }
    tx.execute(
        "UPDATE turns SET selected_candidate_id=? WHERE id=?",
        params![candidate, turn],
    )
    .map_err(err)?;
    bump(&tx, id)?;
    tx.commit().map_err(err)?;
    read(&c, workspace, id)
}
fn prior_questions(
    c: &Connection,
    conversation: &str,
    leaf: Option<&str>,
    selected: Option<&Selection>,
) -> Result<Vec<String>, String> {
    let mut cursor = leaf.map(str::to_string);
    let mut out = Vec::new();
    let mut chars = 0;
    while let Some(id) = cursor {
        if let Some(selected) = selected {
            let mut prior = attachments::selection(c, &id)?.unwrap_or_default();
            let mut current = selected.clone();
            prior.document_ids.sort();
            prior.attachments.sort();
            current.document_ids.sort();
            current.attachments.sort();
            if prior != current {
                break;
            }
        }
        owned_turn(c, conversation, &id)?;
        let (parent, question): (Option<String>, String) = c
            .query_row(
                "SELECT parent_turn_id,question FROM turns WHERE id=?",
                [id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(err)?;
        if out.len() >= 6 || chars + question.chars().count() > 4000 {
            break;
        }
        chars += question.chars().count();
        out.push(question);
        cursor = parent;
    }
    out.reverse();
    Ok(out)
}
/// Read the same authorized branch as begin_with_reading, without creating a
/// turn or exposing a note, chat text or history to the preview command.
pub(crate) fn sidebar_parent(
    data: &Path, owner: &str, scope: &str, id: &str, parent: &str, question: &str,
) -> Result<(Option<String>, bool, bool), String> {
    let conn = open(data)?;
    let tx = conn.unchecked_transaction().map_err(err)?;
    authorize(&tx, owner, id)?;
    let matches: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM conversations WHERE id=? AND scope=?)",
        params![id, scope], |r| r.get(0)
    ).map_err(err)?;
    if !matches { return Err("会话与当前文档不一致，请重新选择。".into()); }
    owned_turn(&tx, id, parent)?;
    let previous = prior_questions(&tx, id, Some(parent), None)?.pop();
    let free = brief::load(&tx, id, Some(parent), &[])?.previous_answer.is_some();
    let grounded = (grounding::is_followup(question, true)
        || grounding::followup_clock(question, previous.as_deref()).is_some()
        || grounding::attribute_continuation(question))
        && !grounding::prior_sources(&tx, id, Some(parent))?.is_empty();
    Ok((previous, free, grounded))
}

fn queries(question: &str, history: &[String]) -> (String, String) {
    let grounded = question.to_string();
    let prompt = if history.is_empty() {
        question.into()
    } else {
        format!("此前用户问题（仅作会话指代语境，不是资料事实或证据）：\n{}\n\n当前用户问题：{question}\n仅回答当前用户问题。此前的问题已经处理，仅用于解析指代。对历史问题无需再次回答，也不要为它另列缺证项。当前问题里的每项断言均须核对本轮资料。",history.iter().enumerate().map(|(i,q)|format!("{}：{}",i+1,q)).collect::<Vec<_>>().join("\n"))
    };
    (grounded, prompt)
}
#[cfg(test)]
pub fn begin_with_mode(
    data: &Path,
    workspace: &str,
    id: &str,
    expected: i64,
    question: &str,
    parent: Option<&str>,
    regenerate: Option<&str>,
    request: &str,
    requested_mode: &str,
) -> Result<Started, String> {
    begin_with_sources(
        data,
        workspace,
        id,
        expected,
        question,
        parent,
        regenerate,
        request,
        requested_mode,
        None,
        None,
    )
}

pub fn begin_with_sources(
    data: &Path,
    workspace: &str,
    id: &str,
    expected: i64,
    question: &str,
    parent: Option<&str>,
    regenerate: Option<&str>,
    request: &str,
    requested_mode: &str,
    selected_sources: Option<Selection>,
    requested_web_access: Option<WebAccess>,
) -> Result<Started, String> {
    begin_with_reading(
        data,
        workspace,
        id,
        expected,
        question,
        parent,
        regenerate,
        request,
        requested_mode,
        selected_sources,
        requested_web_access,
        &mut memory::Options::default(),
    )
}

pub fn begin_with_reading(
    data: &Path,
    workspace: &str,
    id: &str,
    expected: i64,
    question: &str,
    parent: Option<&str>,
    regenerate: Option<&str>,
    request: &str,
    requested_mode: &str,
    selected_sources: Option<Selection>,
    requested_web_access: Option<WebAccess>,
    options: &mut memory::Options,
) -> Result<Started, String> {
    if !["keyword", "hybrid", "rerank", "deep", "bridges"].contains(&requested_mode) {
        return Err("未知检索方式".into());
    }
    let _permit = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    revision(&tx, workspace, id, expected)?;
    let (archived, draft, draft_context): (bool, String, String) = tx
        .query_row(
            "SELECT archived,draft,draft_context FROM conversations WHERE id=?",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(err)?;
    if archived {
        return Err("请取消归档后继续此会话".into());
    }
    // An edit is a sibling of the original, even if its text happens to
    // match a separate composer draft. Verify ancestry and scope atomically.
    let edited = options.edited_from.take();
    let original = regenerate.or(edited.as_deref());
    let mut requested_web_access = requested_web_access;
    if let Some(turn) = edited.as_deref() {
        owned_turn(&tx, id, turn)?;
        let (previous, permission): (Option<String>, String) = tx
            .query_row(
                "SELECT parent_turn_id,web_access FROM turns WHERE id=?",
                [turn],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .map_err(err)?;
        if regenerate.is_some() || options.decision.is_some() || previous.as_deref() != parent {
            return Err("原问题已变化，请重新打开会话。".into());
        }
        if WebAccess::from_stored(&permission)? == WebAccess::LocalOnly {
            requested_web_access = Some(WebAccess::LocalOnly);
        }
        options.allow_personal = false;
        options.cards.clear();
        memory::bind_policy(&tx, turn, true, options)?;
        // A manually attached excerpt from another chat was approved only
        // for the original question. An edit is a new turn.
        options.history = None;
    }
    let matching_draft: DraftContext = if original.is_none() && draft.trim() == question.trim() {
        let context: DraftContext = serde_json::from_str(&draft_context).map_err(err)?;
        context.validate(&tx, workspace, id)?;
        context
    } else {
        DraftContext::default()
    };
    // Matching draft scope takes precedence below. A change of branch or
    // scope must never redirect explicit, one-turn background consent.
    if let Some(decision) = &options.decision {
        if regenerate.is_some()
            || options.reading_mode == Some(memory::ReadingMode::General)
            || matching_draft.branch.as_ref().is_some_and(|b| b.parent_turn_id.as_deref()!=parent)
            || matching_draft.sources.as_ref().is_some_and(|s| Some(s)!=selected_sources.as_ref())
            || (workspace == GENERAL_OWNER && !selected_sources.as_ref().is_some_and(|s|decision.full_space(s)))
            || (workspace != GENERAL_OWNER && selected_sources.is_some())
        {
            return Err("草稿分支或资料范围已变化，请重新选用决定。 / Branch or sources changed. Select the decision again.".into());
        }
    }
    clean(request, 128, "请求标识")?;
    let time = now();
    let candidate_id = Uuid::new_v4().to_string();
    let (turn_id, question, parent, web_access) = if let Some(turn) = regenerate {
        owned_turn(&tx, id, turn)?;
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM candidates WHERE turn_id=?",
                [turn],
                |r| r.get(0),
            )
            .map_err(err)?;
        if count >= MAX_CANDIDATES {
            return Err("此问题已保留12个候选，请新建问题继续".into());
        }
        let (question, parent, access): (String, Option<String>, String) = tx
            .query_row(
                "SELECT question,parent_turn_id,web_access FROM turns WHERE id=?",
                [turn],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(err)?;
        (
            turn.into(),
            question,
            parent,
            WebAccess::from_stored(&access)?,
        )
    } else {
        let count: i64 = tx
            .query_row(
                "SELECT COUNT(*) FROM turns WHERE conversation_id=?",
                [id],
                |r| r.get(0),
            )
            .map_err(err)?;
        if count >= MAX_TURNS {
            return Err("此会话已达200轮，请导出或新建会话".into());
        }
        if count != 0 {
            // Suggested carry-over belongs only to the first turn of a new chat.
            options.cards.retain(|item|!item.id.starts_with("auto:"));
        }
        let parent = matching_draft
            .branch
            .as_ref()
            .map_or(parent, |branch| branch.parent_turn_id.as_deref());
        if let Some(parent) = parent {
            owned_turn(&tx, id, parent)?;
        }
        let question = clean(question, 8000, "问题")?;
        let turn = Uuid::new_v4().to_string();
        let access = if matching_draft.web_access == WebAccess::LocalOnly {
            WebAccess::LocalOnly
        } else {
            requested_web_access.unwrap_or_default()
        };
        tx.execute("INSERT INTO turns(id,conversation_id,parent_turn_id,question,created_at,web_access) VALUES(?,?,?,?,?,?)",params![turn,id,parent,question,time,access.stored()]).map_err(err)?;
        (turn, question, parent.map(str::to_string), access)
    };
    memory::bind_policy(&tx, &turn_id, regenerate.is_some(), options)?;
    if let Some(previous_turn) = original {
        let previous: Option<String> = tx.query_row(
            "SELECT m.model_reference FROM candidate_models m JOIN turns t ON t.selected_candidate_id=m.candidate_id WHERE t.id=?",
            [previous_turn], |r| r.get(0)
        ).optional().map_err(err)?;
        if let Some(replacement) = options.retry_model.take() {
            if !crate::model_catalog::valid_reference(&replacement) {
                return Err("请选择有效的重答模型".into());
            }
            options.model = Some(replacement);
        } else if let Some(pinned) = previous {
            options.model = Some(pinned);
        } else if options.require_pinned_retry && !options.model.as_deref().is_some_and(|m| m.starts_with("ink:model:")) {
            return Err("此回答没有记录原模型的服务地址，请选择并确认重答模型。".into());
        }
    }
    let requested_mode = options
        .retrieval_override
        .as_deref()
        .unwrap_or(requested_mode);
    let history;
    let mut sources = None;
    let requested_turns = brief::cited_turns(&question);
    let branch_history = brief::load(&tx, id, parent.as_deref(), &requested_turns)?;
    let mut previous_local_sources = Vec::new();
    let mut missing_original_scope = false;
    if workspace == GENERAL_OWNER {
        let selection = if let Some(previous_turn) = original {
            let saved = attachments::selection(&tx, previous_turn)?;
            missing_original_scope = saved.is_none();
            saved.unwrap_or_default()
        } else {
            if let (Some(draft), Some(requested)) = (&matching_draft.sources, &selected_sources) {
                // Empty selection is the legacy signal to restore a saved
                // draft. Never substitute a different project, a wider scope
                // or another document when the caller explicitly chose one.
                if (!requested.is_empty() || draft.image.is_some()) && draft != requested {
                    return Err("图片或资料范围已变化，请重新确认".into());
                }
            }
            matching_draft
                .sources
                .or(selected_sources)
                .unwrap_or_default()
        };
        selection.validate()?;
        // A saved draft can supply a scope even if the request supplied none.
        options.allow_personal &= selection.is_empty() && selection.image.is_none();
        attachments::validate_owned(&tx, id, &selection.attachments)?;
        if let Some(project) = &selection.project_id {
            library::project_root(data, project)
                .map_err(|_| "所选空间已不可用，请重新确认本轮资料范围")?;
            for document_id in &selection.document_ids {
                if !library::get(data, document_id)
                    .is_ok_and(|doc| doc.project_id == *project && doc.status == "ready")
                {
                    return Err("所选文档已移除或不在选定空间，请重新确认本轮资料范围".into());
                }
            }
        }
        if regenerate.is_none() {
            tx.execute(
                "INSERT INTO turn_sources(turn_id, selection) VALUES(?,?)",
                params![&turn_id, serde_json::to_string(&selection).map_err(err)?],
            )
            .map_err(err)?;
        }
        history = prior_questions(&tx, id, parent.as_deref(), Some(&selection))?;
        if let Some(parent) = parent.as_ref().filter(|_| !selection.is_empty() && !history.is_empty()) {
            let response = tx.query_row(
                "SELECT c.response FROM turns t JOIN candidates c ON c.id=t.selected_candidate_id
                   WHERE t.id=? AND c.status='complete'",
                [parent],
                |r| r.get::<_, Option<String>>(0),
            ).optional().map_err(err)?.flatten()
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok());
            if let Some(response) = response {
                previous_local_sources = response["externalSources"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|source| {
                        serde_json::from_value::<ExternalSource>(source.clone()).ok()
                    })
                    .filter(|source| source.kind == "document" || source.kind == "attachment")
                    .collect();
            }
        }
        sources = Some(selection);
    } else {
        history = prior_questions(&tx, id, parent.as_deref(), None)?;
    }
    // Bind after both turn policy and any inherited draft sources have been
    // restored. The UI can tighten an old turn but can never reopen it.
    let mut web_scope = web_policy::WebScope::new(workspace, Some(&turn_id), sources.as_ref(), options.reading_mode);
    let direct = crate::web_retrieval::direct_links(&question).is_some();
    if direct {
        web_scope = web_scope.for_link();
    }
    let limit = if missing_original_scope || requested_web_access == Some(WebAccess::LocalOnly)
        || (direct && crate::web_retrieval::explicitly_offline(&question)) {
        WebAccess::LocalOnly
    } else {
        web_access
    };
    let web_access = web_scope.restrict(&tx, limit)?;
    let clock = grounding::followup_clock(&question, history.last().map(String::as_str));
    let (grounded_question, prompt_question) = queries(&question, &history);
    let scope: Option<String> = tx
        .query_row("SELECT scope FROM conversations WHERE id=?", [id], |r| {
            r.get(0)
        })
        .map_err(err)?;
    if options.decision.is_some() && scope.is_some() {
        return Err("请切换到整空间问答后再选用决定。 / Ask the whole space to use a decision.".into());
    }
    // A newly inferred attribute can reuse one explicitly selected original.
    // Workspace-wide conversations keep their ordinary search and source range.
    let one_document = scope.is_some() || sources.as_ref().is_some_and(|s|
        s.document_ids.len()+s.attachments.len()==1
            && !(s.project_id.is_some() && s.document_ids.is_empty()));
    let inherited_property = parent.is_some() && one_document && grounding::attribute_continuation(&question);
    let followup_sources = if grounding::is_followup(&question, parent.is_some()) || clock.is_some() || inherited_property {
        Some(grounding::prior_sources(&tx, id, parent.as_deref())?)
    } else {
        None
    };
    tx.execute("INSERT INTO candidates(id,turn_id,request_id,status,created_at,process_id,requested_mode) VALUES(?,?,?,'generating',?,?,?)",params![candidate_id,turn_id,request,time,process_id(),requested_mode]).map_err(err)?;
    if let Some(reference) = options.model.as_deref().filter(|m| m.starts_with("ink:model:")) {
        tx.execute("INSERT INTO candidate_models(candidate_id,model_reference) VALUES(?,?)", params![candidate_id,reference]).map_err(err)?;
    }
    tx.execute(
        "UPDATE turns SET selected_candidate_id=? WHERE id=?",
        params![candidate_id, turn_id],
    )
    .map_err(err)?;
    let next_draft = if let Some(selection)=sources.as_ref().filter(|s|s.topic.is_some()) {
        serde_json::to_string(&DraftContext {sources:Some(selection.clone()), web_access:WebAccess::LocalOnly, ..Default::default()}).map_err(err)?
    } else { "{}".into() };
    tx.execute(
        "UPDATE conversations SET active_leaf_id=?1,draft=CASE WHEN ?2 THEN draft ELSE '' END,
         draft_context=CASE WHEN ?2 THEN draft_context ELSE ?5 END,
         title=CASE WHEN title='新会话' THEN ?3 ELSE title END WHERE id=?4",
        params![
            turn_id,
            original.is_some(),
            question.chars().take(32).collect::<String>(),
            id, next_draft
        ],
    )
    .map_err(err)?;
    bump(&tx, id)?;
    tx.commit().map_err(err)?;
    Ok(Started {
        vision_consent: None,
        conversation_id: id.into(),
        turn_id,
        candidate_id,
        followup_sources,
        grounded_question,
        prompt_question,
        scope,
        sources,
        web_access,
        previous_answer: branch_history.previous_answer,
        drafting_requests: branch_history.requests,
        exchanges: branch_history.exchanges,
        history_seen: branch_history.seen,
        history_turn_numbers: branch_history.turn_numbers,
        previous_questions: history,
        previous_local_sources,
    })
}
pub fn finish(
    data: &Path,
    workspace: &str,
    started: &Started,
    result: Result<&ChatResponse, &str>,
    stopped: bool,
) -> Result<Conversation, String> {
    finish_with(data, workspace, started, result, stopped, |_| Ok(()))
}
fn finish_with(
    data: &Path,
    workspace: &str,
    started: &Started,
    result: Result<&ChatResponse, &str>,
    stopped: bool,
    alongside: impl FnOnce(&Transaction<'_>) -> Result<(), String>,
) -> Result<Conversation, String> {
    let _permit = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    authorize(&tx, workspace, &started.conversation_id)?;
    let (status, error, response) = match result {
        Ok(r) => (
            if r.finish_reason == "source_changed" {
                "source_changed"
            } else if ["interrupted","provider_error"].contains(&r.finish_reason.as_str()) {
                "failed"
            } else if stopped && r.finish_reason == "cancelled" {
                "stopped"
            } else {
                "complete"
            },
            None,
            Some(serde_json::to_string(r).map_err(err)?),
        ),
        Err(e) => (
            if stopped { "stopped" } else { "failed" },
            Some(e.chars().take(1000).collect::<String>()),
            None,
        ),
    };
    if response.as_ref().is_some_and(|s| s.len() > 2 * 1024 * 1024) {
        return Err("会话答案超过2MB保护限制".into());
    }
    let receipt = crate::request_receipt::snapshot().map(|mut receipt| {
        if let Ok(answer)=result {
            let total=answer.sources.len()+answer.external_sources.len();
            receipt.cited_sources=Some(crate::answer_validation::cited_numbers(&answer.text).into_iter().filter(|id| (1..=total).contains(id)).count());
        }
        serde_json::to_string(&receipt)
    }).transpose().map_err(err)?;
    let changed=tx.execute("UPDATE candidates SET status=?,error=?,response=?,context_receipt=? WHERE id=? AND turn_id=? AND status='generating' AND process_id=?",params![status,error,response,receipt,started.candidate_id,started.turn_id,process_id()]).map_err(err)?;
    if changed != 1 {
        return Err("生成所属会话已变化，未保存晚到回答".into());
    }
    if let Some(diagnostic) = crate::chat_transport::snapshot() {
        tx.execute("INSERT INTO candidate_transport(candidate_id,diagnostic) VALUES(?,?)",
            params![started.candidate_id, serde_json::to_string(&diagnostic).map_err(err)?]).map_err(err)?;
    }
    alongside(&tx)?;
    bump(&tx, &started.conversation_id)?;
    tx.commit().map_err(err)?;
    read(&c, workspace, &started.conversation_id)
}
fn export_candidate(markdown: &mut String, candidate: &Candidate, selected: bool) {
    markdown.push_str(&format!(
        "### 回答候选 · {}{}\n\n",
        candidate.status,
        if selected { " · 当前选择" } else { "" }
    ));
    if let Some(r) = &candidate.response {
        let text = r["text"].as_str().unwrap_or("");
        if r["citationChecks"]
            .as_array()
            .is_some_and(|checks| !checks.is_empty())
        {
            markdown.push_str("> 这份回答含有与引用不一致或待核对的结论，请查阅原文。\n\n");
        }
        let unverified = candidate.status != "complete"
            || !["stop", "no_evidence"].contains(&r["finishReason"].as_str().unwrap_or(""))
            || r["rejectedCharts"]
                .as_array()
                .is_some_and(|charts| !charts.is_empty());
        if unverified {
            // Preserve raw content without reviving rejected charts or letting
            // an unfinished fence swallow the following exported question.
            let longest = text.split(|c| c != '`').map(str::len).max().unwrap_or(0);
            let fence = "`".repeat(3.max(longest + 1));
            markdown.push_str(&format!("> 此回答未完成或含待核对结构，以下保留原始 Markdown，不自动绘制。\n\n{fence}markdown-unverified\n{text}\n{fence}\n"));
        } else {
            markdown.push_str(text);
        }
        markdown.push_str("\n\n");
        if let Some(sources) = r["sources"].as_array() {
            for (i, s) in sources.iter().enumerate() {
                markdown.push_str(&format!(
                    "- S{} · {} · {}–{}行 · hash={}\n",
                    i + 1,
                    s["path"].as_str().unwrap_or(""),
                    s["startLine"],
                    s["endLine"],
                    s["hash"].as_str().unwrap_or("")
                ));
            }
        }
        if let Some(sources) = r["externalSources"].as_array() {
            for source in sources {
                let label = source["label"]
                    .as_str()
                    .unwrap_or("")
                    .replace(['\n', '\r', '[', ']'], " ");
                let kind = match source["kind"].as_str() {
                    Some("web") => "网页",
                    Some("attachment") => "附件",
                    _ => "文档",
                };
                markdown.push_str(&format!("- S{} · {kind} · {label}", source["citation"]));
                if let Some(url) = source["url"]
                    .as_str()
                    .filter(|url| crate::web_retrieval::valid_source_url(url))
                {
                    markdown.push_str(&format!(" · <{url}>"));
                }
                if let Some(at) = source["capturedAt"].as_str() {
                    markdown.push_str(&format!(" · 抓取时间 {at}"));
                }
                markdown.push('\n');
            }
        }
    } else if let Some(error) = &candidate.error {
        markdown.push_str(error);
        markdown.push_str("\n\n");
    }
    markdown.push('\n');
}
pub fn export(data: &Path, workspace: &str, id: &str) -> Result<Export, String> {
    let conversation = get(data, workspace, id)?;
    let heading = format!(
        "# {}\n\n资料范围：{}\n\n",
        conversation.title, conversation.scope_label
    );
    let mut path = Vec::new();
    let mut leaf = conversation.active_leaf_id.as_deref();
    let mut seen = std::collections::HashSet::new();
    while let Some(id) = leaf {
        if !seen.insert(id) {
            return Err("会话分支包含循环，未导出".into());
        }
        let t = conversation
            .turns
            .iter()
            .find(|t| t.id == id)
            .ok_or("会话分支不完整")?;
        path.push(t);
        leaf = t.parent_turn_id.as_deref();
    }
    path.reverse();
    let mut markdown = format!("{heading}导出范围：当前分支，各问题仅保留当前选中的回答候选。\n\n");
    for t in &path {
        markdown.push_str(&format!("## 用户问题\n\n{}\n\n", t.question));
        if let Some(candidate) = t
            .candidates
            .iter()
            .find(|c| Some(&c.id) == t.selected_candidate_id.as_ref())
            .or(t.candidates.last())
        {
            export_candidate(&mut markdown, candidate, true);
        }
    }
    let mut all_markdown =
        format!("{heading}导出范围：全部分支与全部候选。问题标识及上级标识用于还原分支关系。\n\n");
    for t in &conversation.turns {
        all_markdown.push_str(&format!(
            "## 用户问题 · {}\n\n问题标识：{}；上级：{}；{}\n\n{}\n\n",
            if path.iter().any(|p| p.id == t.id) {
                "当前分支"
            } else {
                "其他分支"
            },
            t.id,
            t.parent_turn_id.as_deref().unwrap_or("起点"),
            if conversation.active_leaf_id.as_ref() == Some(&t.id) {
                "当前分支末端"
            } else {
                "历史问题"
            },
            t.question
        ));
        for candidate in &t.candidates {
            export_candidate(
                &mut all_markdown,
                candidate,
                Some(&candidate.id) == t.selected_candidate_id.as_ref(),
            );
        }
    }
    Ok(Export {
        markdown,
        all_markdown,
        json: serde_json::to_string_pretty(&conversation).map_err(err)?,
    })
}

#[path = "assistant_snapshot.rs"]
mod snapshot;
pub use snapshot::validate_snapshot;

#[cfg(test)]
#[path = "assistant_tests.rs"]
mod tests;

#[path = "assistant_grounding.rs"]
pub mod grounding;

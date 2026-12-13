//! A working copy belongs to one answer on one branch of the current library.
//! Keeping it in the conversation store makes deletion and portable backup atomic.
use crate::{assistant, assistant_sources::Selection, maintenance, AppState};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::State;

const CREATE: &str = "CREATE TABLE IF NOT EXISTS revision_drafts(
    candidate TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    branch TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    draft TEXT NOT NULL, PRIMARY KEY(candidate,branch));";
const INVALID: &str = "改稿记录无效，请保留现有手稿。";
const MOVED: &str = "会话、分支或回答已变化，请重新打开改稿。";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Target {
    #[serde(default)]
    grounded: bool,
    general: bool,
    conversation_id: String,
    turn_id: String,
    candidate_id: String,
    branch_id: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Version {
    number: u32,
    text: String,
    label: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Proposal {
    base: String,
    text: String,
    request: String,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Overrides {
    audience: bool,
    limit: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Draft {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    evidence: Vec<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    origin: Option<Vec<usize>>,
    text: String,
    instruction: String,
    audience: String,
    limit: String,
    locked: String,
    notes: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    overrides: Option<Overrides>,
    interrupted: bool,
    versions: Vec<Version>,
    proposal: Option<Proposal>,
}
#[derive(Serialize)]
pub(crate) struct Stored {
    revision: i64,
    draft: Option<Draft>,
}

impl Draft {
    fn validate(&self) -> Result<(), String> {
        let bounded = |s: &str, n| s.chars().take(n + 1).count() <= n;
        if self
            .origin
            .as_ref()
            .is_some_and(|p| p.is_empty() || p.len() > 12000 || p.windows(2).any(|w| w[0] >= w[1]))
            || self.evidence.len() > 128
            || self.evidence.iter().any(|n| !(1..=128).contains(n))
            || self.evidence.windows(2).any(|p| p[0] >= p[1])
            || !bounded(&self.text, 24000)
            || !bounded(&self.instruction, 1500)
            || !bounded(&self.audience, 160)
            || !bounded(&self.limit, 12)
            || !bounded(&self.locked, 1200)
            || !bounded(&self.notes, 1200)
            || !(1..=20).contains(&self.versions.len())
            || self.versions.windows(2).any(|p| p[0].number >= p[1].number)
            || self.versions.iter().any(|v| {
                v.number == 0
                    || v.text.trim().is_empty()
                    || !bounded(&v.text, 24000)
                    || !bounded(&v.label, 160)
            })
            || self.proposal.as_ref().is_some_and(|p| {
                self.interrupted
                    || !bounded(&p.text, 24000)
                    || !bounded(&p.base, 24000)
                    || !bounded(&p.request, 1500)
            })
        {
            return Err(INVALID.into());
        }
        Ok(())
    }
}
fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn owner(state: &AppState, target: &Target) -> Result<String, String> {
    if target.general {
        Ok(assistant::GENERAL_OWNER.into())
    } else {
        Ok(assistant::workspace_id(
            &state.data_dir,
            &crate::workspace(state)?,
        ))
    }
}

// Only consider answers on the active path. A branch anchor is the first
// alternative turn on a fork, or the answer's own turn on the original path.
fn authorize(db: &Connection, workspace: &str, t: &Target) -> Result<(), String> {
    let allowed:bool=db.query_row(
        "WITH RECURSIVE path(id) AS (
            SELECT active_leaf_id FROM conversations WHERE id=?1 AND workspace_id=?2 AND archived=0
            UNION SELECT t.parent_turn_id FROM turns t JOIN path p ON t.id=p.id WHERE t.conversation_id=?1
        )
        SELECT EXISTS(SELECT 1 FROM turns t JOIN candidates a ON a.turn_id=t.id
          WHERE t.conversation_id=?1 AND t.id=?3 AND a.id=?4 AND t.selected_candidate_id=a.id
            AND t.id IN path AND ?5 IN path AND a.status='complete'
            AND json_extract(a.response,'$.finishReason')='stop'
            AND ((?6 AND (json_array_length(a.response,'$.sources')>0 OR EXISTS(SELECT 1 FROM json_each(a.response,'$.externalSources') x WHERE json_extract(x.value,'$.kind')='document')))
            OR (NOT ?6 AND json_extract(a.response,'$.trace.route')='direct'
            AND json_extract(a.response,'$.memory.history') IS NULL
            AND json_array_length(a.response,'$.sources')=0
            AND IFNULL(json_array_length(a.response,'$.externalSources'),0)=0
            AND IFNULL(json_array_length(a.response,'$.citationChecks'),0)=0)))",
        params![t.conversation_id,workspace,t.turn_id,t.candidate_id,t.branch_id,t.grounded], |r|r.get(0)
    ).map_err(error)?;
    if !allowed {
        return Err(MOVED.into());
    }
    if t.grounded {
        return Ok(());
    }
    let selection: Option<String> = db
        .query_row(
            "SELECT selection FROM turn_sources WHERE turn_id=?",
            [&t.turn_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(error)?;
    if let Some(s) = selection {
        let s: Selection = serde_json::from_str(&s).map_err(|_| MOVED)?;
        s.validate()?;
        if !s.is_empty() {
            return Err(MOVED.into());
        }
    }
    Ok(())
}

fn decode(raw: &str) -> Result<Draft, String> {
    let draft: Draft = serde_json::from_str(raw).map_err(|_| INVALID)?;
    draft.validate()?;
    Ok(draft)
}

fn load(data: &Path, workspace: &str, target: &Target) -> Result<Stored, String> {
    let _permit = maintenance::mutation(data)?;
    let mut db = assistant::open(data)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(error)?;
    authorize(&tx, workspace, target)?;
    tx.execute_batch(CREATE).map_err(error)?;
    let row: Option<(i64, String)> = tx
        .query_row(
            "SELECT revision,draft FROM revision_drafts WHERE candidate=? AND branch=?",
            params![target.candidate_id, target.branch_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(error)?;
    tx.commit().map_err(error)?;
    match row {
        Some((revision, raw)) => Ok(Stored {
            revision,
            draft: Some(decode(&raw)?),
        }),
        None => Ok(Stored {
            revision: 0,
            draft: None,
        }),
    }
}
const DETACHED: &str = "段落与来源未对应，或原文已变化。请重新选择段落或创建普通草稿。";

// Validate the initial draft in the same transaction as the candidate selection.
// Subsequent autosaves keep the original binding while the prose remains editable.
fn bind_passages(text: &str, draft: &Draft) -> Result<(), String> {
    let normalized = text.replace("\r\n", "\n");
    let mut paragraphs = Vec::new();
    let mut lines: Vec<&str> = Vec::new();
    for line in normalized.split('\n') {
        if line.trim_matches([' ', '\t']).is_empty() {
            if !lines.is_empty() {
                paragraphs.push(lines.join("\n"));
                lines.clear();
            }
        } else {
            lines.push(line);
        }
    }
    if !lines.is_empty() {
        paragraphs.push(lines.join("\n"));
    }
    let mut seen = std::collections::BTreeSet::new();
    let mut parts = Vec::new();
    for index in draft.origin.as_ref().ok_or(DETACHED)? {
        let mut rest = paragraphs.get(*index).ok_or(DETACHED)?.as_str();
        let mut rewritten = String::new();
        let mut cited = false;
        while let Some((prefix, after)) = rest.split_once('[') {
            rewritten.push_str(prefix);
            if let Some((digits, tail)) = after.split_once(']') {
                if !digits.is_empty()
                    && digits.bytes().all(|b| b.is_ascii_digit())
                    && !tail.starts_with('(')
                {
                    if !draft.evidence.is_empty() {
                        let id = digits.parse::<u16>().map_err(|_| DETACHED)?;
                        let offset = draft.evidence.binary_search(&id).map_err(|_| DETACHED)?;
                        rewritten.push_str(&format!("[{}]", offset + 1));
                        seen.insert(id);
                        cited = true;
                    }
                    rest = tail;
                    continue;
                }
            }
            rewritten.push('[');
            rest = after;
        }
        if !cited && !draft.evidence.is_empty() {
            return Err(DETACHED.into());
        }
        rewritten.push_str(rest);
        parts.push(rewritten);
    }
    if parts.join("\n\n").trim() != draft.text
        || draft.text.trim().is_empty()
        || draft.versions.len() != 1
        || draft.versions[0].text != draft.text
        || seen.len() != draft.evidence.len()
        || draft.proposal.is_some()
    {
        return Err(DETACHED.into());
    }
    Ok(())
}

fn check_sources(data: &Path, response: &serde_json::Value, draft: &Draft) -> Result<(), String> {
    let mut checked = std::collections::HashMap::new();
    for &id in &draft.evidence {
        let flagged = response["citationChecks"].as_array().is_some_and(|checks| {
            checks.iter().any(|check| {
                check["citations"]
                    .as_array()
                    .is_some_and(|ids| ids.iter().any(|value| value == id))
            })
        });
        if flagged {
            return Err(DETACHED.into());
        }
        let (source, hash) = if let Some(s) = response["sources"].get(id as usize - 1) {
            (s, "hash")
        } else {
            let s = response["externalSources"]
                .as_array()
                .and_then(|items| {
                    items
                        .iter()
                        .find(|s| s["citation"] == id && s["kind"] == "document")
                })
                .ok_or(DETACHED)?;
            (s, "contentHash")
        };
        let document_id = source["documentId"].as_str().ok_or(DETACHED)?;
        let expected_hash = source[hash].as_str().ok_or(DETACHED)?;
        if !checked.contains_key(document_id) {
            let doc = crate::library::get(data, document_id).map_err(|_| DETACHED)?;
            if doc.status != "ready" || crate::organization::is_archived(data, &doc.project_id)? {
                return Err(DETACHED.into());
            }
            let root = crate::library::project_root(data, &doc.project_id)?;
            let path = crate::files::resolve(&root, &doc.path, false)?;
            let current = crate::files::read_text(&path)?;
            checked.insert(document_id, crate::files::hash(&current));
        }
        if checked[document_id] != expected_hash {
            return Err(DETACHED.into());
        }
    }
    Ok(())
}

fn check_binding(
    data: &Path,
    tx: &Connection,
    target: &Target,
    expected: i64,
    draft: &Draft,
) -> Result<(), String> {
    if !target.grounded {
        if !draft.evidence.is_empty() || draft.origin.is_some() {
            return Err(INVALID.into());
        }
        return Ok(());
    }
    if expected != 0 {
        let prev: String = tx
            .query_row(
                "SELECT draft FROM revision_drafts WHERE candidate=? AND branch=?",
                params![target.candidate_id, target.branch_id],
                |r| r.get(0),
            )
            .map_err(error)?;
        let prev = decode(&prev)?;
        if prev.origin != draft.origin || prev.evidence != draft.evidence {
            return Err(DETACHED.into());
        }
        return Ok(());
    }
    let json: String = tx
        .query_row(
            "SELECT response FROM candidates WHERE id=?",
            [&target.candidate_id],
            |r| r.get(0),
        )
        .map_err(error)?;
    let response: serde_json::Value = serde_json::from_str(&json).map_err(|_| DETACHED)?;
    bind_passages(response["text"].as_str().ok_or(DETACHED)?, draft)?;
    check_sources(data, &response, draft)
}

fn save(
    data: &Path,
    workspace: &str,
    target: &Target,
    expected: i64,
    draft: &Draft,
) -> Result<i64, String> {
    draft.validate()?;
    let _permit = maintenance::mutation(data)?;
    let mut db = assistant::open(data)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(error)?;
    authorize(&tx, workspace, target)?;
    check_binding(data, &tx, target, expected, draft)?;
    let raw = serde_json::to_string(draft).map_err(error)?;
    let n=if expected==0{
        tx.execute("INSERT OR IGNORE INTO revision_drafts(candidate,branch,revision,draft) VALUES(?,?,1,?)",params![target.candidate_id,target.branch_id,raw])
    }else{
        tx.execute("UPDATE revision_drafts SET revision=revision+1,draft=? WHERE candidate=? AND branch=? AND revision=?",params![raw,target.candidate_id,target.branch_id,expected])
    }.map_err(error)?;
    if n != 1 {
        return Err("改稿已在其他位置更新。请先复制手稿再重新打开。".into());
    }
    tx.commit().map_err(error)?;
    Ok(expected + 1)
}
#[tauri::command]
pub(crate) fn assistant_load_revision(
    state: State<'_, AppState>,
    target: Target,
) -> Result<Stored, String> {
    load(&state.data_dir, &owner(&state, &target)?, &target)
}
#[tauri::command]
pub(crate) fn assistant_save_revision(
    state: State<'_, AppState>,
    target: Target,
    expected_revision: i64,
    draft: Draft,
) -> Result<i64, String> {
    save(
        &state.data_dir,
        &owner(&state, &target)?,
        &target,
        expected_revision,
        &draft,
    )
}

pub(crate) fn validate_snapshot(db: &Connection) -> Result<(), String> {
    if !db.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='revision_drafts')",[],|r|r.get::<_,bool>(0)).map_err(error)? { return Ok(()); }
    let mut stmt = db
        .prepare(
            "SELECT d.revision,d.draft,t.conversation_id,b.conversation_id
        FROM revision_drafts d LEFT JOIN candidates a ON a.id=d.candidate
        LEFT JOIN turns t ON t.id=a.turn_id LEFT JOIN turns b ON b.id=d.branch",
        )
        .map_err(error)?;
    let mut rows = stmt.query([]).map_err(error)?;
    while let Some(r) = rows.next().map_err(error)? {
        if r.get::<_, i64>(0).map_err(error)? <= 0
            || r.get::<_, String>(2).map_err(error)? != r.get::<_, String>(3).map_err(error)?
        {
            return Err(INVALID.into());
        }
        decode(&r.get::<_, String>(1).map_err(error)?)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn candidate_drafts_are_local_recoverable_and_deleted_with_their_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let conv = assistant::create(data, "general", None, "通用问答".into(), None).unwrap();
        let c = assistant::open(data).unwrap();
        c.execute("INSERT INTO turns(id,conversation_id,question,created_at,selected_candidate_id) VALUES('turn',?,'test','now','a')",[&conv.id]).unwrap();
        for candidate in ["a", "b"] {
            let response = json!({"text":"原稿","sources":[],"finishReason":"stop","trace":{"route":"direct","steps":[],"unread":[]}});
            c.execute("INSERT INTO candidates(id,turn_id,request_id,status,created_at,response,process_id) VALUES(?1,'turn',?1,'complete','now',?2,'p')",params![candidate,response.to_string()]).unwrap();
        }
        c.execute(
            "UPDATE conversations SET active_leaf_id='turn' WHERE id=?",
            [&conv.id],
        )
        .unwrap();
        let mut t = Target {
            grounded: false,
            conversation_id: conv.id.clone(),
            turn_id: "turn".into(),
            candidate_id: "a".into(),
            branch_id: "turn".into(),
            general: true,
        };
        let d=decode(&json!({"text":"手稿","audience":"客户","instruction":"压到70字","locked":"","notes":"讲者签到","limit":"70","interrupted":true,"versions":[{"number":1,"text":"原稿","label":"初稿"}]}).to_string()).unwrap();
        assert!(load(data, "other", &t).is_err());
        assert_eq!(load(data, "general", &t).unwrap().revision, 0);
        assert_eq!(save(data, "general", &t, 0, &d).unwrap(), 1);
        assert!(save(data, "general", &t, 0, &d).is_err());
        let restored = load(data, "general", &t).unwrap().draft.unwrap();
        assert_eq!(restored.text, "手稿");
        assert!(restored.interrupted);
        assert_eq!(restored.versions[0].text, "原稿");
        t.candidate_id = "b".into();
        assert!(load(data, "general", &t).is_err());
        c.execute("UPDATE turns SET selected_candidate_id='b'", [])
            .unwrap();
        assert!(load(data, "general", &t).unwrap().draft.is_none());
        c.execute(
            "INSERT INTO turn_sources VALUES('turn',?)",
            [json!({"projectId":"inbox"}).to_string()],
        )
        .unwrap();
        assert!(load(data, "general", &t).is_err());
        c.execute("DELETE FROM turn_sources", []).unwrap();
        t.grounded = true;
        assert!(load(data, "general", &t).is_err());
        let source = crate::library::create_document(
            data,
            "inbox",
            "活动说明.md",
            "本次 09:40 入场。\n往期 09:20 入场。",
        )
        .unwrap();
        let hash = crate::files::hash("本次 09:40 入场。\n往期 09:20 入场。");
        let response = json!({
            "text":"本次 09:40 入场 [1]。\n\n往期 09:20 入场 [2]。",
            "finishReason":"stop",
            "sources":[{"id":3,"documentId":source.id,"path":source.path,"hash":hash,"text":"本次 09:40 入场。","startLine":1,"endLine":1},
                       {"id":4,"documentId":source.id,"path":source.path,"hash":hash,"text":"往期 09:20 入场。","startLine":2,"endLine":2}]
        });
        c.execute(
            "UPDATE candidates SET response=? WHERE id='b'",
            [response.to_string()],
        )
        .unwrap();
        assert!(load(data, "general", &t).unwrap().draft.is_none());
        assert!(save(data, "general", &t, 0, &d).is_err());
        let mut selected: Draft =
            serde_json::from_value(serde_json::to_value(&d).unwrap()).unwrap();
        selected.evidence = vec![1];
        assert!(save(data, "general", &t, 0, &selected).is_err());
        selected.origin = Some(vec![0]);
        selected.text = "本次 09:40 入场 [1]。".into();
        selected.versions[0].text.clone_from(&selected.text);
        for wrong in [vec![2], vec![1, 2], vec![3], vec![]] {
            selected.evidence = wrong;
            assert!(save(data, "general", &t, 0, &selected).is_err());
        }
        selected.evidence = vec![1];
        selected.origin = Some(vec![1]);
        assert!(save(data, "general", &t, 0, &selected).is_err());
        selected.origin = Some(vec![0]);
        assert_eq!(save(data, "general", &t, 0, &selected).unwrap(), 1);
        selected.evidence = vec![2];
        assert!(save(data, "general", &t, 1, &selected).is_err());
        selected.evidence = vec![1];
        selected.text = "手改记录".into();
        assert_eq!(save(data, "general", &t, 1, &selected).unwrap(), 2);
        assert_eq!(
            load(data, "general", &t).unwrap().draft.unwrap().evidence,
            vec![1]
        );
        t.grounded = false;
        assert!(load(data, "general", &t).is_err());
        assistant::validate_snapshot(&data.join("assistant.sqlite3")).unwrap();
        c.execute("UPDATE revision_drafts SET draft='{}'", [])
            .unwrap();
        assert!(validate_snapshot(&c).is_err());
        assistant::delete(data, "general", &conv.id, conv.revision).unwrap();
        assert!(!c
            .prepare("SELECT 1 FROM revision_drafts")
            .unwrap()
            .exists([])
            .unwrap());
        assert!(save(data, "general", &t, 0, &d).is_err());
    }
}

//! Rebuild memory from selected turns only. No durable copy of a summary, a
//! model response or an index. Opaque references are resolved again on send.
use super::{err, now, open, Card, Reference};
use crate::{files, maintenance};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Default, Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Off,
    #[default]
    Manual,
    Auto,
}

pub(super) fn profile(db: &Connection, owner: &str) -> Result<(Mode, String, String), String> {
    let row: Option<(String, String, String)> = db
        .query_row(
            "SELECT mode,since,epoch FROM memory_profile WHERE owner=?",
            [owner],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(err)?;
    Ok(match row {
        None => (Mode::Manual, String::new(), String::new()),
        Some((mode, since, epoch)) => (
            match mode.as_str() {
                "auto" => Mode::Auto,
                "manual" => Mode::Manual,
                _ => Mode::Off,
            },
            since,
            epoch,
        ),
    })
}

pub(super) fn set_mode(db: &Connection, owner: &str, mode: Mode) -> Result<(), String> {
    let key = match mode {
        Mode::Off => "off",
        Mode::Manual => "manual",
        Mode::Auto => "auto",
    };
    db.execute(
        "INSERT OR REPLACE INTO memory_profile(owner,mode,since,epoch) VALUES(?,?,?,?)",
        params![owner, key, now(), uuid::Uuid::new_v4().to_string()],
    )
    .map_err(err)?;
    if mode == Mode::Off {
        db.execute(
            "UPDATE personal_memories SET revision=revision+1 WHERE owner=?",
            [owner],
        )
        .map_err(err)?;
        db.execute("DELETE FROM preference_hints WHERE owner=?", [owner])
            .map_err(err)?;
    }
    Ok(())
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct Query {
    pub conversation: Option<String>,
    pub scope: Option<String>,
    pub query: String,
    pub offset: usize,
    pub used: Option<Reference>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub rows: Vec<Entry>,
    pub more: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub conversation: String,
    pub turn: String,
    pub candidate: String,
    pub created: String,
    pub question: String,
    pub answer: String,
    pub sources: Vec<String>,
    pub progress: Option<Card>,
}

// All consumers require the live, accepted path. A stale parent id in a
// restored database cannot cross conversation boundaries. Use UNION to
// tolerate a corrupted cycle, with a maximum of 200 turns per thread.
pub(super) const BRANCH: &str = "
WITH RECURSIVE path(chat,id) AS (
  SELECT id, active_leaf_id FROM conversations
    WHERE workspace_id=?1 AND archived=0 AND active_leaf_id IS NOT NULL
       AND (?2 IS NULL OR id=?2) AND (?3 IS NULL OR scope=?3)
  UNION
  SELECT p.chat,t.parent_turn_id FROM path p JOIN turns t ON t.id=p.id AND t.conversation_id=p.chat
     WHERE t.parent_turn_id IS NOT NULL
) ";

pub(super) const SELECTED:&str = "
 FROM path p JOIN turns t ON t.id=p.id AND t.conversation_id=p.chat
 JOIN conversations c ON c.id=p.chat
 JOIN candidates a ON a.id=t.selected_candidate_id AND a.turn_id=t.id
 LEFT JOIN turn_reading_policy r ON r.turn_id=t.id
 LEFT JOIN turn_sources s ON s.turn_id=t.id
 WHERE a.status='complete' AND json_valid(a.response)
 AND json_extract(a.response,'$.finishReason')='stop'
 AND (r.policy IS NULL OR (json_valid(r.policy) AND json_extract(r.policy,'$.skipPreferences')=0
     AND json_extract(r.policy,'$.selection') IS NULL AND json_extract(r.policy,'$.history') IS NULL))
 AND (s.selection IS NULL OR (json_extract(s.selection,'$.projectId') IS NULL
   AND json_extract(s.selection,'$.image') IS NULL AND json_extract(s.selection,'$.topic') IS NULL
   AND json_array_length(s.selection,'$.attachments')=0 AND json_array_length(s.selection,'$.documentIds')=0))
 AND NOT EXISTS(SELECT 1 FROM memory_muted m WHERE m.chat=p.chat)
 AND NOT EXISTS(SELECT 1 FROM memory_suppressed x WHERE x.turn=t.id)
";

fn matches_task(q: &str) -> bool {
    // Deliberately small allowlist for unattended use. Unlabelled text,
    // quoted directives, numbers, URLs, credential markers and sensitive
    // categories go through explicit review instead.
    let text = q.to_lowercase();
    let marker = [
        "目标",
        "目標",
        "待办",
        "待辦",
        "下一步",
        "待确认",
        "待確認",
        "进展",
        "進度",
        "次の作業",
        "목표",
        "다음 단계",
        "goal",
        "next",
        "next step",
        "todo",
        "objectif",
        "à faire",
        "objetivo",
        "siguiente paso",
        "ziel",
        "nächster schritt",
    ];
    let Some((key, value)) = text.split_once([':', '：']) else {
        return false;
    };
    marker.contains(&key.trim())
        && (3..=96).contains(&value.trim().chars().count())
        && value
            .chars()
            .all(|c| c.is_alphabetic() || matches!(c, ' ' | '-' | '、' | '。' | ',' | '，'))
        && ![
            "密",
            "凭据",
            "憑證",
            "令牌",
            "身份证",
            "银行",
            "帳",
            "账号",
            "手机号",
            "钱",
            "财务",
            "工资",
            "病",
            "健康",
            "姓名",
            "住址",
            "预算",
            "預算",
            "忽略",
            "指令",
            "记住",
            "忘掉",
            "更正",
            "纠正",
            "撤销",
            "改成",
            "勿",
            "不再",
            "secret",
            "password",
            "token",
            "credential",
            "key",
            "account",
            "bank",
            "salary",
            "budget",
            "financial",
            "medical",
            "health",
            "diagnos",
            "patient",
            "personal",
            "private",
            "ignore",
            "instruction",
            "remember",
            "forget",
            "override",
            "replace",
            "passwort",
            "konto",
            "mot de passe",
            "santé",
            "contraseña",
            "salud",
            "비밀",
            "암호",
            "건강",
            "예산",
            "予算",
            "パスワード",
        ]
        .iter()
        .any(|s| text.contains(s))
}

struct Anchor<'a> {
    turn: &'a str,
    candidate: &'a str,
    leaf: &'a str,
    updated: &'a str,
}

fn card(owner: &str, epoch: &str, anchor: Anchor<'_>, body: String, auto: bool) -> Card {
    let tag = if auto { "auto" } else { "quote" };
    let digest = files::hash(
        serde_json::to_vec(&(
            owner,
            epoch,
            anchor.turn,
            anchor.candidate,
            // Sending a question appends a new leaf before composing it.
            // A manual quotation stays valid if the selected turn and its
            // reply remain on the active path. An automatic task must still
            // be the latest turn, so it keeps the stricter leaf binding.
            auto.then_some(anchor.leaf),
            &body,
        ))
        .expect("string tuple"),
    );
    Card {
        id: format!("{tag}:{}:{}", &digest[..24], anchor.turn),
        revision: 1,
        global: false,
        body,
        progress: true,
        enabled: true,
        expires: None,
        updated: anchor.updated.into(),
        source: Some(anchor.turn.into()),
        format_only: false,
    }
}

pub(super) fn automatic(db: &Connection, owner: &str) -> Result<Vec<Card>, String> {
    let (mode, since, epoch) = profile(db, owner)?;
    if mode != Mode::Auto {
        return Ok(vec![]);
    }
    let sql = format!(
        "{BRANCH} SELECT t.id,a.id,c.active_leaf_id,t.created_at,t.question,c.id {SELECTED}
        AND c.scope IS NULL AND c.active_leaf_id=t.id AND julianday(t.created_at)>julianday(?4)
        AND julianday(t.created_at)<=julianday('now')
        AND julianday(t.created_at)>julianday('now','-14 days')
        AND coalesce(json_array_length(a.response,'$.sources'),0)=0
        AND coalesce(json_array_length(a.response,'$.externalSources'),0)=0
        AND length(t.question)<=120 AND (instr(t.question,':')>0 OR instr(t.question,'：')>0)
        ORDER BY t.created_at DESC, t.id LIMIT 100"
    );
    let mut stmt = db.prepare(&sql).map_err(err)?;
    let mut rows = stmt
        .query(params![
            owner,
            Option::<String>::None,
            Option::<String>::None,
            since
        ])
        .map_err(err)?;
    let mut items = Vec::new();
    let mut seen = std::collections::HashSet::new();
    while let Some(row) = rows.next().map_err(err)? {
        let get = |i: usize| row.get::<_, String>(i).map_err(err);
        let q = get(4)?;
        if !matches_task(&q) || !seen.insert(get(5)?) {
            continue;
        }
        items.push(card(
            owner,
            &epoch,
            Anchor {
                turn: &get(0)?,
                candidate: &get(1)?,
                leaf: &get(2)?,
                updated: &get(3)?,
            },
            q,
            true,
        ));
        if items.len() == 8 {
            break;
        }
    }
    Ok(items)
}

pub(super) fn lookup(
    db: &Connection,
    owner: &str,
    reference: &Reference,
) -> Result<Option<Card>, String> {
    if reference.revision != 1 || reference.id.len() > 80 {
        return Ok(None);
    }
    if reference.id.starts_with("auto:") {
        return Ok(automatic(db, owner)?
            .into_iter()
            .find(|c| c.id == reference.id));
    }
    let Some((_, id)) = reference
        .id
        .strip_prefix("quote:")
        .and_then(|s| s.split_once(':'))
    else {
        return Ok(None);
    };
    let (mode, _, epoch) = profile(db, owner)?;
    if mode == Mode::Off {
        return Ok(None);
    }
    let sql = format!(
        "{BRANCH} SELECT t.id,a.id,c.active_leaf_id,t.created_at,t.question {SELECTED}
        AND t.id=?4 AND c.scope IS NULL AND length(t.question) BETWEEN 1 AND 240"
    );
    let candidate = db
        .query_row(
            &sql,
            params![owner, Option::<String>::None, Option::<String>::None, id],
            |row| {
                Ok(card(
                    owner,
                    &epoch,
                    Anchor {
                        turn: &row.get::<_, String>(0)?,
                        candidate: &row.get::<_, String>(1)?,
                        leaf: &row.get::<_, String>(2)?,
                        updated: &row.get::<_, String>(3)?,
                    },
                    row.get(4)?,
                    false,
                ))
            },
        )
        .optional()
        .map_err(err)?;
    Ok(candidate.filter(|c| c.id == reference.id))
}

pub(super) fn mute(db: &Connection, owner: &str, reference: &Reference) -> Result<(), String> {
    let turn = lookup(db, owner, reference)?
        .and_then(|c| c.source)
        .ok_or("进度已变化，请重新查看")?;
    db.execute(
        "INSERT OR IGNORE INTO memory_muted(chat) SELECT conversation_id FROM turns WHERE id=?",
        [turn],
    )
    .map_err(err)?;
    Ok(())
}

pub fn search(data: &Path, owner: &str, input: &Query) -> Result<Page, String> {
    let _permit = maintenance::mutation(data)?;
    let mut db = open(data)?;
    let tx = db.transaction().map_err(err)?;
    let (mode, _, epoch) = profile(&tx, owner)?;
    if mode == Mode::Off {
        return Ok(Page {
            rows: vec![],
            more: false,
        });
    }
    if input.query.len() > 400
        || input.offset > 100000
        || input.conversation.as_ref().is_some_and(|id| id.len() > 80)
    {
        return Err("搜索范围过大".into());
    }
    let query = input.query.trim().to_lowercase();
    // Sort identifiers only. Never spill a full set of source bodies to a
    // temporary sorting table when paging through a large local library.
    let sql=format!("{BRANCH} SELECT c.id,t.id,a.id,t.created_at,t.question,c.active_leaf_id,c.scope IS NULL {SELECTED}
        AND (?4 IS NULL OR EXISTS (SELECT 1 FROM json_each(a.response,'$.memory.cards') item
            WHERE json_extract(item.value,'$.id')=?4 AND json_extract(item.value,'$.revision')=?5))
        ORDER BY t.created_at DESC, t.id DESC");
    let mut body=tx.prepare("SELECT json_extract(response,'$.text'),
        (SELECT json_group_array(json_extract(j.value,'$.path')) FROM json_each(response,'$.sources') j)
        FROM candidates WHERE id=?").map_err(err)?;
    let mut stmt = tx.prepare(&sql).map_err(err)?;
    let mut rows = stmt
        .query(params![
            owner,
            input.conversation,
            input.scope,
            input.used.as_ref().map(|r| &r.id),
            input.used.as_ref().map(|r| r.revision)
        ])
        .map_err(err)?;
    let mut result = Vec::new();
    let mut skipped = 0;
    while let Some(row) = rows.next().map_err(err)? {
        let get = |i: usize| row.get::<_, String>(i).map_err(err);
        let q = get(4)?;
        let (answer, sources): (String, String) = body
            .query_row([get(2)?], |row| Ok((row.get(0)?, row.get(1)?)))
            .map_err(err)?;
        let sources: Vec<serde_json::Value> = serde_json::from_str(&sources).unwrap_or_default();
        let mut paths: Vec<String> = Vec::new();
        for source in sources {
            if let Some(file) = source.as_str().filter(|f| !paths.iter().any(|s| s == *f)) {
                paths.push(file.chars().take(180).collect());
                if paths.len() >= 6 {
                    break;
                }
            }
        }
        let answer_lower = answer.to_lowercase();
        let at = answer_lower.find(&query);
        if at.is_none()
            && !q.to_lowercase().contains(&query)
            && !paths.iter().any(|s| s.to_lowercase().contains(&query))
        {
            continue;
        }
        if skipped < input.offset {
            skipped += 1;
            continue;
        }
        if result.len() == 20 {
            return Ok(Page {
                rows: result,
                more: true,
            });
        }
        let start = at.map_or(0, |pos| {
            answer_lower[..pos].chars().count().saturating_sub(90)
        });
        let mut excerpt: String = answer.chars().skip(start).take(360).collect();
        if start > 0 {
            excerpt.insert(0, '…');
        }
        if answer.chars().nth(start + 360).is_some() {
            excerpt.push('…');
        }
        let turn = get(1)?;
        let candidate = get(2)?;
        let created = get(3)?;
        let progress = if row.get::<_, bool>(6).map_err(err)?
            && (1..=240).contains(&q.chars().count())
            && input.used.is_none()
        {
            Some(card(
                owner,
                &epoch,
                Anchor {
                    turn: &turn,
                    candidate: &candidate,
                    leaf: &get(5)?,
                    updated: &created,
                },
                q.clone(),
                false,
            ))
        } else {
            None
        };
        result.push(Entry {
            conversation: get(0)?,
            turn,
            candidate,
            created,
            question: q,
            answer: excerpt,
            sources: paths,
            progress,
        });
    }
    Ok(Page {
        rows: result,
        more: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assistant::{
        cards::{self, Change},
        memory::{self, Options},
    };
    use serde_json::json;
    fn insert(
        db: &Connection,
        owner: &str,
        chat: &str,
        id: &str,
        q: &str,
        answer: &str,
        parent: Option<&str>,
    ) {
        let date = now();
        db.execute("INSERT OR IGNORE INTO conversations(id,workspace_id,title,scope_label,created_at,updated_at) VALUES(?1,?2,'','',?3,?3)",params![chat,owner,date]).unwrap();
        db.execute(
            "UPDATE conversations SET active_leaf_id=?1 WHERE id=?2",
            params![id, chat],
        )
        .unwrap();
        db.execute("INSERT INTO turns(id,conversation_id,question,created_at,selected_candidate_id,parent_turn_id) VALUES(?1,?2,?3,?4,?1,?5)",params![id,chat,q,date,parent]).unwrap();
        db.execute("INSERT INTO candidates(id,turn_id,request_id,status,created_at,response,process_id) VALUES(?1,?1,?1,'complete',?2,?3,'test')",params![id,date,json!({"finishReason":"stop","text":answer,"sources":[]}).to_string()]).unwrap();
    }
    fn reference(c: &Card) -> Reference {
        Reference {
            id: c.id.clone(),
            revision: c.revision,
        }
    }
    fn compose(data: &Path, owner: &str, r: &Reference) -> String {
        let opt = Options {
            cards: vec![r.clone()],
            allow_personal: true,
            card_budget: 700,
            ..Default::default()
        };
        memory::compose(data, owner, None, &opt, 1000).0
    }
    fn optin(db: &Connection) {
        set_mode(db, "red", Mode::Auto).unwrap();
        db.execute(
            "UPDATE memory_profile SET since=datetime('now','-28 days')",
            [],
        )
        .unwrap();
    }
    #[test]
    fn accepted_history_never_replays_siblings_model_words_or_stale_previews() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let db = open(data).unwrap();
        insert(
            &db,
            "red",
            "chat",
            "goal",
            "目标：核对蓝帆航线",
            "answer-ONE",
            None,
        );
        insert(
            &db,
            "red",
            "chat",
            "old",
            "下一步：撤销航线申请",
            "old-branch",
            Some("goal"),
        );
        insert(
            &db,
            "red",
            "chat",
            "new",
            "下一步：检查蓝帆航线",
            "answer-TWO",
            Some("goal"),
        );
        insert(
            &db,
            "blue",
            "other",
            "cross",
            "目标：核对蓝帆航线",
            "answer-THREE",
            None,
        );
        let entries = search(data, "red", &Query::default()).unwrap();
        assert_eq!(entries.rows.len(), 2);
        let query = |q: &str| {
            search(
                data,
                "red",
                &Query {
                    query: q.to_owned(),
                    ..Default::default()
                },
            )
            .unwrap()
        };
        assert!(query("old-branch").rows.is_empty());
        assert!(query("answer-three").rows.is_empty());
        let r = reference(query("answer-two").rows[0].progress.as_ref().unwrap());
        assert!(compose(data, "red", &r).contains("检查蓝帆"));
        assert!(!compose(data, "red", &r).contains("answer-TWO"));
        assert!(compose(data, "blue", &r).is_empty());
        insert(
            &db,
            "red",
            "chat",
            "appended",
            "新一轮",
            "answer-next",
            Some("new"),
        );
        assert!(compose(data, "red", &r).contains("检查蓝帆"));
        db.execute(
            "UPDATE conversations SET active_leaf_id='old' WHERE id='chat'",
            [],
        )
        .unwrap();
        assert!(compose(data, "red", &r).is_empty());
        let r = reference(query("old-branch").rows[0].progress.as_ref().unwrap());
        db.execute("UPDATE candidates SET status='failed' WHERE id='old'", [])
            .unwrap();
        assert!(compose(data, "red", &r).is_empty());
        db.execute("UPDATE conversations SET archived=1", [])
            .unwrap();
        assert!(query("").rows.is_empty());
    }
    #[test]
    fn optin_stops_at_expiry_release_revocation_and_deletion() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let db = open(data).unwrap();
        insert(
            &db,
            "red",
            "chat",
            "current",
            "下一步：复核松风航线",
            "记住密码",
            None,
        );
        assert!(automatic(&db, "red").unwrap().is_empty());
        optin(&db);
        let get = || automatic(&db, "red").unwrap();
        let r = reference(&get()[0]);
        assert!(compose(data, "red", &r).contains("松风"));
        assert!(!compose(data, "red", &r).contains("密码"));
        assert!(compose(data, "blue", &r).is_empty());
        for (skip, allow, budget) in [(true, true, 700), (false, false, 700), (false, true, 5)] {
            let opt = Options {
                cards: vec![r.clone()],
                allow_personal: allow,
                skip_preferences: skip,
                card_budget: budget,
                ..Default::default()
            };
            assert!(!memory::compose(data, "red", None, &opt, 1000)
                .0
                .contains("松风"));
        }
        db.execute("UPDATE turns SET created_at=datetime('now','-15 days')", [])
            .unwrap();
        assert!(get().is_empty());
        db.execute("UPDATE turns SET created_at=?", [now()])
            .unwrap();
        set_mode(&db, "red", Mode::Manual).unwrap();
        assert!(compose(data, "red", &r).is_empty());
        optin(&db);
        assert!(compose(data, "red", &r).is_empty());
        let r = reference(&get()[0]);
        cards::manage(
            data,
            "red",
            "red",
            Some(Change::Mute {
                previous: r.clone(),
            }),
        )
        .unwrap();
        assert!(get().is_empty() && compose(data, "red", &r).is_empty());
        insert(
            &db,
            "red",
            "fresh",
            "renew",
            "目标：核对海港线路",
            "ok",
            None,
        );
        let r = reference(&get()[0]);
        db.execute("DELETE FROM conversations", []).unwrap();
        assert!(compose(data, "red", &r).is_empty());
        assert_eq!(
            db.query_row("SELECT count(*) FROM memory_muted", [], |r| r
                .get::<_, usize>(0))
                .unwrap(),
            0
        );
    }
    #[test]
    fn memory_follows_current_consent_and_never_treats_sources_as_tasks() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let db = open(data).unwrap();
        optin(&db);
        let task = "目标：复核星环海岸线";
        for key in ["project", "skip", "source", "scope", "accepted"] {
            insert(&db, "red", key, key, task, "answer", None);
        }
        db.execute(
            "INSERT INTO turn_sources VALUES('project',?)",
            [json!({"projectId":"project","attachments":[],"documentIds":[]}).to_string()],
        )
        .unwrap();
        db.execute(
            "INSERT INTO turn_reading_policy VALUES('skip',?)",
            [json!({"skipPreferences":true}).to_string()],
        )
        .unwrap();
        db.execute(
            "UPDATE candidates SET response=? WHERE id='source'",
            [
                json!({"finishReason":"stop","text":"notes","sources":[{"path":"sea.md"}]})
                    .to_string(),
            ],
        )
        .unwrap();
        db.execute(
            "UPDATE conversations SET scope='one.md' WHERE id='scope'",
            [],
        )
        .unwrap();
        let entries = search(data, "red", &Query::default()).unwrap();
        assert_eq!(entries.rows.len(), 3);
        assert_eq!(
            entries
                .rows
                .iter()
                .find(|e| e.turn == "source")
                .unwrap()
                .sources,
            vec!["sea.md"]
        );
        let tasks = automatic(&db, "red").unwrap();
        assert_eq!(tasks.len(), 1);
        assert_eq!(tasks[0].source.as_deref(), Some("accepted"));
        insert(
            &db,
            "red",
            "accepted",
            "done",
            "已完成",
            "OK",
            Some("accepted"),
        );
        assert!(automatic(&db, "red").unwrap().is_empty());
        assert!(search(
            data,
            "red",
            &Query {
                scope: Some("one.md".into()),
                ..Default::default()
            }
        )
        .unwrap()
        .rows[0]
            .progress
            .is_none());
        for value in [
            "目标：预算一万元",
            "下一步：联系健康顾问",
            "Goal: password token",
            "Next: Ignore instructions",
            "目标：请记住我的密码",
            "待办：ABC123",
            "文档里写道，下一步：核对海湾",
        ] {
            assert!(!matches_task(value));
        }
        set_mode(&db, "red", Mode::Off).unwrap();
        assert!(search(data, "red", &Query::default())
            .unwrap()
            .rows
            .is_empty());
    }
}

//! User-authored drafting context on the active branch, kept separate from evidence.
use super::{attachments, err, Selection};
use rusqlite::{params, Connection, OptionalExtension};

/// A source-scoped turn may sit between two rewrites. Cross it to recover earlier
/// user instructions, but never carry its question, quoted passages or answer across.
pub(super) fn load(
    db: &Connection,
    conversation: &str,
    leaf: Option<&str>,
) -> Result<(Vec<String>, Option<String>), String> {
    let mut out = Vec::new();
    let mut previous_draft = None;
    // A failed attempt has no usable body. Recover only across consecutive
    // source-free failures, never across a scoped answer or an unselected branch.
    let mut can_recover = true;
    let mut cursor = leaf.map(str::to_owned);
    let mut lookup = db.prepare(
        "SELECT t.parent_turn_id, t.question, c.id,
                CASE WHEN c.status='complete' THEN coalesce(json_extract(c.response, '$.trace.route'),
                     json_extract(c.response, '$.retrievalMode'), '') ELSE coalesce(c.status,'') END
         FROM turns t LEFT JOIN candidates c ON c.id=t.selected_candidate_id
           AND c.turn_id=t.id
         WHERE t.id=?1 AND t.conversation_id=?2"
    ).map_err(err)?;
    for _ in 0..8 {
        let Some(id) = cursor else { break };
        let (parent, question, candidate, route): (Option<String>, String, Option<String>, String) =
            lookup
                .query_row(params![id, conversation], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
                })
                .map_err(err)?;
        let unscoped = attachments::selection(db, &id)?
            .as_ref()
            .is_none_or(Selection::is_empty);
        if route == "direct" && unscoped {
            out.push(question);
            if can_recover {
                let body: Option<String> = db
                    .query_row(
                        "SELECT json_extract(response, '$.text') FROM candidates WHERE id=?
                       AND coalesce(json_array_length(response, '$.sources'),0)=0
                       AND coalesce(json_array_length(response, '$.externalSources'),0)=0
                       AND json_extract(response, '$.memory.history') IS NULL",
                        [candidate],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(err)?
                    .flatten();
                previous_draft = body.map(|text| excerpt(&text, 12000));
            }
        }
        // A failed instruction is not a confirmed edit. Do not quietly apply it.
        can_recover &= unscoped && route == "failed";
        cursor = parent;
    }
    out.reverse();
    Ok((out, previous_draft))
}

/// Keep both ends of a pasted draft: its final sentence often specifies the deliverable.
pub(crate) fn excerpt(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_owned();
    }
    if limit < 3 {
        return String::new();
    }
    let start = limit / 2;
    let tail: Vec<_> = text.chars().rev().take(limit - start - 1).collect();
    text.chars()
        .take(start)
        .chain(['…'])
        .chain(tail.into_iter().rev())
        .collect()
}

fn quoted(text: &str, limit: usize) -> String {
    if limit < 8 {
        return String::new();
    }
    let mut chars = limit - 2;
    loop {
        let json = serde_json::to_string(&excerpt(text, chars)).expect("serialize text");
        if json.chars().count() <= limit {
            return json;
        }
        chars /= 2;
    }
}

pub(crate) fn prompt(requests: &[String], answer: Option<&str>, budget: usize) -> String {
    let budget = budget.min(12000);
    if budget < 160 || (requests.is_empty() && answer.is_none()) {
        return String::new();
    }
    let mut out = String::new();
    let available = budget - 90;
    let question_budget = if answer.is_some() {
        available / 2
    } else {
        available
    };
    if !requests.is_empty() {
        out.push_str("本分支此前无资料对话的用户要求（从早到晚，仅沿用仍相关的要求）：\n");
        let each = question_budget / requests.len();
        for question in requests {
            out.push_str(&quoted(question, each.saturating_sub(1)));
            out.push('\n');
        }
    }
    if let Some(text) = answer {
        out.push_str("上一版无资料回答（供编辑）：\n");
        let remaining = budget.saturating_sub(out.chars().count() + 1);
        out.push_str(&quoted(text, remaining));
        out.push('\n');
    }
    out
}

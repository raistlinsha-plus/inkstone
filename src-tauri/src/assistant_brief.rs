//! User-authored drafting context on the active branch, kept separate from evidence.
use super::{attachments, err, Selection};
use rusqlite::{params, Connection, OptionalExtension};

#[derive(Clone, Debug, Default)]
pub(crate) struct History {
    pub requests: Vec<String>,
    pub previous_answer: Option<String>,
    pub exchanges: Vec<(String, String)>,
    pub turn_numbers: Vec<usize>,
    pub seen: usize,
}

#[derive(Default)]
pub(crate) struct Window {
    pub messages: Vec<(String, String)>,
    pub chars: usize,
    pub shortened: bool,
    pub ordinals: String,
}

/// Allocate unused space from short pairs to longer conversations, keeping both
/// ends of oversized messages. Only complete pairs are sent in chronological order.
pub(crate) fn within_budget(pairs: &[(String, String)], budget: usize) -> Window {
    let mut window = Window::default();
    let count = pairs.len().min(budget / 96);
    let chosen = &pairs[pairs.len() - count..];
    let costs: Vec<_> = chosen
        .iter()
        .map(|(q, a)| q.chars().count() + a.chars().count())
        .collect();
    let mut sorted = costs.clone();
    sorted.sort_unstable();
    let mut spare = budget;
    let mut cap = budget;
    for (at, cost) in sorted.iter().enumerate() {
        cap = spare / (count - at);
        if *cost > cap {
            break;
        }
        spare -= cost;
    }
    for ((q, a), cost) in chosen.iter().zip(costs) {
        if cost <= cap {
            window.messages.push((q.clone(), a.clone()));
            window.chars += cost;
        } else {
            let q_chars = q.chars().count();
            let a_chars = cost - q_chars;
            let q_budget = (cap / 3).max(cap.saturating_sub(a_chars)).min(q_chars);
            let (q, a) = (excerpt(q, q_budget), excerpt(a, cap - q_budget));
            window.chars += q.chars().count() + a.chars().count();
            window.messages.push((q, a));
            window.shortened = true;
        }
    }
    window
}

/// Send real branch ordinals as system metadata and preserve the original role content.
pub(crate) fn numbered_window(
    pairs: &[(String, String)],
    numbers: &[usize],
    budget: usize,
) -> Window {
    if numbers.len() != pairs.len() {
        return Window::default();
    }
    let heading = "历史问答按先后顺序分别对应当前分支的";
    let tags: Vec<_> = numbers.iter().map(|n| format!("第{n}轮")).collect();
    let reserve =
        heading.chars().count() + tags.iter().map(|s| s.chars().count() + 1).sum::<usize>() + 4;
    let mut window = within_budget(pairs, budget.saturating_sub(reserve));
    if !window.messages.is_empty() {
        let included = &tags[tags.len() - window.messages.len()..];
        window.ordinals = format!("\n{heading}{}。", included.join("、"));
    }
    window
}

/// Resolve explicit conversation references without treating a document section,
/// a numbered item, or a round of interviews as a prior message.
pub(crate) fn cited_turns(question: &str) -> Vec<usize> {
    let lower = question.to_lowercase();
    let mut turns = Vec::new();
    let mut remember = |index| {
        if !turns.contains(&index) {
            turns.push(index);
        }
    };
    for fragment in lower.split('第').skip(1) {
        let numeral = fragment.trim_start();
        let end = numeral.find(|c: char| !(c.is_ascii_digit() || "零一二三四五六七八九十".contains(c)))
            .unwrap_or(numeral.len());
        let tail = numeral[end..].trim_start();
        let unit = ["轮", "条回复", "次回复", "个回答", "条回答"].into_iter().find_map(|u| tail.strip_prefix(u));
        if let Some(tail) = unit {
            if ["面试", "审批", "评审", "会议", "测试", "比赛", "招标", "融资", "采样", "实验", "投票", "复核"]
                .iter().any(|term| tail.trim_start().starts_with(term)) {
                continue;
            }
            if let Some(index) = crate::assistant_runtime::reading::ordinal_number(&numeral[..end]) {
                remember(index);
            }
        }
    }
    let words: Vec<_> = lower.split(|c:char| !c.is_ascii_alphanumeric()).filter(|s| !s.is_empty()).collect();
    let ordinal = |word: &str| match word {
        "one" | "first" => Some(1), "two" | "second" => Some(2), "three" | "third" => Some(3),
        "four" | "fourth" => Some(4), "five" | "fifth" => Some(5), "six" | "sixth" => Some(6),
        "seven" | "seventh" => Some(7), "eight" | "eighth" => Some(8), "nine" | "ninth" => Some(9),
        "ten" | "tenth" => Some(10), s => s.trim_end_matches(|c: char| c.is_ascii_alphabetic()).parse::<usize>().ok().filter(|i| *i > 0),
    };
    for pair in words.windows(2) {
        if matches!(pair[0], "turn" | "reply" | "response") {
            if let Some(i) = ordinal(pair[1]) { remember(i); }
        } else if matches!(pair[1], "turn" | "reply" | "response") {
            if let Some(i) = ordinal(pair[0]) { remember(i); }
        }
    }
    turns
}

/// Resolve a single numbered option in a cited answer. Keep multiline item
/// descriptions intact and leave ambiguous or nested lists to normal chat.
pub(crate) fn cited_option<'a>(question: &str, answer: &'a str) -> Option<&'a str> {
    let mut wanted = question.split('第').skip(1).filter_map(|fragment| {
        let end = fragment.find(|c: char| !(c.is_ascii_digit() || "零一二两三四五六七八九十".contains(c)))?;
        let tail = fragment[end..].trim_start();
        ["个方案", "项方案", "个选项", "个提案", "条路线", "条线路", "个主意"].iter()
            .any(|unit| tail.starts_with(unit)).then(|| crate::assistant_runtime::reading::ordinal_number(&fragment[..end])).flatten()
    });
    let index = wanted.next()?;
    if index == 0 || wanted.next().is_some() { return None; }
    let mut items = Vec::new();
    let mut offset = 0;
    for line in answer.split_inclusive('\n') {
        let digits = line.trim_start().chars().take_while(char::is_ascii_digit).count();
        let text = line.trim_start();
        if digits > 0 && text[digits..].starts_with(['.', '、', ')', '）']) {
            if text.len() != line.len() || text[..digits].parse::<usize>().ok()? != items.len()+1 {
                return None;
            }
            items.push(offset);
        }
        offset += line.len();
    }
    if items.len() < 2 { return None; }
    let start = *items.get(index-1)?;
    Some(answer[start..items.get(index).copied().unwrap_or(answer.len())].trim_end())
}

/// A requested exchange must reach the model intact. Prefer it over unrelated
/// recent messages when fair allocation would cut out the middle of its list.
pub(crate) fn requested_window(
    pairs: &[(String,String)], numbers: &[usize], targets: &[usize], budget: usize,
) -> Result<Window, usize> {
    let all = numbered_window(pairs, numbers, budget);
    if targets.is_empty() { return Ok(all); }
    let mut positions = Vec::new();
    for n in targets {
        let at = numbers.iter().position(|i| i == n).filter(|i| *i < pairs.len()).ok_or(*n)?;
        positions.push(at);
    }
    let omitted = pairs.len().saturating_sub(all.messages.len());
    if positions.iter().all(|&at| at.checked_sub(omitted)
        .and_then(|i| all.messages.get(i)) == Some(&pairs[at])) {
        return Ok(all);
    }
    positions.sort_unstable();
    let chosen: Vec<_> = positions.iter().map(|&i| pairs[i].clone()).collect();
    let ids: Vec<_> = positions.iter().map(|&i| numbers[i]).collect();
    let window = numbered_window(&chosen, &ids, budget);
    if window.shortened || window.messages.len() != chosen.len() {
        Err(targets[0])
    } else {
        Ok(window)
    }
}

/// A source-scoped turn may sit between two rewrites. Cross it to recover earlier
/// user instructions, but never carry its question, quoted passages or answer across.
pub(super) fn load(
    db: &Connection,
    conversation: &str,
    leaf: Option<&str>,
    requested_turns: &[usize],
) -> Result<History, String> {
    let mut history = History::default();
    let mut contiguous = true;
    // A failed attempt has no usable body. Recover only across consecutive
    // source-free failures, never across a scoped answer or an unselected branch.
    let mut can_recover = true;
    let mut cursor = leaf.map(str::to_owned);
    // The UI counts all turns on the selected path. Read only parent IDs to establish the ordinal.
    let branch_length:usize = db.query_row(
        "WITH RECURSIVE lineage(id,parent) AS (
            SELECT id,parent_turn_id FROM turns WHERE id=?1 AND conversation_id=?2
            UNION SELECT t.id,t.parent_turn_id FROM turns t JOIN lineage l ON l.parent=t.id WHERE t.conversation_id=?2
        ) SELECT COUNT(*) FROM lineage",params![leaf,conversation],|r|r.get(0)).map_err(err)?;
    let mut lookup = db.prepare(
        "SELECT t.parent_turn_id, t.question, c.id,
                CASE WHEN c.status='complete' THEN coalesce(json_extract(c.response, '$.trace.route'),
                     json_extract(c.response, '$.retrievalMode'), '') ELSE coalesce(c.status,'') END
         FROM turns t LEFT JOIN candidates c ON c.id=t.selected_candidate_id
           AND c.turn_id=t.id
         WHERE t.id=?1 AND t.conversation_id=?2"
    ).map_err(err)?;
    for depth in 0..super::MAX_TURNS {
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
        // A normal conversation turn may sit in a document sidebar or retain
        // a dormant source chip. Check what was actually sent and returned.
        let ordinal = branch_length.saturating_sub(depth as usize);
        let explicitly_requested = requested_turns.contains(&ordinal);
        if route == "direct" {
            let body: Option<String> = db
                .query_row(
                    "SELECT json_extract(response, '$.text') FROM candidates WHERE id=?
                       AND coalesce(json_extract(response, '$.finishReason'),'stop')='stop'
                       AND coalesce(json_array_length(response, '$.sources'),0)=0
                       AND coalesce(json_array_length(response, '$.externalSources'),0)=0
                       AND json_extract(response, '$.memory.history') IS NULL",
                    [candidate],
                    |r| r.get(0),
                )
                .optional()
                .map_err(err)?
                .flatten();
            if let Some(body) = body {
                if can_recover {
                    history.previous_answer = Some(excerpt(&body, 12000));
                }
                if depth < 8 {
                    history.requests.push(question.clone());
                }
                if contiguous || explicitly_requested {
                    history.seen += 1;
                    if explicitly_requested && history.exchanges.len() == 32 {
                        // Keep the persisted 32-turn context limit. Displace the
                        // oldest unrequested pair before adding this exact target.
                        if let Some(at) = history.turn_numbers.iter().rposition(|n| !requested_turns.contains(n)) {
                            history.turn_numbers.remove(at);
                            history.exchanges.remove(at);
                        }
                    }
                    if history.exchanges.len() < 32 {
                        history.turn_numbers.push(ordinal);
                        history.exchanges.push((question, body));
                    }
                }
            } else {
                contiguous = false;
            }
        } else if !(unscoped && route == "failed") {
            contiguous = false;
        }
        // Only a turn the user named may cross an intervening source-scoped
        // answer. Its candidate still has to satisfy the source-free checks.
        if depth >= 7 && !contiguous && !requested_turns.iter().any(|n| *n < ordinal) {
            break;
        }
        // A failed instruction is not a confirmed edit. Do not quietly apply it.
        can_recover &= unscoped && route == "failed";
        cursor = parent;
    }
    history.requests.reverse();
    history.exchanges.reverse();
    history.turn_numbers.reverse();
    Ok(history)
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

#[cfg(test)]
mod turn_references {
    use super::*;

    #[test]
    fn resolves_conversation_indices_without_confusing_item_indices_and_rounds_of_testing() {
        assert_eq!(cited_turns("把第二轮的第三个方案和第 11 轮核对"), [2, 11]);
        assert_eq!(cited_turns("Rewrite item 3 from the second reply and turn eight."), [2, 8]);
        assert!(cited_turns("按第三轮面试的安排起草通知").is_empty());
    }

    #[test]
    fn extracts_an_intact_numbered_option_only_from_unambiguous_lists() {
        let answer = "1. 灯具\n2. 印章\n适用于夜班。\n3. 托盘";
        assert_eq!(cited_option("把第一轮的第二个方案改成回信", answer), Some("2. 印章\n适用于夜班。"));
        assert!(cited_option("第二个方案和第三个方案", answer).is_none());
        assert!(cited_option("第九个方案", answer).is_none());
        assert!(cited_option("第二个方案", "1. 灯具\n   1. 细则\n2. 印章").is_none());
    }

    #[test]
    fn referenced_reply_keeps_middle_items_and_its_real_branch_number() {
        let pairs = vec![
            ("old".into(), "1".repeat(600)), ("named".into(), format!("{}CENTER{}", "a".repeat(80), "b".repeat(80))),
            ("recent".into(), "z".repeat(850)),
        ];
        let w = requested_window(&pairs, &[3, 6, 7], &[6], 280).unwrap();
        assert_eq!(w.messages, pairs[1..2]);
        assert!(w.ordinals.contains("第6轮"));
        assert!(requested_window(&pairs, &[3, 6, 7], &[4], 16000).is_err());
        assert!(requested_window(&pairs, &[3, 6, 7], &[6], 125).is_err());
    }
}


#[test]
fn only_finished_direct_answers_can_supply_history_or_a_previous_answer() {
    let db = Connection::open_in_memory().unwrap();
    db.execute_batch("CREATE TABLE turns(id TEXT, parent_turn_id TEXT, conversation_id TEXT, question TEXT, selected_candidate_id TEXT);
        CREATE TABLE candidates(id TEXT, turn_id TEXT, status TEXT, response TEXT);
        CREATE TABLE turn_sources(turn_id TEXT,selection TEXT);
        INSERT INTO turns VALUES('t',NULL,'c','Question','a');").unwrap();
    for (reason, status, eligible) in [
        ("stop", "complete", true),
        ("length", "complete", false),
        ("interrupted", "failed", false),
        ("content_filter", "complete", false),
        ("unknown", "complete", false),
    ] {
        db.execute("DELETE FROM candidates", []).unwrap();
        let body = serde_json::json!({"text":"Answer","trace":{"route":"direct"},"finishReason":reason});
        db.execute(
            "INSERT INTO candidates VALUES('a','t',?1,?2)",
            params![status, body.to_string()],
        ).unwrap();
        for requested in [&[][..], &[1][..]] {
            let history = load(&db, "c", Some("t"), requested).unwrap();
            assert_eq!(!history.exchanges.is_empty(), eligible, "{reason}");
            assert_eq!(history.previous_answer.is_some(), eligible, "{reason}");
            assert_eq!(!history.requests.is_empty(), eligible, "{reason}");
        }
    }
}

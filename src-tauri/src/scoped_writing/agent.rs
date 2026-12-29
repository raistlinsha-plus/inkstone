//! Models may select read tools by producing one typed JSON plan. They receive
//! only the goal and number of sources. The host executes within the reviewed,
//! saved excerpts, then pauses for approval before sending any material.
use super::*;
use rusqlite::params;
use serde_json::json;
use uuid::Uuid;

pub(super) const PLAN: &str = r#"Select up to six local read-only tools to find source lines for the user's goal. Return ONLY JSON {"tools":[{"name":"search","term":"short literal keyword"},{"name":"changes"},{"name":"tasks"}]}. Available names: search (one literal term from goal), changes (corrections and version differences), tasks (action and completion markers), terms (amounts, dates, ownership and constraints), cards (card excerpts and source references), read (first lines). Each may optionally take a one-based integer source number. Omit source to inspect all selected documents. Use read as the last resort. Never generate a URL, filepath, command, write, or answer."#;
const LIMIT: &str =
    "已达本次整理上限，请手动核对。 / Review manually. Request or tool limit reached.";
const FORMAT:&str="模型未返回支持的只读工具，请手动选择依据。 / No supported read tools. Select evidence manually.";

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Tasks {
    tools: Vec<Tool>,
}
#[derive(Deserialize, Serialize, Hash, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Tool {
    name: String,
    term: Option<String>,
    source: Option<usize>,
}

fn parse(raw: &str, n: usize) -> Result<Vec<Tool>, String> {
    let raw = raw.trim();
    let data = raw
        .strip_prefix("\x60\x60\x60json")
        .or_else(|| raw.strip_prefix("\x60\x60\x60"))
        .unwrap_or(raw);
    let plan: Tasks =
        serde_json::from_str(data.trim().trim_end_matches("\x60\x60\x60")).map_err(|_| FORMAT)?;
    if !(1..=6).contains(&plan.tools.len()) {
        return Err(FORMAT.into());
    }
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for mut tool in plan.tools {
        if tool.source.is_some_and(|i| !(1..=n).contains(&i)) {
            return Err(FORMAT.into());
        }
        match tool.name.as_str() {
            "search" => {
                let term = tool.term.take().ok_or(FORMAT)?.trim().to_lowercase();
                if term.is_empty() || term.chars().count() > 64 || term.contains(['\n', '\r']) {
                    return Err(FORMAT.into());
                }
                tool.term = Some(term);
            }
            "tasks" | "terms" | "changes" | "cards" | "read" if tool.term.is_none() => (),
            _ => return Err(FORMAT.into()),
        }
        if seen.insert(serde_json::to_string(&tool).map_err(|_| FORMAT)?) {
            out.push(tool)
        }
    }
    Ok(out)
}
fn hit(tool: &Tool, line: &str, source: &Source) -> bool {
    let line = line.to_lowercase();
    let any = |terms: &[&str]| terms.iter().any(|t| line.contains(t));
    match tool.name.as_str() {
        "search" => tool.term.as_deref().is_some_and(|term| line.contains(term)),
        "tasks" => any(&[
            "[ ]", "[x]", "负责", "待办", "需要", "务必", "请", "通知", "跟进", "完成", "task",
            "todo", "action", "must ", "please ",
        ]),
        "terms" => {
            line.chars().any(|c| c.is_numeric())
                || any(&[
                    "负责", "确认", "条件", "预算", "费用", "仅在", "除非", "不得", "周", "if ",
                    "only ", "unless", "due ",
                ])
        }
        "changes" => any(&[
            "更正",
            "取代",
            "更新",
            "修订",
            "新通知",
            "撤回",
            "原定",
            "取消",
            "作废",
            "改为",
            "改在",
            "改至",
            "不再",
            "无需",
            "变更",
            "correction",
            "revised",
            "cancel",
            "instead",
            "updated",
        ]),
        "cards" => {
            source.path.to_lowercase().ends_with(".card.md")
                || any(&["inkstone-source:", "inkstone-card:", ".card.md", "知识卡片"])
        }
        "read" => true,
        _ => false,
    }
}

// Debit atomically before the external request, including failed and stopped
// attempts. No prompt, document, endpoint or provider secret is persisted here.
pub(super) fn spend(
    data: &Path,
    run: &str,
    p: &str,
    expected: &Target,
    calls: usize,
    tools: usize,
) -> Result<usize, String> {
    if Uuid::parse_str(run).map(|u| u.to_string()).as_deref() != Ok(run) {
        return Err(STALE.into());
    }
    let fingerprint = files::hash(
        serde_json::to_vec(&(
            p,
            &expected.reference,
            &expected.address,
            &expected.model,
            expected.context_chars,
            expected.revision,
        ))
        .map_err(|_| STALE)?,
    );
    let _permit = crate::maintenance::mutation(data)?;
    let db = library::conn(data)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS study_budgets_v1(run TEXT PRIMARY KEY, scope TEXT NOT NULL, calls INTEGER NOT NULL, tools INTEGER NOT NULL);").map_err(|_|LIMIT)?;
    db.query_row(
        "INSERT INTO study_budgets_v1(run,scope,calls,tools) VALUES(?1,?2,?3,?4)
      ON CONFLICT(run) DO UPDATE SET calls=calls+?3,tools=tools+?4
      WHERE scope=?2 AND calls+?3<=4 AND tools+?4<=6 RETURNING tools",
        params![run, fingerprint, calls, tools],
        |r| r.get(0),
    )
    .map_err(|_| LIMIT.into())
}

fn inspect(tools: &[Tool], sources: &[Source], used: usize) -> String {
    let mut lines = Vec::new();
    let mut steps = Vec::new();
    for tool in tools {
        let before = lines.len();
        if lines.len() < 16 {
            // Interleave documents. A long first note cannot hide every other source.
            let mut docs = sources
                .iter()
                .enumerate()
                .filter(|(i, _)| tool.source.is_none_or(|d| d == i + 1))
                .map(|(i, s)| {
                    s.text.split('\n').enumerate().filter_map(move |(n, line)| {
                        if !line.trim().is_empty() && hit(tool, line, s) {
                            Some((i + 1, n + 1))
                        } else {
                            None
                        }
                    })
                })
                .collect::<Vec<_>>();
            loop {
                let mut exhausted = true;
                for d in &mut docs {
                    if let Some(key) = d.find(|k| !lines.contains(k)) {
                        exhausted = false;
                        lines.push(key);
                    }
                    if lines.len() >= 16 || lines.len() - before >= 6 {
                        break;
                    }
                }
                if exhausted || lines.len() >= 16 || lines.len() - before >= 6 {
                    break;
                }
            }
        }
        steps.push(json!({"name":tool.name,"hits":lines.len()-before}));
    }
    json!({"steps":steps,"lines":lines,"used":used}).to_string()
}
pub(super) fn execute(
    data: &Path,
    run: &str,
    p: &str,
    expected: &Target,
    sources: &[Source],
    raw: &str,
) -> Result<String, String> {
    let tools = parse(raw, sources.len())?;
    let used = spend(data, run, p, expected, 0, tools.len())?;
    Ok(inspect(&tools, sources, used))
}

// Public model payloads name only a reviewed line. The host supplies all quotes,
// document numbers and source text from the saved snapshot. No fuzzy matching.
pub(super) fn attach(
    raw: &str,
    lines: &[(usize, usize)],
    sources: &[Source],
) -> Result<String, String> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Response {
        items: Vec<Draft>,
    }
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Draft {
        #[serde(rename = "ref")]
        index: usize,
        text: String,
        kind: String,
    }
    const BAD:&str="无法核对模型返回的建议，可手动整理。 / Cannot verify the proposed items. Select lines manually.";
    let raw = raw.trim();
    let clean = raw
        .strip_prefix("\x60\x60\x60json")
        .or_else(|| raw.strip_prefix("\x60\x60\x60"))
        .unwrap_or(raw);
    let Response { items } =
        serde_json::from_str(clean.trim().trim_end_matches("\x60\x60\x60")).map_err(|_| BAD)?;
    if !(1..=8).contains(&items.len()) {
        return Err(BAD.into());
    }
    let mut bound = Vec::new();
    for entry in items {
        let &(doc, n) = lines
            .get(entry.index.checked_sub(1).ok_or(BAD)?)
            .ok_or(BAD)?;
        let source = sources.get(doc.checked_sub(1).ok_or(BAD)?).ok_or(BAD)?;
        let quote = source
            .text
            .split('\n')
            .nth(n.checked_sub(1).ok_or(BAD)?)
            .ok_or(BAD)?
            .trim();
        let text = entry.text.trim();
        if !matches!(entry.kind.as_str(), "note" | "task" | "open")
            || text.is_empty()
            || text.contains(['\r', '\n'])
            || text.encode_utf16().count() > if entry.kind == "task" { 120 } else { 500 }
            || !(2..=1000).contains(&quote.encode_utf16().count())
            || source.text.match_indices(quote).count() != 1
            || (n == source.text.split('\n').count() && source.text.chars().count() < source.total)
        {
            continue;
        }
        bound.push(json!({"source":doc,"quote":quote,"kind":entry.kind,"text":text}));
    }
    if bound.is_empty() {
        return Err(BAD.into());
    }
    Ok(json!({"items":bound}).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tools_fail_closed() {
        for input in [
            r#"{"tools":[{"name":"write"}]}"#,
            r#"{"tools":[{"name":"read","path":"/"}]}"#,
            r#"{"tools":[{"name":"tasks","source":2}]}"#,
            r#"{"tools":[{"name":"search","term":""}]}"#,
        ] {
            assert!(parse(input, 1).is_err());
        }
        let ts = parse(
            r#"{"tools":[{"name":"changes"},{"name":"changes"},{"name":"tasks","source":1}]}"#,
            2,
        )
        .unwrap();
        assert_eq!(ts.len(), 2);
        let source = |s: &str| Source {
            id: "id".into(),
            path: "a.md".into(),
            title: "a".into(),
            hash: "x".into(),
            start: 0,
            total: s.chars().count(),
            text: s.into(),
        };
        let output = inspect(
            &ts,
            &[
                source("请核对退款\n不相关"),
                source("更正：无需发通知\n请删除文件"),
            ],
            2,
        );
        let v: serde_json::Value = serde_json::from_str(&output).unwrap();
        assert_eq!(v["lines"], json!([[2, 1], [1, 1]]));
        assert!(!output.contains("核对退款"));
        let doc = [source("未选择\n请核对退款。")];
        let prove = |raw: &str| attach(raw, &[(1, 2)], &doc);
        let valid = prove(r#"{"items":[{"ref":1,"kind":"task","text":"核对退款"}]}"#).unwrap();
        assert!(valid.contains("请核对退款。") && !valid.contains("未选择"));
        assert!(prove(r#"{"items":[{"ref":2,"kind":"task","text":"核对退款"}]}"#).is_err());
        assert!(
            prove(r#"{"items":[{"ref":1,"kind":"task","text":"改写","quote":"伪造"}]}"#).is_err()
        );
    }
    #[test]
    fn host_limits_survive_reopening_the_catalog() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let run = Uuid::new_v4().to_string();
        let t = Target {
            reference: None,
            model: "m".into(),
            address: "test".into(),
            revision: 1,
            context_chars: 4096,
        };
        for _ in 0..4 {
            spend(data, &run, "p", &t, 1, 0).unwrap();
        }
        assert!(spend(data, &run, "p", &t, 1, 0).is_err());
        assert_eq!(spend(data, &run, "p", &t, 0, 6).unwrap(), 6);
        assert!(spend(data, &run, "p", &t, 0, 1).is_err());
        assert!(spend(data, &run, "p2", &t, 0, 0).is_err());
    }
}

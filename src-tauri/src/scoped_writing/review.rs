//! The host reconstructs the reviewed Markdown. A short-lived ticket is bound
//! to the approved content, workspace generation, target and source revisions.
use super::study::{current, Plan};
use super::*;
use std::{
    sync::{atomic::Ordering, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;
const INVALID: &str =
    "内容与已核对的原文不一致，请重新选择。 / Check the source and selection again.";
const EXPIRED: &str = "预览已失效，请重新核对。 / Preview expired. Review again.";
type Res<T> = Result<T, String>;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Binding {
    id: String,
    source: usize,
    line: usize,
    quote: String,
    text: String,
    kind: String,
    origin: String,
    meta: Option<Meta>,
    start: Option<String>,
    end: Option<String>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Slot {
    start: String,
    end: String,
    zone: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Meta {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    due: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    waiting: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    follow_on: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    slot: Option<Slot>,
}
fn plain(s: &str) -> String {
    let mut out = String::new();
    let s = s.trim();
    if s.starts_with("- ")
        || s.starts_with("+ ")
        || (s.starts_with(|c: char| c.is_ascii_digit())
            && s.trim_start_matches(|c: char| c.is_ascii_digit())
                .starts_with(". "))
    {
        out.push('\\');
    }
    for c in s.chars() {
        if "\\\x60*_{}[]()<>#!|~&".contains(c) {
            out.push('\\')
        }
        out.push(if c < ' ' { ' ' } else { c });
    }
    out
}
#[path = "task_rules.rs"]
pub(crate) mod task_rules;
#[cfg(test)]
pub(super) fn permitted(task: &str, line: &str) -> bool {
    task_rules::assess(task, line, std::iter::empty::<&str>()).is_ok()
}
fn valid_day(s: &str) -> bool {
    s.len() == 10 && s < "9999-12-31" && chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d").is_ok()
}
fn validate(plan: &Plan) -> Res<()> {
    if Uuid::parse_str(&plan.run_id)
        .map(|u| u.to_string())
        .ok()
        .as_ref()
        != Some(&plan.run_id)
        || !(1..=8).contains(&plan.bindings.len())
        || !(1..=16).contains(&plan.selected.len())
        || plan.heading.is_empty()
        || plan.heading.contains(['\r', '\n', '/', '\\'])
        || plan.heading.encode_utf16().count() > 100
        || plan.sources.len() > 5
        || plan.sources.is_empty()
        || plan.body.len() > 96000
    {
        return Err(INVALID.into());
    }
    let mut seen = HashSet::new();
    for &(s, n) in &plan.selected {
        if s == 0
            || n == 0
            || !seen.insert((s, n))
            || plan
                .sources
                .get(s - 1)
                .and_then(|v| v.text.split('\n').nth(n - 1))
                .is_none_or(|l| l.trim().is_empty())
        {
            return Err(INVALID.into());
        }
    }
    let mut ids = HashSet::new();
    let mut rows = vec![format!(
        "{} {}",
        if plan.destination.is_some() {
            "##"
        } else {
            "#"
        },
        plain(&plan.heading)
    )];
    let mut tasks = Vec::new();
    for item in &plan.bindings {
        if !seen.contains(&(item.source, item.line))
            || item.text.trim().is_empty()
            || !matches!(item.origin.as_str(), "model" | "manual")
            || item.text.contains(['\r', '\n'])
            || item.text.encode_utf16().count() > 500
            || !ids.insert(&item.id)
            || Uuid::parse_str(&item.id)
                .map(|s| s.to_string())
                .ok()
                .as_ref()
                != Some(&item.id)
            || item.quote.is_empty()
        {
            return Err(INVALID.into());
        }
        let source = &plan.sources[item.source - 1];
        let original = source
            .text
            .split('\n')
            .nth(item.line - 1)
            .ok_or(INVALID)?
            .trim();
        if source.start != 0
            || !original.contains(&item.quote)
            || (source.text.chars().count() < source.total
                && source.text.split('\n').count() == item.line)
            || (item.origin == "model" && source.text.find(&item.quote) != source.text.rfind(&item.quote))
        {
            return Err(INVALID.into());
        }
        let text = plain(&item.text);
        match item.kind.as_str() {
            "task" => {
                let meta = item
                    .meta
                    .as_ref()
                    .filter(|m| m.id == item.id)
                    .ok_or(INVALID)?;
                if item.text.encode_utf16().count() > 120 || original.find(&item.quote) != original.rfind(&item.quote) {
                    return Err(INVALID.into());
                }
                task_rules::assess(&item.text, original, source.text.split('\n').skip(item.line))
                    .map_err(|code| format!("{INVALID} [{code}]"))?;
                if plan.sources.iter().enumerate().any(|(i,s)| i + 1 != item.source && task_rules::conflicting(&item.text, &s.text)) {
                    return Err(format!("{INVALID} [conflict]"));
                }
                let comment = serde_json::to_string(meta).map_err(|_| INVALID)?;
                if comment.contains("-->") {
                    return Err(INVALID.into());
                }
                rows.push(format!("- [ ] {text} <!--inkstone-task:v1 {comment}-->"));
                tasks.push(item.id.clone());
                if item.start.is_some() || item.end.is_some() {
                    let (Some(a), Some(b)) = (&item.start, &item.end) else {
                        return Err(INVALID.into());
                    };
                    if !valid_day(a) || !valid_day(b) || a > b {
                        return Err(INVALID.into());
                    }
                    rows.push(format!("<!--inkstone-plan:v1 {} {a} {b}-->", item.id))
                }
            }
            "note" | "open"
                if item.meta.is_none() && item.start.is_none() && item.end.is_none() =>
            {
                if item.kind == "open" {
                    // Keep the shell's localized, single-line question label.
                    let block = plan.body.split("\n\n").nth(rows.len()).ok_or(INVALID)?;
                    let label = block
                        .strip_prefix("**")
                        .and_then(|s| s.split_once("** · "))
                        .map(|v| v.0)
                        .ok_or(INVALID)?;
                    if label.is_empty()
                        || label.len() > 100
                        || !label
                            .chars()
                            .all(|c| c.is_alphanumeric() || c == ' ' || c == '-' || c == '?')
                    {
                        return Err(INVALID.into());
                    }
                    rows.push(format!("**{label}** · {text}"));
                } else {
                    rows.push(text)
                }
            }
            _ => return Err(INVALID.into()),
        }
        let n = item.line;
        rows.push(format!(
            "> {}\n> [{} · L{n}](inkstone-source:v1/{}/{}/{n}-{n})",
            plain(original),
            plain(&source.title),
            source.id,
            source.hash
        ));
    }
    if tasks != plan.tasks || rows.join("\n\n") + "\n" != plan.body {
        return Err(INVALID.into());
    }
    Ok(())
}

struct Ticket {
    key: String,
    digest: String,
    issued: Instant,
}
static TICKETS: Mutex<Vec<Ticket>> = Mutex::new(Vec::new());
fn digest(p: &str, generation: u64, plan: &Plan) -> Res<String> {
    serde_json::to_vec(&(p, generation, plan))
        .map(files::hash)
        .map_err(|_| INVALID.to_owned())
}
pub(super) fn consume(p: &str, generation: u64, plan: &Plan, key: &str) -> Res<()> {
    let mut all = TICKETS.lock().map_err(|_| EXPIRED)?;
    let pos = all.iter().position(|t| t.key == key).ok_or(EXPIRED)?;
    let ticket = all.swap_remove(pos);
    if ticket.issued.elapsed() > Duration::from_secs(300)
        || ticket.digest != digest(p, generation, plan)?
    {
        return Err(EXPIRED.into());
    }
    Ok(())
}
fn prepare(data: &Path, p: &str, generation: u64, plan: &Plan) -> Res<String> {
    validate(plan)?;
    recheck(data, p, &plan.sources)?;
    for source in &plan.sources {
        current(data, p, &source.id)?;
    }
    if let Some(d) = &plan.destination {
        let (doc, content) = current(data, p, &d.id)?;
        if doc.title != plan.title
            || files::hash(content) != d.hash
            || plan.sources.iter().any(|s| s.id == d.id)
        {
            return Err(STALE.into());
        }
    }
    let key = Uuid::new_v4().to_string();
    let mut all = TICKETS.lock().map_err(|_| EXPIRED)?;
    all.retain(|t| t.issued.elapsed() <= Duration::from_secs(300));
    if all.len() >= 64 {
        all.remove(0);
    }
    all.push(Ticket {
        key: key.clone(),
        digest: digest(p, generation, plan)?,
        issued: Instant::now(),
    });
    Ok(key)
}
#[tauri::command]
pub async fn study_preview(
    state: State<'_, AppState>,
    project_id: String,
    plan: Plan,
) -> Res<String> {
    let data = state.data_dir.clone();
    let generation = state.workspace_generation.load(Ordering::SeqCst);
    if crate::workspace(&state)?.root != project(&data, &project_id)? {
        return Err(STALE.into());
    }
    tauri::async_runtime::spawn_blocking(move || prepare(&data, &project_id, generation, &plan))
        .await
        .map_err(|_| STALE.to_owned())?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup(data: &Path, line: &str) -> (String, Plan) {
        let project = library::create_project(data, "Space").unwrap().id;
        let doc = library::create_document(data, &project, "Source.md", line).unwrap();
        let sources = sources(
            data,
            &project,
            &[Range {
                id: doc.id,
                start: 0,
                count: 200,
            }],
        )
        .unwrap();
        let id = Uuid::new_v4().to_string();
        let text = "核对退款";
        let binding = Binding {
            id: id.clone(),
            source: 1,
            line: 1,
            origin: "model".into(),
            quote: text.into(),
            text: text.into(),
            kind: "task".into(),
            meta: Some(Meta {
                id: id.clone(),
                due: None,
                waiting: None,
                follow_on: None,
                slot: None,
            }),
            start: None,
            end: None,
        };
        let s = &sources[0];
        let body=format!("# 纪要\n\n- [ ] {text} <!--inkstone-task:v1 {{\"id\":\"{id}\"}}-->\n\n> {line}\n> [{} · L1](inkstone-source:v1/{}/{}/1-1)\n",s.title,s.id,s.hash);
        (
            project,
            Plan {
                run_id: Uuid::new_v4().to_string(),
                operation: Uuid::new_v4().to_string(),
                heading: "纪要".into(),
                title: "纪要.md".into(),
                sources,
                destination: None,
                body,
                tasks: vec![id],
                selected: vec![(1, 1)],
                bindings: vec![binding],
            },
        )
    }
    #[test]
    fn approval_is_exact_short_lived_and_single_use() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let (p, mut plan) = setup(data, "无需通知参会人，但请核对退款。");
        let make = |plan: &Plan| prepare(data, &p, 1, plan).unwrap();
        let first = make(&plan);
        assert!(consume(&p, 2, &plan, &first).is_err());
        let second = make(&plan);
        consume(&p, 1, &plan, &second).unwrap();
        assert!(consume(&p, 1, &plan, &second).is_err());
        let third = make(&plan);
        plan.body.push_str("其他内容");
        assert!(consume(&p, 1, &plan, &third).is_err());
        assert!(prepare(data, &p, 1, &plan).is_err());
    }
    #[test]
    fn action_checks_the_clause_and_its_condition() {
        for s in [
            "如果雨停，请核对退款。",
            "已完成：核对退款。",
            "不要核对退款。",
            "核对退款？",
        ] {
            assert!(!permitted("核对退款", s));
        }
        for s in ["请勿忘记核对退款。", "无需通知，但请核对退款。"] {
            assert!(permitted("核对退款", s));
        }
    }
    #[test]
    fn native_rejects_negated_or_unselected_actions() {
        let temp = tempfile::tempdir().unwrap();
        let data = temp.path();
        let (p, mut plan) = setup(data, "场地已退，无需核对退款。");
        assert!(prepare(data, &p, 1, &plan).is_err());
        plan.selected.clear();
        assert!(prepare(data, &p, 1, &plan).is_err());
    }
}

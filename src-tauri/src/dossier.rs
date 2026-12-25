//! Read a bounded set of saved documents. A quote is a pointer into the
//! current text, never an instruction, tool argument or inferred fact.
use crate::{attributes, files, library, models::Provider, AppState};
use serde::Serialize;
use std::collections::HashSet;
type Res<T> = Result<T, String>;
const INVALID: &str = "请检查资料和选择范围。 / Check the selected sources.";
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Passage {
    doc: String,
    line: usize,
    quote: String,
    before: Option<String>,
    after: Option<String>,
    kind: &'static str,
    fen: Option<String>,
}
#[derive(Serialize, Debug)]
struct Source {
    id: String,
    title: String,
    path: String,
    hash: String,
    partial: bool,
}
#[derive(Serialize, Debug)]
struct Reading {
    sources: Vec<Source>,
    rows: Vec<Passage>,
    token: String,
}

fn classify(raw: &str) -> Option<(&'static str, Option<String>)> {
    // A work note cites original passages. Do not promote the copies
    // (including task suggestions) to a second independent source.
    if raw.contains("inkstone-source:v1/") {
        return None;
    }
    let s = raw.trim().trim_start_matches(['-', '*', '•', ' ']).trim();
    if s.starts_with("[ ] ") {
        return Some(("task", None));
    }
    let (label, body) = s.split_once([':', '：']).unwrap_or(("", s));
    let label = label.trim().trim_matches('*').to_lowercase();
    let body = body.trim();
    if body.is_empty() {
        return None;
    }
    let mut amount = None;
    let kind = match label.as_str() {
        "预算" | "预算金额" | "預算" | "預算金額" | "原预算" | "新预算" | "批复预算" | "budget"
        | "予算" | "예산" | "presupuesto" | "haushalt" => {
            amount = crate::graph::notation::fen(body).map(|n| n.to_string());
            "budget"
        }
        "待办" | "待辦" | "行动项" | "行動項" | "todo" | "action" | "task" | "対応" | "할 일"
        | "tarea" | "tâche" | "aufgabe" => "task",
        "反对" | "反對" | "反对意见" | "反對意見" | "风险" | "風險" | "异议" | "異議"
        | "objection" | "risk" | "反対" | "反対意見" | "リスク" | "반대" | "위험" | "riesgo"
        | "objeción" | "risque" | "einwand" | "risiko" => "against",
        "支持" | "支持理由" | "理由" | "依据" | "依據" | "理由说明" | "support" | "benefit"
        | "賛成" | "찬성" | "apoyo" | "soutien" | "vorteil" => "support",
        "决议" | "決議" | "决定" | "決定" | "结论" | "結論" | "decision" | "결정" | "decisión"
        | "décision" | "beschluss" => "decision",
        _ => {
            let lower = s.to_lowercase();
            if [
                "反对",
                "反對",
                "不赞成",
                "不支持",
                "不同意",
                "风险",
                "風險",
                "異議",
                "反対",
                "우려",
                " object to ",
                " opposed ",
                " concerned ",
                " en contra ",
                "s’oppose",
                "dagegen",
            ]
            .iter()
            .any(|x| lower.contains(x))
            {
                "against"
            } else if ["预算", "預算", "budget", "予算", "예산", "presupuesto"]
                .iter()
                .any(|x| lower.contains(x))
            {
                "budget"
            } else {
                return None;
            }
        }
    };
    Some((kind, amount))
}
fn excerpts(doc: &str, text: &str) -> (Vec<Passage>, bool) {
    let mut rows = Vec::new();
    let mut partial = false;
    let mut counts = std::collections::HashMap::new();
    // Read-only context respects the same exclusions as the quoted line.
    // A blank line or a skipped region separates passages.
    let lines: Vec<_> = crate::graph::extract::eligible_lines(text).collect();
    let neighbour = |index: usize, number: usize| {
        let &(line, text) = lines.get(index)?;
        (line == number && text.chars().count() <= 400 && !text.contains("inkstone-source:v1/"))
            .then(|| text.to_owned())
    };
    for (index, &(line, raw)) in lines.iter().enumerate() {
        let Some((kind, fen)) = classify(raw) else {
            continue;
        };
        let count = counts.entry(kind).or_insert(0);
        if *count >= 6 || raw.chars().count() > 400 {
            partial = true;
            continue;
        }
        *count += 1;
        rows.push(Passage {
            doc: doc.to_owned(),
            line,
            quote: raw.to_owned(),
            before: index.checked_sub(1).and_then(|i| neighbour(i, line - 1)),
            after: neighbour(index + 1, line + 1),
            kind,
            fen,
        });
    }
    (rows, partial)
}
fn inspect(state: &AppState, p: &str, ids: &[String]) -> Res<Reading> {
    if !(1..=12).contains(&ids.len()) || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err(INVALID.into());
    }
    let provider = Provider {
        context_chars: 50_500,
        ..Default::default()
    };
    let mut sources = Vec::new();
    let mut rows = Vec::new();
    for id in ids {
        let s = attributes::read(state, p, id, &provider, true)?;
        let doc = library::get(&state.data_dir, id)?;
        if doc.project_id != p || doc.status != "ready" {
            return Err(INVALID.into());
        }
        let (mut passages, mut partial) = excerpts(id, &s.text);
        // Retrieval removes hidden task metadata. Check the original line before
        // offering a new task so existing tracked checkboxes cannot be cloned.
        if passages.iter().any(|row| row.kind == "task") {
            let raw = files::read_text(&files::resolve(
                &crate::workspace(state)?.root,
                &doc.path,
                false,
            )?)?;
            if files::hash(&raw) != s.hash {
                return Err(CHANGED.into());
            }
            let tracked: HashSet<_> = crate::calendar::tasks::rows(&raw)
                .iter()
                .map(|t| t.line_number())
                .collect();
            passages.retain(|r| {
                let skip = r.kind == "task" && tracked.contains(&r.line);
                partial |= skip;
                !skip
            });
        }
        sources.push(Source {
            id: id.clone(),
            title: doc.title,
            path: doc.path,
            hash: s.hash,
            partial: s.partial || partial,
        });
        rows.extend(passages);
    }
    let token = files::hash(serde_json::to_vec(&(p, &sources, &rows)).map_err(|_| INVALID)?);
    Ok(Reading {
        sources,
        rows,
        token,
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn neighbours_are_adjacent_and_exclude_ineligible_text() {
        let (rows, _) = excerpts(
            "x",
            "# Plan\n预算：1200元\nIndoor venue\n\nRisk: rain\n> quote\nTask: enquire\n~~~\ncode\n~~~\nTask: call\ninkstone-source:v1/x\n",
        );
        assert_eq!(rows.len(), 4);
        assert_eq!(rows[0].before.as_deref(), Some("# Plan"));
        assert_eq!(rows[0].after.as_deref(), Some("Indoor venue"));
        assert!(rows[1..]
            .iter()
            .all(|r| r.before.is_none() && r.after.is_none()));
    }

    #[test]
    fn scope_and_revision_are_bound_to_the_reading() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path();
        let s =
            crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
                .unwrap();
        let a = library::create_document(data, "inbox", "a.md", "预算：1200元").unwrap();
        let b = library::create_project(data, "other").unwrap();
        let foreign = library::create_document(data, &b.id, "b.md", "预算：1500元").unwrap();
        crate::documents::refresh_project(data, "inbox").unwrap();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let path = ws.root.join(a.path);
        *s.workspace.lock().unwrap() = Some(ws);
        let ids = [a.id];
        let v = inspect(&s, "inbox", &ids).unwrap();
        assert_eq!(v.rows[0].fen.as_deref(), Some("120000"));
        std::fs::write(path, "预算：1600元").unwrap();
        assert_ne!(v.token, inspect(&s, "inbox", &ids).unwrap().token);
        assert!(inspect(&s, "inbox", &[foreign.id]).is_err());
        assert!(inspect(&s, "inbox", &[ids[0].clone(), ids[0].clone()]).is_err());
        library::trash(data, &ids[0], false).unwrap();
        assert!(inspect(&s, "inbox", &ids).is_err());
    }
    #[test]
    fn thirty_independent_budget_cases_with_six_distractors_and_boundary_checks() {
        for project in 0..30 {
            let n = project * 73 + 101;
            let source=format!("# Test {project}\n预算：{n}.50元\nBudget: CNY {n}.25\n预算：{n}美元\n> 预算：999元\n    预算：1元\n~~~\n预算：999元\n~~~\n预算：约{n}元\n风险：雨天\n- [ ] 核对材料\n预算：1元或2元\n预算：1.001元");
            let (lines, partial) = excerpts("test", &source);
            assert!(!partial);
            assert_eq!(
                lines
                    .iter()
                    .filter_map(|r| r.fen.as_deref())
                    .collect::<Vec<_>>(),
                [format!("{}50", n), format!("{}25", n)]
            );
            assert_eq!(lines.iter().find(|r| r.kind == "against").unwrap().line, 11);
            assert_eq!(lines.iter().find(|r| r.kind == "task").unwrap().line, 12);
        }
        assert!(excerpts("test", &"预算：1元\n".repeat(7)).1);
    }
}

use crate::{documents, maintenance};
use serde::Deserialize;
use serde_json::{json, Value};
use tauri::Manager;
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct Request {
    project: String,
    action: String,
    ids: Vec<String>,
    token: String,
    title: String,
    summary: String,
    labels: Vec<String>,
    picked: Vec<usize>,
    pair: Vec<usize>,
    tasks: Vec<Task>,
    receipt: String,
}
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Task {
    title: String,
    due: String,
    source: Option<usize>,
}
const CHANGED: &str = "原文或笔记已变，请重新核对。 / A source or note changed. Review again.";
fn valid(s: &str, n: usize) -> bool {
    !s.trim().is_empty() && !s.chars().any(char::is_control) && s.chars().count() <= n
}
// Quoted text is inert Markdown, including link destinations and task metadata.
fn literal(s: &str) -> String {
    let mut value = String::new();
    for c in s.trim().chars() {
        if c.is_control() {
            value.push(' ');
            continue;
        }
        if "\\\x60*_{}[]()#+-.!|<>&~$".contains(c) {
            value.push('\\')
        }
        value.push(c)
    }
    value
}
fn quote(v: &Reading, index: usize) -> Res<String> {
    let row = v.rows.get(index).ok_or(INVALID)?;
    let s = v.sources.iter().find(|s| s.id == row.doc).ok_or(INVALID)?;
    Ok(format!(
        "[{} · L{}](inkstone-source:v1/{}/{}/{}-{})",
        literal(&s.title),
        row.line,
        s.id,
        s.hash,
        row.line,
        row.line
    ))
}
fn delta(v: &Reading, pair: &[usize]) -> Res<String> {
    let [a, b] = pair else {
        return Err(INVALID.into());
    };
    if a == b {
        return Err(INVALID.into());
    }
    let amount = |i: usize| v.rows.get(i)?.fen.as_deref()?.parse::<i128>().ok();
    let diff = amount(*b)
        .ok_or(INVALID)?
        .checked_sub(amount(*a).ok_or(INVALID)?)
        .ok_or(INVALID)?;
    Ok(format!(
        "{}{}.{:02}",
        if diff < 0 {
            "−"
        } else if diff > 0 {
            "+"
        } else {
            ""
        },
        diff.abs() / 100,
        diff.abs() % 100
    ))
}
fn render(v: &Reading, r: &Request) -> Res<String> {
    if r.token != v.token {
        return Err(CHANGED.into());
    }
    if !valid(&r.title, 90)
        || r.title.contains(['/', ':', '\\'])
        || r.labels.len() != 4
        || !r.labels.iter().all(|s| valid(s, 80))
        || r.summary.chars().count() > 3000
        || r.summary.contains('\0')
        || r.picked.len() > 48
        || r.tasks.len() > 12
        || r.picked.iter().collect::<HashSet<_>>().len() != r.picked.len()
        || r.picked.is_empty()
    {
        return Err(INVALID.into());
    }
    let mut body = format!("# {}\n\n", literal(&r.title));
    if !r.pair.is_empty() {
        let diff = delta(v, &r.pair)?;
        if !r.pair.iter().all(|i| r.picked.contains(i)) {
            return Err(INVALID.into());
        }
        for (tag, i) in ["A", "B"].iter().zip(&r.pair) {
            body.push_str(&format!(
                "- {tag} · {} — {}\n",
                literal(&v.rows[*i].quote),
                quote(v, *i)?
            ));
        }
        body.push_str(&format!("\n**B − A · CNY {diff}**\n\n"));
    }
    body.push_str(&format!("## {}\n\n", literal(&r.labels[0])));
    for &i in &r.picked {
        let row = v.rows.get(i).ok_or(INVALID)?;
        body.push_str(&format!("- {} — {}\n", literal(&row.quote), quote(v, i)?));
    }
    if !r.summary.trim().is_empty() {
        body.push_str(&format!("\n## {}\n\n", literal(&r.labels[1])));
        for line in r.summary.lines() {
            body.push_str(&format!("> {}\n", literal(line)))
        }
    }
    if !r.tasks.is_empty() {
        body.push_str(&format!("\n## {}\n\n", literal(&r.labels[2])));
        let seed =
            files::hash(serde_json::to_vec(&(&v.token, &body, &r.tasks)).map_err(|_| INVALID)?);
        for (n, t) in r.tasks.iter().enumerate() {
            if !valid(&t.title, 180) {
                return Err(INVALID.into());
            }
            let mut uuid = uuid::Uuid::parse_str(&files::hash(format!("{seed}/{n}"))[..32])
                .map_err(|_| INVALID)?
                .into_bytes();
            uuid[6] = uuid[6] & 15 | 0x80;
            uuid[8] = uuid[8] & 63 | 0x80;
            let mut meta = json!({"id":uuid::Uuid::from_bytes(uuid).to_string()});
            if !t.due.is_empty() {
                if t.due.len() != 10
                    || chrono::NaiveDate::parse_from_str(&t.due, "%Y-%m-%d").is_err()
                {
                    return Err(INVALID.into());
                }
                meta["due"] = json!(t.due);
            }
            let link = if let Some(i) = t.source {
                if !r.picked.contains(&i) || v.rows[i].kind != "task" {
                    return Err(INVALID.into());
                }
                format!("  {}\n", quote(v, i)?)
            } else {
                String::new()
            };
            body.push_str(&format!(
                "- [ ] {} <!--inkstone-task:v1 {meta}-->\n{link}",
                t.title
                    .trim()
                    .replace('<', "＜")
                    .replace('>', "＞")
                    .replace('[', "［")
                    .replace(']', "］")
            ));
        }
        if crate::calendar::tasks::rows(&body).len() != r.tasks.len() {
            return Err(INVALID.into());
        }
    }
    if v.sources.iter().any(|s| s.partial) {
        body.push_str(&format!("\n> {}\n", literal(&r.labels[3])))
    }
    Ok(body)
}
fn handle(state: &AppState, r: Request) -> Res<Value> {
    let p = &r.project;
    let data = &state.data_dir;
    let ws = crate::workspace(state)?;
    let check = || -> Res<()> {
        if crate::workspace(state)?.root != ws.root
            || library::project_at_root(data, &ws.root).as_deref() != Some(p)
            || crate::organization::is_archived(data, p)?
        {
            return Err(CHANGED.into());
        }
        Ok(())
    };
    check()?;
    if r.action == "undo" {
        let _permit = maintenance::exclusive(data)?;
        if r.receipt.len() != 64 {
            return Err(INVALID.into());
        }
        let c = library::conn(data)?;
        let key = format!("desk.work.v1:{p}:{}", r.receipt);
        let id: String = c
            .query_row("SELECT value FROM preferences WHERE key=?", [key], |row| {
                row.get(0)
            })
            .map_err(|_| INVALID)?;
        let doc = library::get(data, &id)?;
        if doc.project_id != *p || doc.status != "ready" {
            return Err(CHANGED.into());
        }
        let rev: i64 = c
            .query_row(
                "SELECT lifecycle_revision FROM documents WHERE project=? AND id=?",
                rusqlite::params![p, id],
                |r| r.get(0),
            )
            .map_err(|_| CHANGED)?;
        if rev != 0 {
            return Err(CHANGED.into());
        }
        let path = files::resolve(&ws.root, &doc.path, false)?;
        documents::with_write_lock(&path, || {
            let note = documents::read(&ws, data, &doc.path)?;
            check()?;
            if note.hash != r.receipt
                || note.missing
                || files::draft_path(data, &ws, &doc.path)
                    .try_exists()
                    .map_err(|_| CHANGED)?
            {
                return Err(CHANGED.into());
            }
            library::trash(data, &id, false)
        })?;
        let removed = crate::db::open_with_timeout(&ws.db, std::time::Duration::from_millis(150))
            .and_then(|c| crate::db::delete_document(&c, &doc.path))
            .is_ok();
        drop(_permit);
        let updated = crate::calendar::refresh(data, p).is_ok_and(|v| v.warnings.is_empty());
        return Ok(json!({"undone":true,"indexed":removed&&updated}));
    }
    let v = inspect(state, p, &r.ids)?;
    check()?;
    if r.action == "read" {
        return Ok(json!(v));
    }
    let body = render(&v, &r)?;
    let receipt = files::hash(&body);
    if r.action == "preview" {
        return Ok(json!({"body":body,"receipt":receipt}));
    }
    if r.action != "create" || r.receipt != receipt {
        return Err(CHANGED.into());
    }
    let _permit = maintenance::exclusive(data)?;
    let (doc, created) = documents::with_write_lock(&ws.root, || {
        check()?;
        if inspect(state, p, &r.ids)?.token != v.token {
            return Err(CHANGED.into());
        }
        check()?;
        let (doc, created) = library::create_managed_document(
            data,
            p,
            &format!("{}.md", r.title.trim().trim_end_matches(".md")),
            &body,
            Some(library::RememberedNote::Workbench(&receipt)),
        )?;
        if !created && documents::read(&ws, data, &doc.path)?.hash != receipt {
            return Err(CHANGED.into());
        }
        Ok((doc, created))
    })?;
    let indexed = documents::refresh_local(&ws, data, &doc.path, &body).is_ok();
    drop(_permit);
    let indexed = crate::calendar::refresh(data, p).is_ok_and(|v| v.warnings.is_empty()) && indexed;
    Ok(
        json!({"id":doc.id,"title":doc.title,"path":doc.path,"created":created,"receipt":receipt,"indexed":indexed}),
    )
}
#[tauri::command]
pub(crate) async fn workbench_note(app: tauri::AppHandle, request: Request) -> Res<Value> {
    tauri::async_runtime::spawn_blocking(move || handle(&app.state::<AppState>(), request))
        .await
        .map_err(|_| INVALID)?
}

#[test]
fn note_preview_recheck_idempotence_tasks_edits_and_safe_undo() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let s = crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
        .unwrap();
    let a = library::create_document(data, "inbox", "North.md", "预算：1200元\n待办：去看一看")
        .unwrap();
    let b = library::create_document(
        data,
        "inbox",
        "South.md",
        "预算：0.16万元\n反对意见：![x](http://example.com)",
    )
    .unwrap();
    documents::refresh_project(data, "inbox").unwrap();
    let ws = documents::library_workspace(data, "inbox").unwrap();
    *s.workspace.lock().unwrap() = Some(ws.clone());
    let ids = vec![a.id, b.id];
    let v = inspect(&s, "inbox", &ids).unwrap();
    assert_eq!(delta(&v, &[0, 2]).unwrap(), "+400.00");
    assert_eq!(delta(&v, &[2, 0]).unwrap(), "−400.00");
    let req = |action: &str, receipt: &str| Request {
        ids: ids.clone(),
        project: "inbox".into(),
        action: action.into(),
        title: "Review".into(),
        token: v.token.clone(),
        summary: "Check\n- [ ] never".into(),
        labels: vec![
            "Quotes".into(),
            "Summary".into(),
            "Tasks".into(),
            "Partial".into(),
        ],
        picked: vec![0, 1, 2, 3],
        pair: vec![0, 2],
        tasks: vec![Task {
            title: "Verify".into(),
            source: Some(1),
            due: "2027-01-30".into(),
        }],
        receipt: receipt.into(),
        ..Default::default()
    };
    let preview = handle(&s, req("preview", "")).unwrap();
    let body = preview["body"].as_str().unwrap();
    let key = preview["receipt"].as_str().unwrap();
    assert!(!body.contains("![x]"));
    assert_eq!(crate::calendar::tasks::rows(body).len(), 1);
    assert_eq!(crate::calendar::tasks::rows(body)[0].title(), "Verify");
    assert!(handle(&s, req("create", "")).is_err());
    let mut changed = req("create", key);
    changed.summary.push('!');
    assert!(handle(&s, changed).is_err());
    let result = handle(&s, req("create", key)).unwrap();
    assert_eq!(result["created"], true);
    let reviewed = inspect(&s, "inbox", &[result["id"].as_str().unwrap().to_string()]).unwrap();
    assert!(!reviewed.rows.iter().any(|r| r.kind == "task"));
    assert_eq!(result["indexed"], true);
    assert_eq!(handle(&s, req("create", key)).unwrap()["created"], false);
    let path = ws.root.join(result["path"].as_str().unwrap());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), body);
    std::fs::write(&path, "hand edit").unwrap();
    assert!(handle(&s, req("undo", key)).is_err());
    std::fs::write(&path, body).unwrap();
    std::fs::write(ws.root.join(a.path), "预算：1300元").unwrap();
    assert!(handle(&s, req("create", key)).is_err());
    handle(&s, req("undo", key)).unwrap();
    assert_eq!(
        library::get(data, result["id"].as_str().unwrap())
            .unwrap()
            .status,
        "trashed"
    );
}

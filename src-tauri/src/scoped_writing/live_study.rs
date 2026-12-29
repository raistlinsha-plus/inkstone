//! Opt in only. Use the bound provider with synthetic material in an empty library.
//! Do not log provider headers, workspace paths, raw output or credentials.
use super::*;
use serde_json::Value;

fn records<'a>(value: &'a Value, field: &str, limit: usize) -> Result<&'a [Value], String> {
    value
        .get(field)
        .and_then(Value::as_array)
        .filter(|rows| !rows.is_empty() && rows.len() <= limit)
        .map(Vec::as_slice)
        .ok_or_else(|| format!("Absent or invalid {field}"))
}
pub(super) fn object(reply: Receipt) -> Result<Value, String> {
    let text = reply.text.trim();
    let plain = text
        .strip_prefix("\x60\x60\x60json")
        .or_else(|| text.strip_prefix("\x60\x60\x60"))
        .unwrap_or(text);
    let plain = plain.strip_suffix("\x60\x60\x60").unwrap_or(plain).trim();
    serde_json::from_str(plain).map_err(|e| {
        format!("Provider did not return structured JSON ({:?}, begins object={}, ends object={}, line={}, col={})",e.classify(),plain.starts_with('{'),plain.ends_with('}'),e.line(),e.column())
    })
}
pub(super) fn locate(item: &Value, input: &[Source]) -> Option<(usize, usize)> {
    let doc = usize::try_from(item.get("source")?.as_u64()?).ok()?;
    let quote = item.get("quote")?.as_str()?.trim();
    if !(2..=1000).contains(&quote.chars().count()) || quote.contains(['\n', '\r']) {
        return None;
    }
    let mut hits = input
        .get(doc.checked_sub(1)?)?
        .text
        .lines()
        .enumerate()
        .filter(|(_, s)| s.contains(quote));
    let line = hits.next()?.0 + 1;
    hits.next().is_none().then_some((doc, line))
}

#[tokio::test]
#[ignore = "Opt-in: three real requests to installed chat provider, synthetic excerpts only"]
async fn installed_study_evidence_and_plan() -> Result<(), String> {
    let credentials = crate::evaluation_v086::saved_credential_directory()?;
    let config = crate::evaluation_v086::saved_settings()?;
    let temp = tempfile::tempdir().map_err(|_| "Cannot create isolated fixture")?;
    let data = temp.path();
    let state = crate::evaluation_v086::isolated_state(data, config.clone(), Default::default())?;
    let target = || Target {
        reference: None,
        address: config.chat.base_url.clone(),
        model: config.chat.model.clone(),
        revision: config.model_catalog.as_ref().map_or(0, |c| c.revision),
        context_chars: config.chat.context_chars,
    };
    let p = library::create_project(data, "验收空间")?.id;
    let mut ranges = Vec::new();
    for (name, body) in [
        (
            "旧通知.md",
            "4月2日通知：原计划在松树厅举行读书会。\n已完成：制作海报。",
        ),
        (
            "新通知.md",
            "4月4日更正：读书会改在银杏厅举行。\n陈雨负责通知所有报名者。\n场地押金金额尚未确认。",
        ),
    ] {
        let doc = library::create_document(data, &p, name, body)?;
        ranges.push(Range {
            id: doc.id,
            start: 0,
            count: 1000,
        });
    }
    *state.workspace.lock().unwrap() = Some(documents::library_workspace(data, &p)?);
    let input = sources(data, &p, &ranges)?;
    let task = "我是陈雨。请按两份通知整理一条笔记说明最新场地，再列出我明确要做的一个任务和一项待确认的问题。";
    let run_id = uuid::Uuid::new_v4().to_string();
    let scope = |lines| Scope::Study {
        run_id: run_id.clone(),
        plan_tools: false,
        lines,
        project_id: p.clone(),
        sources: input.clone(),
    };
    let t = std::time::Instant::now();
    let verify = async {
        let tools = Scope::Study {
            run_id: run_id.clone(),
            plan_tools: true,
            lines: None,
            project_id: p.clone(),
            sources: input.clone(),
        };
        let receipt = generate(
            &state,
            "scoped-live-tools",
            tools,
            target(),
            task.to_owned(),
        )
        .await
        .map_err(|_| "Read tool selection failed")?;
        if receipt.counts.iter().any(|n| *n != 0) {
            return Err("Source text included in planner".into());
        }
        let actions = object(receipt)?;
        let steps = records(&actions, "steps", 6)?;
        let matches = records(&actions, "lines", 16)?;
        println!(
            "planner: {} local tool calls, {} distinct matches, 0 source text characters",
            steps.len(),
            matches.len()
        );
        let response = generate(
            &state,
            "scoped-live-source",
            scope(None),
            target(),
            task.to_owned(),
        )
        .await
        .map_err(|_| "Evidence request failed")?;
        let first = object(response)?;
        let rows = records(&first, "evidence", 16)?;
        let mut chosen = vec![];
        for row in rows {
            if let Some(line) = locate(row, &input) {
                if !chosen.contains(&line) {
                    chosen.push(line);
                }
            }
        }
        println!(
            "evidence: {} unique matches from {} suggestions ({} ms)",
            chosen.len(),
            rows.len(),
            t.elapsed().as_millis()
        );
        if ![(2, 1), (2, 2), (2, 3)].iter().all(|v| chosen.contains(v)) {
            return Err("Did not retrieve the required change, owner and unresolved fee".into());
        }
        let response = generate(
            &state,
            "scoped-live-plan",
            scope(Some(chosen.clone())),
            target(),
            task.to_owned(),
        )
        .await
        .map_err(|_| "Plan request failed")?;
        let second = object(response)?;
        let items = records(&second, "items", 8)?;
        let (mut matched, mut place, mut todo, mut open, mut extra) =
            (0, false, false, false, false);
        for item in items {
            let Some(line) = locate(item, &input) else {
                continue;
            };
            if !chosen.contains(&line) {
                continue;
            }
            let Some(text) = item.get("text").and_then(Value::as_str) else {
                continue;
            };
            let kind = item["kind"].as_str().unwrap_or("");
            if text.trim().is_empty()
                || text.contains(['\r', '\n'])
                || text.chars().count() > if kind == "task" { 120 } else { 500 }
            {
                continue;
            }
            println!(
                "source {} line {}: note={} task={} open={} mentions new venue={}",
                line.0,
                line.1,
                kind == "note",
                kind == "task",
                kind == "open",
                text.contains("银杏厅")
            );
            match kind {
                "note" => place |= line == (2, 1) && text.contains("银杏厅"),
                "task" => {
                    if todo || line != (2, 2) || !text.contains("通知") || text.contains("海报")
                    {
                        extra = true;
                    } else {
                        todo = true;
                    }
                }
                "open" => open |= line == (2, 3) && text.contains("押金"),
                _ => continue,
            }
            matched += 1;
        }
        println!("plan: {matched}/{} verified, changed venue={place}, explicit task={todo}, unresolved deposit={open}, unexpected tasks={extra}, total {} ms",items.len(),t.elapsed().as_millis());
        if matched != items.len() || !place || !todo || !open || extra {
            return Err(
                "Provider output did not meet all semantic and citation requirements".to_owned(),
            );
        }
        Ok(())
    };
    crate::evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(credentials, verify)
        .await
}

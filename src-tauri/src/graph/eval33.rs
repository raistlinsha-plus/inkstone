//! Opt-in offline comparison on frozen managed notes. No model answers are generated.
use super::*;
use crate::{db, evaluation_v065 as fixture, retrieval};
use serde_json::json;
use std::{collections::BTreeMap, sync::atomic::AtomicBool, time::Instant};

#[derive(Default, Serialize)]
struct Counts {
    positive: usize,
    // Legacy coverage counts visible original lines, including ambiguity candidates.
    all_evidence: usize,
    non_candidate_complete: usize,
    non_candidate_quotes: usize,
    ambiguous: usize,
    candidate_complete: usize,
    candidate_quotes: usize,
    candidate_sources: usize,
    quotes: usize,
    required: usize,
    fused: usize,
    direct: usize,
    correct_value: usize,
    correct_with_evidence: usize,
    negative: usize,
    negative_empty: usize,
    negative_direct: usize,
    notices: usize,
}

// Grade only the final value, never names in the question, citations or trace.
fn matches_value(case: &fixture::Case, text: &str) -> bool {
    let rubric = case.rubric.as_str().unwrap();
    let first = text.lines().next().unwrap_or_default();
    let value = first.rsplit_once(" → ").map(|(_, v)| v).unwrap_or_default();
    match case.kind.as_str() {
        "独立留出" => {
            let end = first.strip_prefix("已核对的图谱记录合计 ").unwrap_or(value);
            let actual = end.split_once(" (").map_or(end, |(v, _)| v).trim();
            actual == rubric || (actual.strip_suffix('元') == Some(rubric) && !rubric.is_empty())
        }
        "编号" => {
            let expected = rubric.trim_end_matches('。').split_once('为').unwrap().1;
            if case.question.contains("活动日期") {
                value == extract::calendar_day(expected, Some(2026)).unwrap()
            } else {
                value == expected
            }
        }
        "比较" => first.starts_with("2026 ") && first.ends_with(rubric),
        "统计" => {
            let expected = rubric
                .split_once('共')
                .unwrap()
                .1
                .split_once('人')
                .unwrap()
                .0;
            first == format!("已核对的图谱记录合计 {expected}人次") && text.contains("排除 2")
        }
        "汇总" => first == format!("已核对的图谱记录合计 {rubric}"),
        "项目" if case.question.contains("进度") => {
            let date = case.question.split_whitespace().next().unwrap();
            value == format!("{rubric} ({date})")
        }
        _ => value == rubric,
    }
}

#[tokio::test]
#[ignore = "Two 100-note corpora and an independent holdout; three offline routes per question"]
async fn paired_managed_spaces() {
    let mut failures = vec![];
    for (version, name) in [
        ("v3.1-rc", "local.json"),
        ("v3.3", "new.json"),
        ("v3.3", "holdout.json"),
    ] {
        let (packet, hash) = fixture::load(version, name);
        let held = name == "holdout.json";
        assert_eq!(
            (packet.documents.len(), packet.cases.len()),
            if held { (12, 18) } else { (100, 40) }
        );
        let root = tempfile::tempdir().unwrap();
        let data = root.path();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let state =
            crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
                .unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        let mut g = Graph {
            schema: default_schema(),
            ..Default::default()
        };
        if version == "v3.3" {
            let extra: Schema =
                serde_json::from_str(include_str!("../../../evals/v3.3/schema.json")).unwrap();
            g.schema.types.extend(extra.types);
            g.schema.fields.extend(extra.fields);
        }
        let version = if held { "independent" } else { version };
        let mut index = db::open(&ws.db).unwrap();
        let mut names = HashMap::new();
        for doc in &packet.documents {
            let d = library::create_document(data, "inbox", &doc.path, &doc.text).unwrap();
            assert!(names.insert(doc.path.clone(), d.path.clone()).is_none());
            let input = Input {
                doc: d.id.clone(),
                hash: files::hash(&doc.text),
                text: doc.text.clone(),
                title: d.title,
                ..Default::default()
            };
            let draft = extract::local(&g, &input);
            g.sources.push(Source {
                doc: d.id,
                hash: input.hash.clone(),
                partial: draft.facts.is_empty() || !draft.issues.is_empty(),
                issues: draft.issues,
            });
            g.entities.extend(draft.entities);
            // Simulate review uniformly without inspecting any rubric or merging entities.
            g.facts.extend(draft.facts.into_iter().map(|mut f| {
                f.status = "accepted".into();
                f
            }));
            db::refresh_lexical(
                &mut index,
                &d.path,
                &input.hash,
                &db::local_chunks(&doc.text, &d.path, 1200),
                &d.path,
            )
            .unwrap();
        }
        println!(
            "KG33_INPUT {}",
            json!({
                "version":version, "hash":hash, "docs":g.sources.len(), "facts":g.facts.len(),
                "partial_docs": g.sources.iter().filter(|d| d.partial).count(),
                "review":"simulated", "model":false, "context":6000,
            })
        );
        let mut c = library::conn(data).unwrap();
        let mut rev = String::new();
        let mut baseline = HashSet::new();
        let mut baseline_quotes = HashSet::new();
        let mut baseline_count = HashMap::new();
        for mode in ["plain", "fusion", "full"] {
            if mode != "full" {
                g.enabled = mode == "fusion";
                rev = service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
            }
            let snapshot = service::load(&c, &ws, "inbox").unwrap();
            let mut gained = vec![];
            let mut lost = vec![];
            let mut lost_quotes = vec![];
            let mut gained_quotes = vec![];
            let mut candidates = vec![];
            let mut elapsed = vec![];
            let mut total = Counts::default();
            let mut by_kind = BTreeMap::<&str, Counts>::new();
            for case in &packet.cases {
                let start = Instant::now();
                let direct = if mode == "full" {
                    recall::direct(data, &ws, &case.question).unwrap()
                } else {
                    None
                };
                let no_evidence = direct
                    .as_ref()
                    .is_some_and(|r| r.finish_reason == "no_evidence");
                let (sources, reply, fused) = if let Some(reply) = direct {
                    (reply.sources, Some(reply.text), false)
                } else {
                    let found = crate::search_inner(
                        &state,
                        &retrieval::knowledge_query(&case.question),
                        None,
                        true,
                        Some("hybrid"),
                        &AtomicBool::new(false),
                        None,
                    )
                    .await
                    .unwrap();
                    (
                        retrieval::generation_context(&ws, &found.results, 6000, false),
                        None,
                        found.graph_revision.is_some(),
                    )
                };
                let us = start.elapsed().as_micros() as u64;
                elapsed.push(us);
                // Inspect the status after the timed service call. It isn't exposed on ChatResponse.
                let outcome = reply
                    .as_ref()
                    .map(|_| query::ask(&snapshot.graph, &case.question).unwrap());
                let status = outcome.as_ref().map(|r| r.status.as_str());
                let ambiguous = status == Some("ambiguous");
                if ambiguous {
                    let result = outcome.as_ref().unwrap();
                    // Ambiguity must be explicitly unresolved in both the graph and chat APIs.
                    assert!(no_evidence && result.ids.is_empty() && !result.candidates.is_empty());
                    assert!(sources.iter().all(|r| !r.evidence));
                    assert!(reply.as_ref().unwrap().contains("候选原文"));
                    candidates.push(case.id.as_str());
                }
                let asserted = status == Some("full");
                if asserted {
                    assert!(!no_evidence && sources.iter().all(|r| r.evidence));
                }
                let correct =
                    case.answerable && asserted && matches_value(case, reply.as_ref().unwrap());
                let covered = case
                    .gold_sources
                    .iter()
                    .enumerate()
                    .filter(|(index, gold)| {
                        let matched = sources.iter().any(|r| {
                            r.path == names[&gold.path]
                                && (r.start_line..=r.end_line).contains(&gold.line)
                                && r.text.contains(&gold.quote)
                        });
                        let key = (case.id.as_str(), *index);
                        if mode == "plain" && matched {
                            baseline_quotes.insert(key);
                        } else if matched && !baseline_quotes.contains(&key) {
                            gained_quotes.push(key);
                        } else if !matched && baseline_quotes.contains(&key) {
                            lost_quotes.push(key);
                        }
                        matched
                    })
                    .count();
                let required = case.gold_sources.len();
                let complete = case.answerable && covered == required;
                for row in [&mut total, by_kind.entry(&case.kind).or_default()] {
                    row.positive += case.answerable as usize;
                    row.all_evidence += complete as usize;
                    row.quotes += covered;
                    if ambiguous {
                        row.ambiguous += 1;
                        row.candidate_complete += complete as usize;
                        row.candidate_quotes += covered;
                        row.candidate_sources += sources.len();
                    } else {
                        row.non_candidate_complete += complete as usize;
                        row.non_candidate_quotes += covered;
                    }
                    row.required += required;
                    row.fused += fused as usize;
                    row.direct += asserted as usize;
                    row.correct_value += correct as usize;
                    row.correct_with_evidence += (correct && complete) as usize;
                    row.negative += !case.answerable as usize;
                    row.negative_empty += (!case.answerable && sources.is_empty()) as usize;
                    row.negative_direct += (!case.answerable && asserted) as usize;
                    row.notices += (reply.is_some() && !asserted) as usize;
                }
                if mode == "plain" {
                    baseline_count.insert(&case.id, covered);
                    if complete {
                        baseline.insert(&case.id);
                    }
                } else if complete && !baseline.contains(&case.id) {
                    gained.push(&case.id);
                } else if !complete && baseline.contains(&case.id) {
                    lost.push(&case.id);
                }
                // Fusion may reorder which six of nine necessary records fit in
                // context. Require no loss in any question's coverage, and retain
                // the individual substitutions for review in the summary.
                if covered < baseline_count[&case.id] {
                    failures.push(format!(
                        "{version} {mode} {}: fewer matching quotes",
                        case.id
                    ));
                }
                if asserted && (!correct || !complete) {
                    failures.push(format!("{version} {}", case.id));
                }
                println!(
                    "KG33_CASE {}",
                    json!({
                        "version":version, "mode":mode, "id":case.id, "us":us, "fused":fused,
                        "status":status, "candidate_only":ambiguous, "sources":sources.len(), "covered":covered, "required":required,
                        "correct":asserted.then_some(correct), "first":reply.as_deref().and_then(|s| s.lines().next()),
                    })
                );
            }
            elapsed.sort_unstable();
            println!(
                "KG33_SUMMARY {}",
                json!({
                    "version":version, "mode":mode, "counts":total, "by_kind":by_kind,
                    "sum_us":elapsed.iter().sum::<u64>(), "p50_us":elapsed[elapsed.len().div_ceil(2)-1], "p95_us":elapsed[(elapsed.len()*95).div_ceil(100)-1],
                    "gained_vs_plain":gained, "lost_vs_plain":lost,
                    "lost_quotes_vs_plain":lost_quotes, "gained_quotes_vs_plain":gained_quotes,
                    "candidate_cases":candidates,
                })
            );
            if held {
                assert_eq!((total.positive, total.negative), (15, 3));
                assert_eq!(total.negative_direct, 0);
                if mode == "full" {
                    assert_eq!(total.non_candidate_complete, 15);
                    assert!(total.correct_with_evidence >= 12);
                }
                continue;
            }
            assert_eq!((total.positive, total.negative), (32, 8));
            match mode {
                "plain" => assert_eq!(total.fused, 0),
                "fusion" => assert_ne!(total.fused, 0),
                _ => (),
            }
            // Offline regression floors from the first run. Keep the evidence delta visible
            // even if a later improvement makes the minimum no longer binding.
            let (min_complete, min_quotes, min_direct) = match (version, mode) {
                ("v3.1-rc", "full") => (32, 92, 24),
                ("v3.1-rc", _) => (27, 78, 0),
                (_, "full") => (26, 156, 26),
                _ => (24, 81, 0),
            };
            if version == "v3.3" && mode == "full" {
                assert_eq!(
                    candidates,
                    [
                        "决策-01",
                        "决策-03",
                        "决策-05",
                        "决策-07",
                        "研究-03",
                        "研究-06"
                    ]
                );
                assert_eq!((total.candidate_complete, total.candidate_quotes), (6, 6));
            } else {
                assert!(candidates.is_empty());
            }
            if !lost.is_empty()
                || (mode == "full" && !lost_quotes.is_empty())
                || total.non_candidate_complete < min_complete
                || total.non_candidate_quotes < min_quotes
                || total.correct_with_evidence < min_direct
                || total.negative_empty < 8
            {
                failures.push(format!("{version} {mode}: coverage regression"));
            }
        }
        // Extra stress check outside the 40 paired cases. Mark the first project's
        // amount in each five-document region as pending and query the same totals.
        if version == "v3.3" {
            for source in g.sources.iter().take(40).step_by(5) {
                let amount = g
                    .facts
                    .iter_mut()
                    .find(|f| f.doc == source.doc && f.predicate == "domain-budget")
                    .unwrap();
                amount.status = "pending".into();
            }
            service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
            let mut checked = 0;
            for case in packet.cases.iter().filter(|case| case.kind == "汇总") {
                let answer = recall::direct(data, &ws, &case.question).unwrap().unwrap();
                // Grade against the frozen original lines, independently of extracted values.
                let amounts: Vec<_> = case
                    .gold_sources
                    .iter()
                    .filter(|s| s.quote.starts_with("预算："))
                    .collect();
                assert_eq!(amounts.len(), 5);
                let subtotal: u64 = amounts[1..]
                    .iter()
                    .map(|s| {
                        s.quote
                            .trim_start_matches("预算：")
                            .trim_end_matches('元')
                            .replace(',', "")
                            .parse::<u64>()
                            .unwrap()
                    })
                    .sum();
                assert_eq!(
                    answer.text.lines().next().unwrap(),
                    format!("已核实小计 {subtotal}元")
                );
                assert!(answer.text.contains("计入 4，排除 0，待核 1"));
                for (i, source) in amounts.iter().enumerate() {
                    assert_eq!(
                        answer.sources.iter().any(
                            |r| r.path == names[&source.path] && r.text.contains(&source.quote)
                        ),
                        i != 0
                    );
                }
                checked += 1;
            }
            assert_eq!(checked, 8);
            println!("KG33_PENDING {{\"checked\":{checked}}}");
        }
    }
    assert!(
        failures.is_empty(),
        "Direct value, citation or coverage regressions: {failures:?}"
    );
}

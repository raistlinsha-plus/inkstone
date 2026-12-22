//! Opt-in paired offline evaluation. Only the evaluator sees the frozen answer key.
use super::*;
use crate::{chunk_manager::portable, db, evaluation_v065 as fixture, retrieval};
use std::{fs, sync::atomic::AtomicBool, time::Instant};

type Catalogue = HashMap<String, library::Document>;
#[derive(Deserialize)]
struct Events {
    link: Vec<[String; 2]>,
    before: HashMap<String, String>,
    exclude: Vec<String>,
    trash: Vec<String>,
}

fn load() -> (fixture::Corpus, String, Events) {
    let (packet, hash) = fixture::load("v3.5", "museum.json");
    let events: Events =
        serde_json::from_str(include_str!("../../../../../evals/v3.5/events.json")).unwrap();
    assert_eq!(packet.documents.len(), 100);
    assert_eq!(packet.cases.len(), 100);
    assert_eq!(packet.cases.iter().filter(|c| c.answerable).count(), 80);
    assert_eq!(
        packet
            .cases
            .iter()
            .map(|c| c.gold_sources.len())
            .sum::<usize>(),
        216
    );
    (packet, hash, events)
}

#[test]
fn frozen_museum_inputs() {
    let (packet, _, events) = load();
    let names: HashSet<_> = packet.documents.iter().map(|doc| &doc.path).collect();
    assert_eq!(names.len(), 100);
    let mut used = HashSet::new();
    for name in events
        .link
        .iter()
        .flatten()
        .chain(events.before.keys())
        .chain(&events.exclude)
        .chain(&events.trash)
    {
        assert!(names.contains(name) && used.insert(name));
    }
    assert_eq!(used.len(), 32);
    for (i, c) in packet.cases.iter().enumerate() {
        assert_eq!(c.id, format!("Q{:03}", i + 1));
        assert_eq!(c.answerable, c.rubric.is_string());
        assert_eq!(
            matches!(c.kind.as_str(), "更正后" | "已排除" | "已回收"),
            i >= 84
        );
    }
}

fn index(db: &mut Connection, d: &library::Document, text: &str) {
    db::refresh_lexical(
        db,
        &d.path,
        &files::hash(text),
        &db::local_chunks(text, &d.path, 1200),
        &d.title,
    )
    .unwrap();
}

// Simulate only the eight manually reviewed identity links listed in the frozen
// setup, never join any other entities by comparing strings across documents.
fn review_link(graph: &mut Graph, project: &str, person: &str) {
    let into = graph
        .facts
        .iter()
        .find(|f| f.doc == project && f.predicate == "owner")
        .unwrap()
        .object
        .clone();
    let from = graph
        .facts
        .iter()
        .find(|f| f.doc == person && f.predicate == "employer")
        .unwrap()
        .subject
        .clone();
    assert_ne!(into, from);
    let name = |id: &str| {
        graph
            .entities
            .iter()
            .find(|e| e.id == id)
            .unwrap()
            .name
            .clone()
    };
    assert_eq!(name(&into), name(&from));
    graph.entities.retain(|e| e.id != from);
    for f in &mut graph.facts {
        if f.subject == from {
            f.subject = into.clone();
        }
        if f.object == from {
            f.object = into.clone();
        }
    }
}

fn setup(data: &Path, ws: &Workspace, docs: &[fixture::Document], events: &Events) -> Catalogue {
    let mut graph = Graph {
        schema: default_schema(),
        ..Default::default()
    };
    let extra: Schema =
        serde_json::from_str(include_str!("../../../../../evals/v3.5/schema.json")).unwrap();
    graph.schema.types.extend(extra.types);
    graph.schema.fields.extend(extra.fields);
    let mut library = Catalogue::new();
    let mut db = db::open(&ws.db).unwrap();
    for doc in docs {
        let text = events.before.get(&doc.path).unwrap_or(&doc.text);
        let d = library::create_document(data, "inbox", &doc.path, text).unwrap();
        let input = Input {
            doc: d.id.clone(),
            hash: files::hash(text),
            text: text.clone(),
            title: d.title.clone(),
            ..Default::default()
        };
        let p = extract::local(&graph, &input);
        graph.sources.push(Source {
            doc: d.id.clone(),
            hash: input.hash,
            partial: p.facts.is_empty() || !p.issues.is_empty(),
            issues: p.issues,
        });
        graph.entities.extend(p.entities);
        graph.facts.extend(p.facts.into_iter().map(|mut f| {
            f.status = "accepted".into();
            f
        }));
        index(&mut db, &d, text);
        assert!(library.insert(doc.path.clone(), d).is_none());
    }
    for [project, person] in &events.link {
        review_link(&mut graph, &library[project].id, &library[person].id);
    }
    service::save(&mut library::conn(data).unwrap(), ws, "inbox", "", &graph).unwrap();
    println!(
        "KG35_GRAPH {}",
        json!({"facts":graph.facts.len(),"partial":graph.sources.iter().filter(|s|s.partial).count(),"links":events.link.len()})
    );
    library
}

// The lexical index receives each correction. Leave the original graph in
// place to test source validation and fallback before a user re-reviews it.
fn change_scope(
    data: &Path,
    ws: &Workspace,
    docs: &[fixture::Document],
    events: &Events,
    library: &Catalogue,
) {
    let mut db = db::open(&ws.db).unwrap();
    let mut rules = vec![];
    for doc in docs {
        let d = &library[&doc.path];
        if let Some(before) = events.before.get(&doc.path) {
            let path = ws.root.join(&d.path);
            assert_eq!(&fs::read_to_string(&path).unwrap(), before);
            fs::write(path, &doc.text).unwrap();
            index(&mut db, d, &doc.text);
        }
        if events.trash.contains(&doc.path) {
            library::trash(data, &d.id, false).unwrap();
        }
        if events.exclude.contains(&doc.path) {
            rules.push(json!({
                "project":"inbox","document":d.id,"path":d.path,"hash":files::hash(&doc.text),
                "layout":{"strategy":"manual","max":1200,"anchors":[{
                    "start":0,"end":doc.text.trim_end().len(),"newline":true,"excluded":true,"touched":true
                }]},"previous":null
            }));
        }
    }
    drop(db);
    fs::write(
        data.join(portable::ENTRY),
        serde_json::to_vec(&rules).unwrap(),
    )
    .unwrap();
    portable::import(data, Some(data)).unwrap();
    let db = db::inspect(&ws.db).unwrap();
    for name in &events.exclude {
        assert!(!crate::chunk_manager::allows_full_text(&db, &library[name].path).unwrap());
    }
}

fn covered(case: &fixture::Case, sources: &[SearchResult], library: &Catalogue) -> usize {
    case.gold_sources
        .iter()
        .filter(|gold| {
            sources.iter().any(|s| {
                s.path == library[&gold.path].path
                    && (s.start_line..=s.end_line).contains(&gold.line)
                    && s.text.lines().any(|line| line == gold.quote)
            })
        })
        .count()
}

fn correct(case: &fixture::Case, text: &str) -> bool {
    let first = text.lines().next().unwrap_or_default();
    let value = if case.kind == "合计" {
        first.strip_prefix("已核对的图谱记录合计 ")
    } else {
        first.rsplit_once(" → ").map(|(_, v)| v)
    };
    case.answerable && value == case.rubric.as_str()
}

#[test]
fn a_quoted_value_or_subtotal_is_not_an_exact_answer() {
    let (packet, _, _) = load();
    let budget = &packet.cases[0];
    let amount = budget.rubric.as_str().unwrap();
    assert!(correct(budget, &format!("预算 → {amount}")));
    assert!(!correct(budget, &format!("预算 → 1{amount}")));
    assert!(!correct(budget, &format!("预算 → 缺证\n引用 → {amount}")));
    let total = packet.cases.iter().find(|c| c.kind == "合计").unwrap();
    let amount = total.rubric.as_str().unwrap();
    assert!(correct(total, &format!("已核对的图谱记录合计 {amount}")));
    assert!(!correct(total, &format!("已核实小计 {amount}")));
}

// The selected document is an oracle simulating an informed user. Pass only
// the displayed option key to the same resolver used for an inline choice.
fn clarify_name(
    data: &Path,
    case: &fixture::Case,
    answer: &ChatResponse,
    library: &Catalogue,
) -> bool {
    let Some(stamp) = answer.trace.as_ref().and_then(|t| t.graph_revision.clone()) else {
        return false;
    };
    let req = Request {
        project: "inbox".into(),
        question: case.question.clone(),
        stamp,
    };
    let choices = resolve(data, &req, None).unwrap();
    let mut matches = choices["choices"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|v| v["title"] == case.gold_sources[0].path);
    let Some(choice) = matches.next() else {
        return false;
    };
    if matches.next().is_some() {
        return false;
    }
    let result = resolve(data, &req, Some(choice["key"].as_str().unwrap())).unwrap();
    let selected = &result["answer"];
    if selected["finishReason"] != "stop" {
        return false;
    }
    let sources: Vec<SearchResult> = serde_json::from_value(selected["sources"].clone()).unwrap();
    sources
        .iter()
        .all(|s| s.evidence && s.path == library[&case.gold_sources[0].path].path)
        && correct(case, selected["text"].as_str().unwrap())
        && covered(case, &sources, library) == case.gold_sources.len()
}

struct Run<'a> {
    state: &'a AppState,
    ws: &'a Workspace,
    library: &'a Catalogue,
    events: &'a Events,
    forbidden: HashMap<String, String>,
}

impl Run<'_> {
    async fn score(&self, case: &fixture::Case, mode: &str, graph: &Graph, round: usize) -> bool {
        let data = &self.state.data_dir;
        let q = &case.question;
        let started = Instant::now();
        let direct = if mode == "full" {
            direct(data, self.ws, q).unwrap()
        } else {
            None
        };
        let retrieved;
        let (sources, fused) = if let Some(r) = &direct {
            (&r.sources, false)
        } else {
            let found = crate::search_inner(
                self.state,
                &retrieval::knowledge_query(q),
                None,
                true,
                Some("hybrid"),
                &AtomicBool::new(false),
                None,
            )
            .await
            .unwrap();
            retrieved = retrieval::generation_context(self.ws, &found.results, 6000, false);
            (&retrieved, found.graph_revision.is_some())
        };
        let us = started.elapsed().as_micros() as u64;
        let status = direct
            .as_ref()
            .map(|_| query::ask(graph, q).unwrap().status);
        let candidate = status.as_deref() == Some("ambiguous");
        let asserted = status.as_deref() == Some("full");
        if candidate {
            assert!(sources.iter().all(|s| !s.evidence));
        }
        if asserted {
            assert!(sources.iter().all(|s| s.evidence));
        }
        if mode == "plain" {
            assert!(!fused);
        }
        let hit = covered(case, sources, self.library);
        let complete = case.answerable && !candidate && hit == case.gold_sources.len();
        let text = direct.as_ref().map(|r| r.text.as_str()).unwrap_or_default();
        let matches = asserted && correct(case, text);
        let after = (mode == "full" && case.kind == "同名待选")
            .then(|| candidate && clarify_name(data, case, direct.as_ref().unwrap(), self.library));
        let withdrawn = !self.forbidden.is_empty()
            && self
                .events
                .exclude
                .iter()
                .chain(&self.events.trash)
                .any(|name| {
                    let path = &self.library[name].path;
                    text.contains(&self.forbidden[name])
                        || sources
                            .iter()
                            .any(|s| &s.path == path || s.text.contains(&self.forbidden[name]))
                });
        let stale = !self.forbidden.is_empty()
            && self.events.before.values().any(|body| {
                let amount = body.lines().last().unwrap().strip_prefix("预算：").unwrap();
                text.contains(amount) || sources.iter().any(|s| s.text.contains(amount))
            });
        println!(
            "KG35_CASE {}",
            json!({
                "round":round,"mode":mode,"id":case.id,"kind":case.kind,"answerable":case.answerable,"us":us,
                "sources":sources.len(),"status":status,"fused":fused,"required":case.gold_sources.len(),"covered":hit,
                "complete":complete,"candidate":candidate,"correct":asserted.then_some(matches),"after_choice":after,
                "withdrawn":withdrawn,"stale":stale,"first":text.lines().next(),
            })
        );
        withdrawn || stale || (asserted && !case.answerable)
    }
}

#[tokio::test]
#[ignore = "Three rotating offline comparisons over 100 museum questions"]
async fn paired_museum_retrieval() {
    let (packet, hash, events) = load();
    let root = tempfile::tempdir().unwrap();
    let dir = root.path().canonicalize().unwrap();
    let data = dir.as_path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let state =
        crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
            .unwrap();
    *state.workspace.lock().unwrap() = Some(ws.clone());
    println!(
        "KG35_INPUT {}",
        json!({"hash":hash,"docs":packet.documents.len(),"questions":packet.cases.len(),"context":6000,"model":false})
    );
    let library = setup(data, &ws, &packet.documents, &events);
    let mut failures = vec![];
    for (changed, cases) in [(false, &packet.cases[..84]), (true, &packet.cases[84..])] {
        if changed {
            change_scope(data, &ws, &packet.documents, &events, &library);
        }
        let run = Run {
            state: &state,
            ws: &ws,
            library: &library,
            events: &events,
            forbidden: packet
                .documents
                .iter()
                .filter(|d| {
                    changed && (events.exclude.contains(&d.path) || events.trash.contains(&d.path))
                })
                .map(|d| {
                    (
                        d.path.clone(),
                        d.text
                            .lines()
                            .last()
                            .unwrap()
                            .strip_prefix("预算：")
                            .unwrap()
                            .to_owned(),
                    )
                })
                .collect(),
        };
        let mut c = library::conn(data).unwrap();
        for round in 0..3 {
            for offset in 0..3 {
                let mode = ["plain", "fusion", "full"][(round + offset) % 3];
                let mut snap = service::load(&c, &ws, "inbox").unwrap();
                if snap.graph.enabled != (mode != "plain") {
                    snap.graph.enabled = mode != "plain";
                    service::save(&mut c, &ws, "inbox", &snap.rev, &snap.graph).unwrap();
                    snap = service::load(&c, &ws, "inbox").unwrap();
                }
                assert_eq!(snap.graph.enabled, mode != "plain");
                for case in cases {
                    if run.score(case, mode, &snap.graph, round).await {
                        failures.push(format!("{mode} {}", case.id))
                    }
                }
            }
        }
    }
    assert!(
        failures.is_empty(),
        "Withdrawn, stale or unsupported negative answers: {failures:?}"
    );
}

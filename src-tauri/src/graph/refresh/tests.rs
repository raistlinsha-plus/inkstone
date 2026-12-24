use super::*;
use serde_json::json;

const PLAN: &str = "# 项目：北岸阅读计划\n项目编号：P-007\n负责人：许青\n预算：1200元";
const MEMBER: &str = "# 人物：许青\n任职于：白鹭社";

struct Fixture {
    _root: tempfile::TempDir,
    state: AppState,
    ws: Workspace,
    c: Connection,
    docs: Vec<(String, String)>,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let data = root.path();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let state =
            crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
                .unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        let mut c = library::conn(data).unwrap();
        let mut g = Graph {
            schema: default_schema(),
            enabled: true,
            ..Default::default()
        };
        g.schema.fields.extend([
            Field {
                id: "pid".into(),
                from: "项目".into(),
                name: "项目编号".into(),
                kind: "text".into(),
                identity: true,
                ..Default::default()
            },
            Field {
                id: "budget".into(),
                from: "项目".into(),
                name: "预算".into(),
                kind: "number".into(),
                unit: "元".into(),
                ..Default::default()
            },
        ]);
        let mut docs = vec![];
        for (name, body) in [
            ("计划.md", PLAN),
            ("人员.md", MEMBER),
            ("独立.md", "# 人物：刘露\n任职于：青铜社"),
        ] {
            let doc = library::create_document(data, "inbox", name, body).unwrap();
            let input = service::read_input(&state, "inbox", &doc.id, true).unwrap();
            let proposal = extract::local(&g, &input);
            assert!(!proposal.facts.is_empty());
            g.entities.extend(proposal.entities);
            g.facts.extend(proposal.facts);
            g.sources.push(Source {
                doc: doc.id.clone(),
                hash: input.hash,
                ..Default::default()
            });
            docs.push((doc.id, doc.path));
        }
        assert_eq!(g.facts.len(), 5);
        // Simulate one previously reviewed cross-document identity.
        let owner = g
            .facts
            .iter()
            .find(|f| f.predicate == "owner")
            .unwrap()
            .object
            .clone();
        let member = g.facts.iter_mut().find(|f| f.doc == docs[1].0).unwrap();
        g.entities.retain(|e| e.id != member.subject);
        member.subject = owner;
        for f in &mut g.facts {
            f.status = "accepted".into();
        }
        service::save(&mut c, &ws, "inbox", "", &g).unwrap();
        Self {
            _root: root,
            state,
            ws,
            c,
            docs,
        }
    }
    fn write(&self, i: usize, body: &str) {
        std::fs::write(self.ws.root.join(&self.docs[i].1), body).unwrap();
    }
    fn load(&self) -> service::Snapshot {
        service::load(&self.c, &self.ws, "inbox").unwrap()
    }
    fn ids(&self, items: &[usize]) -> Vec<String> {
        items.iter().map(|i| self.docs[*i].0.clone()).collect()
    }
    fn prepare(&mut self, items: &[usize]) -> Prepared {
        let ids = self.ids(items);
        let rev = self.load().rev;
        prepare(&self.state, &mut self.c, &self.ws, "inbox", &rev, &ids).unwrap()
    }
    fn save(&mut self, items: &[usize], expected: &str, g: &Graph) -> Result<String, String> {
        let ids = self.ids(items);
        save(
            &self.state,
            &mut self.c,
            &self.ws,
            "inbox",
            expected,
            &ids,
            g,
        )
    }
}

#[test]
fn changed_budget_preserves_moved_evidence_and_verified_two_hop_identity() {
    let mut s = Fixture::new();
    let before = store::read(&s.c, "inbox").unwrap();
    s.write(0, &format!("\n{}", PLAN.replace("1200", "1500")));
    let stale = s.load();
    assert!(!stale.graph.facts.iter().any(|f| f.value == "1200"));
    let p = s.prepare(&[0]).preview;
    assert_eq!(
        serde_json::to_value(&p).unwrap(),
        serde_json::to_value(s.prepare(&[0]).preview).unwrap()
    );
    assert_eq!(before, store::read(&s.c, "inbox").unwrap());
    assert_eq!(
        serde_json::to_value(&p.changes[0].delta).unwrap(),
        json!({"kept":2,"changed":1,"added":0,"retired":0})
    );
    assert!(p.related.is_empty());
    let budget = &p.changes[0].pending;
    assert_eq!(budget.len(), 1);
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.id == budget[0] && f.status == "pending" && f.value == "1500" && f.line == 5));
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.predicate == "owner" && f.line == 4 && f.status == "accepted"));
    assert!(!serde_json::to_string(&p).unwrap().contains("1200元"));
    let q = "北岸阅读计划的负责人任职于哪里？";
    let reply = query::ask(&p.value, q).unwrap();
    assert_eq!(reply.status, "full");
    assert!(reply.text.contains("白鹭社"), "{reply:?}");
    let cited: HashSet<_> = p
        .value
        .facts
        .iter()
        .filter(|f| reply.ids.contains(&f.id))
        .map(|f| f.predicate.as_str())
        .collect();
    assert_eq!(cited, HashSet::from(["pid", "owner", "employer"]));
    assert!(query::ask(&p.value, "北岸阅读计划的预算是多少？").is_none_or(|r| r.status != "full"));
    let mut reviewed = p.value;
    reviewed
        .facts
        .iter_mut()
        .find(|f| f.id == budget[0])
        .unwrap()
        .status = "accepted".into();
    s.save(&[0], &stale.rev, &reviewed).unwrap();
    let saved = s.load();
    assert_eq!(saved.graph, reviewed);
    assert!(saved.stale.is_empty());
    let reply = query::ask(&saved.graph, "北岸阅读计划的预算是多少？").unwrap();
    assert!(reply.text.contains("1500") && !reply.text.contains("1200"));
    assert!(s.save(&[0], &stale.rev, &reviewed).is_err());
}

#[test]
fn changed_identity_duplicate_line_and_invalid_unit_never_inherit_an_answer() {
    let mut s = Fixture::new();
    for text in [
        PLAN.replace("P-007", "P-008"),
        PLAN.replace("预算：1200元", "预算：1200元\n预算：1200元"),
        PLAN.replace("元", "万元"),
        PLAN.replace("北岸阅读计划", "新计划"),
        PLAN.replace("项目编号：P-007\n", ""),
    ] {
        s.write(0, &text);
        let p = s.prepare(&[0]).preview;
        assert!(
            !p.value
                .facts
                .iter()
                .any(|f| f.predicate == "budget" && f.status == "accepted"),
            "{text}"
        );
    }
    s.write(0, &PLAN.replace("许青", "何晓"));
    let p = s.prepare(&[0]).preview;
    assert_eq!(p.related.len(), 1);
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.id == p.related[0] && f.doc == s.docs[1].0 && f.status == "pending"));
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.predicate == "owner" && f.status == "pending"));
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.doc == s.docs[2].0 && f.status == "accepted"));
    assert!(
        query::ask(&p.value, "北岸阅读计划的负责人任职于哪里？").is_none_or(|r| r.status != "full")
    );
}

#[test]
fn unselected_stale_sources_stay_masked_and_preserve_their_saved_records() {
    let mut s = Fixture::new();
    let before = store::read(&s.c, "inbox").unwrap().1;
    s.write(0, "");
    s.write(2, "更新后的笔记");
    let stale = s.load();
    let p = s.prepare(&[0]).preview;
    assert_eq!(
        serde_json::to_value(&p.changes[0].delta).unwrap()["retired"],
        3
    );
    assert!(p.changes[0].partial);
    let json = serde_json::to_string(&p).unwrap();
    assert!(!json.contains("青铜社") && !json.contains("北岸阅读计划") && !json.contains("1200元"));
    s.save(&[0], &stale.rev, &p.value).unwrap();
    assert_eq!(s.load().stale, s.ids(&[2]));
    let after = store::read(&s.c, "inbox").unwrap().1;
    assert_eq!(before.sources[2], after.sources[2]);
    assert!(after.facts.contains(&before.facts[4]));
    assert!(after.facts.iter().all(|f| f.doc != s.docs[0].0));
}

#[test]
fn revoked_and_changed_again_remain_out_of_preview_and_save() {
    let mut s = Fixture::new();
    let original = store::read(&s.c, "inbox").unwrap();
    let text = PLAN.replace("1200", "1500");
    s.write(0, &text);
    let stale = s.load();
    let p = s.prepare(&[0]).preview;
    s.write(0, &PLAN.replace("1200", "2200"));
    assert_eq!(stale.rev, s.load().rev);
    assert!(s.save(&[0], &stale.rev, &p.value).is_err());
    s.write(0, &text);
    let path = &s.docs[0].1;
    let mut db = crate::db::open(&s.ws.db).unwrap();
    let chunks = crate::db::local_chunks(&text, path, 1200);
    crate::db::index_text(&mut db, path, &files::hash(&text), &chunks).unwrap();
    let mut part = serde_json::to_value(&chunks[0]).unwrap();
    part["excluded"] = true.into();
    let layout = json!({"strategy":"manual","maxChars":1200,"parts":[part]});
    db.execute(
        "INSERT OR REPLACE INTO slice_layout(path,layout,excluded) VALUES(?,?,1)",
        params![path, layout.to_string()],
    )
    .unwrap();
    assert!(s.save(&[0], &stale.rev, &p.value).is_err());
    let p = s.prepare(&[0]).preview;
    assert_eq!(p.unavailable, s.ids(&[0]));
    assert!(p.changes.is_empty());
    let json = serde_json::to_string(&p).unwrap();
    assert!(!json.contains("北岸阅读计划") && !json.contains("1200元") && !json.contains("1500元"));
    assert_eq!(store::read(&s.c, "inbox").unwrap(), original);
}

#[test]
fn refresh_requires_the_saved_scope_and_a_complete_rescan() {
    let mut s = Fixture::new();
    s.write(0, &format!("{}\n{}", PLAN, "x".repeat(1200)));
    let p = s.prepare(&[0]).preview;
    assert!(p.changes.is_empty());
    assert_eq!(p.unavailable, s.ids(&[0]));
    let stale = s.load();
    for ids in [
        vec![],
        s.ids(&[0, 0]),
        s.ids(&[1]),
        vec!["non-member".into()],
        (0..21).map(|i| i.to_string()).collect(),
    ] {
        assert!(prepare(&s.state, &mut s.c, &s.ws, "inbox", &stale.rev, &ids).is_err());
    }
    s.write(0, &format!("\n{PLAN}"));
    let mut p = s.prepare(&[0]).preview;
    assert_eq!(p.changes[0].pending.len(), 0);
    p.value.facts.remove(0);
    assert!(s.save(&[0], &stale.rev, &p.value).is_err());
    assert!(s.load().stale.contains(&s.docs[0].0));
}

#[test]
fn two_changed_documents_reconnect_only_the_verified_identity() {
    let mut s = Fixture::new();
    s.write(0, &format!("\n{PLAN}"));
    s.write(1, &format!("\n{MEMBER}"));
    let stale = s.load();
    let p = s.prepare(&[1, 0]).preview;
    assert_eq!(p.changes.len(), 2);
    assert!(p.related.is_empty() && p.changes.iter().all(|d| d.pending.is_empty()));
    let q = "北岸阅读计划的负责人任职于哪里？";
    let reply = query::ask(&p.value, q).unwrap();
    assert_eq!(reply.status, "full");
    assert!(reply.text.contains("白鹭社"), "{reply:?}");
    let cited: HashSet<_> = p
        .value
        .facts
        .iter()
        .filter(|f| reply.ids.contains(&f.id))
        .map(|f| f.predicate.as_str())
        .collect();
    assert_eq!(cited, HashSet::from(["pid", "owner", "employer"]));
    s.save(&[1, 0], &stale.rev, &p.value).unwrap();
    assert_eq!(s.load().graph, p.value);
}

#[test]
fn unchanged_pending_rows_do_not_inflate_the_new_review_queue() {
    let mut s = Fixture::new();
    let mut snap = s.load();
    let old = snap
        .graph
        .facts
        .iter_mut()
        .find(|f| f.predicate == "budget")
        .unwrap();
    old.status = "pending".into();
    service::save(&mut s.c, &s.ws, "inbox", &snap.rev, &snap.graph).unwrap();
    s.write(0, &format!("\n{PLAN}"));
    let p = s.prepare(&[0]).preview;
    assert!(p.changes[0].pending.is_empty());
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.predicate == "budget" && f.status == "pending"));
}

#[test]
fn contradictory_prior_decisions_never_win_by_row_order() {
    let mut s = Fixture::new();
    let mut snap = s.load();
    let mut rejected = snap
        .graph
        .facts
        .iter()
        .find(|f| f.predicate == "budget")
        .unwrap()
        .clone();
    rejected.id = "contradictory".into();
    rejected.status = "rejected".into();
    snap.graph.facts.push(rejected);
    service::save(&mut s.c, &s.ws, "inbox", &snap.rev, &snap.graph).unwrap();
    s.write(0, &format!("\n{PLAN}"));
    let p = s.prepare(&[0]).preview;
    assert_eq!(p.changes[0].pending.len(), 1);
    assert!(p
        .value
        .facts
        .iter()
        .any(|f| f.predicate == "budget" && f.status == "pending"));
}

#[test]
fn abandoning_a_refresh_writes_nothing_then_patching_touches_only_selected_rows() {
    let mut s = Fixture::new();
    s.write(0, &PLAN.replace("1200", "1500"));
    let rev = s.load().rev;
    let stored = store::read(&s.c, "inbox").unwrap();
    let writes = s.c.total_changes();
    drop(s.prepare(&[0]).preview);
    assert_eq!(s.c.total_changes(), writes);
    assert_eq!(store::read(&s.c, "inbox").unwrap(), stored);
    let mut p = s.prepare(&[0]).preview;
    p.value.enabled = false;
    s.save(&[0], &rev, &p.value).unwrap();
    // Three replaced facts, one source and one catalog row.
    assert_eq!(s.c.total_changes() - writes, 8);
    assert_eq!(s.load().graph, p.value);
}

#[test]
fn changed_identity_and_deletion_use_full_replacement() {
    for text in [PLAN.replace("许青", "何晓"), String::new()] {
        let mut s = Fixture::new();
        s.write(0, &text);
        let rev = s.load().rev;
        let p = s.prepare(&[0]).preview;
        let writes = s.c.total_changes();
        s.save(&[0], &rev, &p.value).unwrap();
        assert!(s.c.total_changes() - writes > 8);
        let saved = s.load();
        assert_eq!(saved.graph, p.value);
        assert!(!saved
            .graph
            .facts
            .iter()
            .any(|f| f.predicate == "owner" && f.status == "accepted"));
        assert!(saved
            .graph
            .facts
            .iter()
            .any(|f| f.doc == s.docs[1].0 && f.status == "pending"));
    }
}

#[test]
fn explicit_reordering_survives_full_fallback() {
    let mut s = Fixture::new();
    s.write(0, &PLAN.replace("1200", "1500"));
    let rev = s.load().rev;
    let mut p = s.prepare(&[0]).preview;
    p.value.facts.swap(0, 1);
    let writes = s.c.total_changes();
    s.save(&[0], &rev, &p.value).unwrap();
    assert!(s.c.total_changes() - writes > 8);
    assert_eq!(s.load().graph, p.value);
}

#[test]
fn mismatched_readback_rolls_back_patch_and_verifies_full_fallback() {
    for fail_full in [false, true] {
        let mut s = Fixture::new();
        s.write(0, &PLAN.replace("1200", "1500"));
        let rev = s.load().rev;
        let p = s.prepare(&[0]).preview;
        let before = store::read(&s.c, "inbox").unwrap();
        s.c.execute_batch(
            "CREATE TEMP TABLE events(label TEXT);
             CREATE TEMP TRIGGER disturb_patch AFTER UPDATE OF digest ON knowledge_source_v1
             BEGIN
               INSERT INTO events VALUES('patch');
               UPDATE knowledge_source_v1 SET partial=1 WHERE document=NEW.document;
             END;
             CREATE TEMP TRIGGER observe_full AFTER DELETE ON knowledge_entity_v1
             BEGIN INSERT INTO events VALUES('full'); END;",
        )
        .unwrap();
        if fail_full {
            s.c.execute_batch(
                "CREATE TEMP TRIGGER disturb_full AFTER INSERT ON knowledge_source_v1
                 BEGIN UPDATE knowledge_source_v1 SET partial=1 WHERE document=NEW.document; END;",
            )
            .unwrap();
        }
        let saved = s.save(&[0], &rev, &p.value);
        let count = |label| {
            s.c.query_row(
                "SELECT COUNT(*) FROM events WHERE label=?",
                [label],
                |row| row.get::<_, usize>(0),
            )
            .unwrap()
        };
        assert_eq!(count("patch"), 0);
        if fail_full {
            assert!(saved.is_err());
            assert_eq!(count("full"), 0);
            assert_eq!(store::read(&s.c, "inbox").unwrap(), before);
        } else {
            saved.unwrap();
            assert!(count("full") > 0);
            assert_eq!(s.load().graph, p.value);
        }
    }
}

#[test]
fn interrupted_patch_never_commits_a_partial_document() {
    let mut s = Fixture::new();
    s.write(0, &PLAN.replace("1200", "1500"));
    let rev = s.load().rev;
    let p = s.prepare(&[0]).preview;
    let before = store::read(&s.c, "inbox").unwrap();
    s.c.execute_batch(
        "CREATE TEMP TRIGGER interrupt_patch AFTER UPDATE OF digest ON knowledge_source_v1
         BEGIN SELECT RAISE(ABORT,'fault'); END;",
    )
    .unwrap();
    assert!(s.save(&[0], &rev, &p.value).is_err());
    assert_eq!(store::read(&s.c, "inbox").unwrap(), before);
}

#[test]
fn stale_sql_edge_indexes_are_detected_even_when_payloads_match() {
    let mut s = Fixture::new();
    s.write(0, &PLAN.replace("1200", "1500"));
    let rev = s.load().rev;
    let p = s.prepare(&[0]).preview;
    let before = store::read(&s.c, "inbox").unwrap();
    s.c.execute_batch(
        "CREATE TEMP TRIGGER corrupt_index AFTER INSERT ON knowledge_fact_v1
         BEGIN UPDATE knowledge_fact_v1 SET predicate='wrong' WHERE id=NEW.id; END;",
    )
    .unwrap();
    assert!(s.save(&[0], &rev, &p.value).is_err());
    assert_eq!(store::read(&s.c, "inbox").unwrap(), before);
    let corrupt: usize =
        s.c.query_row(
            "SELECT COUNT(*) FROM knowledge_fact_v1 WHERE predicate='wrong'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(corrupt, 0);
}

fn link_fixture() -> Fixture {
    let mut s = Fixture::new();
    let snap = s.load();
    let mut graph = snap.graph;
    let f = graph
        .facts
        .iter()
        .find(|f| f.predicate == "budget")
        .unwrap();
    let doc = &s.docs[0].0;
    let sheet = json!({"fields":[{"name":"预算","id":"p","kind":"number","options":"","hint":""}],
    "rows":{(doc):{"hash":f.hash,"partial":false,"schema":r#"[["p","number","",""]]"#,
    "cells":{"p":{"hash":f.hash,"origin":"local","locked":true,"accepted":"1200元",
    "hits":[{"field":"p","line":4,"value":"1200元"}]}}}}});
    let approval = linked::binding("inbox", &sheet, &graph.schema, "p", "budget").unwrap();
    graph.schema.bindings.push(approval);
    s.c.execute(
        "insert into preferences(key,value) values('inkstone.attributes.v1:inbox',?)",
        [sheet.to_string()],
    )
    .unwrap();
    linked::verify_mapping(
        &s.state,
        &s.c,
        "inbox",
        Some(&files::hash(sheet.to_string())),
        &graph,
        &[],
    )
    .unwrap();
    service::save(&mut s.c, &s.ws, "inbox", &snap.rev, &graph).unwrap();
    s
}

fn read_props(s: &Fixture) -> serde_json::Value {
    serde_json::from_str(&crate::attributes::read_sheet(&s.c, "inbox").unwrap()).unwrap()
}

fn commit_pair(s: &mut Fixture, p: &Preview) -> Result<String, String> {
    let mut g = p.value.clone();
    let expected = s.load().rev;
    let ids = s.ids(&[0]);
    g.facts
        .iter_mut()
        .find(|f| f.predicate == "budget")
        .unwrap()
        .status = "accepted".into();
    save_linked(
        &s.state,
        &mut s.c,
        &s.ws,
        "inbox",
        &expected,
        &ids,
        &g,
        p.linked.as_ref(),
    )
}

#[test]
fn linked_budget_one_review_and_undo_hides_restored_old_values() {
    let mut s = link_fixture();
    let before = read_props(&s);
    s.write(0, &format!("\n{}", PLAN.replace("1200元", "1500 元")));
    let p = s.prepare(&[0]).preview;
    assert!(p.linked.is_some());
    assert_eq!(read_props(&s), before);
    let rev = commit_pair(&mut s, &p).unwrap();
    let after = read_props(&s);
    let cell = &after["rows"][&s.docs[0].0]["cells"]["p"];
    assert_eq!(cell["accepted"], "1500 元");
    assert_eq!(cell["hits"][0]["line"], 5);
    assert_eq!(cell["hash"], s.load().graph.sources[0].hash);
    assert!(s
        .load()
        .graph
        .facts
        .iter()
        .any(|f| f.predicate == "budget" && f.value == "1500" && f.status == "accepted"));
    assert!(linked::undo(&s.state, &mut s.c, "other", &rev).is_err());
    assert!(linked::undo(&s.state, &mut s.c, "inbox", "wrong-revision").is_err());
    linked::undo(&s.state, &mut s.c, "inbox", &rev).unwrap();
    assert_eq!(read_props(&s), before);
    assert_eq!(s.load().stale, s.ids(&[0]));
    assert!(!s.load().graph.facts.iter().any(|f| f.predicate == "budget"));
    assert!(linked::undo(&s.state, &mut s.c, "inbox", &rev).is_err());

    s.write(2, "# 人物：刘露\n任职于：白鹭社");
    let p = s.prepare(&[0]).preview;
    let raw = commit_pair(&mut s, &p).unwrap();
    let projected = s.load();
    assert_ne!(projected.rev, raw);
    assert_eq!(projected.stale, s.ids(&[2]));
    assert!(linked::undo(&s.state, &mut s.c, "inbox", &raw).is_err());
    linked::undo(&s.state, &mut s.c, "inbox", &projected.rev).unwrap();
    assert_eq!(s.load().stale, s.ids(&[0, 2]));
    assert_eq!(read_props(&s), before);
}

#[test]
fn linked_budget_rechecks_scope_identity_unit_conflicts_and_status() {
    let mut s = link_fixture();
    let next = PLAN.replace("1200", "1500");
    for raw in [
        next.replace("P-007", "P-008"),
        next.replace("1500元", "1500美元"),
        next.replace("项目编号：P-007\n", ""),
        format!("{next}\n预算：1700元"),
        format!("{next}\n预算：1500元"),
        next.replace("北岸", "南岸"),
        next.replace("1500元", "暂定1500元"),
    ] {
        s.write(0, &raw);
        assert!(s.prepare(&[0]).preview.linked.is_none(), "{raw}");
    }
    s.write(0, &next);
    let p = s.prepare(&[0]).preview;
    assert!(p.linked.is_some());
    let expected = s.load().rev;
    let ids = s.ids(&[0]);
    assert!(save_linked(
        &s.state,
        &mut s.c,
        &s.ws,
        "inbox",
        &expected,
        &ids,
        &p.value,
        p.linked.as_ref()
    )
    .is_err());
    let before = read_props(&s);
    for origin in ["ai", "manual"] {
        let mut sheet = before.clone();
        sheet["rows"][&s.docs[0].0]["cells"]["p"]["origin"] = json!(origin);
        s.c.execute(
            "UPDATE preferences SET value=? WHERE key='inkstone.attributes.v1:inbox'",
            [sheet.to_string()],
        )
        .unwrap();
        assert!(s.prepare(&[0]).preview.linked.is_none());
    }
    let mut edited = before.clone();
    edited["fields"][0]["hint"] = json!("改为税后金额");
    s.c.execute(
        "UPDATE preferences SET value=? WHERE key='inkstone.attributes.v1:inbox'",
        [edited.to_string()],
    )
    .unwrap();
    assert!(s.prepare(&[0]).preview.linked.is_none());
}

#[test]
fn linked_budget_concurrency_and_failure_are_atomic() {
    let mut s = link_fixture();
    let before = read_props(&s);
    let old = store::read(&s.c, "inbox").unwrap();
    s.write(0, &PLAN.replace("1200", "1500"));
    let p = s.prepare(&[0]).preview;
    assert!(p.linked.is_some());
    let mut newer = before.clone();
    newer["changes"] = json!(["another edit"]);
    s.c.execute(
        "UPDATE preferences SET value=? WHERE key='inkstone.attributes.v1:inbox'",
        [newer.to_string()],
    )
    .unwrap();
    assert!(commit_pair(&mut s, &p).is_err());
    assert_eq!(store::read(&s.c, "inbox").unwrap(), old);
    assert_eq!(read_props(&s), newer);
    let p = s.prepare(&[0]).preview;
    s.c.execute_batch("CREATE TEMP TRIGGER linked_abort BEFORE INSERT ON knowledge_fact_v1 BEGIN SELECT RAISE(ABORT,'simulated graph I/O failure'); END;").unwrap();
    assert!(commit_pair(&mut s, &p).is_err());
    assert_eq!(store::read(&s.c, "inbox").unwrap(), old);
    assert_eq!(read_props(&s), newer);
    s.c.execute_batch("DROP TRIGGER linked_abort").unwrap();
    s.write(0, &PLAN.replace("1200", "1600"));
    assert!(commit_pair(&mut s, &p).is_err());
    assert_eq!(read_props(&s), newer);
}

#[test]
fn linked_budget_mapping_requires_current_sheet_and_same_entity() {
    let mut s = link_fixture();
    let snap = s.load();
    let mut g = snap.graph;
    let sheet = read_props(&s);
    let rev = files::hash(sheet.to_string());
    let i = g
        .facts
        .iter()
        .position(|f| f.predicate == "budget")
        .unwrap();
    let mut fact = g.facts.remove(i);
    service::save(&mut s.c, &s.ws, "inbox", &snap.rev, &g).unwrap();
    fact.method = "sheet".into();
    let reused = vec![fact.id.clone()];
    g.facts.push(fact);
    let check = |g: &Graph, rev: &str| {
        linked::verify_mapping(&s.state, &s.c, "inbox", Some(rev), g, &reused)
    };
    check(&g, &rev).unwrap();
    assert!(check(&g, "unrelated").is_err());
    let mut changed = g.clone();
    changed.facts.last_mut().unwrap().subject = "another-project".into();
    assert!(check(&changed, &rev).is_err());
    let mut changed = g.clone();
    changed.schema.bindings.clear();
    assert!(check(&changed, &rev).is_err());
    g.schema
        .fields
        .iter_mut()
        .find(|f| f.id == "budget")
        .unwrap()
        .unit = "万元".into();
    assert!(check(&g, &rev).is_err());
}

#[test]
fn linked_budget_only_mapping_recovers_missing_identity_only_from_exact_old_source() {
    let mut s = link_fixture();
    let snap = s.load();
    let mut graph = snap.graph;
    graph.facts.retain(|f| f.predicate != "pid");
    graph
        .facts
        .iter_mut()
        .find(|f| f.predicate == "budget")
        .unwrap()
        .method = "sheet".into();
    service::save(&mut s.c, &s.ws, "inbox", &snap.rev, &graph).unwrap();
    let text = PLAN.replace("1200", "1500");
    s.write(0, &text);
    assert!(s.prepare(&[0]).preview.linked.is_some());
    s.write(0, &text.replace("P-007", "P-008"));
    assert!(s.prepare(&[0]).preview.linked.is_none());
}

#[test]
fn preview_can_be_cancelled_independently_and_only_sends_change_positions() {
    let mut s = Fixture::new();
    s.write(0, &PLAN.replace("1200", "1500"));
    let rev = s.load().rev;
    let ids = s.ids(&[0]);
    let before = s.c.total_changes();
    let one = PreviewRun::begin(Uuid::new_v4()).unwrap();
    let two = PreviewRun::begin(Uuid::new_v4()).unwrap();
    assert!(PreviewRun::begin(one.id).is_err());
    PreviewRun::stop(one.id).unwrap();
    assert!(prepare_checked(&s.state, &mut s.c, &s.ws, "inbox", &rev, &ids, Some(&one)).is_err());
    let p = prepare_checked(&s.state, &mut s.c, &s.ws, "inbox", &rev, &ids, Some(&two))
        .unwrap()
        .preview;
    let result = serde_json::to_value(p.summarize()).unwrap();
    assert!(result.get("value").is_none() && !result.to_string().contains("1500元"));
    assert_eq!(result["lines"][0][2], "budget");
    assert_eq!(s.c.total_changes(), before);
    let id = one.id;
    drop(one);
    assert!(PreviewRun::begin(id).is_ok());
}

use super::*;
use rusqlite::params;
use serde_json::json;
const RAW: &str = "# 活动：读书会\n年份：2026";
const P: &str = "inbox";
const ALL: Selection = Selection {
    properties: true,
    graph: true,
    wiki: true,
    decisions: true,
};
struct Fixture {
    _temp: tempfile::TempDir,
    state: AppState,
    doc: library::Document,
}
impl Fixture {
    fn new(name: &str) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let state =
            crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
                .unwrap();
        let doc = library::create_document(data, P, name, RAW).unwrap();
        let ws = crate::documents::library_workspace(data, P).unwrap();
        let mut index = db::open(&ws.db).unwrap();
        db::index_text(
            &mut index,
            &doc.path,
            &files::hash(RAW),
            &db::local_chunks(RAW, &doc.path, 1024),
        )
        .unwrap();
        *state.workspace.lock().unwrap() = Some(ws);
        Self {
            _temp: dir,
            state,
            doc,
        }
    }
    fn seed(&self) {
        let c = connect(&self.state.data_dir, ALL, true).unwrap();
        let hash = files::hash(RAW);
        let d = &self.doc;
        let sheet = json!({"fields":[{"id":"f","name":"年份","kind":"text","hint":"","options":""}],"rows":{d.id.clone():{"cells":{"f":{"hash":hash,"origin":"local","locked":true,"hits":[{"value":"2026","field":"f","line":2}],"accepted":"2026"}},"schema":"[]","hash":hash,"partial":false}},"view":{"query":"secret-needle"}});
        c.execute(
            "INSERT INTO preferences VALUES('inkstone.attributes.v1:inbox',?)",
            [sheet.to_string()],
        )
        .unwrap();
        let g:crate::graph::Graph=serde_json::from_value(json!({"schema":crate::graph::default_schema(),"entities":[{"id":"s","name":"读书会","kind":"活动"}],"facts":[{"id":"x","subject":"s","predicate":"year","value":"2026","doc":d.id,"hash":hash,"line":2,"quote":"年份：2026","status":"accepted","method":"local"}],"sources":[{"doc":d.id,"hash":hash}]})).unwrap();
        let docs = scan(
            &c,
            &crate::workspace(&self.state).unwrap(),
            P,
            &BTreeSet::from([d.id.clone()]),
            None,
        )
        .unwrap();
        let mut stats = Stats::default();
        graph::merge(
            &c,
            &crate::workspace(&self.state).unwrap(),
            P,
            g.clone(),
            &docs,
            true,
            &mut stats,
        )
        .unwrap();
        assert_eq!(stats.ready, 1);
        c.execute("UPDATE knowledge_space_v1 SET enabled=1", [])
            .unwrap();
        let input = json!({"documentId":d.id,"hash":hash,"title":d.title,"path":d.path});
        let mut original = input.clone();
        original["quote"] = json!("年份：2026");
        original["startLine"] = json!(2);
        original["endLine"] = json!(2);
        let topic = json!({"title":"读书计划","summary":"","aliases":[],"related":[],"inputs":[input],"sections":[{"heading":"年份","refs":[original]}]});
        c.execute("INSERT INTO portable_wiki.policies VALUES(?,?)",params![P,json!({"topic":"读书计划","enabled":true,"revision":1,"documentIds":[d.id],"maintenanceIds":[d.id],"automatic":true,"providerFingerprint":"secret-needle"}).to_string()]).unwrap();
        c.execute(
            "INSERT INTO portable_wiki.pages VALUES(?,'page','读书计划',1)",
            [P],
        )
        .unwrap();
        c.execute(
            "INSERT INTO portable_wiki.revisions VALUES(?,'page',1,?)",
            params![P, topic.to_string()],
        )
        .unwrap();
        let id = uuid::Uuid::new_v4().to_string();
        for revision in 1..=2 {
            let row = json!({"draft":{"id":id,"revision":revision,"question":"何时？","decision":"2026","counter":"","reason":"计划","pending":"","tracking":true,"expires":0,"comparison":false,"anchors":[{"documentId":d.id,"startLine":2,"endLine":2,"hash":hash,"role":"support"}]},"at":100,"quotes":["年份：2026"],"snapshot":""});
            c.execute(
                "INSERT INTO portable_decisions.decision_versions VALUES(?,?,?,?)",
                params![P, id, revision, row.to_string()],
            )
            .unwrap();
        }
    }
}
fn archive() -> Vec<u8> {
    let f = Fixture::new("原版.md");
    f.seed();
    let (bytes, report) = collect(&f.state, P, ALL).unwrap();
    assert_eq!(report.ready(), 4, "{report:?}");
    assert!(!String::from_utf8_lossy(&bytes).contains("secret-needle"));
    bytes
}
#[test]
fn portable_round_trip_rehearsal_is_read_only_and_replay_is_safe() {
    let bytes = archive();
    let f = Fixture::new("改名.md");
    let s = &f.state;
    let (report, token) = restore(s, P, ALL, &bytes, None).unwrap();
    assert_eq!(report.ready(), 4, "{report:?}");
    assert!(!s.data_dir.join("wiki.sqlite3").exists());
    assert!(!s.data_dir.join("assistant.sqlite3").exists());
    assert_eq!(collect(s, P, ALL).unwrap().1.ready(), 0);
    restore(s, P, ALL, &bytes, Some(&token)).unwrap();
    let again = restore(s, P, ALL, &bytes, None).unwrap().0;
    assert_eq!(again.ready(), 0);
    assert_eq!(
        (
            again.properties.same,
            again.wiki.same,
            again.decisions.same,
            again.graph.same
        ),
        (1, 1, 1, 1)
    );
    let c = connect(&s.data_dir, ALL, false).unwrap();
    let policy: String = c
        .query_row("SELECT payload FROM portable_wiki.policies", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert!(policy.contains("\"maintenanceIds\":[]"));
    assert!(policy.contains("\"automatic\":false"));
    let id: String = c
        .query_row("SELECT document FROM knowledge_source_v1", [], |r| r.get(0))
        .unwrap();
    assert_eq!(id, f.doc.id);
    assert!(!c
        .query_row("SELECT enabled FROM knowledge_space_v1", [], |r| r
            .get::<_, bool>(0))
        .unwrap());
    let assistant = crate::assistant::open(&s.data_dir).unwrap();
    crate::decisions::validate_snapshot(&assistant).unwrap();
    assert_eq!(
        assistant
            .query_row(
                "SELECT count(*) FROM decision_versions WHERE entry NOT LIKE '%\"tracking\":true%'",
                [],
                |r| r.get::<_, usize>(0)
            )
            .unwrap(),
        2
    );
    crate::wiki::validate_snapshot(&s.data_dir.join("wiki.sqlite3")).unwrap();
}
#[test]
fn portable_changed_source_after_preview_and_tamper_are_blocked() {
    let mut bytes = archive();
    let f = Fixture::new("本地.md");
    let s = &f.state;
    let token = restore(s, P, ALL, &bytes, None).unwrap().1;
    fs::write(
        crate::workspace(s).unwrap().root.join(&f.doc.path),
        "修改过的原文",
    )
    .unwrap();
    assert!(restore(s, P, ALL, &bytes, Some(&token)).is_err());
    let report = restore(s, P, ALL, &bytes, None).unwrap().0;
    assert_eq!((report.ready(), report.matched, report.sources), (0, 0, 1));
    bytes[30] ^= 1;
    assert!(restore(s, P, ALL, &bytes, None).is_err());
}
#[test]
fn portable_conflict_keeps_local_edits_and_rolls_back_all_writes() {
    let bytes = archive();
    let f = Fixture::new("新库.md");
    let s = &f.state;
    let c = connect(&s.data_dir, ALL, true).unwrap();
    c.execute_batch("CREATE TRIGGER portable_decisions.deny_insert BEFORE INSERT ON decision_versions BEGIN SELECT RAISE(ABORT,'stop'); END;").unwrap();
    let token = restore(s, P, ALL, &bytes, None).unwrap().1;
    assert!(restore(s, P, ALL, &bytes, Some(&token)).is_err());
    assert_eq!(collect(s, P, ALL).unwrap().1.ready(), 0);
    c.execute_batch("DROP TRIGGER portable_decisions.deny_insert")
        .unwrap();
    let select = Selection {
        properties: true,
        ..Default::default()
    };
    let token = restore(s, P, select, &bytes, None).unwrap().1;
    restore(s, P, select, &bytes, Some(&token)).unwrap();
    let before = attributes::read_sheet(&c, P)
        .unwrap()
        .replace("2026", "保留手改");
    c.execute(
        "UPDATE preferences SET value=? WHERE key='inkstone.attributes.v1:inbox'",
        [&before],
    )
    .unwrap();
    let report = restore(s, P, ALL, &bytes, None).unwrap().0;
    assert_eq!((report.properties.conflicts, report.ready()), (1, 3));
    assert_eq!(attributes::read_sheet(&c, P).unwrap(), before);
}

#[test]
fn portable_withdrawn_source_never_exports_graph_or_dependent_titles() {
    let f = Fixture::new("原文.md");
    f.seed();
    let s = &f.state;
    fs::remove_file(crate::workspace(s).unwrap().root.join(&f.doc.path)).unwrap();
    let (bytes, report) = collect(s, P, ALL).unwrap();
    let package = Package::decode(&bytes).unwrap();
    assert!(
        package.graph.is_none()
            && package.properties.is_none()
            && package.wiki.is_empty()
            && package.decisions.is_empty()
    );
    assert_eq!(report.ready(), 0);
    assert_eq!(report.graph.missing, 1);
    let text = String::from_utf8(bytes).unwrap();
    for old in ["读书会", "年份", "2026", "原文.md", "读书计划", "何时？"] {
        assert!(!text.contains(old))
    }
}
#[test]
fn portable_duplicate_hash_is_ambiguous_across_libraries() {
    let f = Fixture::new("A.md");
    library::create_document(&f.state.data_dir, P, "B.md", RAW).unwrap();
    let report = restore(&f.state, P, ALL, &archive(), None).unwrap().0;
    assert_eq!(report.ready(), 0);
    assert_eq!(report.matched, 0);
}

#[test]
fn portable_writer_guard_blocks_both_publication_paths_and_rechecks_staged_file() {
    let f = Fixture::new("check.md");
    f.seed();
    let state = &f.state;
    let target = state.data_dir.join("safe.inkknowledge");
    let req = |action: &str, token: &str| Request {
        project: P.into(),
        action: action.into(),
        selection: ALL,
        token: token.into(),
    };
    let inspect = run(state, req("inspect", ""), None).unwrap();
    let token = inspect["token"].as_str().unwrap();
    let writing = crate::maintenance::mutation(&state.data_dir).unwrap();
    for action in ["export", "apply"] {
        assert!(run(state, req(action, token), Some(target.clone()))
            .unwrap_err()
            .starts_with("BUSY:"));
    }
    assert!(!target.exists());
    drop(writing);
    run(state, req("export", token), Some(target.clone())).unwrap();
    let bytes = read(&target).unwrap();
    let (before, report) = collect(state, P, ALL).unwrap();
    assert_eq!(bytes, before);
    fs::write(&target, "previous export").unwrap();
    fs::write(
        crate::workspace(state).unwrap().root.join(&f.doc.path),
        "external edit",
    )
    .unwrap();
    assert_eq!(
        save(state, P, &target, &before, &report).unwrap_err(),
        CHANGED
    );
    assert_eq!(read(&target).unwrap(), b"previous export");
}

#[test]
fn portable_late_source_change_rolls_back_the_merge_before_commit() {
    let bytes = archive();
    let f = Fixture::new("before.md");
    let s = &f.state;
    let select = Selection {
        properties: true,
        ..Default::default()
    };
    let c = connect(&s.data_dir, select, true).unwrap();
    // Change visibility precisely after the first scan and after the first
    // category writes. The final source check must roll back both changes.
    c.execute_batch(
        "CREATE TRIGGER hide_during_merge AFTER INSERT ON preferences
      WHEN NEW.key='inkstone.attributes.v1:inbox' BEGIN
         UPDATE documents SET status='trashed' WHERE project='inbox';
      END;",
    )
    .unwrap();
    let token = restore(s, P, select, &bytes, None).unwrap().1;
    assert_eq!(
        restore(s, P, select, &bytes, Some(&token)).unwrap_err(),
        CHANGED
    );
    assert_eq!(
        library::get(&s.data_dir, &f.doc.id).unwrap().status,
        "ready"
    );
    assert_eq!(collect(s, P, select).unwrap().1.ready(), 0);
}

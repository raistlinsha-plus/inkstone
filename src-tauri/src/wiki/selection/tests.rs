use super::*;
use crate::assistant_sources::TopicScope;

const OLD: &str = "周三提交清单。\n时限为 48 小时。\n周末可豁免。";
const NEW: &str = "周三提交清单。\n时限为 72 小时。\n\n附上登记号。";

struct Fixture {
    data: tempfile::TempDir,
    space: String,
    ws: Workspace,
    doc: library::Document,
}

fn source(doc: &library::Document, text: &str, line: usize) -> Original {
    Original {
        document_id: doc.id.clone(),
        title: doc.title.clone(),
        path: doc.path.clone(),
        hash: files::hash(text),
        start_line: line,
        end_line: line,
        start_char: None,
        quote: text.lines().nth(line - 1).unwrap().into(),
    }
}

fn content(doc: &library::Document, text: &str, lines: &[usize]) -> Content {
    let refs: Vec<_> = lines.iter().map(|line| source(doc, text, *line)).collect();
    Content {
        title: "交接手册".into(),
        summary: "周三提交清单。".into(),
        aliases: vec![],
        related: vec![],
        inputs: vec![InputVersion::from(&refs[0])],
        sections: vec![Section {
            heading: "规定".into(),
            refs,
        }],
    }
}

fn change(id: &str, base: i64, content: Content) -> store::Change {
    store::Change {
        id: id.into(),
        page_id: "topic-review".into(),
        base,
        result: 0,
        policy_revision: 1,
        status: "pending".into(),
        reason: "test".into(),
        created: store::now(),
        content,
    }
}

impl Fixture {
    fn new() -> Self {
        let data = tempfile::tempdir().unwrap();
        let space = library::create_project(data.path(), "合成空间").unwrap().id;
        let ws = Workspace {
            root: library::project_root(data.path(), &space).unwrap(),
            db: data.path().join("index.sqlite"),
        };
        let doc = library::create_document(data.path(), &space, "手册.md", OLD).unwrap();
        let db = store::write(data.path()).unwrap();
        let policy = Policy {
            document_ids: vec![doc.id.clone()],
            revision: 1,
            enabled: true,
            topic: "手册".into(),
            ..Default::default()
        };
        store::save_policy(&db, &space, &policy).unwrap();
        let first = change("old", 0, content(&doc, OLD, &[1, 2, 3]));
        store::save_change(&db, &space, &first).unwrap();
        publish_checked(&db, data.path(), &ws, &space, &policy, &first).unwrap();
        std::fs::write(ws.root.join(&doc.path), NEW).unwrap();
        let next = change("pending", 1, content(&doc, NEW, &[1, 2, 4]));
        store::save_change(&db, &space, &next).unwrap();
        Self {
            data,
            space,
            ws,
            doc,
        }
    }
    fn pending(&self) -> store::Change {
        store::changes(&store::read(self.data.path()).unwrap(), &self.space)
            .unwrap()
            .into_iter()
            .find(|c| c.status == "pending")
            .unwrap()
    }
    fn page(&self, proposal: Option<&str>) -> Page {
        read_page(
            self.data.path(),
            &self.ws,
            &self.space,
            "topic-review".into(),
            proposal,
        )
        .unwrap()
    }
    fn apply(&self, id: &str, keys: &[String]) -> Result<(), String> {
        let mut db = store::write(self.data.path())?;
        let tx = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(error)?;
        apply(&tx, self.data.path(), &self.ws, &self.space, id, keys)?;
        tx.commit().map_err(error)
    }
}

#[test]
fn selected_change_publishes_atomically_remaining_addition_and_deletion_survive_reopen() {
    let f = Fixture::new();
    let rows = f.page(Some("pending")).conclusion_changes;
    assert_eq!(rows.len(), 3);
    let selected = rows
        .iter()
        .find(|r| r.before.is_some() && r.after.is_some())
        .unwrap();
    assert!(selected.after.as_ref().unwrap().quote.contains("72"));
    f.apply("pending", std::slice::from_ref(&selected.key))
        .unwrap();
    assert!(f
        .apply("pending", std::slice::from_ref(&selected.key))
        .is_err());
    let page = f.page(None);
    assert_eq!(page.summary.revision, 2);
    assert_eq!(page.summary.summary, "周三提交清单。");
    assert!(
        page.body.contains("72 小时")
            && !page.body.contains("豁免")
            && !page.body.contains("登记号")
    );
    let evidence = topics::topic_evidence(
        f.data.path(),
        &f.space,
        &TopicScope {
            page_id: "topic-review".into(),
            revision: 2,
        },
    )
    .unwrap()
    .1;
    assert_eq!(evidence.len(), 2);
    let remaining = f.pending();
    let rows = f.page(Some(&remaining.id)).conclusion_changes;
    assert_eq!(rows.len(), 2);
    assert!(rows.iter().any(|r| r.before.is_some() && r.after.is_none()));
    assert!(rows.iter().any(|r| r.before.is_none() && r.after.is_some()));
    f.apply(
        &remaining.id,
        &rows.into_iter().map(|r| r.key).collect::<Vec<_>>(),
    )
    .unwrap();
    assert_eq!(f.page(None).summary.revision, 3);
    assert!(f.page(None).body.contains("登记号"));
    let db = store::read(f.data.path()).unwrap();
    assert_eq!(store::pending_count(&db, &f.space).unwrap(), 0);
}

#[test]
fn changed_source_or_revoked_grant_cannot_apply_previously_displayed_selection() {
    let f = Fixture::new();
    let rows = f.page(Some("pending")).conclusion_changes;
    let selected = rows
        .iter()
        .find(|r| r.after.as_ref().is_some_and(|s| s.quote.contains("72")))
        .unwrap();
    std::fs::write(f.ws.root.join(&f.doc.path), NEW.replace("72", "96")).unwrap();
    assert!(f
        .apply("pending", std::slice::from_ref(&selected.key))
        .is_err());
    assert_eq!(f.page(None).summary.revision, 1);
    let fresh = f.page(Some("pending")).conclusion_changes;
    assert!(fresh.iter().any(|r| !r.available && r.after.is_none()));
    store::purge_document(f.data.path(), &f.space, &f.doc.id).unwrap();
    assert!(f
        .apply("pending", std::slice::from_ref(&selected.key))
        .is_err());
    assert!(read_page(
        f.data.path(),
        &f.ws,
        &f.space,
        "topic-review".into(),
        Some("pending")
    )
    .is_err());
    assert!(topics::topic_evidence(
        f.data.path(),
        &f.space,
        &TopicScope {
            page_id: "topic-review".into(),
            revision: 1
        }
    )
    .is_err());
}

#[test]
fn identical_document_titles_never_pair_excerpts_from_distinct_documents() {
    let f = Fixture::new();
    let old = content(&f.doc, OLD, &[2]);
    let mut other = content(&f.doc, NEW, &[2]);
    other.sections[0].refs[0].document_id = "different-document".into();
    let rows = differences(&old, &other);
    assert_eq!(rows.len(), 2);
    assert!(rows[0].1.is_none() && rows[1].0.is_none());
}

#[test]
fn editing_one_statement_keeps_an_unrelated_selected_line_publishable() {
    let f = Fixture::new();
    let rows = f.page(Some("pending")).conclusion_changes;
    let insert = rows.iter().find(|r| r.before.is_none()).unwrap();
    std::fs::write(f.ws.root.join(&f.doc.path), NEW.replace("72", "96")).unwrap();
    f.apply("pending", std::slice::from_ref(&insert.key))
        .unwrap();
    let page = f.page(None);
    assert!(page.body.contains("登记号") && page.body.contains("周三提交清单"));
    assert!(!page.body.contains("72 小时") && !page.body.contains("48 小时"));
}

#[test]
fn independently_listed_rules_can_be_reviewed_even_when_compiled_as_one_excerpt() {
    let f = Fixture::new();
    let a = "- 提交表格。\n- 时限 48 小时。\n- 周末豁免。";
    let b = "- 提交表格。\n- 时限 72 小时。";
    let grouped = |s: &str| {
        let mut c = content(&f.doc, s, &[1]);
        c.sections[0].refs[0].end_line = s.lines().count();
        c.sections[0].refs[0].quote = s.into();
        review_units(&c)
    };
    let before = grouped(a);
    let after = grouped(b);
    let rows = differences(&before, &after);
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].1.unwrap().quote, "- 时限 72 小时。");
    assert_eq!(rows[0].1.unwrap().start_line, 2);
    assert!(rows[1].1.is_none());
}

#[test]
fn desktop_review_from_a_document_commits_only_checked_items_and_validates_backup() {
    use tauri::Manager;
    let f = Fixture::new();
    let state = crate::evaluation_v086::isolated_state(
        f.data.path(),
        Default::default(),
        Default::default(),
    )
    .unwrap();
    *state.workspace.lock().unwrap() = Some(f.ws.clone());
    let app = tauri::test::mock_builder()
        .manage(state)
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    assert!(
        wiki_document_reviews(app.state(), "another-space".into(), f.doc.id.clone())
            .unwrap()
            .is_empty()
    );
    let entries = wiki_document_reviews(app.state(), f.space.clone(), f.doc.id.clone()).unwrap();
    assert_eq!(entries.len(), 1);
    assert_eq!(entries[0].pending, 3);
    let view = wiki_read(
        app.state(),
        entries[0].page_id.clone(),
        entries[0].change_id.clone(),
    )
    .unwrap();
    let item = view
        .conclusion_changes
        .iter()
        .find(|i| i.after.is_some() && i.before.is_some())
        .unwrap();
    let request = serde_json::from_value(
        serde_json::json!({"action":"publish-selected","id":"pending","keys":[item.key]}),
    )
    .unwrap();
    let result = wiki_review(app.state(), request).unwrap();
    assert_eq!(result.pages[0].revision, 2);
    assert_eq!(
        result
            .changes
            .iter()
            .filter(|c| c.status == "pending")
            .count(),
        1
    );
    assert_eq!(
        wiki_document_reviews(app.state(), f.space.clone(), f.doc.id.clone()).unwrap()[0].pending,
        2
    );
    let scope = TopicScope {
        page_id: view.summary.id,
        revision: 2,
    };
    let (_, refs) = topics::topic_evidence(f.data.path(), &f.space, &scope).unwrap();
    assert!(
        refs.iter().any(|r| r.quote.contains("72 小时"))
            && refs.iter().all(|r| !r.quote.contains("豁免"))
    );
    let conn = store::read(f.data.path()).unwrap();
    let db_file: String = conn
        .query_row(
            "SELECT file FROM pragma_database_list WHERE name='main'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    store::validate_snapshot(Path::new(&db_file)).unwrap();
}

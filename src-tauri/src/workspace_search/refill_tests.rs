use super::*;
#[test]
fn quick_and_full_search_refill_the_sixty_first_live_row() {
    let data = tempfile::tempdir().unwrap();
    let root = tempfile::tempdir().unwrap();
    let ws = Workspace {
        root: root.path().canonicalize().unwrap(),
        db: data.path().join("space.sqlite"),
    };
    let mut conn = db::open(&ws.db).unwrap();
    let query = "marigold";
    for i in 0..61 {
        let path = format!("note{:03}.md", i);
        let original = if i == 60 {
            "marigold is a flower near the garden"
        } else {
            "marigold marigold marigold"
        };
        std::fs::write(root.path().join(&path), original).unwrap();
        let chunks = db::local_chunks(original, &path, 1000);
        db::index_text(&mut conn, &path, &crate::files::hash(original), &chunks).unwrap();
    }
    let before = passages(data.path(), &ws, query).unwrap();
    assert!(!before.is_empty());
    assert!(!before.iter().any(|x| x.path == "note060.md"));
    for i in 0..60 {
        std::fs::write(
            root.path().join(format!("note{:03}.md", i)),
            "changed externally",
        )
        .unwrap();
    }
    let ranked = db::lexical_scored(&conn, query, None).unwrap();
    let direct = db::lexical_scored(&conn, query, Some("note060.md")).unwrap();
    let valid = db::merge_candidates(&conn, &ws, &direct, &[]).unwrap();
    assert_eq!(valid.len(), 1);
    let after = passages(data.path(), &ws, query).unwrap();
    assert_eq!(ranked.len(), 60);
    assert!(after.iter().all(|x| x.path == "note060.md"));
    assert_eq!(after.len(), 1);

    assert_eq!(after[0].bm25_rank, Some(1));
    let cancel = AtomicBool::new(false);
    let full = db::candidates::Query {
        text: query,
        scope: None,
        recall: 1,
        vector: None,
        catalogue: None,
        cancel: &cancel,
    };
    let batch = full.collect(&ws).unwrap();
    assert_eq!(batch.results[0].id, after[0].id);
    assert!(!batch.limited);
    let hidden = db::candidates::Query {
        scope: Some("note000.md"),
        ..full
    };
    assert!(hidden.collect(&ws).unwrap().results.is_empty());
    cancel.store(true, Ordering::Release);
    assert!(matches!(full.collect(&ws),Err(e) if e.contains("取消")));
}

#[test]
fn quick_search_tokens_are_request_scoped_and_reuse_safe() {
    let old = QuickGuard::start(Some("quick-reuse".into())).unwrap();
    let concurrent = QuickGuard::start(Some("quick-keep".into())).unwrap();
    let replacement = QuickGuard::start(Some("quick-reuse".into())).unwrap();
    assert!(old.token.load(Ordering::Acquire));
    drop(old);
    assert!(cancel_quick("quick-reuse"));
    assert!(replacement.token.load(Ordering::Acquire));
    assert!(!concurrent.token.load(Ordering::Acquire));
    drop(replacement);
    assert!(!cancel_quick("quick-reuse"));
}

#[test]
fn budget_reply_is_opt_in_and_warns_only_when_incomplete() {
    let reply =
        |limited, flag| serde_json::to_value(PassageReply::new(vec![], limited, flag)).unwrap();
    assert_eq!(reply(true, None), serde_json::json!([]));
    assert_eq!(
        reply(false, Some(true)),
        serde_json::json!({"results":[],"warning":null})
    );
    assert_eq!(
        reply(true, Some(true))["warning"],
        db::candidates::LIMIT_WARNING
    );
}

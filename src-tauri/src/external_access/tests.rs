use super::*;

#[test]
fn missing_grant_cannot_create_or_open_a_library() {
    let data = tempfile::tempdir().unwrap();
    let result = search(
        data.path(),
        "inbox",
        &uuid::Uuid::new_v4().to_string(),
        "示例",
    );
    assert!(matches!(result, Err(AccessError::Denied)));
    assert_eq!(data.path().read_dir().unwrap().count(), 0);
}

fn fixture(data: &Path, space: &str, text: &str) -> (library::Document, Workspace) {
    let doc = library::create_document(data, space, "活动.md", text).unwrap();
    let root = library::project_root(data, space).unwrap();
    let workspace = Workspace {
        db: crate::workspace_index_path(data, &root),
        root,
    };
    std::fs::create_dir_all(workspace.db.parent().unwrap()).unwrap();
    index(&workspace, &doc, text);
    (doc, workspace)
}

fn index(workspace: &Workspace, doc: &library::Document, text: &str) {
    let mut index = db::open(&workspace.db).unwrap();
    db::refresh_lexical(
        &mut index,
        &doc.path,
        &files::hash(text),
        &db::local_chunks(text, &doc.path, 900),
        &doc.title,
    )
    .unwrap();
}

#[test]
fn same_title_scope_version_reindex_trash_and_revocation() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let other = library::create_project(data, "其他空间").unwrap();
    let (doc, ws) = fixture(data, "inbox", "阅读活动原计划四场。\n周三举办。");
    fixture(data, &other.id, "其他活动内容不可见。");
    let token = grants::create(data, "inbox", "示例工具").unwrap();
    let other_token = grants::create(data, &other.id, "另一工具").unwrap();
    assert!(matches!(
        search(data, &other.id, &token, "活动"),
        Err(AccessError::Denied)
    ));
    library::rename_project(data, "inbox", "新空间名称").unwrap();
    let result = search(data, "inbox", &token, "阅读活动").unwrap();
    assert_eq!(result.results.len(), 1);
    let hit = &result.results[0];
    assert_eq!(hit.excerpt.document_id, doc.id);
    assert!(hit.excerpt.text.contains("原计划四场"));
    let conn = db::open(&ws.db).unwrap();
    let lexical = db::lexical_scored(&conn, "阅读活动", None).unwrap();
    let expected = db::merge_candidates(&conn, &ws, &lexical, &[]).unwrap();
    assert_eq!(
        (
            expected[0].hash.as_str(),
            expected[0].start_line,
            expected[0].end_line
        ),
        (
            hit.excerpt.version.as_str(),
            hit.excerpt.start_line,
            hit.excerpt.end_line
        )
    );
    assert!(matches!(
        read(data, &other.id, &other_token, &hit.reference),
        Err(AccessError::ReferenceUnavailable)
    ));
    let write = library::conn(data).unwrap();
    write.execute_batch("BEGIN IMMEDIATE").unwrap();
    let excerpt = read(data, "inbox", &token, &hit.reference).unwrap();
    assert_eq!(excerpt.text, hit.excerpt.text);
    assert_eq!(
        search(data, "inbox", &token, "阅读活动")
            .unwrap()
            .results
            .len(),
        1
    );
    write.execute_batch("ROLLBACK").unwrap();
    let previous = std::fs::read_to_string(ws.root.join(&doc.path)).unwrap();
    files::write_atomic(&ws.root.join(&doc.path), "阅读活动改为五场。".as_bytes()).unwrap();
    assert!(matches!(
        read(data, "inbox", &token, &hit.reference),
        Err(AccessError::StaleReference)
    ));
    assert!(search(data, "inbox", &token, "阅读活动")
        .unwrap()
        .results
        .is_empty());
    files::write_atomic(&ws.root.join(&doc.path), previous.as_bytes()).unwrap();
    db::delete_document(&conn, &doc.path).unwrap();
    index(&ws, &doc, &previous);
    assert_eq!(
        read(data, "inbox", &token, &hit.reference).unwrap().text,
        previous
    );
    write
        .execute(
            "UPDATE documents SET status='trashed' WHERE id=?",
            [&doc.id],
        )
        .unwrap();
    assert!(matches!(
        read(data, "inbox", &token, &hit.reference),
        Err(AccessError::ReferenceUnavailable)
    ));
    assert!(search(data, "inbox", &token, "阅读活动")
        .unwrap()
        .results
        .is_empty());
    let grant = grants::list(data)
        .unwrap()
        .into_iter()
        .find(|g| g.space == "inbox")
        .unwrap();
    grants::revoke(data, &grant.id).unwrap();
    assert!(matches!(
        read(data, "inbox", &token, &hit.reference),
        Err(AccessError::Denied)
    ));
    assert!(matches!(
        search(data, "inbox", &token, "阅读活动"),
        Err(AccessError::Denied)
    ));
}

#[test]
fn legacy_and_missing_indexes_remain_untouched_and_output_is_bounded() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let (doc, ws) = fixture(data, "inbox", &"知识笔记".repeat(1000));
    let token = grants::create(data, "inbox", "示例工具").unwrap();
    let conn = db::open(&ws.db).unwrap();
    let changes = || {
        conn.pragma_query_value(None, "data_version", |r| r.get::<_, i64>(0))
            .unwrap()
    };
    let before = changes();
    let result = search(data, "inbox", &token, "知识笔记").unwrap();
    assert!(!result.results.is_empty());
    assert!(result
        .results
        .iter()
        .all(|h| h.excerpt.text.chars().count() <= MAX_CHARS));
    assert_eq!(changes(), before);
    let reference = format!(
        "v1:inbox:{}:{}:1:10000000",
        doc.id, result.results[0].excerpt.version
    );
    assert!(matches!(
        read(data, "inbox", &token, &reference),
        Err(AccessError::BadRequest)
    ));
    conn.pragma_update(None, "user_version", 2).unwrap();
    assert!(matches!(
        search(data, "inbox", &token, "知识笔记"),
        Err(AccessError::UpgradeRequired)
    ));
    assert_eq!(
        conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        2
    );
    drop(conn);
    std::fs::remove_file(&ws.db).unwrap();
    assert!(matches!(
        search(data, "inbox", &token, "知识笔记"),
        Err(AccessError::IndexNotReady)
    ));
    assert!(!ws.db.exists());
}

#[test]
fn scoped_work_cannot_promote_read_only_or_cross_clients() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    fixture(data, "inbox", "阅读活动。");
    let old = grants::create(data, "inbox", "只读").unwrap();
    let a = grants::create_scoped(data, "inbox", "工具A", true).unwrap();
    let b = grants::create_scoped(data, "inbox", "工具B", true).unwrap();
    let req = |token: &str, op: &str, value: &str| request(data, "inbox", token, op, value);
    assert_eq!(req(&old, "status", "").unwrap()["work"], false);
    assert!(matches!(
        req(&old, "work_create", "活动"),
        Err(AccessError::Denied)
    ));
    let new = req(&a, "work_create", "活动").unwrap();
    assert_eq!(new["status"], "paused");
    let id = new["id"].as_str().unwrap();
    assert_eq!(req(&a, "work_list", "").unwrap()[0]["id"], id);
    assert_eq!(req(&b, "work_list", "").unwrap(), serde_json::json!([]));
    for op in ["work_get", "work_stop"] {
        assert!(matches!(req(&b, op, id), Err(AccessError::Denied)));
    }
    assert!(req(&a, "work_apply", id).is_err());
    assert_eq!(req(&a, "work_stop", id).unwrap()["status"], "stopped");
    grants::revoke(data, &grants::identity(data, &a, "inbox").unwrap().id).unwrap();
    assert!(matches!(req(&a, "work_get", id), Err(AccessError::Denied)));
}

#[test]
fn narrowed_grants_are_enforced_on_search_read_and_existing_work() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path();
    let (first, ws) = fixture(data, "inbox", "秋日读书计划");
    let later = library::create_document(data, "inbox", "第二篇.md", "秋日读书计划 数字").unwrap();
    index(&ws, &later, "秋日读书计划 数字");
    let token = grants::create_limited(
        data,
        "inbox",
        "限时",
        true,
        grants::Scope {
            documents: Some(vec![first.id]),
            expires: Some(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|v| v.as_millis() as i64)
                    .unwrap_or(i64::MAX)
                    + 60000,
            ),
        },
    )
    .unwrap();
    let results = search(data, "inbox", &token, "秋日读书计划").unwrap();
    assert_eq!(results.results.len(), 1);
    let stolen = Reference {
        doc: &later.id,
        hash: &files::hash("秋日读书计划 数字"),
        start: 1,
        end: 1,
    }
    .encode("inbox");
    assert!(read(data, "inbox", &token, &stolen).is_err());
    let owner = grants::identity(data, &token, "inbox").unwrap().id;
    let c = Connection::open(data.join("external-connections.sqlite3")).unwrap();
    c.execute(
        "UPDATE connection_policy SET policy=json_set(policy,'$.expires',1) WHERE id=?",
        [&owner],
    )
    .unwrap();
    assert!(grants::active(data, &owner).is_err());
    assert!(search(data, "inbox", &token, "秋日").is_err());
    assert!(request(data, "inbox", &token, "work_templates", "").is_err());
}

#[test]
fn sag2_restricted_tokens_never_expand_beyond_their_documents() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path();
    let (first, ws) = fixture(data, "inbox", "本次发布暂停。详见 INC-047。");
    let second =
        library::create_document(data, "inbox", "测试.md", "INC047 缺图，见 B318。").unwrap();
    index(&ws, &second, "INC047 缺图，见 B318。");
    let third = library::create_document(data, "inbox", "第三篇.md", "B318 非授权文本。").unwrap();
    index(&ws, &third, "B318 非授权文本。");
    let token = grants::create_limited(
        data,
        "inbox",
        "查找",
        false,
        grants::Scope {
            documents: Some(vec![first.id, second.id]),
            expires: None,
        },
    )
    .unwrap();
    let results = deep_search(data, "inbox", &token, "发布").unwrap();
    assert_eq!(results.mode, "bridges");
    assert_eq!(results.results.len(), 2);
    assert_eq!(results.results[1].via.as_deref(), Some("1:INC-047"));
    assert!(!results.results[1].evidence);
    assert!(!serde_json::to_string(&results)
        .unwrap()
        .contains("非授权文本"));
    let excerpt = read(data, "inbox", &token, &results.results[1].reference).unwrap();
    assert!(excerpt.text.contains("缺图"));
    grants::revoke(data, &grants::identity(data, &token, "inbox").unwrap().id).unwrap();
    assert!(matches!(
        deep_search(data, "inbox", &token, "发布"),
        Err(AccessError::Denied)
    ));
}

#[test]
fn cancelled_timed_out_and_unindexed_searches_have_distinct_wire_errors() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path();
    let (_, ws) = fixture(data, "inbox", "秋日读书计划");
    let token = grants::create(data, "inbox", "取消查询").unwrap();
    let cancel = AtomicBool::new(true);
    for deep in [false, true] {
        assert!(matches!(
            search_cancellable(data, "inbox", &token, "计划", deep, &cancel),
            Err(AccessError::Cancelled)
        ));
        assert!(
            search_cancellable(data, "inbox", &token, "计划", deep, &AtomicBool::new(false))
                .is_ok()
        );
    }
    cancel.store(false, Ordering::SeqCst);
    let expired = Request {
        cancel: &cancel,
        deadline: Instant::now(),
    };
    assert_eq!(expired.check(), Err(AccessError::TimedOut));
    std::fs::remove_file(ws.db).unwrap();
    assert!(matches!(
        deep_search(data, "inbox", &token, "计划"),
        Err(AccessError::IndexNotReady)
    ));
    for (code, label) in [
        (AccessError::Cancelled, "cancelled"),
        (AccessError::TimedOut, "timed_out"),
        (AccessError::Denied, "denied"),
        (AccessError::SearchFailed, "search_failed"),
    ] {
        assert_eq!(serde_json::to_value(code).unwrap(), label);
    }
}

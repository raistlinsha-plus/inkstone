use super::*;
const PLAN: &str =
    "# 项目：北岸阅读计划\n负责人：许青（P-07）\n预算：1200元\n支持理由：图书可以循环利用";
fn fixture() -> (tempfile::TempDir, AppState, Request) {
    let data = tempfile::tempdir().unwrap();
    let state =
        crate::evaluation_v086::isolated_state(data.path(), Default::default(), Default::default())
            .unwrap();
    let a = library::create_document(data.path(), "inbox", "计划.md", PLAN).unwrap();
    let b = library::create_document(
        data.path(),
        "inbox",
        "成员.md",
        "# 人物：许青（P-07）\n任职于：白鹭社",
    )
    .unwrap();
    crate::documents::refresh_project(data.path(), "inbox").unwrap();
    *state.workspace.lock().unwrap() =
        Some(crate::documents::library_workspace(data.path(), "inbox").unwrap());
    let req = Request {
        project: "inbox".into(),
        action: "preview".into(),
        ids: vec![a.id, b.id],
        goals: vec!["fields".into(), "graph".into(), "wiki".into()],
        ..Default::default()
    };
    (data, state, req)
}
fn step(r: &mut Request, v: &Value, action: &str) {
    r.token = v["token"].as_str().unwrap().into();
    r.action = action.into();
}
async fn prepare(s: &AppState, r: &mut Request) -> Value {
    let p = handle(s, r.clone()).await.unwrap();
    assert_eq!(p["total"], 2);
    assert!(p["result"].is_null());
    step(r, &p, "run");
    let v = handle(s, r.clone()).await.unwrap();
    step(r, &v, "apply");
    let draft: Draft = serde_json::from_value(v["result"].clone()).unwrap();
    assert!(draft.facts.iter().any(|f| f.value == "1200元"));
    assert!(!draft.topics.is_empty());
    r.selected = draft
        .facts
        .iter()
        .map(|f| f.id.clone())
        .chain(draft.topics.iter().map(|t| t.id.clone()))
        .collect();
    v
}
fn sheet(s: &AppState) -> String {
    attributes::read_sheet(&library::conn(&s.data_dir).unwrap(), "inbox").unwrap()
}
fn count(s: &AppState, table: &str) -> i64 {
    let c = library::conn(&s.data_dir).unwrap();
    crate::wiki::organize::attach(&c, &s.data_dir).unwrap();
    c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}
fn revise(s: &AppState, id: &str) {
    let path = library::get(&s.data_dir, id).unwrap().path;
    std::fs::write(
        crate::workspace(s).unwrap().root.join(path),
        PLAN.replace("1200", "1600"),
    )
    .unwrap();
    crate::documents::refresh_project(&s.data_dir, "inbox").unwrap();
}
#[tokio::test]
async fn native_stores_apply_and_undo_one_review() {
    let (_tmp, s, mut req) = fixture();
    let initial = sheet(&s);
    prepare(&s, &mut req).await;
    assert_eq!(sheet(&s), initial);
    let v = handle(&s, req.clone()).await.unwrap();
    assert_eq!(v["canUndo"], true);
    assert_eq!(v["saved"], json!(["fields", "graph", "wiki"]));
    assert!(sheet(&s).contains("1200元"));
    assert_eq!(count(&s, "knowledge_space_v1"), 1);
    assert!(count(&s, "changes") >= 1);
    assert_eq!(count(&s, "pages"), 0);
    assert!(handle(&s, req.clone()).await.is_err());
    let ledger = load(&library::conn(&s.data_dir).unwrap(), "inbox").unwrap();
    assert!(!serde_json::to_string(&ledger).unwrap().contains("北岸"));
    step(&mut req, &v, "undo");
    let undone = handle(&s, req.clone()).await.unwrap();
    assert_eq!(undone["applied"], false);
    assert_eq!(sheet(&s), initial);
    assert_eq!(count(&s, "knowledge_space_v1"), 0);
    assert_eq!(count(&s, "changes"), 0);
    assert!(handle(&s, req).await.is_err());
}
#[tokio::test]
async fn changes_invalidate_each_step_and_pause_resumes_locally() {
    let (_tmp, s, mut r) = fixture();
    r.watch = true;
    let v = prepare(&s, &mut r).await;
    let mut stale = r.clone();
    step(&mut r, &v, "pause");
    let p = handle(&s, r.clone()).await.unwrap();
    assert_eq!(p["paused"], true);
    revise(&s, &r.ids[0]);
    assert!(handle(&s, stale.clone()).await.is_err());
    step(&mut stale, &p, "apply");
    assert!(handle(&s, stale).await.is_err());
    step(&mut r, &p, "resume");
    let after = handle(&s, r).await.unwrap();
    assert!(after["result"].to_string().contains("1600元"));
    assert_eq!(after["calls"], 0);
    assert!(!sheet(&s).contains("1200元"));
}
#[tokio::test]
async fn foreign_ids_stale_preview_and_illegal_selections_never_write() {
    let (tmp, s, mut r) = fixture();
    let a = library::create_project(tmp.path(), "隔离").unwrap();
    let b = library::create_document(tmp.path(), &a.id, "独立.md", "禁止越界").unwrap();
    r.ids.push(b.id);
    let p = handle(&s, r.clone()).await.unwrap();
    assert_eq!(p["skipped"], 1);
    assert!(!p.to_string().contains("禁止越界"));
    let mut wrong = r.clone();
    step(&mut wrong, &p, "run");
    wrong.ids.pop();
    assert!(handle(&s, wrong).await.is_err());
    prepare(&s, &mut r).await;
    r.selected.push("foreign".into());
    assert!(handle(&s, r.clone()).await.is_err());
    r.selected.pop();
    let one = r.selected[0].clone();
    r.selected.push(one);
    assert!(handle(&s, r).await.is_err());
    assert!(!sheet(&s).contains("1200元"));
}
#[tokio::test]
async fn intervening_wiki_review_aborts_undo_in_all_stores() {
    let (_tmp, s, mut r) = fixture();
    prepare(&s, &mut r).await;
    let v = handle(&s, r.clone()).await.unwrap();
    step(&mut r, &v, "undo");
    let after = sheet(&s);
    let c = library::conn(&s.data_dir).unwrap();
    crate::wiki::organize::attach(&c, &s.data_dir).unwrap();
    c.execute("UPDATE changes SET status='rejected'", [])
        .unwrap();
    assert!(handle(&s, r).await.is_err());
    assert_eq!(sheet(&s), after);
    assert_eq!(count(&s, "knowledge_space_v1"), 1);
}
#[test]
fn budgets_and_scope_are_enforced_server_side() {
    let (_, _, mut r) = fixture();
    r.remote = true;
    assert!(plan(&r).is_err());
    r.limit = 21;
    assert!(plan(&r).is_err());
    r.limit = 1;
    assert_eq!(plan(&r).unwrap().limit, 1);
    r.watch = true;
    assert!(plan(&r).is_err());
    r.watch = false;
    r.ids.push(r.ids[0].clone());
    assert!(plan(&r).is_err());
}

#[tokio::test]
async fn single_approved_http_call_enriches_one_note_and_never_replays() {
    let (_tmp, s, mut r) = fixture();
    let path = library::get(&s.data_dir, &r.ids[0]).unwrap().path;
    std::fs::write(
        crate::workspace(&s).unwrap().root.join(path),
        format!("{PLAN}\n北岸阅读计划的地点是青石镇。"),
    )
    .unwrap();
    crate::documents::refresh_project(&s.data_dir, "inbox").unwrap();
    let body = json!({"facts":[{"line":5,"subject":"北岸阅读计划","field":"地点","value":"青石镇"}],"wiki":[{"line":5,"topic":"北岸阅读计划","role":"overview"}]});
    let response =
        json!({"choices":[{"message":{"content":body.to_string()},"finish_reason":"stop"}]});
    let (base_url, server) =
        crate::providers::mock_server(response.to_string(), "application/json");
    s.settings.lock().unwrap().chat = Provider {
        enabled: true,
        base_url,
        model: "offline".into(),
        ..Default::default()
    };
    r.remote = true;
    r.limit = 1;
    let preview = handle(&s, r.clone()).await.unwrap();
    step(&mut r, &preview, "run");
    s.settings.lock().unwrap().chat.model = "different".into();
    assert!(handle(&s, r.clone()).await.is_err());
    s.settings.lock().unwrap().chat.model = "offline".into();
    let running = handle(&s, r.clone()).await.unwrap();
    assert_eq!(running["calls"], 1);
    let request = server.join().unwrap();
    assert!(request.contains("青石镇"));
    assert!(!request.contains("白鹭社"));
    assert!(
        running["result"]["facts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["method"] == "model" && f["value"] == "青石镇"),
        "{running}"
    );
    assert!(handle(&s, r.clone()).await.is_err());
    cache(&(s.data_dir.clone(), r.project.clone()), |c| c.model = None);
    step(&mut r, &running, "status");
    let interrupted = handle(&s, r).await.unwrap();
    assert!(interrupted["result"].is_null());
    assert_eq!(interrupted["stale"], true);
}
#[tokio::test]
async fn mapped_columns_and_watch_renew_only_current_sources() {
    let (_tmp, s, mut r) = fixture();
    r.watch = true;
    prepare(&s, &mut r).await;
    r.aliases.insert("预算".into(), "经费".into());
    handle(&s, r.clone()).await.unwrap();
    assert!(sheet(&s).contains("经费"));
    revise(&s, &r.ids[0]);
    r.action = "status".into();
    let next = handle(&s, r.clone()).await.unwrap();
    assert_eq!(next["changed"], json!([r.ids[0]]));
    assert_eq!(next["canUndo"], false);
    let draft: Draft = serde_json::from_value(next["result"].clone()).unwrap();
    let carry = next["carry"].as_array().unwrap();
    assert!(draft
        .facts
        .iter()
        .filter(|f| f.doc == r.ids[1])
        .all(|f| carry.contains(&json!(f.id))));
    assert!(!carry.is_empty());
    step(&mut r, &next, "apply");
    r.selected = draft
        .facts
        .iter()
        .filter(|f| f.doc == r.ids[0])
        .map(|f| f.id.clone())
        .chain(
            draft
                .topics
                .iter()
                .filter(|t| !carry.contains(&json!(t.id)))
                .map(|t| t.id.clone()),
        )
        .collect();
    handle(&s, r).await.unwrap();
    assert!(sheet(&s).contains("1600元"));
    assert!(!sheet(&s).contains("1200元"));
}
#[tokio::test]
async fn manual_change_and_merged_columns_protect_all_outputs() {
    let (_tmp, s, mut r) = fixture();
    prepare(&s, &mut r).await;
    let mut bad = r.clone();
    bad.aliases.insert("预算".into(), "负责人".into());
    assert!(handle(&s, bad).await.is_err());
    let previous = json!({"fields":[{"id":"test","kind":"text","name":"预算","hint":"","options":""}],"rows":{(r.ids[0].clone()):{"cells":{"test":{"locked":true,"origin":"manual","accepted":"1800"}}}}});
    let c = library::conn(&s.data_dir).unwrap();
    c.execute(
        "INSERT INTO preferences(key,value) VALUES('inkstone.attributes.v1:inbox',?)",
        [previous.to_string()],
    )
    .unwrap();
    assert!(handle(&s, r).await.is_err());
    assert_eq!(sheet(&s), previous.to_string());
    assert_eq!(count(&s, "changes"), 0);
}
#[tokio::test]
async fn old_window_cannot_cancel_another_job() {
    let (_tmp, s, mut r) = fixture();
    let job = Running::start((s.data_dir.clone(), "inbox".into()), "approved").unwrap();
    r.action = "cancel".into();
    r.token = "old".into();
    assert!(handle(&s, r.clone()).await.is_err());
    assert!(!job.1.cancel.load(Ordering::SeqCst));
    r.token = "approved".into();
    handle(&s, r).await.unwrap();
    assert!(job.1.cancel.load(Ordering::SeqCst));
}

#[tokio::test]
async fn new_imports_need_standing_local_consent_and_the_same_batch() {
    let (tmp, s, mut r) = fixture();
    let p = tmp.path();
    assert!(import_scope(p, "inbox").is_none());
    r.include_imports = true;
    assert!(plan(&r).is_err());
    r.watch = true;
    let v = prepare(&s, &mut r).await;
    let token = import_scope(p, "inbox").unwrap();
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("更新.md");
    std::fs::write(&path, "# 项目：白鹭阅读日\n日期：2026-12-22").unwrap();
    let result = library::import_into_folder(
        p,
        "inbox",
        &[path.to_string_lossy().into_owned()],
        true,
        false,
        &AtomicBool::new(false),
        |_| {},
        "",
    )
    .unwrap();
    crate::documents::refresh_project(p, "inbox").unwrap();
    assert!(receive_imports(p, "other", &token, &result).is_err());
    receive_imports(p, "inbox", &token, &result).unwrap();
    assert!(receive_imports(p, "inbox", &token, &result).is_err());
    step(&mut r, &v, "status");
    let status = handle(&s, r.clone()).await.unwrap();
    assert_eq!(status["total"], 3);
    assert_eq!(status["calls"], 0);
    assert_eq!(status["changed"].as_array().unwrap().len(), 1);
    step(&mut r, &status, "pause");
    handle(&s, r).await.unwrap();
    assert!(import_scope(p, "inbox").is_none());
}
#[tokio::test]
async fn malformed_legacy_row_fails_without_partial_save() {
    let (_tmp, s, mut r) = fixture();
    prepare(&s, &mut r).await;
    let c = library::conn(&s.data_dir).unwrap();
    c.execute(
        "INSERT INTO preferences(key,value) VALUES('inkstone.attributes.v1:inbox',?)",
        [json!({"fields":[],"rows":{(r.ids[0].clone()):{"cells":[]}}}).to_string()],
    )
    .unwrap();
    assert!(handle(&s, r).await.is_err());
    assert_eq!(count(&s, "changes"), 0);
}

#[tokio::test]
async fn large_queue_persists_pauses_filters_and_requeues_only_edits() {
    let (tmp, s, mut req) = fixture();
    for i in 0..21 {
        req.ids.push(
            library::create_document(
                tmp.path(),
                "inbox",
                &format!("{i}.md"),
                &format!("# 项目：计划{i}\n编号：Q{i}"),
            )
            .unwrap()
            .id,
        );
    }
    crate::documents::refresh_project(tmp.path(), "inbox").unwrap();
    req.action = "queueEstimate".into();
    req.watch = true;
    req.include_imports = true;
    req.limit = 2;
    req.price = 0.12;
    let estimate = handle(&s, req.clone()).await.unwrap();
    assert_eq!(estimate["size"], 23);
    assert_eq!(estimate["sample"], 20);
    assert!(!estimate.to_string().contains("北岸"));
    assert!(import_scope(tmp.path(), "inbox").is_none());
    step(&mut req, &estimate, "queueStart");
    let mut changed = req.clone();
    changed.ids.pop();
    assert!(handle(&s, changed).await.is_err());
    let start = handle(&s, req.clone()).await.unwrap();
    assert!(import_scope(tmp.path(), "inbox").is_some());
    assert!(queue::tick(&s, "inbox", false).unwrap());
    step(&mut req, &start, "queuePause");
    let paused = handle(&s, req.clone()).await.unwrap();
    assert_eq!(paused["queue"]["pending"], 20);
    assert!(!queue::tick(&s, "inbox", false).unwrap());
    assert!(import_scope(tmp.path(), "inbox").is_none());
    step(&mut req, &paused, "queueResume");
    let resumed = handle(&s, req.clone()).await.unwrap();
    while queue::tick(&s, "inbox", false).unwrap() {}
    step(&mut req, &resumed, "queueNext");
    let first = handle(&s, req.clone()).await.unwrap();
    assert_eq!(first["total"], 20);
    assert_eq!(first["queue"]["pending"], 23);
    assert_eq!(first["queue"]["used"], 0);
    assert!(
        !serde_json::to_string(&load(&library::conn(tmp.path()).unwrap(), "inbox").unwrap())
            .unwrap()
            .contains("北岸")
    );
    step(&mut req, &first, "apply");
    req.selected = vec![first["result"]["facts"][0]["id"].as_str().unwrap().into()];
    let applied = handle(&s, req.clone()).await.unwrap();
    assert_eq!(applied["queue"]["pending"], 3);
    step(&mut req, &applied, "undo");
    let undone = handle(&s, req.clone()).await.unwrap();
    assert_eq!(undone["queue"]["pending"], 23);
    step(&mut req, &undone, "queueSkip");
    let skipped = handle(&s, req.clone()).await.unwrap();
    assert_eq!(skipped["queue"]["skipped"], 20);
    step(&mut req, &skipped, "queueNext");
    let second = handle(&s, req.clone()).await.unwrap();
    assert_eq!(second["total"], 3);
    step(&mut req, &second, "queueSkip");
    let done = handle(&s, req.clone()).await.unwrap();
    assert_eq!(done["queue"]["pending"], 0);
    revise(&s, &req.ids[0]);
    assert!(queue::tick(&s, "inbox", true).unwrap());
    assert!(!queue::tick(&s, "inbox", false).unwrap());
    step(&mut req, &done, "queueNext");
    let edited = handle(&s, req).await.unwrap();
    assert_eq!(edited["total"], 1);
    assert_eq!(edited["queue"]["skipped"], 22);
    assert_eq!(edited["queue"]["pending"], 1);
    assert!(edited["result"].to_string().contains("1600元"));
}
#[tokio::test]
async fn queue_model_limit_is_bound_to_the_approved_batch_and_never_replayed() {
    let (_tmp, s, mut req) = fixture();
    req.action = "queueEstimate".into();
    req.limit = 1;
    let est = handle(&s, req.clone()).await.unwrap();
    step(&mut req, &est, "queueStart");
    let v = handle(&s, req.clone()).await.unwrap();
    assert!(!queue::tick(&s, "inbox", false).unwrap());
    step(&mut req, &v, "queueNext");
    let first = handle(&s, req.clone()).await.unwrap();
    assert_eq!(first["queue"]["used"], 0);
    let (base_url, server) = crate::providers::mock_server(
        json!({"choices":[{"message":{"content":"{}"},"finish_reason":"stop"}]}).to_string(),
        "application/json",
    );
    s.settings.lock().unwrap().chat = Provider {
        enabled: true,
        base_url,
        model: "offline".into(),
        ..Default::default()
    };
    req.action = "preview".into();
    req.remote = true;
    req.from_queue = true;
    req.limit = 2;
    assert!(handle(&s, req.clone()).await.is_err());
    req.limit = 1;
    let v = handle(&s, req.clone()).await.unwrap();
    step(&mut req, &v, "run");
    let mut changed = req.clone();
    changed.from_queue = false;
    assert!(handle(&s, changed).await.is_err());
    let sent = handle(&s, req.clone()).await.unwrap();
    assert!(server.join().unwrap().contains("北岸"));
    assert_eq!(sent["queue"]["used"], 1);
    assert!(handle(&s, req.clone()).await.is_err());
    req.action = "preview".into();
    assert!(handle(&s, req).await.is_err());
}

#[tokio::test]
async fn queue_retry_rechecks_only_unavailable_notes_and_separates_names_by_source() {
    let (tmp, s, mut req) = fixture();
    let extra = library::create_document(tmp.path(), "inbox", "草稿.md", "\n").unwrap();
    req.ids.push(extra.id);
    req.action = "queueEstimate".into();
    let est = handle(&s, req.clone()).await.unwrap();
    step(&mut req, &est, "queueStart");
    let started = handle(&s, req.clone()).await.unwrap();
    assert!(!queue::tick(&s, "inbox", false).unwrap());
    req.action = "status".into();
    let failed = handle(&s, req.clone()).await.unwrap();
    assert_eq!(failed["queue"]["failed"], json!([req.ids[2]]));
    revise(&s, &req.ids[2]);
    step(&mut req, &started, "queueRetry");
    let retry = handle(&s, req.clone()).await.unwrap();
    assert_eq!(retry["queue"]["total"], 1);
    assert!(!queue::tick(&s, "inbox", false).unwrap());
    step(&mut req, &retry, "queueNext");
    let preview = handle(&s, req.clone()).await.unwrap();
    let facts = preview["result"]["facts"].as_array().unwrap();
    let separate: Vec<_> = facts
        .iter()
        .filter(|f| f["risk"] == "separate" && f["field"] == "预算")
        .collect();
    assert_eq!(separate.len(), 2);
    step(&mut req, &preview, "apply");
    req.selected = separate
        .iter()
        .map(|f| f["id"].as_str().unwrap().to_owned())
        .collect();
    let applied = handle(&s, req.clone()).await.unwrap();
    assert!(sheet(&s).contains("1200元") && sheet(&s).contains("1600元"));
    step(&mut req, &applied, "undo");
    handle(&s, req).await.unwrap();
    assert!(!sheet(&s).contains("1200元"));
}

#[tokio::test]
async fn work_cannot_replace_a_newer_preview_or_undo_slot() {
    let (_tmp, s, mut req) = fixture();
    let preview = handle(&s, req.clone()).await.unwrap();
    let mut older = req.clone();
    step(&mut older, &preview, "run");
    older.previous_token = Some(String::new());
    let result = prepare(&s, &mut req).await;
    assert!(handle(&s, older.clone()).await.is_err());
    older.previous_token = Some(result["token"].as_str().unwrap().into());
    let written = handle(&s, req.clone()).await.unwrap();
    assert!(handle(&s, older).await.is_err());
    step(&mut req, &written, "undo");
    assert!(handle(&s, req).await.is_ok());
}

#[tokio::test]
async fn restart_keeps_a_local_undo_and_rechecks_sources_and_destinations() {
    let (_tmp, s, mut r) = fixture();
    let initial = sheet(&s);
    prepare(&s, &mut r).await;
    let saved = handle(&s, r.clone()).await.unwrap();
    let key = (s.data_dir.clone(), "inbox".to_owned());
    cache(&key, |c| *c = Cache::default());
    step(&mut r, &saved, "status");
    let reopened = handle(&s, r.clone()).await.unwrap();
    assert_eq!(reopened["canUndo"], true);
    step(&mut r, &reopened, "undo");
    let undone = handle(&s, r.clone()).await.unwrap();
    assert_eq!(undone["canUndo"], false);
    assert_eq!(sheet(&s), initial);
    assert_eq!(count(&s, "knowledge_space_v1"), 0);
    assert_eq!(count(&s, "changes"), 0);
    assert!(handle(&s, r.clone()).await.is_err());
    step(&mut r, &undone, "apply");
    let again = handle(&s, r.clone()).await.unwrap();
    cache(&key, |c| *c = Cache::default());
    let c = library::conn(&s.data_dir).unwrap();
    let hand = sheet(&s).replace("1200", "3400");
    c.execute(
        "UPDATE preferences SET value=? WHERE key='inkstone.attributes.v1:inbox'",
        [&hand],
    )
    .unwrap();
    step(&mut r, &again, "status");
    assert_eq!(handle(&s, r.clone()).await.unwrap()["canUndo"], false);
    step(&mut r, &again, "undo");
    assert!(handle(&s, r.clone()).await.is_err());
    assert_eq!(sheet(&s), hand);
    assert_eq!(count(&s, "knowledge_space_v1"), 1);
    assert!(count(&s, "changes") > 0);
    revise(&s, &r.ids[0]);
    assert!(handle(&s, r).await.is_err());
}

#[tokio::test]
async fn work_queue_cannot_replace_an_advanced_queue_or_replay_after_a_new_scope() {
    let (_tmp, s, mut r) = fixture();
    r.action = "queueEstimate".into();
    r.previous_token = Some(String::new());
    r.watch = true;
    let preview = handle(&s, r.clone()).await.unwrap();
    step(&mut r, &preview, "queueStart");
    let queue = handle(&s, r.clone()).await.unwrap();
    assert_eq!(queue["queue"]["work"], true);
    assert!(handle(&s, r.clone()).await.is_err());
    assert!(!queue::tick(&s, "inbox", false).unwrap());
    step(&mut r, &queue, "queueNext");
    let batch = handle(&s, r.clone()).await.unwrap();
    assert_eq!(batch["docs"].as_array().unwrap().len(), 2);
    r.action = "queueEstimate".into();
    r.previous_token = None;
    let est = handle(&s, r.clone()).await.unwrap();
    step(&mut r, &est, "queueStart");
    let advanced = handle(&s, r.clone()).await.unwrap();
    assert_eq!(advanced["queue"]["work"], false);
    r.previous_token = Some(advanced["token"].as_str().unwrap().into());
    r.action = "queueEstimate".into();
    assert!(handle(&s, r).await.is_err());
}

#[tokio::test]
async fn selected_excerpts_are_a_local_preview_without_changing_review_or_scope() {
    let (_tmp, s, mut r) = fixture();
    let before = prepare(&s, &mut r).await;
    r.action = "excerptPreview".into();
    r.ids.clear();
    r.excerpts = vec![
        "项目：测试摘录\n负责人：小云\n测试原文".into(),
        "活动：春游\n场地：公园".into(),
    ];
    let response = handle(&s, r.clone()).await.unwrap();
    assert!(response.get("token").is_none());
    assert_eq!(response["topics"].as_array().unwrap().len(), 2);
    assert!(!response.to_string().contains("北岸"));
    assert_eq!(
        load(&library::conn(&s.data_dir).unwrap(), "inbox")
            .unwrap()
            .token,
        before["token"]
    );
    r.remote = true;
    assert!(handle(&s, r.clone()).await.is_err());
    r.remote = false;
    r.excerpts = vec!["x".into(); 13];
    assert!(handle(&s, r).await.is_err());
}

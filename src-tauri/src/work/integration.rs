//! Exercise the production model loop, journal, per-run policy, personal task
//! store and calendar in a fresh directory. No real providers or OS prompts.
use super::*;
use crate::{external_access::grants, work_agent::mock};
use serde_json::{json, Value};
use tauri::{test::MockRuntime, Manager};

fn app(state: AppState) -> tauri::App<MockRuntime> {
    tauri::test::mock_builder()
        .manage(state)
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap()
}

fn begin(app: &tauri::App<MockRuntime>, read_only: bool, auto: &[&str]) -> String {
    // Start at the native confirmation boundary, with a synthetic grant
    // issued for these exact actions. There is no persisted default grant.
    let mut record = Record::new(
        Input {
            goal: "按材料创建一个任务和日程".into(),
            context: "2027-01-04 15:00 到 16:00 评审，提前准备".into(),
            zone: "Asia/Shanghai".into(),
            read_only,
            full: !auto.is_empty(),
            auto: auto.iter().map(|s| s.to_string()).collect(),
            ..Default::default()
        },
        vec![],
    )
    .unwrap();
    let data = app.state::<AppState>().data_dir.clone();
    record.run.destination = Some(Destination::current(&app.state()).unwrap());
    insert(&data, &record).unwrap();
    let id = record.run.id.clone();
    launch(app.handle().clone(), data, record);
    id
}

fn plan() -> Value {
    mock::answer(
        &json!({"answer":"周一 15:00 评审 [1]。","items":[
            {"kind":"task","title":"准备评审","start":"2027-01-04","references":[1]},
            {"kind":"event","title":"评审","start":"2027-01-04T15:00","end":"2027-01-04T16:00","references":[1]}
        ]})
        .to_string(),
    )
}

async fn wait(data: &Path, id: &str, expected: &str) -> Record {
    for _ in 0..300 {
        let r = get(&db(data).unwrap(), id).unwrap();
        if r.run.status == expected {
            return r;
        }
        assert_ne!(r.run.status, "failed", "{}", r.run.error);

        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("工作没有进入预期状态 {expected}");
}

fn no_effects(data: &Path) {
    assert!(crate::personal_tasks::list(data).unwrap().is_empty());
    assert!(!crate::calendar::global::personal_calendar(data)
        .unwrap()
        .content
        .contains("评审"));
}

#[tokio::test]
async fn auto_grant_is_one_run_and_read_only_never_writes() {
    let (dir, state, server) = mock::setup().await;
    let data = dir.path();
    let app = app(state);
    let first = begin(&app, true, &["task", "event"]);
    let (s, _) = mock::receive(&server).await;
    mock::reply(s, 200, plan()).await;
    let first = wait(data, &first, "done").await;
    assert!(first.run.read_only && first.run.items.is_empty());
    assert!(first.run.answer.contains("[1]") && first.run.sources.len() == 1);
    no_effects(data);

    let delegated = begin(&app, false, &["task", "event"]);
    let (s, _) = mock::receive(&server).await;
    mock::reply(
        s,
        200,
        mock::request(vec![mock::call(
            "weekday1",
            "weekday",
            json!({"date":"2027-01-04"}),
        )]),
    )
    .await;
    let (s, b) = mock::receive(&server).await;
    assert_eq!(b["messages"][3]["content"], "2027-01-04 Mon");
    mock::reply(s, 200, plan()).await;
    let done = wait(data, &delegated, "done").await;
    assert!(done
        .run
        .items
        .iter()
        .all(|i| i.state == "done" && !i.receipt.is_empty()));
    assert!(!done.run.full && done.run.auto.is_empty());
    for n in 0..2 {
        assert!(effects::verify(data, &done, n).unwrap());
    }
    assert!(apply(
        app.handle(),
        data,
        &delegated,
        done.run.revision,
        vec![0, 1]
    )
    .await
    .is_err());

    // An unapproved action demotes the whole batch to explicit review.
    for scope in [vec!["task"], vec![]] {
        let draft = begin(&app, false, &scope);
        let (s, _) = mock::receive(&server).await;
        mock::reply(s, 200, plan()).await;
        let draft = wait(data, &draft, "review").await;
        assert!(!draft.run.full && draft.run.items.iter().all(|i| i.state == "pending"));
    }
    assert_eq!(crate::personal_tasks::list(data).unwrap().len(), 1);
    let content = crate::calendar::global::personal_calendar(data)
        .unwrap()
        .content;
    assert_eq!(content.matches("评审").count(), 1);
    assert!(content.contains("2027-01-04T15:00:00+08:00"));
}

#[tokio::test]
async fn paused_and_stopped_generations_ignore_late_results() {
    let (dir, state, server) = mock::setup().await;
    let data = dir.path();
    let app = app(state);
    let id = begin(&app, false, &["task", "event"]);
    let (first, _) = mock::receive(&server).await;
    let control = |action: &str| {
        work_control(
            app.handle().clone(),
            app.state(),
            id.clone(),
            action.into(),
            Some(Destination::current(&app.state()).unwrap().choice),
        )
    };
    let paused = control("pause").await.unwrap();
    assert_eq!(paused.status, "paused");
    assert!(!paused.full);
    let resumed = control("resume").await.unwrap();
    assert!(!resumed.full);
    let (second, _) = mock::receive(&server).await;
    // The cancelled client can legally close the connection before the reply.
    let _ = mock::write(first, 200, plan()).await;
    let stopped = control("stop").await.unwrap();
    assert_eq!(stopped.status, "stopped");
    let _ = mock::write(second, 200, plan()).await;
    tokio::time::sleep(Duration::from_millis(120)).await;
    let record = get(&db(data).unwrap(), &id).unwrap();
    assert_eq!(record.run.status, "stopped");
    assert!(record.run.items.is_empty() && record.run.answer.is_empty());
    assert!(control("resume").await.is_err());
    no_effects(data);
}

fn external_doc(data: &Path, space: &str) -> (String, PathBuf) {
    let text = "周一 15:00 评审";
    let doc = crate::library::create_document(data, space, "评审.md", text).unwrap();
    let root = crate::library::project_root(data, space).unwrap();
    let path = crate::workspace_index_path(data, &root);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let mut index = crate::db::open(&path).unwrap();
    crate::db::refresh_lexical(
        &mut index,
        &doc.path,
        &files::hash(text),
        &crate::db::local_chunks(text, &doc.path, 900),
        &doc.title,
    )
    .unwrap();
    (doc.id, root.join(doc.path))
}

#[tokio::test]
async fn external_approval_rejects_old_unbound_context_and_stale_or_removed_sources() {
    let (dir, state, server) = mock::setup().await;
    let data = dir.path();
    let app = app(state);
    let space = crate::library::create_project(data, "授权复核").unwrap().id;
    let (doc, path) = external_doc(data, &space);
    let token = grants::external_grant_create(
        app.state(),
        space.clone(),
        "工作".into(),
        Some(true),
        Some(grants::Scope {
            documents: Some(vec![doc.clone()]),
            expires: None,
        }),
    )
    .unwrap();
    let owner = grants::external_grants(app.state()).unwrap().remove(0);
    let queued =
        crate::external_access::request(data, &space, &token, "work_create", "评审").unwrap();
    let id = queued["id"].as_str().unwrap();
    let original = get(&db(data).unwrap(), id).unwrap();
    assert_eq!(original.external_refs.len(), 1);
    assert!(original.context.contains("周一 15:00 评审"));
    assert!(!serde_json::to_string(&original).unwrap().contains(&token));
    original.verify_external(data).unwrap();
    let resume = |id: &str| {
        work_control(
            app.handle().clone(),
            app.state(),
            id.to_owned(),
            "resume".into(),
            Some(Destination::current(&app.state()).unwrap().choice),
        )
    };
    let legacy = request(data, &owner, "work_create", "旧工作", "旧版摘录".into()).unwrap();
    assert!(resume(legacy["id"].as_str().unwrap()).await.is_err());
    let text = std::fs::read(&path).unwrap();
    files::write_atomic(&path, b"changed").unwrap();
    assert!(resume(id).await.is_err());
    files::write_atomic(&path, &text).unwrap();
    crate::library::conn(data)
        .unwrap()
        .execute("UPDATE documents SET status='trashed' WHERE id=?", [&doc])
        .unwrap();
    assert!(resume(id).await.is_err());
    assert_eq!(get(&db(data).unwrap(), id).unwrap().run.status, "paused");
    assert!(
        tokio::time::timeout(Duration::from_millis(50), server.accept())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn external_stop_while_queued_prevents_first_model_request() {
    let (dir, state, server) = mock::setup().await;
    let data = dir.path();
    let app = app(state);
    let state = app.state::<AppState>();
    let first = state.chat_runs.register("first", "first").unwrap();
    let _second = state.chat_runs.register("second", "second").unwrap();
    let project = crate::library::create_project(data, "停止验收").unwrap().id;
    let token = grants::external_grant_create(
        app.state(),
        project.clone(),
        "终端".into(),
        Some(true),
        None,
    )
    .unwrap();
    external_doc(data, &project);
    let queued =
        crate::external_access::request(data, &project, &token, "work_create", "评审").unwrap();
    let id = queued["id"].as_str().unwrap();
    work_control(
        app.handle().clone(),
        app.state(),
        id.into(),
        "resume".into(),
        Some(Destination::current(&app.state()).unwrap().choice),
    )
    .await
    .unwrap();

    // Wait until this specific job has actually joined the full model queue.
    let generation = tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let r = get(&db(data).unwrap(), id).unwrap();
            if r.run.log.iter().any(|step| step == "正在等候模型") {
                break r.generation;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("external work did not reach the model queue");
    let next = state.chat_runs.register("next", "next").unwrap();

    // Simulate a CLI process that cannot signal the desktop's in-memory flag.
    // Stop via the real external API, then immediately release just one slot.
    assert!(CANCEL.lock().unwrap().remove(&generation).is_some());
    let stopped = crate::external_access::request(data, &project, &token, "work_stop", id).unwrap();
    assert_eq!(stopped["status"], "stopped");
    drop(first);
    tokio::select! {
        _ = server.accept() => panic!("stopped work connected to the model"),
        ready = next.ready(|_| {}) => ready.unwrap(),
        _ = tokio::time::sleep(Duration::from_secs(2)) => panic!("stopped work held the model slot"),
    }
    // The next job could only obtain its slot after the stopped job released it.
    assert!(
        tokio::time::timeout(Duration::from_millis(50), server.accept())
            .await
            .is_err()
    );
    let record = get(&db(data).unwrap(), id).unwrap();
    assert_eq!(record.run.status, "stopped");
    assert!(record.run.answer.is_empty());
    no_effects(data);
}

#[tokio::test]
async fn external_client_is_approval_gated_read_only_and_bound_to_one_grant() {
    let (dir, state, server) = mock::setup().await;
    let data = dir.path();
    let app = app(state);
    let project = crate::library::create_project(data, "隔离验收").unwrap().id;
    external_doc(data, &project);
    let token = grants::external_grant_create(
        app.state(),
        project.clone(),
        "客户一".into(),
        Some(true),
        None,
    )
    .unwrap();
    grants::external_grant_create(app.state(), project, "客户二".into(), Some(true), None).unwrap();
    let grants = grants::external_grants(app.state()).unwrap();
    let owner = &grants[0];
    let create = || {
        crate::external_access::request(data, &owner.space, &token, "work_create", "评审").unwrap()
    };
    let queued = create();
    let id = queued["id"].as_str().unwrap();
    assert_eq!(queued["status"], "paused");
    assert_eq!(queued["requiresApproval"], true);
    assert!(request(data, &grants[1], "work_get", id, String::new()).is_err());
    assert!(request(data, owner, "work_apply", id, String::new()).is_err());
    assert!(
        tokio::time::timeout(Duration::from_millis(50), server.accept())
            .await
            .is_err()
    );

    let run = work_control(
        app.handle().clone(),
        app.state(),
        id.into(),
        "resume".into(),
        Some(Destination::current(&app.state()).unwrap().choice),
    )
    .await
    .unwrap();
    assert!(run.read_only && !run.full && !run.web);
    assert_eq!(run.external, format!("{:.8} · 隔离验收 · 客户一", owner.id));
    let (s, b) = mock::receive(&server).await;
    assert!(b.to_string().contains("周一 15:00 评审"));
    mock::reply(s, 200, plan()).await;
    let done = wait(data, id, "done").await;
    assert!(done.run.items.is_empty());
    let public = request(data, owner, "work_get", id, String::new()).unwrap();
    assert_eq!(public["answer"], "周一 15:00 评审 [1]。");
    assert!(public.get("items").is_none());
    let queued = create();
    let id = queued["id"].as_str().unwrap();
    work_control(
        app.handle().clone(),
        app.state(),
        id.into(),
        "resume".into(),
        Some(Destination::current(&app.state()).unwrap().choice),
    )
    .await
    .unwrap();
    let (s, _) = mock::receive(&server).await;
    grants::external_grant_revoke(app.state(), owner.id.clone()).unwrap();
    let _ = mock::write(s, 200, plan()).await;
    assert!(wait(data, id, "stopped").await.run.answer.is_empty());
    no_effects(data);
}

#[tokio::test]
async fn resume_pins_the_displayed_model_and_provider_before_sending_sources() {
    let (dir, state, server) = mock::setup().await;
    let data = dir.path();
    let app = app(state);
    let state = app.state::<AppState>();
    let original = Destination::current(&state).unwrap();
    let mut other = original.choice.clone();
    other.address = "https://another.invalid".into();
    assert!(Destination::approved(&state, Some(&other), None).is_err());
    assert!(Destination::approved(&state, None, None).is_err());
    let mut different_key = crate::work_agent::selected(&state).unwrap();
    different_key.key_slot = Some("changed".into());
    assert!(original.check(&different_key).is_err());

    let id = begin(&app, false, &["task"]);
    let (_pending, _) = mock::receive(&server).await;
    let control = |action: &str, shown| {
        work_control(
            app.handle().clone(),
            app.state(),
            id.clone(),
            action.into(),
            shown,
        )
    };
    control("pause", None).await.unwrap();
    let pinned = get(&db(data).unwrap(), &id)
        .unwrap()
        .run
        .destination
        .unwrap();
    assert!(pinned.choice == original.choice);
    // A stale UI cannot approve a new backend model. Even if the UI refreshed,
    // a new model cannot receive the original material under the original approval.
    state.settings.lock().unwrap().chat.model = "another-model".into();
    let changed = Destination::current(&state).unwrap();
    assert!(control("resume", Some(original.choice.clone()))
        .await
        .is_err());
    assert!(control("resume", Some(changed.choice)).await.is_err());
    assert_eq!(get(&db(data).unwrap(), &id).unwrap().run.status, "paused");
    assert!(
        tokio::time::timeout(Duration::from_millis(60), server.accept())
            .await
            .is_err()
    );
    state.settings.lock().unwrap().chat.model = original.choice.model.clone();
    let resumed = control("resume", Some(original.choice)).await.unwrap();
    assert!(!resumed.full);
    let (stream, _) = mock::receive(&server).await;
    mock::reply(stream, 200, plan()).await;
    wait(data, &id, "review").await;
    no_effects(data);
}

#[cfg(target_os = "macos")]
#[test]
fn storage_thread_uses_new_reading_without_a_provider_or_a_grant() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let query = |goal: &str, parent: String| {
        Record::new(
            Input {
                goal: goal.into(),
                parent_id: parent,
                zone: "UTC".into(),
                ..Default::default()
            },
            vec![],
        )
        .unwrap()
    };
    let first = storage::measure(query("本机的磁盘容量情况", String::new()), storage::Query::Disk);
    assert_eq!(first.run.outcome, "verified");
    assert!(first.run.destination.is_none() && first.run.storage.is_some());
    insert(data, &first).unwrap();
    let mut child = query("还能存下 30 GB 吗？", first.run.id.clone());
    assert!(bind_parent(data, &mut child).unwrap());
    assert!(storage::intent(&child.run.goal, true));
    assert_eq!(child.run.thread_id, first.run.id);
    assert!(child.lease.is_none() && child.run.storage.is_none());
    let second = storage::measure(child, storage::Query::Disk);
    insert(data, &second).unwrap();
    let saved = get(&db(data).unwrap(), &second.run.id).unwrap();
    assert_eq!(saved.run.status, "done");
    assert!(saved.run.storage.is_some() && saved.run.answer.contains("GB"));
    assert!(saved.run.created > first.run.created);
    let mut untrusted = query("来自外部", String::new());
    untrusted.grant = "some-other-connection".into();
    untrusted.run.finish("done");
    insert(data, &untrusted).unwrap();
    assert!(bind_parent(data, &mut query("继续", untrusted.run.id)).is_err());
}

#[tokio::test]
async fn no_observation_cannot_complete_a_machine_request() {
    let (dir, state, server) = mock::setup().await;
    let app = app(state);
    let mut r = Record::new(
        Input {
            goal: "请查看本机外接磁盘的容量".into(),
            zone: "UTC".into(),
            ..Default::default()
        },
        vec![],
    )
    .unwrap();
    r.run.destination = Some(Destination::current(&app.state()).unwrap());
    let id = r.run.id.clone();
    insert(dir.path(), &r).unwrap();
    launch(app.handle().clone(), dir.path().into(), r);
    let (s, _) = mock::receive(&server).await;
    mock::reply(
        s,
        200,
        mock::answer(&json!({"answer":"未取得磁盘读数。","items":[]}).to_string()),
    )
    .await;
    let r = wait(dir.path(), &id, "failed").await;
    assert_eq!(r.run.outcome, "unverified");
    assert!(r.run.storage.is_none() && !r.run.error.is_empty());
}

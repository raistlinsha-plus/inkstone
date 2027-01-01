use super::*;
use crate::{calendar::global, library, personal_tasks};
use serde_json::json;
use std::fs;

pub(super) fn seed(data: &Path) -> (Context<'_>, String) {
    let mut r = Record::new(
        Input {
            goal: "准备复盘".into(),
            zone: "Asia/Shanghai".into(),
            ..Default::default()
        },
        vec![],
    )
    .unwrap();
    r.run.finish("done");
    for kind in ["event", "task"] {
        let mut i = Item {
            kind: kind.into(),
            title: "评审".into(),
            start: "2027-01-05".into(),
            state: "done".into(),
            ..Default::default()
        };
        if kind == "event" {
            i.start.push_str("T14:00");
            i.end = "2027-01-05T15:00".into();
            i.body = "三楼 · 保留旧决定".into();
        }
        r.run.items.push(i);
        r.ops.push(uid());
        effects::write(data, &r, r.ops.len() - 1).unwrap();
    }
    insert(data, &r).unwrap();
    (
        Context {
            data,
            ws: None,
            generation: 0,
            state: None,
        },
        r.run.id,
    )
}
pub(super) fn request(action: &str) -> Request {
    Request {
        action: action.into(),
        ..Default::default()
    }
}
pub(super) fn inspect(ctx: &Context, id: &str) -> View {
    execute(ctx, id, &request("inspect")).unwrap()
}
pub(super) fn edit(v: &View, i: usize) -> Request {
    let row = &v.rows[i];
    Request {
        version: v.version.clone(),
        key: row.key.clone(),
        hash: row.hash.clone(),
        fields: row.fields.clone(),
        ..request("apply")
    }
}
#[test]
fn one_event_no_duplicate_replay_or_undo_over_user_change() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let v = inspect(&ctx, &id);
    assert!(!v.rows[0].conflict && v.rows[0].error.is_empty());
    let mut q = edit(&v, 0);
    q.fields.start = "2027-01-05T17:00".into();
    q.fields.end = "2027-01-05T18:00".into();
    q.fields.body = "五楼 · 保留旧决定".into();
    let updated = execute(&ctx, &id, &q).unwrap();
    assert!(execute(&ctx, &id, &q).is_err());
    let doc = global::personal_calendar(ctx.data).unwrap();
    assert_eq!(doc.content.matches(&q.key).count(), 1);
    assert!(doc.content.contains("17:00:00+08:00") && doc.content.contains("五楼 · 保留旧决定"));
    let mut undo = edit(&updated, 0);
    undo.action = "undo".into();
    undo.undo = updated.rows[0].undo.clone();
    let restored = execute(&ctx, &id, &undo).unwrap();
    assert_eq!(restored.rows[0].fields, v.rows[0].fields);
    assert!(restored.rows[0].undo.is_empty());
    q.version = restored.version;
    let updated = execute(&ctx, &id, &q).unwrap();
    undo.version = updated.version;
    undo.undo = updated.rows[0].undo.clone();
    let doc = global::personal_calendar(ctx.data).unwrap();
    global::update_personal(ctx.data, &doc.hash, &doc.content.replace("五楼", "手改")).unwrap();
    assert!(execute(&ctx, &id, &undo).is_err());
    assert!(inspect(&ctx, &id).rows[0].conflict);
    assert!(global::personal_calendar(ctx.data)
        .unwrap()
        .content
        .contains("手改"));
    assert_eq!(personal_tasks::list(ctx.data).unwrap().len(), 1);
}
#[test]
fn conflict_blocks_only_one_target_manual_rebase_and_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let v = inspect(&ctx, &id);
    let mut q = edit(&v, 1);
    q.fields.start = "2027-01-06".into();
    let old = personal_tasks::list(ctx.data).unwrap().pop().unwrap();
    let content = old.content.replace("评审", "手改");
    personal_tasks::batch(
        ctx.data,
        &[personal_tasks::Change {
            id: old.id,
            expected_hash: old.hash,
            content,
        }],
    )
    .unwrap();
    assert!(execute(&ctx, &id, &q).is_err());
    let mut second = edit(&v, 0);
    second.fields.title = "会议".into();
    let v = execute(&ctx, &id, &second).unwrap();
    assert!(v.rows[1].conflict);
    let mut q = edit(&v, 1);
    q.fields.start = "2027-01-06".into();
    assert!(execute(&ctx, &id, &q).is_err());
    q.rebase = true;
    let r = change(ctx.data, &id, |r| reserve(&ctx, r, &q, "op")).unwrap();
    let live = Live::read(&ctx, &r, &q.key).unwrap();
    let (_, raw) = live.encode(&q.fields, None).unwrap();
    live.write(&ctx, raw).unwrap();
    // Simulate interruption just after the task write. Inspect reconciles the
    // journal without replaying the effect or reverting the successful event.
    let recovered = inspect(&ctx, &id);
    assert!(!recovered.pending && !recovered.rows[1].conflict);
    assert_eq!(recovered.rows[0].fields.title, "会议");
    assert_eq!(recovered.rows[1].fields.title, "手改");
    assert_eq!(recovered.rows[1].fields.start, "2027-01-06");
    assert!(!recovered.rows[1].undo.is_empty());
    assert_eq!(personal_tasks::list(ctx.data).unwrap().len(), 1);
}
#[test]
fn watch_only_selected_file_mute_one_revision_and_reject_stale_confirmations() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let p = dir.path().canonicalize().unwrap().join("review.md");
    fs::write(&p, "旧决定").unwrap();
    change(ctx.data, &id, |r| {
        r.inputs.push(Source {
            path: p.clone(),
            hash: files::hash("旧决定"),
        });
        r.context = "前置摘录".into();
        r.changes.local_refs = local_references(&r.materials()?, r.inputs.len());
        r.run.items[0].references = vec![1];
        r.run.items[1].references = vec![2];
        Ok(())
    })
    .unwrap();
    let v = inspect(&ctx, &id);
    let v = execute(
        &ctx,
        &id,
        &Request {
            version: v.version,
            input: Some(0),
            ..request("watch")
        },
    )
    .unwrap();
    let mut q = edit(&v, 0);
    q.fields.title = "改期".into();
    fs::write(&p, "更正一").unwrap();
    assert!(execute(&ctx, &id, &q).is_err());
    let poll = execute(&ctx, &id, &request("poll")).unwrap();
    assert!(poll.changed && poll.excerpt.is_empty() && poll.run.is_none());
    let v = inspect(&ctx, &id);
    let v = execute(
        &ctx,
        &id,
        &Request {
            version: v.version,
            ..request("ignore")
        },
    )
    .unwrap();
    assert!(!v.changed);
    fs::write(&p, "更正二").unwrap();
    let v = inspect(&ctx, &id);
    assert!(v.changed && v.excerpt == "更正二");
    assert!(!v.rows[0].affected && v.rows[1].affected);
    let v = execute(
        &ctx,
        &id,
        &Request {
            version: v.version,
            ..request("unwatch")
        },
    )
    .unwrap();
    assert!(!v.changed && !v.run.unwrap().watching);
}
#[test]
fn note_only_plain_paragraph_and_keep_surrounding_bytes() {
    let dir = tempfile::tempdir().unwrap();
    let (mut ctx, id) = seed(dir.path());
    let text = "# 纪要\r\n\r\n二楼开会\r\n\r\n- [ ] 备忘\r\n";
    let doc = library::create_document(ctx.data, "inbox", "纪要.md", text).unwrap();
    let root = library::project_root(ctx.data, "inbox").unwrap();
    ctx.ws = Some(crate::models::Workspace {
        root: root.clone(),
        db: dir.path().join("test.db"),
    });
    let mut link = Request {
        version: inspect(&ctx, &id).version,
        path: doc.path.clone(),
        root: root.to_str().unwrap().into(),
        hash: files::hash(text),
        line: 5,
        ..request("link")
    };
    assert!(execute(&ctx, &id, &link).is_err());
    link.line = 3;
    let v = execute(&ctx, &id, &link).unwrap();
    let mut q = edit(&v, 2);
    q.fields.body = "- [ ] 新建任务".into();
    assert!(execute(&ctx, &id, &q).is_err());
    q.fields.body = "三楼开会".into();
    let v = execute(&ctx, &id, &q).unwrap();
    let path = root.join(&doc.path);
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        text.replace("二楼", "三楼")
    );
    let mut undo = edit(&v, 2);
    undo.action = "undo".into();
    undo.undo = v.rows[2].undo.clone();
    fs::write(&path, text.replace("二楼", "人工调整")).unwrap();
    assert!(execute(&ctx, &id, &undo).is_err());
    assert!(fs::read_to_string(path).unwrap().contains("人工调整"));
}
#[test]
fn stale_generation_external_and_readonly_never_authorize() {
    let dir = tempfile::tempdir().unwrap();
    let (mut ctx, id) = seed(dir.path());
    let mut q = edit(&inspect(&ctx, &id), 1);
    q.fields.title = "编辑".into();
    ctx.generation += 1;
    assert!(execute(&ctx, &id, &q).is_err());
    let mut r = get(&db(ctx.data).unwrap(), &id).unwrap();
    r.run.read_only = true;
    assert!(view(&ctx, &r).is_err());
    r.run.read_only = false;
    r.grant = "external".into();
    assert!(view(&ctx, &r).is_err());
}
#[tokio::test]
async fn model_proposes_only_one_row_uses_exact_quote_and_never_writes() {
    use crate::work_agent::mock;
    let (_dir, state, server) = mock::setup().await;
    let (ctx, id) = seed(&state.data_dir);
    let v = inspect(&ctx, &id);
    let mut q = edit(&v, 1);
    let cfg = crate::settings(&state).unwrap().chat;
    q.model = cfg.model;
    q.address = cfg.base_url;
    q.action = "suggest".into();
    q.correction = "改至1月6日".into();
    let (result, _) = tokio::join!(suggest(&state, &id, &q), async {
        let (stream, body) = mock::receive(&server).await;
        assert!(!body.to_string().contains("三楼"));
        mock::reply(
            stream,
            200,
            mock::answer(&json!({"quote":"改至1月6日","patch":{"start":"2027-01-06"}}).to_string()),
        )
        .await;
    });
    assert_eq!(result.unwrap().suggested.unwrap().start, "2027-01-06");
    assert_eq!(inspect(&ctx, &id).rows[1].fields.start, "2027-01-05");
    let live = current(&ctx, &id, &q).unwrap();
    assert!(suggestion(&live, &q, json!({"quote":"臆造","patch":{"title":"改"}})).is_err());
    let response = suggestion(
        &live,
        &q,
        json!({"question":"哪一天？","patch":{"start":"2027-01-06"}}),
    )
    .unwrap();
    assert!(response.suggested.is_none() && !response.question.is_empty());
}

#[test]
fn legacy_journal_loads_without_grants_or_watches_after_restart() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let c = db(ctx.data).unwrap();
    c.execute("UPDATE runs SET record=json_remove(json_set(record,'$.session','previous'),'$.run.watching','$.run.duplicates','$.changes','$.research','$.authorization_generation','$.run.evidence') WHERE id=?",[&id]).unwrap();
    let loaded = list(ctx.data).unwrap();
    assert_eq!(loaded.len(), 1);
    assert!(!loaded[0].watching && !loaded[0].full && loaded[0].duplicates.is_empty());
    let v = inspect(&ctx, &id);
    assert_eq!(v.rows.len(), 2);
    assert!(v
        .rows
        .iter()
        .all(|r| r.error.is_empty() && r.undo.is_empty()));
    let mut q = edit(&v, 0);
    q.fields.title = "会议".into();
    q.version = "previous-session".into();
    assert!(execute(&ctx, &id, &q).is_err());
}
#[test]
fn second_delivery_finds_open_tasks_events_and_same_batch_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let mut r = get(&db(ctx.data).unwrap(), &id).unwrap();
    for item in &mut r.run.items {
        item.state = "pending".into()
    }
    let mut new = r.run.items[1].clone();
    new.title = "另一次".into();
    r.run.items.push(new.clone());
    r.run.items.push(new);
    assert_eq!(
        effects::duplicates(ctx.data, &r.run, &r.zone).unwrap(),
        vec![0, 1, 3]
    );
    r.run.items[1].start = "2027-01-06".into();
    r.run.items[0].start = "2027-01-05T14:30".into();
    assert_eq!(
        effects::duplicates(ctx.data, &r.run, &r.zone).unwrap(),
        vec![3]
    );
}
#[tokio::test]
async fn switching_away_and_back_disarms_queued_automatic_write() {
    let (_dir, state, _server) = crate::work_agent::mock::setup().await;
    let mut r = Record::new(
        Input {
            goal: "创建任务".into(),
            zone: "UTC".into(),
            full: true,
            auto: vec!["task".into()],
            ..Default::default()
        },
        vec![],
    )
    .unwrap();
    r.run.status = "review".into();
    r.run.items.push(Item {
        kind: "task".into(),
        state: "pending".into(),
        title: "准备".into(),
        ..Default::default()
    });
    r.ops.push(uid());
    insert(&state.data_dir, &r).unwrap();
    state.workspace_generation.store(2, Ordering::SeqCst);
    let data = state.data_dir.clone();
    let app = tauri::test::mock_builder()
        .manage(state)
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    assert!(apply(app.handle(), &data, &r.run.id, 1, vec![0])
        .await
        .is_err());
    assert!(personal_tasks::list(&data).unwrap().is_empty());
}
#[test]
fn two_changed_documents_one_review_and_only_cited_receipt_affected() {
    let dir = tempfile::tempdir().unwrap();
    let (mut ctx, id) = seed(dir.path());
    let root = library::project_root(ctx.data, "inbox").unwrap();
    ctx.ws = Some(crate::models::Workspace {
        root: root.clone(),
        db: dir.path().join("index.db"),
    });
    let a = library::create_document(ctx.data, "inbox", "A.md", "旧决定").unwrap();
    let b = library::create_document(ctx.data, "inbox", "B.md", "另一份").unwrap();
    change(ctx.data, &id, |r| {
        r.run.items[0].references = vec![1];
        for (n, doc, text) in [(1, &a, "旧决定"), (2, &b, "另一份")] {
            r.run.evidence.push(crate::work_agent::Evidence {
                id: n,
                root: root.display().to_string(),
                path: doc.path.clone(),
                document_id: doc.id.clone(),
                version: files::hash(text),
                ..Default::default()
            });
        }
        Ok(())
    })
    .unwrap();
    let v = inspect(&ctx, &id);
    assert_eq!(v.files.len(), 2);
    let v = execute(
        &ctx,
        &id,
        &Request {
            version: v.version,
            all: true,
            ..request("watch")
        },
    )
    .unwrap();
    fs::write(root.join(&a.path), "新决定").unwrap();
    fs::write(root.join(&b.path), "新说明").unwrap();
    assert!(execute(
        &ctx,
        &id,
        &Request {
            version: v.version,
            ..request("ignore")
        }
    )
    .is_err());
    let v = inspect(&ctx, &id);
    assert_eq!(v.count, 2);
    assert!(v.rows[0].affected && !v.rows[1].affected);
    assert!(v.excerpt.contains("新决定") && v.excerpt.contains("新说明"));
    let v = execute(
        &ctx,
        &id,
        &Request {
            version: v.version,
            ..request("ignore")
        },
    )
    .unwrap();
    assert_eq!(v.count, 0);
}

#[test]
fn pending_effects_of_another_work_already_claim_the_target() {
    let dir = tempfile::tempdir().unwrap();
    let mut r = Record::new(
        Input {
            goal: "预约".into(),
            zone: "Asia/Shanghai".into(),
            ..Default::default()
        },
        vec![],
    )
    .unwrap();
    r.run.status = "applying".into();
    r.run.items.push(Item {
        kind: "task".into(),
        state: "pending".into(),
        title: "预约复盘".into(),
        start: "2027-01-18".into(),
        ..Default::default()
    });
    insert(dir.path(), &r).unwrap();
    let mut other = r.run.clone();
    other.id = uid();
    change(dir.path(), &r.run.id, |journal| {
        assert_eq!(
            effects::duplicates(dir.path(), &other, &journal.zone)?,
            vec![0]
        );
        assert!(effects::duplicates(dir.path(), &journal.run, &journal.zone)?.is_empty());
        Ok(())
    })
    .unwrap();
}

#[test]
fn task_changed_to_a_series_cannot_be_rebased_or_undone_as_an_individual_task() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let mut q = edit(&inspect(&ctx, &id), 1);
    q.fields.title = "已改标题".into();
    let updated = execute(&ctx, &id, &q).unwrap();
    let old = personal_tasks::list(ctx.data).unwrap().pop().unwrap();
    let series = format!("{}\n\n<!--inkstone-series:v1 {} 7 1 4-->", old.content, old.id);
    personal_tasks::batch(ctx.data, &[personal_tasks::Change {
        id: old.id,
        expected_hash: old.hash,
        content: series.clone(),
    }]).unwrap();
    let v = inspect(&ctx, &id);
    assert!(v.rows[1].error.contains("重复规则"));
    assert!(v.rows[1].undo.is_empty());
    let mut changed = edit(&updated, 1);
    changed.version = v.version;
    changed.hash = files::hash(&series);
    changed.rebase = true;
    changed.fields.start = "2027-01-08".into();
    assert!(execute(&ctx, &id, &changed).is_err());
    changed.action = "undo".into();
    changed.undo = updated.rows[1].undo.clone();
    assert!(execute(&ctx, &id, &changed).is_err());
    assert_eq!(personal_tasks::list(ctx.data).unwrap()[0].content, series);
}

#[test]
fn file_references_follow_material_ids_not_names_or_empty_files() {
    let materials = vec![
        ("本次选段".into(), "旧摘录".into()),
        ("同名.md".into(), "第一版".into()),
        ("空白.md".into(), " \r\n".into()),
        ("同名.md".into(), "第二版".into()),
    ];
    assert_eq!(local_references(&materials, 3), vec![Some(2), None, Some(3)]);
    assert_eq!(local_references(&materials[1..], 3), vec![Some(1), None, Some(2)]);
    assert!(local_references(&materials, 0).is_empty());
}

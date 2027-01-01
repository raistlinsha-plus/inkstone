use super::*;
use crate::{calendar::global, library, personal_tasks};
use serde_json::json;
use std::fs;
use tests::{edit, inspect, request, seed};

fn list_available(ctx: &Context, id: &str) -> Vec<Candidate> {
    execute(
        ctx,
        id,
        &Request {
            version: inspect(ctx, id).version,
            ..request("discover")
        },
    )
    .unwrap()
    .candidates
}

fn pair(ctx: &Context, id: &str, c: &Candidate, source: Option<usize>) -> Request {
    Request {
        version: inspect(ctx, id).version,
        key: c.key.clone(),
        hash: c.hash.clone(),
        source,
        ..request("bind")
    }
}

fn add_task(data: &Path, title: &str) -> String {
    let task = uid();
    let meta = json!({"id":task,"waiting":true, "due":"2027-02-21","followOn":"2027-02-12"});
    personal_tasks::batch(
        data,
        &[personal_tasks::Change {
            id: task.clone(),
            expected_hash: String::new(),
            content: format!(
                "- [ ] {title} <!--inkstone-task:v1 {meta}-->\n\n<!--inkstone-reminder:v1-->"
            ),
        }],
    )
    .unwrap();
    task
}

#[test]
fn explicit_link_preserves_same_named_task_and_manual_fields_on_restart() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let other = add_task(ctx.data, "评审");
    let keep = add_task(ctx.data, "评审");
    let tasks = personal_tasks::list(ctx.data).unwrap();
    let old = &tasks.iter().find(|t| t.id == other).unwrap().content;
    let untouched = &tasks.iter().find(|t| t.id == keep).unwrap().content;
    let choices = list_available(&ctx, &id);
    assert_eq!(choices.len(), 2);
    let c = choices
        .iter()
        .find(|c| c.key == format!("task:{other}"))
        .unwrap();
    let link = pair(&ctx, &id, c, None);
    let bound = execute(&ctx, &id, &link).unwrap();
    assert_eq!(bound.rows.len(), 3);
    assert!(bound.rows[2].linked && !bound.rows[2].conflict);
    assert!(execute(&ctx, &id, &link).is_err());
    assert!(execute(&ctx, &id, &pair(&ctx, &id, c, None)).is_err());
    assert_eq!(list_available(&ctx, &id).len(), 1);
    let mut q = edit(&bound, 2);
    q.fields.start = "2027-02-27".into();
    let pending = change(ctx.data, &id, |r| reserve(&ctx, r, &q, "move")).unwrap();
    let live = Live::read(&ctx, &pending, &q.key).unwrap();
    let (_, raw) = live.encode(&q.fields, None).unwrap();
    live.write(&ctx, raw).unwrap();
    db(ctx.data)
        .unwrap()
        .execute(
            "UPDATE runs SET record=json_set(record,'$.session','previous') WHERE id=?",
            [&id],
        )
        .unwrap();
    list(ctx.data).unwrap();
    let resumed = inspect(&ctx, &id);
    assert!(!resumed.pending);
    assert_eq!(resumed.rows[2].fields, q.fields);
    let latest = personal_tasks::list(ctx.data).unwrap();
    assert_eq!(
        latest.iter().find(|t| t.id == other).unwrap().content,
        old.replace("02-21", "02-27")
    );
    assert_eq!(
        &latest.iter().find(|t| t.id == keep).unwrap().content,
        untouched
    );
    assert!(execute(&ctx, &id, &q).is_err());
    let mut reverse = edit(&resumed, 2);
    reverse.action = "undo".into();
    reverse.undo = resumed.rows[2].undo.clone();
    let undone = execute(&ctx, &id, &reverse).unwrap();
    assert_eq!(
        &personal_tasks::list(ctx.data)
            .unwrap()
            .iter()
            .find(|t| t.id == other)
            .unwrap()
            .content,
        old
    );
    let result = execute(
        &ctx,
        &id,
        &Request {
            version: undone.version,
            key: c.key.clone(),
            ..request("unlink")
        },
    )
    .unwrap();
    assert_eq!(result.rows.len(), 2);
    assert_eq!(list_available(&ctx, &id).len(), 2);
    reverse.version = result.version;
    assert!(execute(&ctx, &id, &reverse).is_err());
}

#[test]
fn restrict_link_to_open_eligible_records_and_refuse_stale_or_external_bind() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let ids = ["完成", "重复", "变化"].map(|n| add_task(ctx.data, n));
    let tasks = personal_tasks::list(ctx.data).unwrap();
    let choices = list_available(&ctx, &id);
    let c = choices.iter().find(|x| x.title == "变化").unwrap();
    let binding = pair(&ctx, &id, c, None);
    for (i, key) in ids.iter().enumerate() {
        let t = tasks.iter().find(|r| &r.id == key).unwrap();
        let content = match i {
            0 => t.content.replace("[ ]", "[x]"),
            1 => format!("{}\n\n<!--inkstone-series:v1 {key} 7 1 4-->", t.content),
            _ => t.content.replace("变化", "保存后变化"),
        };
        personal_tasks::batch(
            ctx.data,
            &[personal_tasks::Change {
                id: key.clone(),
                expected_hash: t.hash.clone(),
                content,
            }],
        )
        .unwrap();
    }
    assert!(execute(&ctx, &id, &binding).is_err());
    let latest = list_available(&ctx, &id);
    assert_eq!(latest.len(), 1);
    let valid = pair(&ctx, &id, &latest[0], None);
    change(ctx.data, &id, |r| {
        r.run.external = "other".into();
        Ok(())
    })
    .unwrap();
    assert!(execute(&ctx, &id, &valid).is_err());
    assert!(execute(&ctx, &id, &request("discover")).is_err());
}

#[test]
fn other_runs_event_and_all_day_keep_stable_identity_and_extension_fields() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let (_, other) = seed(dir.path());
    let calendar = global::personal_calendar(ctx.data).unwrap();
    let mut doc: serde_json::Value =
        serde_json::from_str(calendar.content.lines().nth(1).unwrap()).unwrap();
    let day = uid();
    let event = json!({"id": day,"title":"春游","allDay":true,"status":"planned","start":"2027-03-12","end":"2027-03-13","timeZone":"Asia/Shanghai","notes":"三楼 · 原决定","color":"fern"});
    let mut recurring = event.clone();
    recurring["id"] = uid().into();
    recurring["inkstoneSeries"] = json!({"count":2});
    doc["events"]
        .as_array_mut()
        .unwrap()
        .extend([event, recurring]);
    global::update_personal(
        ctx.data,
        &calendar.hash,
        &format!("~~~calendar\n{doc}\n~~~\n"),
    )
    .unwrap();
    let choices = list_available(&ctx, &id);
    assert_eq!(choices.len(), 3);
    let timed = choices
        .iter()
        .find(|c| c.kind == "event" && c.title == "评审")
        .unwrap();
    let bound = execute(&ctx, &id, &pair(&ctx, &id, timed, None)).unwrap();
    let mut move_event = edit(&bound, 2);
    move_event.fields.start = "2027-01-12T16:00".into();
    move_event.fields.end = "2027-01-12T17:00".into();
    execute(&ctx, &id, &move_event).unwrap();
    for _ in 0..3 {
        assert!(execute(&ctx, &id, &move_event).is_err());
    }
    let initial = inspect(&ctx, &other);
    assert!(initial.rows[0].conflict);
    assert_eq!(initial.rows[0].fields.body, "三楼 · 保留旧决定");
    let whole = choices.iter().find(|c| c.title == "春游").unwrap();
    let bound = execute(&ctx, &id, &pair(&ctx, &id, whole, None)).unwrap();
    assert!(bound.rows[3].all_day);
    let mut change = edit(&bound, 3);
    change.fields.start = "2027-03-13".into();
    assert!(execute(&ctx, &id, &change).is_err());
    change.fields.end = "2027-03-14".into();
    execute(&ctx, &id, &change).unwrap();
    let after = global::personal_calendar(ctx.data).unwrap();
    assert_eq!(after.content.matches(&day).count(), 1);
    assert!(after.content.contains("fern") && after.content.contains("2027-03-14"));
}

#[test]
fn explicit_source_marks_only_assigned_links_and_clears_on_unwatch() {
    let dir = tempfile::tempdir().unwrap();
    let (ctx, id) = seed(dir.path());
    let path = dir.path().canonicalize().unwrap().join("notice.md");
    fs::write(&path, "原通知").unwrap();
    change(ctx.data, &id, |r| {
        r.inputs.push(Source {
            path: path.clone(),
            hash: files::hash("原通知"),
        });
        Ok(())
    })
    .unwrap();
    let version = inspect(&ctx, &id).version;
    execute(
        &ctx,
        &id,
        &Request {
            version,
            all: true,
            ..request("watch")
        },
    )
    .unwrap();
    add_task(ctx.data, "待提醒");
    let [c]: [Candidate; 1] = list_available(&ctx, &id).try_into().ok().unwrap();
    assert!(execute(&ctx, &id, &pair(&ctx, &id, &c, Some(3))).is_err());
    let linked = execute(&ctx, &id, &pair(&ctx, &id, &c, Some(0))).unwrap();
    assert!(!linked.rows[2].affected);
    fs::write(&path, "周五改期").unwrap();
    let view = inspect(&ctx, &id);
    assert_eq!(view.sources[0].excerpt, "周五改期");
    assert!(view.rows[2].affected && !view.rows[1].affected);
    assert!(view.sources[0].before != view.sources[0].current);
    let mut apply = edit(&view, 2);
    apply.fields.start = "2027-02-26".into();
    apply.quote = "错误原句".into();
    assert!(execute(&ctx, &id, &apply).is_err());
    apply.quote = "周五改期".into();
    let updated = execute(&ctx, &id, &apply).unwrap();
    let cleared = execute(
        &ctx,
        &id,
        &Request {
            version: updated.version,
            ..request("unwatch")
        },
    )
    .unwrap();
    assert_eq!(cleared.rows[2].source, None);
    let basis = cleared.rows[2].basis.as_ref().unwrap();
    assert_eq!(basis.version, files::hash("周五改期"));
    assert_eq!(basis.quote, "周五改期");
    assert_eq!(basis.label, view.sources[0].label);
}

#[test]
fn same_report_independent_paragraphs_undo_keeps_other_edits() {
    let dir = tempfile::tempdir().unwrap();
    let (mut ctx, id) = seed(dir.path());
    let text = "# 周报\n\n本周进展\n\n下周安排\n";
    let note = library::create_document(ctx.data, "inbox", "周报.md", text).unwrap();
    let root = library::project_root(ctx.data, "inbox").unwrap();
    ctx.ws = Some(crate::models::Workspace {
        root: root.clone(),
        db: dir.path().join("test.db"),
    });
    for line in [3, 5] {
        let link = Request {
            version: inspect(&ctx, &id).version,
            path: note.path.clone(),
            root: root.display().to_string(),
            hash: files::hash(text),
            line,
            ..request("link")
        };
        execute(&ctx, &id, &link).unwrap();
    }
    let mut first = edit(&inspect(&ctx, &id), 2);
    first.fields.body = "第一项已确认".into();
    let v = execute(&ctx, &id, &first).unwrap();
    assert!(!v.rows[3].conflict);
    let mut second = edit(&v, 3);
    second.fields.body = "下一项待确认".into();
    let v = execute(&ctx, &id, &second).unwrap();
    let mut undo = edit(&v, 2);
    undo.action = "undo".into();
    undo.undo = v.rows[2].undo.clone();
    execute(&ctx, &id, &undo).unwrap();
    assert_eq!(
        fs::read_to_string(root.join(&note.path)).unwrap(),
        text.replace("下周安排", "下一项待确认")
    );
    let ambiguous = text
        .replace("下周安排", "下一项待确认")
        .replace("本周进展", "下一项待确认");
    fs::write(root.join(&note.path), ambiguous).unwrap();
    let v = inspect(&ctx, &id);
    assert!(v.rows[3].conflict && v.rows[3].undo.is_empty());
}

#[test]
fn oversized_replacement_is_rejected_before_reserving_or_writing_the_note() {
    let dir = tempfile::tempdir().unwrap();
    let (mut ctx, id) = seed(dir.path());
    let text = format!("a\n{}", "x".repeat(targets::MAX_NOTE_BYTES - 3));
    let note = library::create_document(ctx.data, "inbox", "边界.txt", &text).unwrap();
    let root = library::project_root(ctx.data, "inbox").unwrap();
    ctx.ws = Some(crate::models::Workspace {
        root: root.clone(),
        db: dir.path().join("test.db"),
    });
    let link = Request {
        version: inspect(&ctx, &id).version,
        path: note.path.clone(),
        root: root.display().to_string(),
        hash: files::hash(&text),
        line: 1,
        ..request("link")
    };
    let linked = execute(&ctx, &id, &link).unwrap();
    let mut apply = edit(&linked, 2);
    apply.fields.body = "中".into();
    assert!(execute(&ctx, &id, &apply).is_err());
    assert_eq!(fs::read_to_string(root.join(&note.path)).unwrap(), text);
    let record = get(&db(ctx.data).unwrap(), &id).unwrap();
    assert!(record.changes.pending.is_none());
    assert!(record.changes.latest.is_empty());
}

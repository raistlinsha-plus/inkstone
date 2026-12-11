use super::*;
use crate::{
    brief::{
        document, sources,
        write::tests::{edits, file, fixture, manual, save_job},
        Selected,
    },
    documents,
};

fn task(id: &str) -> String {
    format!("# 任务 📝\r\n\r\n- [ ] 提交验收清单 <!--inkstone-task:v1 {{\"id\":\"{id}\", \"due\" : \"2026-12-10\", \"slot\":{{\"start\":\"2026-12-09T15:00:00+08:00\",\"end\":\"2026-12-09T16:00:00+08:00\",\"zone\":\"Asia/Shanghai\"}}}}-->\r\n")
}

fn make_task(data: &Path, j: &Job, title: &str) -> (String, String) {
    let content = task(&uuid::Uuid::new_v4().to_string());
    let id = library::create_document(data, &j.project_id, title, &content)
        .unwrap()
        .id;
    (id, content)
}

fn commit(data: &Path, j: &Job, candidate: &TaskCandidate) -> Result<WriteReceipt, String> {
    reschedule(
        data,
        &j.id,
        &candidate.document_id,
        &candidate.expected_hash,
        vec![candidate.change.clone()],
    )
}

fn read(data: &Path, j: &Job, id: &str) -> String {
    read_note(data, &j.project_id, id).unwrap().content
}

fn next(data: &Path, job: &Job, report: &str, replacement: &str) -> Job {
    let mut j = job.clone();
    j.id = uuid::Uuid::new_v4().to_string();
    let target = document(data, &j.project_id, &j.target_id).unwrap();
    j.target_hash = target.hash;
    j.paragraphs = vec![target.paragraphs[0].clone()];
    let s = library::create_document(data, &j.project_id, &format!("{}.md", &j.id[..8]), report)
        .unwrap();
    let source = document(data, &j.project_id, &s.id).unwrap();
    j.reports = sources(
        data,
        &j.project_id,
        &j.target_id,
        &[Selected {
            document_id: s.id.clone(),
            hash: source.hash.clone(),
            excerpt_id: source.excerpts[0].id.clone(),
        }],
        None,
    )
    .unwrap()
    .reports;
    j.suggestions = vec![Suggestion {
        paragraph_id: j.paragraphs[0].id.clone(),
        replacement: replacement.into(),
        evidence: vec![Evidence {
            document_id: s.id,
            title: s.title,
            hash: source.hash,
            start_line: 1,
            end_line: 1,
            quote: report.into(),
        }],
    }];
    save_job(data, &j);
    j
}

#[test]
fn confirm_only_the_named_id_retry_after_draft_and_keep_the_slot() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let (id, body) = make_task(data, &j, "任务清单.md");
    let (similar, other) = make_task(data, &j, "另一份任务清单.md");
    let layout = serde_json::json!({"folders":["项目","项目/实施","其他"],"locations":{(id.clone()):"项目/实施",(similar.clone()):"其他"}});
    library::conn(data)
        .unwrap()
        .execute(
            "INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)",
            rusqlite::params![
                format!("workspace.layout.v1:{}", j.project_id),
                layout.to_string()
            ],
        )
        .unwrap();
    assert!(list(data, &j.id).is_err());
    let note = apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    let found = list(data, &j.id).unwrap();
    assert_eq!(found.len(), 2);
    let candidate = found.iter().find(|c| c.document_id == id).unwrap();
    assert_eq!(candidate.change.value, "2026-12-11");
    assert_eq!(candidate.before, "2026-12-10");
    assert_eq!(candidate.folder, "项目/实施");
    assert_eq!(
        found
            .iter()
            .find(|c| c.document_id == similar)
            .unwrap()
            .folder,
        "其他"
    );
    assert!(!candidate.linked);
    assert!(candidate.slot.is_some());
    let mut bad = candidate.change.clone();
    bad.value = "2026-12-13".into();
    assert!(reschedule(data, &j.id, &id, &candidate.expected_hash, vec![bad]).is_err());
    let ws = documents::library_workspace(data, &j.project_id).unwrap();
    let f = read_note(data, &j.project_id, &id).unwrap();
    documents::draft(&ws, data, &f.path, "新的草稿".into(), f.hash.clone()).unwrap();
    assert!(commit(data, &j, candidate).is_err());
    assert_eq!(receipts(data, &j.id).unwrap().len(), 1);
    documents::remove_draft(files::draft_path(data, &ws, &f.path), None, None).unwrap();
    let r = commit(data, &j, candidate).unwrap();
    assert_eq!(r.id, commit(data, &j, candidate).unwrap().id);
    assert_eq!(receipts(data, &j.id).unwrap().len(), 2);
    assert_eq!(
        read(data, &j, &id),
        body.replace("2026-12-10", "2026-12-11")
    );
    assert_eq!(read(data, &j, &similar), other);
    let view = calendar::refresh(data, &j.project_id).unwrap();
    let tasks = &view
        .documents
        .iter()
        .find(|d| d.document_id == id)
        .unwrap()
        .task_rows;
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0].date_field("due"), Some("2026-12-11"));
    assert_eq!(tasks[0].id(), candidate.change.task_id);
    assert!(undo(data, &note.id, false).is_err());
    assert_eq!(undo(data, &r.id, false).unwrap().status, "undone");
    assert_eq!(read(data, &j, &id), body);
    assert_eq!(undo(data, &note.id, false).unwrap().status, "undone");
}

#[test]
fn next_week_prefers_previous_binding_and_must_undo_from_the_latest_value() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let (id, body) = make_task(data, &j, "任务清单.md");
    apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    let r = commit(data, &j, &list(data, &j.id).unwrap()[0]).unwrap();
    let second = next(
        data,
        &j,
        "验收结论待复核，清单提交期限延至 12 月 14 日。",
        "验收结论待复核，清单提交期限延至 12 月 14 日。",
    );
    apply(data, &second.id, &second.target_hash, edits(&second, 1)).unwrap();
    let found = list(data, &second.id).unwrap();
    assert_eq!(found.len(), 1);
    assert!(found[0].linked);
    assert_eq!(found[0].change.value, "2026-12-14");
    let r2 = commit(data, &second, &found[0]).unwrap();
    assert!(undo(data, &r.id, false).is_err());
    assert_eq!(
        read(data, &j, &id),
        body.replace("2026-12-10", "2026-12-14")
    );
    let third = next(
        data,
        &second,
        "验收清单提交期限改到 12 月 11 日。",
        "验收清单提交期限改到 12 月 11 日。",
    );
    apply(data, &third.id, &third.target_hash, edits(&third, 1)).unwrap();
    let r3 = commit(data, &third, &list(data, &third.id).unwrap()[0]).unwrap();
    assert_eq!(
        read(data, &j, &id),
        body.replace("2026-12-10", "2026-12-11")
    );
    assert!(undo(data, &r.id, false).is_err());
    undo(data, &r3.id, false).unwrap();
    undo(data, &r2.id, false).unwrap();
    assert_eq!(
        read(data, &j, &id),
        body.replace("2026-12-10", "2026-12-11")
    );
    undo(data, &r.id, false).unwrap();
    assert_eq!(read(data, &j, &id), body);
}

#[test]
fn same_document_rechecks_new_hash_and_undo_of_note_can_keep_dates() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let with_task = format!(
        "{}\r\n\r\n{}",
        file(data, &j).content,
        task(&uuid::Uuid::new_v4().to_string())
    );
    manual(data, &j, &with_task);
    let hash = file(data, &j).hash;
    let note = apply(data, &j.id, &hash, edits(&j, 1)).unwrap();
    let c = list(data, &j.id).unwrap().remove(0);
    assert_ne!(c.expected_hash, hash);
    assert_eq!(c.expected_hash, file(data, &j).hash);
    assert!(reschedule(data, &j.id, &j.target_id, &hash, vec![c.change.clone()]).is_err());
    let r = commit(data, &j, &c).unwrap();
    undo(data, &note.id, true).unwrap();
    assert_eq!(
        file(data, &j).content,
        with_task.replace("2026-12-10", "2026-12-11")
    );
    let manual_change = with_task.replace("2026-12-10", "2026-12-25");
    manual(data, &j, &manual_change);
    assert!(undo(data, &r.id, false).is_err());
    assert_eq!(file(data, &j).content, manual_change);
}

#[test]
fn an_event_date_skipped_paragraph_completed_and_duplicate_tasks_are_not_candidates() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    make_task(data, &j, "清单.md");
    let only_event = next(
        data,
        &j,
        "验收改期到 12 月 11 日。",
        "验收改期到 12 月 11 日。",
    );
    apply(
        data,
        &only_event.id,
        &only_event.target_hash,
        edits(&only_event, 1),
    )
    .unwrap();
    assert!(list(data, &only_event.id).unwrap().is_empty());
    let t = fixture(data);
    let dup = task(&uuid::Uuid::new_v4().to_string());
    let done = task(&uuid::Uuid::new_v4().to_string()).replace("[ ]", "[x]");
    library::create_document(
        data,
        &t.project_id,
        "任务.md",
        &format!("{dup}\r\n{dup}\r\n{done}"),
    )
    .unwrap();
    apply(data, &t.id, &t.target_hash, edits(&t, 1)).unwrap();
    assert!(list(data, &t.id).unwrap().is_empty());
    let skipped = fixture(data);
    make_task(data, &skipped, "清单.md");
    apply(
        data,
        &skipped.id,
        &skipped.target_hash,
        vec![edits(&skipped, 2).pop().unwrap()],
    )
    .unwrap();
    assert!(list(data, &skipped.id).unwrap().is_empty());
}

#[test]
fn one_confirmation_changes_only_two_approved_fields_and_undo_preserves_later_edits() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let quote = "验收清单提交期限改为12月11日。报价跟进日改为12月13日。";
    let j = next(data, &j, quote, quote);
    let body=format!("{}\r\n- [ ] 跟进报价 <!--inkstone-task:v1 {{\"id\":\"{}\",\"waiting\":true,\"followOn\":\"2026-12-09\",\"due\":\"2026-12-22\"}}-->\r\n",task(&uuid::Uuid::new_v4().to_string()),uuid::Uuid::new_v4());
    let id = library::create_document(data, &j.project_id, "任务.md", &body)
        .unwrap()
        .id;
    apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    let found = list(data, &j.id).unwrap();
    assert_eq!(found.len(), 2);
    let r = reschedule(
        data,
        &j.id,
        &id,
        &found[0].expected_hash,
        found.iter().map(|c| c.change.clone()).collect(),
    )
    .unwrap();
    assert_eq!(r.changes.len(), 2);
    let updated = body
        .replace("2026-12-10", "2026-12-11")
        .replace(r#""followOn":"2026-12-09""#, r#""followOn":"2026-12-13""#);
    assert_eq!(read(data, &j, &id), updated);
    let ws = documents::library_workspace(data, &j.project_id).unwrap();
    let f = read_note(data, &j.project_id, &id).unwrap();
    let changed = updated.replace("2026-12-13", "2026-12-14");
    documents::save(&ws, data, &f.path, &changed, &f.hash).unwrap();
    assert!(undo(data, &r.id, false).unwrap().warning.is_some());
    assert_eq!(
        read(data, &j, &id),
        changed.replace("2026-12-11", "2026-12-10")
    );
}

#[test]
fn partial_failure_in_second_file_leaves_first_receipt_and_reopens_only_remaining_work() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let (id, first) = make_task(data, &j, "第一组任务.md");
    let (other, second) = make_task(data, &j, "第二组任务.md");
    apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    let selected = list(data, &j.id).unwrap();
    let first_choice = selected.iter().find(|item| item.document_id == id).unwrap();
    let second_choice = selected
        .iter()
        .find(|item| item.document_id == other)
        .unwrap();
    let first_receipt = commit(data, &j, first_choice).unwrap();
    library::trash(data, &other, false).unwrap();
    assert!(commit(data, &j, second_choice).is_err());
    assert_eq!(receipts(data, &j.id).unwrap().len(), 2);
    assert_eq!(
        read(data, &j, &id),
        first.replace("2026-12-10", "2026-12-11")
    );
    library::trash(data, &other, true).unwrap();
    let reopened = list(data, &j.id).unwrap();
    assert_eq!(reopened.len(), 1);
    assert_eq!(reopened[0].document_id, other);
    commit(data, &j, &reopened[0]).unwrap();
    assert_eq!(first_receipt.id, commit(data, &j, first_choice).unwrap().id);
    assert_eq!(receipts(data, &j.id).unwrap().len(), 3);
    assert_eq!(
        read(data, &j, &other),
        second.replace("2026-12-10", "2026-12-11")
    );
    assert!(list(data, &j.id).unwrap().is_empty());
}

#[test]
fn a_full_line_citation_does_not_authorize_a_skipped_or_disputed_deadline() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let mut j = fixture(data);
    make_task(data, &j, "任务.md");
    j.suggestions[1].replacement = "验收清单提交期限同步改为 12 月 11 日。".into();
    j.suggestions[1].evidence = j.suggestions[0].evidence.clone();
    save_job(data, &j);
    apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    assert!(list(data, &j.id).unwrap().is_empty());
    let j = fixture(data);
    make_task(data, &j, "下一周任务.md");
    let mut conflict = next(
        data,
        &j,
        "验收清单截止日改为 12 月 11 日。\n验收清单截止日改为 12 月 15 日。",
        "验收清单截止日改为 12 月 11 日。",
    );
    conflict.suggestions[0].evidence[0].quote = "验收清单截止日改为 12 月 11 日。".into();
    save_job(data, &conflict);
    apply(
        data,
        &conflict.id,
        &conflict.target_hash,
        edits(&conflict, 1),
    )
    .unwrap();
    assert!(list(data, &conflict.id).unwrap().is_empty());
}

#[test]
fn purging_a_target_retains_only_undo_for_the_other_document() {
    use crate::brief::lifecycle::tests::purge;
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let (task_id, body) = make_task(data, &j, "独立任务.md");
    let note = apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    let date = commit(data, &j, &list(data, &j.id).unwrap()[0]).unwrap();
    purge(data, &j.project_id, &j.target_id);
    assert!(undo(data, &note.id, true).is_err());
    let retired = get(data, &j.id).unwrap();
    assert_eq!(retired.target_title, "已删除的简报");
    assert!(retired.paragraphs.is_empty() && retired.reports.is_empty());
    assert_eq!(receipts(data, &j.id).unwrap().len(), 1);
    crate::assistant::validate_snapshot(&data.join("assistant.sqlite3")).unwrap();
    undo(data, &date.id, false).unwrap();
    assert_eq!(read(data, &j, &task_id), body);
    purge(data, &j.project_id, &task_id);
    assert!(get(data, &j.id).is_err());
}

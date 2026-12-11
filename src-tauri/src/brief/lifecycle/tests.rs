use super::*;
use crate::{
    assistant,
    brief::{
        current_sources, get,
        write::{
            apply, receipts,
            tests::{edits, fixture, save_job},
            undo,
        },
    },
    library, maintenance,
};

pub(crate) fn purge(data: &Path, project: &str, doc_id: &str) {
    library::trash(data, doc_id, false).unwrap();
    let preview = library::lifecycle::preview(data, project, doc_id).unwrap();
    let result = library::lifecycle::execute(
        data,
        project,
        doc_id,
        &preview.token,
        &uuid::Uuid::new_v4().to_string(),
        "删除",
    )
    .unwrap();
    assert_eq!(result.status, "completed", "{}", result.message);
}

#[test]
fn deleting_the_target_retires_a_plan_and_removes_original_text() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let mut job = fixture(data);
    job.status = "ready".into();
    job.suggestions.clear();
    save_job(data, &job);
    let other = fixture(data);
    purge(data, &job.project_id, &job.target_id);
    assert!(get(data, &job.id).is_err());
    assert!(receipts(data, &job.id).unwrap().is_empty());
    assert_eq!(get(data, &other.id).unwrap().paragraphs, other.paragraphs);
    library::lifecycle::recover(data).unwrap();
    assert!(get(data, &job.id).is_err());
}

#[test]
fn deleted_evidence_is_not_in_a_fresh_backup_and_undo_in_a_chinese_directory_still_works() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path().join("资料库 中文");
    std::fs::create_dir(&data).unwrap();
    let mut j = fixture(&data);
    j.brief = "内部指令不可留存".into();
    save_job(&data, &j);
    let note = apply(&data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    let backup = tmp.path().join("删除前.zip");
    maintenance::create_backup(&data, &backup).unwrap();
    let restored = tmp.path().join("预演 中文");
    maintenance::restore_backup(&backup, &restored, &data).unwrap();
    assert_eq!(get(&restored, &j.id).unwrap().reports, j.reports);
    assert_eq!(receipts(&restored, &j.id).unwrap()[0].id, note.id);
    purge(&data, &j.project_id, &j.reports[0].document_id);
    let retired = get(&data, &j.id).unwrap();
    assert!(
        retired.stale_sources
            && retired.suggestions.is_empty()
            && retired.reports.is_empty()
            && retired.paragraphs.is_empty()
    );
    assert!(current_sources(&data, &retired).is_err());
    let after = tmp.path().join("删除后.zip");
    let preview = tmp.path().join("恢复验证");
    maintenance::create_backup(&data, &after).unwrap();
    maintenance::restore_backup(&after, &preview, &data).unwrap();
    let raw: String = store(&preview)
        .unwrap()
        .query_row("SELECT job FROM brief_jobs WHERE id=?", [&j.id], |r| {
            r.get(0)
        })
        .unwrap();
    for secret in [
        &j.reports[0].document_id,
        &j.reports[0].text,
        &j.brief,
        &j.target_hash,
    ] {
        assert!(!raw.contains(secret));
    }
    assert_eq!(undo(&preview, &note.id, false).unwrap().status, "undone");
    assert_eq!(receipts(&data, &j.id).unwrap()[0].status, "applied");
    assert_eq!(undo(&data, &note.id, false).unwrap().status, "undone");
}

#[test]
fn old_stores_need_no_migration_and_bad_journal_links_fail_restore_validation() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let db = data.join("assistant.sqlite3");
    let old = assistant::open(data).unwrap();
    assert!(!table(&old, "brief_jobs").unwrap());
    assistant::validate_snapshot(&db).unwrap();
    purge_documents(data, &[("inbox".into(), uuid::Uuid::new_v4().to_string())]).unwrap();
    assert!(!table(&old, "brief_jobs").unwrap());
    old.execute_batch(
        "CREATE TABLE brief_jobs(id TEXT PRIMARY KEY,project TEXT NOT NULL,job TEXT NOT NULL)",
    )
    .unwrap();
    assistant::validate_snapshot(&db).unwrap();
    assert!(!table(&old, "brief_writes").unwrap());
    let j = fixture(data);
    apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    assistant::validate_snapshot(&db).unwrap();
    for sql in [
        "UPDATE brief_jobs SET job='{'",
        "UPDATE brief_jobs SET project='inbox'",
        "UPDATE brief_writes SET target='wrong-document'",
        "UPDATE brief_writes SET job='missing-owner'",
        "UPDATE brief_writes SET entry='broken'",
        "UPDATE brief_writes SET entry=json_set(entry,'$.receipt.status','impossible')",
    ] {
        let row: String = old
            .query_row("SELECT entry FROM brief_writes", [], |r| r.get(0))
            .unwrap();
        old.execute(sql, []).unwrap();
        assert!(assistant::validate_snapshot(&db).is_err(), "{sql}");
        save_job(data, &j);
        old.execute(
            "UPDATE brief_writes SET entry=?,target=?,job=?",
            params![row, j.target_id, j.id],
        )
        .unwrap();
    }
    assistant::validate_snapshot(&db).unwrap();
}

#[test]
fn draft_cleanup_lists_only_completed_removals_in_the_requested_existing_space() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let a = fixture(data);
    let b = fixture(data);
    purge(data, &a.project_id, &a.target_id);
    purge(data, &b.project_id, &b.target_id);
    let connection = library::conn(data).unwrap();
    let absent = uuid::Uuid::new_v4().to_string();
    let missing_space = uuid::Uuid::new_v4().to_string();
    for (project, id, phase) in [
        (&a.project_id, &absent, "prepared"),
        (&a.project_id, &absent, "committed"),
        (&a.project_id, &absent, "rolledBack"),
        (&a.project_id, &a.reports[0].document_id, "completed"),
        (&a.project_id, &a.target_id, "completed"),
        (&missing_space, &absent, "completed"),
    ] {
        connection.execute("INSERT INTO document_purges(id,document,project,phase,payload) VALUES (?,?,?,?, '')",
            params![uuid::Uuid::new_v4().to_string(),id,project,phase]).unwrap();
    }
    library::trash(data, &a.reports[0].document_id, false).unwrap();
    let catalog = data.join("library/catalog.sqlite3");
    let before = crate::files::hash(std::fs::read(&catalog).unwrap());
    assert_eq!(purged_ids(data, &a.project_id).unwrap(), vec![a.target_id]);
    assert_eq!(purged_ids(data, &b.project_id).unwrap(), vec![b.target_id]);
    assert!(purged_ids(data, &missing_space).unwrap().is_empty());
    assert!(purged_ids(data, "inbox").unwrap().is_empty());
    assert!(purged_ids(data, "").is_err());
    assert_eq!(before, crate::files::hash(std::fs::read(&catalog).unwrap()));
}

#[test]
fn a_completed_record_cannot_retire_a_restored_live_document() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let job = fixture(data);
    library::conn(data).unwrap().execute(
        "INSERT INTO document_purges(id,document,project,phase,payload) VALUES(?,?,?,'completed','')",
        params![uuid::Uuid::new_v4().to_string(),job.target_id,job.project_id],
    ).unwrap();
    library::lifecycle::recover(data).unwrap();
    assert_eq!(get(data, &job.id).unwrap().paragraphs, job.paragraphs);
    assert!(purged_ids(data, &job.project_id).unwrap().is_empty());
}

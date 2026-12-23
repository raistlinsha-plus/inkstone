use super::*;
use crate::{
    assistant_sources::TopicScope,
    brief::{
        current_sources,
        lifecycle::tests::purge,
        sources,
        write::{
            apply,
            tests::{edits, file, fixture, manual, save_job},
            undo,
        },
    },
};
use serde_json::json;

fn report(data: &Path, j: &Job, next: &str) {
    let f = read_note(data, &j.project_id, &j.reports[0].document_id).unwrap();
    let ws = documents::library_workspace(data, &j.project_id).unwrap();
    documents::save(&ws, data, &f.path, next, &f.hash).unwrap();
}

fn impacts(data: &Path, j: &Job) -> Vec<Impact> {
    scan(data, &j.project_id, &j.target_id).unwrap()
}

fn sample(data: &Path, topic: bool) -> Job {
    let mut j = fixture(data);
    if topic {
        publication(data, &j, 1);
        j.topic = Some(TopicScope {
            page_id: "topic-qa".into(),
            revision: 1,
        });
        let scoped = sources(data, &j.project_id, &j.target_id, &[], j.topic.as_ref()).unwrap();
        j.topic_title = scoped.topic_title;
        j.reports = scoped.reports;
        save_job(data, &j);
    }
    apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    assert!(impacts(data, &j).is_empty());
    j
}

// Minimal published snapshot, read with production authorization + citation checks.
fn publication(data: &Path, j: &Job, rev: i64) {
    let id = &j.reports[0].document_id;
    let current = read_note(data, &j.project_id, id).unwrap();
    let doc = library::get(data, id).unwrap();
    let input = json!({"documentId": id, "title":doc.title,"path":doc.path,"hash":current.hash});
    let mut quote = input.clone();
    quote["startLine"] = json!(1);
    quote["endLine"] = json!(1);
    quote["quote"] = json!(current.content.lines().next().unwrap());
    let payload = json!({"title":"栖湾核对","summary":"","aliases":[],"related":[],
        "sections":[{"heading":"验收","refs":[quote]}],"inputs":[input]});
    let policy = json!({"enabled":true,"documentIds":[id]});
    let db = rusqlite::Connection::open(data.join("wiki.sqlite3")).unwrap();
    db.execute_batch(
        "PRAGMA user_version=2;
      CREATE TABLE IF NOT EXISTS pages(space TEXT,id TEXT,current INTEGER,PRIMARY KEY(space,id));
      CREATE TABLE IF NOT EXISTS policies(space TEXT PRIMARY KEY,payload TEXT);
      CREATE TABLE IF NOT EXISTS revisions(space TEXT,page TEXT,revision INTEGER,payload TEXT);",
    )
    .unwrap();
    db.execute(
        "INSERT OR REPLACE INTO pages VALUES(?,'topic-qa',?)",
        params![j.project_id, rev],
    )
    .unwrap();
    db.execute(
        "INSERT OR REPLACE INTO policies VALUES(?,?)",
        params![j.project_id, policy.to_string()],
    )
    .unwrap();
    db.execute(
        "INSERT INTO revisions VALUES(?,'topic-qa',?,?)",
        params![j.project_id, rev, payload.to_string()],
    )
    .unwrap();
}

#[test]
fn direct_and_published_moved_numeric_negative_and_same_name() {
    for topic in [false, true] {
        for case in 0..4 {
            let dir = tempfile::tempdir().unwrap();
            let data = dir.path();
            let j = sample(data, topic);
            let original = j.suggestions[0].evidence[0].quote.clone();
            let changed = match case {
                0 => format!("新增导言。\n\n{original}\n\n许澄已完成演示环境准备。"),
                1 => original.replace("11 日", "14 日"),
                2 => "栖湾不再于 12 月 11 日验收。".into(),
                _ => {
                    let other = library::create_project(data, "另一项目").unwrap();
                    library::create_document(data, &other.id, "实施周报.md", "不应显示的同名内容")
                        .unwrap();
                    assert!(impacts(data, &j).is_empty());
                    "栖湾尚待复核。".into()
                }
            };
            let text = if case == 0 {
                changed
            } else {
                format!("{changed}\n\n许澄已完成演示环境准备。")
            };
            report(data, &j, &text);
            let rows = impacts(data, &j);
            assert_eq!(rows.len(), 1, "topic={topic}, case={case}");
            let hashes = HashMap::from([
                (
                    j.target_id.clone(),
                    read_note(data, &j.project_id, &j.target_id).unwrap().hash,
                ),
                (j.reports[0].document_id.clone(), files::hash(&text)),
            ]);
            assert!(dependencies(data, &j.project_id, &hashes)
                .unwrap()
                .contains(&(j.reports[0].document_id.clone(), j.target_id.clone(), false)));
            assert!(dependencies(data, "other", &hashes).unwrap().is_empty());
            let row = &rows[0];
            let reverse = related(data, &j.project_id, &j.reports[0].document_id).unwrap();
            assert_eq!(reverse.len(), 1);
            assert_eq!(reverse[0].target_id, j.target_id);
            assert_eq!(reverse[0].token, row.token);
            assert_eq!(
                row.paragraph.as_ref().unwrap().text,
                j.suggestions[0].replacement
            );
            assert_eq!(row.sources.len(), 1);
            let s = &row.sources[0];
            assert_eq!(s.document_id, j.reports[0].document_id);
            assert_eq!(s.state, if case == 0 { "moved" } else { "compare" });
            assert_eq!(
                s.text.as_deref(),
                text.lines().nth(if case == 0 { 2 } else { 0 })
            );
            assert_eq!(s.excerpt_id.is_some(), !topic);
            assert_eq!(row.can_keep, !topic);
            assert!(current_sources(data, &j).is_err());
            if topic {
                assert!(row.topic.as_ref().unwrap().stale);
                assert!(keep(data, &j.project_id, &j.target_id, &row.token).is_err());
            }
        }
    }
}

#[test]
fn topic_must_republish_then_revocation_removes_all_access() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let j = sample(data, true);
    report(data, &j, "验收改到 12 月 14 日。\n\n其他内容不变。");
    let row = impacts(data, &j).pop().unwrap();
    assert!(row.topic.unwrap().stale);
    publication(data, &j, 2);
    let current = impacts(data, &j).pop().unwrap();
    let topic = current.topic.unwrap();
    assert_eq!((topic.previous, topic.revision, topic.stale), (1, 2, false));
    assert_ne!(current.token, row.token);
    assert!(keep(data, &j.project_id, &j.target_id, &row.token).is_err());
    let db = rusqlite::Connection::open(data.join("wiki.sqlite3")).unwrap();
    db.execute(
        "UPDATE policies SET payload='{\"enabled\":true,\"documentIds\":[]}'",
        [],
    )
    .unwrap();
    assert!(impacts(data, &j).is_empty());
    assert!(keep(data, &j.project_id, &j.target_id, &current.token).is_err());
}

#[test]
fn hand_edits_or_duplicate_paragraphs_require_manual_selection_and_old_jobs_without_proof_are_hidden(
) {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let mut j = sample(data, false);
    let after = &j.suggestions[0].replacement;
    let saved = file(data, &j).content;
    report(data, &j, "清单改至 14 日。\n\n其他内容不变。");
    for change in [
        "我自己重新写过。".to_owned(),
        format!("{after}\r\n\r\n{after}"),
    ] {
        manual(data, &j, &saved.replace(after, &change));
        let row = impacts(data, &j).pop().unwrap();
        assert!(row.paragraph.is_none());
        assert!(!row.can_keep);
    }
    j.suggestions.clear();
    save_job(data, &j);
    assert!(impacts(data, &j).is_empty());
}

#[test]
fn confirmation_checks_current_versions_and_survives_backup_without_writing_a_note() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path().join("本机");
    std::fs::create_dir(&data).unwrap();
    let j = sample(&data, false);
    let saved = file(&data, &j).content;
    report(&data, &j, "新进展。\n\n准备就绪。");
    let row = impacts(&data, &j).pop().unwrap();
    report(&data, &j, "再次变化。\n\n准备就绪。");
    assert!(keep(&data, &j.project_id, &j.target_id, &row.token).is_err());
    let current = impacts(&data, &j).pop().unwrap();
    keep(&data, &j.project_id, &j.target_id, &current.token).unwrap();
    assert!(impacts(&data, &j).is_empty());
    assert_eq!(file(&data, &j).content, saved);
    let backup = dir.path().join("资料.zip");
    maintenance::create_backup(&data, &backup).unwrap();
    let copy = dir.path().join("预演");
    maintenance::restore_backup(&backup, &copy, &data).unwrap();
    assert!(impacts(&copy, &j).is_empty());
    report(&copy, &j, "恢复后新增变化。\n\n准备就绪。");
    assert_eq!(impacts(&copy, &j).len(), 1);
    undo(&copy, &current.receipt, false).unwrap();
    assert!(impacts(&copy, &j).is_empty());
    assert_eq!(file(&data, &j).content, saved);
}

#[test]
fn deleted_sources_no_longer_appear_and_undo_stays_available() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let j = sample(data, false);
    report(data, &j, "新进展。\n\n准备就绪。");
    let row = impacts(data, &j).pop().unwrap();
    purge(data, &j.project_id, &j.reports[0].document_id);
    assert!(impacts(data, &j).is_empty());
    assert!(keep(data, &j.project_id, &j.target_id, &row.token).is_err());
    undo(data, &row.receipt, false).unwrap();
}

#[test]
fn skipped_passages_and_duplicate_quotes_never_guess() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let j = sample(data, false);
    let quote = &j.suggestions[0].evidence[0].quote;
    report(data, &j, &format!("{quote}\n\n仅未采纳的第二段有修改。"));
    assert!(impacts(data, &j).is_empty());
    report(data, &j, &format!("{quote}\n\n{quote}"));
    let row = impacts(data, &j).pop().unwrap();
    assert_eq!(row.sources[0].state, "ambiguous");
    assert!(row.sources[0].line.is_none());
    assert!(!row.can_keep);
    ledger::forget(data, &j.id).unwrap();
    assert!(impacts(data, &j).is_empty());
}

use super::*;
use crate::{
    brief::{document, sources, store, Evidence, Selected, Suggestion},
    documents, library,
};
use rusqlite::params;

const OLD: &str = "验收暂定 12 月 10 日，上线日期待确认。";
const NEW: &str = "验收改至 12 月 11 日，上线日期仍待确认。";
const OLD_B: &str = "许澄正在准备演示环境。";
const NEW_B: &str = "许澄已完成演示环境准备。";
const SOURCE: &str =
    "验收改到 12 月 11 日，验收清单提交期限同步改为 12 月 11 日。\n\n许澄已完成演示环境准备。";

fn manuscript() -> String {
    format!("# 栖湾\r\n\r\n{OLD}\r\n\r\n{OLD_B}\r\n\r\n**对外口径** [详情](doc.md)\r\n\r\n![图](./a.png)\r\n\r\n| A | B |\r\n|---|---|\r\n| 一 | 二 |\r\n\r\n- [ ] 任务\r\n\r\n## 对照\r\n\r\n{OLD}")
}

pub(in crate::brief) fn save_job(data: &Path, j: &Job) {
    store(data)
        .unwrap()
        .execute(
            "INSERT OR REPLACE INTO brief_jobs (id,project,job) VALUES(?,?,?)",
            params![j.id, j.project_id, serde_json::to_string(j).unwrap()],
        )
        .unwrap();
}

pub(in crate::brief) fn fixture(data: &Path) -> Job {
    let space = library::create_project(
        data,
        &format!("简报试验{}", &uuid::Uuid::new_v4().to_string()[..8]),
    )
    .unwrap()
    .id;
    let target = library::create_document(data, &space, "每周简报.md", &manuscript()).unwrap();
    let source = library::create_document(data, &space, "实施周报.md", SOURCE).unwrap();
    let note = document(data, &space, &source.id).unwrap();
    let reports = sources(
        data,
        &space,
        &target.id,
        &[Selected {
            document_id: source.id.clone(),
            hash: note.hash.clone(),
            excerpt_id: note.excerpts[0].id.clone(),
        }],
        None,
    )
    .unwrap()
    .reports;
    let draft = document(data, &space, &target.id).unwrap();
    let paragraphs: Vec<_> = draft
        .paragraphs
        .into_iter()
        .filter(|p| p.text == OLD || p.text == OLD_B)
        .take(2)
        .collect();
    assert_eq!(paragraphs.len(), 2);
    let suggestions = paragraphs
        .iter()
        .zip([NEW, NEW_B])
        .enumerate()
        .map(|(i, (p, s))| {
            let line = 1 + i * 2;
            Suggestion {
                paragraph_id: p.id.clone(),
                replacement: s.into(),
                evidence: vec![Evidence {
                    document_id: source.id.clone(),
                    title: source.title.clone(),
                    hash: note.hash.clone(),
                    start_line: line,
                    end_line: line,
                    quote: SOURCE.lines().nth(line - 1).unwrap().into(),
                }],
            }
        })
        .collect();
    let j = Job {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: space,
        target_id: target.id,
        target_title: target.title,
        target_hash: draft.hash,
        paragraphs,
        suggestions,
        reports,
        status: "review".into(),
        ..Default::default()
    };
    save_job(data, &j);
    j
}

pub(in crate::brief) fn edits(j: &Job, n: usize) -> Vec<Edit> {
    j.suggestions
        .iter()
        .take(n)
        .map(|s| Edit {
            paragraph_id: s.paragraph_id.clone(),
            replacement: s.replacement.clone(),
        })
        .collect()
}

pub(super) fn file(data: &Path, j: &Job) -> FileData {
    read_note(data, &j.project_id, &j.target_id).unwrap()
}

pub(super) fn manual(data: &Path, j: &Job, content: &str) {
    let f = file(data, j);
    let ws = documents::library_workspace(data, &j.project_id).unwrap();
    documents::save(&ws, data, &f.path, content, &f.hash).unwrap();
}

#[test]
fn selected_bytes_only_idempotent_reopen_undo_then_forget() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let first = apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap();
    assert_eq!(first.status, "applied");
    assert_eq!(first.changes.len(), 1);
    assert_eq!(file(data, &j).content, manuscript().replacen(OLD, NEW, 1));
    assert_eq!(
        apply(data, &j.id, &j.target_hash, edits(&j, 1)).unwrap().id,
        first.id
    );
    assert!(apply(data, &j.id, &j.target_hash, edits(&j, 2)).is_err());
    let reopened = review(data, &j.id).unwrap();
    assert!(reopened.conflicts.is_empty());
    assert_eq!(reopened.receipts.len(), 1);
    assert_eq!(
        undo(data, &reopened.receipts[0].id, false).unwrap().status,
        "undone"
    );
    assert_eq!(file(data, &j).content, manuscript());
    assert_eq!(undo(data, &first.id, false).unwrap().status, "undone");
    assert_eq!(
        apply(data, &j.id, &j.target_hash, edits(&j, 1))
            .unwrap()
            .status,
        "undone"
    );
    ledger::forget(data, &j.id).unwrap();
    assert!(get(data, &j.id).is_err());
    assert!(receipts(data, &j.id).unwrap().is_empty());
    assert_eq!(file(data, &j).content, manuscript());
}

#[test]
fn conflict_requires_new_hash_and_never_overwrites_the_edited_paragraph() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let manuscript = manuscript().replace(OLD_B, "这里已经手动修订。");
    manual(data, &j, &manuscript);
    let view = review(data, &j.id).unwrap();
    assert_eq!(view.conflicts.len(), 1);
    assert_eq!(view.conflicts[0].current, "这里已经手动修订。");
    assert!(apply(data, &j.id, &j.target_hash, edits(&j, 1)).is_err());
    assert!(apply(data, &j.id, &view.target_hash, edits(&j, 2)).is_err());
    assert!(receipts(data, &j.id).unwrap().is_empty());
    let r = apply(data, &j.id, &view.target_hash, edits(&j, 1)).unwrap();
    let later = format!("我添加了导语。\r\n\r\n{}", manuscript.replacen(OLD, NEW, 1));
    manual(data, &j, &later);
    undo(data, &r.id, false).unwrap();
    assert_eq!(file(data, &j).content, later.replacen(NEW, OLD, 1));
}

#[test]
fn partial_undo_preserves_subsequent_edits_and_explains_skipped_changes() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let r = apply(data, &j.id, &j.target_hash, edits(&j, 2)).unwrap();
    let later = file(data, &j).content.replace(NEW_B, "人工修订，保留。");
    manual(data, &j, &later);
    let undone = undo(data, &r.id, false).unwrap();
    assert!(undone.warning.unwrap().contains("1 处"));
    assert_eq!(file(data, &j).content, later.replacen(NEW, OLD, 1));
}

#[test]
fn rejected_draft_stale_evidence_and_unknown_paragraph_never_write() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let f = file(data, &j);
    let ws = documents::library_workspace(data, &j.project_id).unwrap();
    let mut bad = edits(&j, 1);
    bad[0].paragraph_id = "not-the-selected-paragraph".into();
    assert!(apply(data, &j.id, &f.hash, bad).is_err());
    documents::draft(&ws, data, &f.path, "尚未保存的稿件".into(), f.hash.clone()).unwrap();
    assert!(apply(data, &j.id, &f.hash, edits(&j, 1)).is_err());
    documents::remove_draft(files::draft_path(data, &ws, &f.path), None, None).unwrap();
    let source = read_note(data, &j.project_id, &j.reports[0].document_id).unwrap();
    documents::save(&ws, data, &source.path, "证据已失效。", &source.hash).unwrap();
    assert!(apply(data, &j.id, &f.hash, edits(&j, 1)).is_err());
    assert_eq!(file(data, &j).content, manuscript());
    assert!(receipts(data, &j.id).unwrap().is_empty());
}

#[test]
fn interrupted_commit_or_undo_is_resolved_from_disk_without_replaying() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let j = fixture(data);
    let mut intent = Entry::new(
        &j,
        &j.target_id,
        &j.target_title,
        "note",
        "k".into(),
        vec![],
    );
    let changed = manuscript().replacen(OLD, NEW, 1);
    intent.pending = Some(ledger::Intent {
        before: j.target_hash.clone(),
        after: files::hash(&changed),
        undo: false,
        warning: None,
    });
    ledger::put(data, &intent).unwrap();
    assert!(history(data, &j.id).unwrap().is_empty());
    ledger::put(data, &intent).unwrap();
    manual(data, &j, "不符合前后值的手改。");
    assert_eq!(receipts(data, &j.id).unwrap()[0].status, "uncertain");
    assert!(undo(data, &intent.receipt.id, false).is_err());
    assert_eq!(file(data, &j).content, "不符合前后值的手改。");
    manual(data, &j, &changed);
    let mut applied = history(data, &j.id).unwrap().remove(0);
    assert_eq!(applied.receipt.status, "applied");
    applied.pending = Some(ledger::Intent {
        before: files::hash(&changed),
        after: j.target_hash.clone(),
        undo: true,
        warning: None,
    });
    ledger::put(data, &applied).unwrap();
    assert_eq!(receipts(data, &j.id).unwrap()[0].status, "applied");
    ledger::put(data, &applied).unwrap();
    manual(data, &j, &manuscript());
    assert_eq!(receipts(data, &j.id).unwrap()[0].status, "undone");
    assert_eq!(file(data, &j).content, manuscript());
}

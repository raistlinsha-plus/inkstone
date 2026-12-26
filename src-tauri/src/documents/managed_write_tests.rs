//! Reproduce the two-process interleaving observed during the architecture
//! review, not two tasks that share Inkstone's per-file mutex.
use super::*;
use std::{cell::RefCell, process::Command};

thread_local! {
    static BEFORE_COMMIT: RefCell<Option<Box<dyn FnOnce()>>> = const { RefCell::new(None) };
}
pub(super) fn pause_before_commit() {
    let hook = BEFORE_COMMIT.with(RefCell::take);
    if let Some(action) = hook {
        action()
    }
}

#[test]
fn same_base_two_processes() {
    const KEY: &str = "INKSTONE_MANAGED_TEST_DIRECTORY";
    if let Some(root) = std::env::var_os(KEY) {
        let data = Path::new(&root);
        assert!(data
            .canonicalize()
            .unwrap()
            .starts_with(std::env::temp_dir().canonicalize().unwrap()));
        assert_eq!(
            fs::read_to_string(data.join("review-only")).unwrap(),
            "isolated-fixture"
        );
        let project = std::env::var("INKSTONE_MANAGED_TEST_PROJECT").unwrap();
        let path = std::env::var("INKSTONE_MANAGED_TEST_PATH").unwrap();
        let ws = library_workspace(data, &project).unwrap();
        save(&ws, data, &path, "B", &files::hash("initial")).unwrap();
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    fs::write(data.join("review-only"), "isolated-fixture").unwrap();
    let project = library::create_project(data, "isolated").unwrap().id;
    let doc = library::create_document(data, &project, "review.md", "initial").unwrap();
    let ws = library_workspace(data, &project).unwrap();
    let mut writer = Command::new(std::env::current_exe().unwrap());
    writer
        .args([
            "--exact",
            "documents::managed_write_tests::same_base_two_processes",
            "--nocapture",
        ])
        .env(KEY, data)
        .env("INKSTONE_MANAGED_TEST_PROJECT", &project)
        .env("INKSTONE_MANAGED_TEST_PATH", &doc.path);
    let target = ws.root.join(&doc.path);
    BEFORE_COMMIT.with(|hook| {
        hook.replace(Some(Box::new(move || {
            let child = writer.output().unwrap();
            assert!(
                child.status.success(),
                "{}",
                String::from_utf8_lossy(&child.stderr)
            );
            assert_eq!(fs::read_to_string(target).unwrap(), "B");
        })))
    });
    let result = save(&ws, data, &doc.path, "A", &files::hash("initial"));
    assert_eq!(fs::read_to_string(ws.root.join(doc.path)).unwrap(), "B");
    assert!(matches!(result,Err(e) if e.starts_with("CONFLICT:")));
}

#[test]
fn clean_only_rechecks_draft_created_after_body_preflight() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let doc = library::create_document(data, "inbox", "tasks.md", "initial").unwrap();
    let ws = library_workspace(data, "inbox").unwrap();
    let hash = files::hash("initial");
    let path = doc.path.clone();
    let editor = ws.clone();
    let parent = data.to_owned();
    BEFORE_COMMIT.with(|hook| {
        hook.replace(Some(Box::new(move || {
            draft_checked(
                &editor,
                &parent,
                &path,
                "pending edit".into(),
                files::hash("initial"),
                None,
            )
            .unwrap();
        })))
    });
    let result = save_if_clean(&ws, data, &doc.path, "appended", &hash);
    assert!(matches!(result, Err(e) if e.contains("待恢复的编辑草稿")));
    let reopened = read(&ws, data, &doc.path).unwrap();
    assert_eq!(reopened.content, "initial");
    let pending = reopened.draft.unwrap();
    assert_eq!(pending.content, "pending edit");
    assert_eq!(pending.base_hash, hash);

    // The editor can still resolve this draft. Only then can the action retry.
    let saved = save(&ws, data, &doc.path, &pending.content, &hash).unwrap();
    save_if_clean(&ws, data, &doc.path, "pending edit + task", &saved.hash).unwrap();
    let reopened = read(&ws, data, &doc.path).unwrap();
    assert_eq!(reopened.content, "pending edit + task");
    assert!(reopened.draft.is_none());
}

#[test]
fn clean_only_rejects_corrupt_slots_and_retires_only_exact_disk_duplicates() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let doc = library::create_document(data, "inbox", "tasks.md", "initial").unwrap();
    let ws = library_workspace(data, "inbox").unwrap();
    let hash = files::hash("initial");
    let slot = files::draft_path(data, &ws, &doc.path);
    fs::create_dir_all(slot.parent().unwrap()).unwrap();
    fs::write(&slot, b"broken").unwrap();
    assert!(save_if_clean(&ws, data, &doc.path, "appended", &hash).is_err());
    assert_eq!(fs::read_to_string(&slot).unwrap(), "broken");
    assert_eq!(
        fs::read_to_string(ws.root.join(&doc.path)).unwrap(),
        "initial"
    );

    fs::remove_file(&slot).unwrap();
    draft_checked(&ws, data, &doc.path, "initial".into(), hash.clone(), None).unwrap();
    save_if_clean(&ws, data, &doc.path, "appended", &hash).unwrap();
    assert!(!slot.exists());
    let reopened = read(&ws, data, &doc.path).unwrap();
    assert_eq!(reopened.content, "appended");
    assert!(reopened.draft.is_none());
}

#[test]
fn rechecks_space_membership_path_and_readiness_before_replacing_bytes() {
    for action in ["archive", "trash", "replace-id", "move", "path"] {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let project = library::create_project(data, "archive test").unwrap().id;
        let doc = library::create_document(data, &project, "meeting.md", "initial").unwrap();
        let ws = library_workspace(data, &project).unwrap();
        let target = ws.root.join(&doc.path);
        let parent = data.to_owned();
        let id = doc.id.clone();
        BEFORE_COMMIT.with(|hook| {
            hook.replace(Some(Box::new(move || match action {
                "archive" => {
                    crate::organization::change_layout(
                        &parent,
                        project,
                        Some("archive".into()),
                        Some("true".into()),
                        None,
                    )
                    .unwrap();
                }
                "trash" => library::trash(&parent, &id, false).unwrap(),
                _ => {
                    let sql = match action {
                        "replace-id" => "UPDATE documents SET id='different' WHERE id=?",
                        "move" => "UPDATE documents SET project='inbox' WHERE id=?",
                        "path" => "UPDATE documents SET path='new.md' WHERE id=?",
                        _ => unreachable!(),
                    };
                    library::conn(&parent).unwrap().execute(sql, [&id]).unwrap();
                }
            })))
        });
        assert!(
            save_if_clean(&ws, data, &doc.path, "after", &files::hash("initial")).is_err(),
            "{action}"
        );
        assert_eq!(fs::read_to_string(target).unwrap(), "initial");
    }
}

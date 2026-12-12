use super::*;
use serde_json::json;

fn task(title: &str, due: &str) -> String {
    format!(
        "- [ ] {title} <!--inkstone-task:v1 {}-->",
        json!({"id":Uuid::new_v4().to_string(),"due":due})
    )
}
fn seed(data: &Path, name: &str, text: &str, rows: serde_json::Value) -> Review {
    let d = library::create_document(data, "inbox", name, text).unwrap();
    let j = Review {
        id: Uuid::new_v4().to_string(),
        source: d.id.clone(),
        project: "inbox".into(),
        hash: note(data, "inbox", &d.id).unwrap().1.hash,
        items: items(rows, text).unwrap(),
    };
    store(data)
        .unwrap()
        .execute(
            "INSERT INTO meeting_reviews VALUES(?,?,?,?,?)",
            params![
                j.id,
                j.project,
                j.source,
                j.hash,
                serde_json::to_string(&j).unwrap()
            ],
        )
        .unwrap();
    j
}
#[test]
fn two_meetings_preserve_manual_edits_and_unconfirmed_items() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let old = task("验收清单", "2026-12-13");
    let d = library::create_document(data, "inbox", "行动.md", &old).unwrap();
    let first = "验收清单截止日改为2026-12-14。\n许澄在2026-12-16前补齐演示截图。\n上线时间待定。";
    let j = seed(
        data,
        "第一周.md",
        first,
        json!({"items":[
        {"kind":"action","title":"验收清单","quote":first.lines().next().unwrap(),"due":"2026-12-14"},
        {"kind":"action","title":"补齐演示截图","quote":first.lines().nth(1).unwrap(),"due":"2026-12-16","owner":"许澄"},
        {"kind":"open","title":"上线时间","quote":"上线时间待定。"}]}),
    );
    let row = calendar::tasks::rows(&old).pop().unwrap();
    let target = || {
        Some(writes::Target {
            document_id: d.id.clone(),
            task_id: row.id().into(),
            hash: files::hash(&old),
        })
    };
    writes::apply(data, &j.id, 0, target()).unwrap();
    writes::apply(data, &j.id, 0, target()).unwrap();
    writes::apply(data, &j.id, 1, None).unwrap();
    writes::apply(data, &j.id, 1, None).unwrap();
    assert!(writes::apply(data, &j.id, 2, None).is_err());
    assert_eq!(candidates(data, "inbox").unwrap().len(), 2);
    let f = note(data, "inbox", &d.id).unwrap().1;
    let ws = documents::library_workspace(data, "inbox").unwrap();
    documents::save_if_clean(
        &ws,
        data,
        &d.path,
        &f.content.replace("[ ]", "[x]"),
        &f.hash,
    )
    .unwrap();
    assert!(writes::undo(data, &j.id, 0).is_err());
    let next = "有人提议截图延期至2026-12-21，尚未确认。";
    let j2 = seed(
        data,
        "第二周.md",
        next,
        json!({"items":[{"kind":"action","title":"截图改期","quote":next,"due":"2026-12-21"}]}),
    );
    assert!(j2.items[0].kind == Kind::Open);
    let v = view(data, "inbox", &j2.source, &Default::default()).unwrap();
    assert_eq!(v.previous[0].tasks.len(), 1);
    assert_eq!(v.previous[0].open, ["上线时间"]);
    writes::undo(data, &j.id, 1).unwrap();
    writes::undo(data, &j.id, 1).unwrap();
    assert_eq!(candidates(data, "inbox").unwrap().len(), 1);
    library::trash(data, &j.source, false).unwrap();
    assert!(writes::apply(data, &j.id, 0, target()).is_err());
    assert!(view(data, "inbox", &j2.source, &Default::default())
        .unwrap()
        .previous
        .is_empty());
}
#[tokio::test]
#[ignore = "uses the explicitly configured chat service with 24 fictional meeting notes"]
async fn configured_meeting_panel() {
    use crate::{credentials, evaluation_v086 as ev};
    use std::io::Write;
    let file =
        std::env::var("INKSTONE_MEETING_PANEL_REPORT").expect("explicit new report path required");
    let mut out = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(file)
        .unwrap();
    let panel = match std::env::var("INKSTONE_MEETING_PANEL").as_deref() {
        Ok("confirmation") => include_str!("../../../evals/v1.12.0/confirmation.json"),
        _ => include_str!("../../../evals/v1.12.0/meetings.json"),
    };
    let cases: Vec<serde_json::Value> = serde_json::from_str(panel).unwrap();
    let cfg = ev::saved_settings().unwrap();
    for (n, k) in cases.iter().enumerate() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let state = ev::isolated_state(data, cfg.clone(), credentials::CredentialReader::default())
            .unwrap();
        let text = k["text"].as_str().unwrap();
        let doc = library::create_document(
            data,
            "inbox",
            &format!("{}.md", k["title"].as_str().unwrap()),
            text,
        )
        .unwrap();
        let v = view(data, "inbox", &doc.id, &cfg.chat).unwrap();
        let result = ev::CREDENTIAL_DIRECTORY
            .scope(
                ev::saved_credential_directory().unwrap(),
                extract(&state, "inbox", &doc.id, &v.hash, &v.profile),
            )
            .await;
        let record = match result {
            Ok(j) => json!({"case":n+1,"group":k["group"],"items":j.items}),
            Err(e) => {
                json!({"case":n+1,"group":k["group"],"error":if e.contains("引用")||e.contains("事项"){"invalid-evidence"}else{"service-or-state"}})
            }
        };
        writeln!(out, "{}", record).unwrap();
        out.flush().unwrap();
    }
}

#[test]
fn changed_minutes_require_new_review_and_earlier_writes_can_be_undone() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let old = task("验收清单", "2026-12-13");
    let target =
        library::create_document(data, "inbox", "清单.md", &format!("# Tracker\r\n{old}\r\n"))
            .unwrap();
    let text = "会议确认验收清单截止日改为2026-12-14。";
    let j = seed(
        data,
        "会议.md",
        text,
        json!({"items":[{"kind":"action","title":"验收清单","due":"2026-12-14","quote":text}]}),
    );
    let (_, original) = note(data, "inbox", &target.id).unwrap();
    let applied = |job: &Review, hash: &str| {
        writes::apply(
            data,
            &job.id,
            0,
            Some(writes::Target {
                document_id: target.id.clone(),
                task_id: calendar::tasks::rows(&old)[0].id().to_string(),
                hash: hash.into(),
            }),
        )
    };
    applied(&j, &original.hash).unwrap();
    let ws = documents::library_workspace(data, "inbox").unwrap();
    let (source, f) = note(data, "inbox", &j.source).unwrap();
    documents::save_if_clean(
        &ws,
        data,
        &source.path,
        "会议确认验收清单截止日改为2026-12-21。",
        &f.hash,
    )
    .unwrap();
    assert!(applied(&j, &original.hash).is_err());
    let updated = view(data, "inbox", &j.source, &Default::default()).unwrap();
    assert!(updated.review.is_none());
    assert_eq!(updated.earlier.len(), 1);
    writes::undo(data, &j.id, 0).unwrap();
    assert_eq!(
        note(data, "inbox", &target.id).unwrap().1.content,
        original.content
    );
    purge_documents(data, &[(j.project.clone(), j.source.clone())]).unwrap();
    assert!(read_review(&store(data).unwrap(), &j.id).is_err());
    assert!(receipts(&store(data).unwrap(), &j.id).unwrap().is_empty());
}
#[test]
fn followup_refuses_unlocatable_quotes_and_never_guesses_dates() {
    let text = "甲组核对三项设备。\n有人提议挪到2026-12-24，尚未确认。";
    assert!(items(
        json!({"items":[{"kind":"action","title":"设备","quote":"四项设备"}]}),
        text
    )
    .is_err());
    assert!(items(
        json!({"items":[{"kind":"action","title":"设备","quote":"核对","due":"2026-12-24"}]}),
        text
    )
    .unwrap()[0]
        .due
        .is_none());
    assert!(!allowed_date("会议在2024年5月8日", "2026-05-08"));
    let text = "有人提议把清单改到2026-12-21，尚未确认。";
    let rows=items(json!({"items":[{"kind":"action","title":"清单改期","quote":"清单改到2026-12-21","due":"2026-12-21"}]}),text).unwrap();
    assert_eq!(rows[0].kind, Kind::Open);
}

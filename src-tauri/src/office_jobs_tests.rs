use super::*;
use crate::{credentials, evaluation_v086, models::Provider};
const BRIEF: &str =
    "请用这两份周报准备30分钟接口交接会的议程、行动和邀请；不要虚构会议时间或负责人。";
const REPORTS:[(&str,&str);2]=[
    ("合成云雀接口周报.md","# 云雀接口周报\n云雀导出接口已通过格式验收，仍需确认旧客户端的兼容窗口。\n记录人：接口小组。"),
    ("合成苔石支持周报.md","# 苔石支持周报\n苔石支持组收集到四条离线反馈，尚未完成去重。\n下周支持排班待确认。"),
];
fn setup(data: &Path, p: &Provider) -> Job {
    let ids = REPORTS
        .iter()
        .map(|(name, body)| {
            library::create_document(data, "inbox", name, body)
                .unwrap()
                .id
        })
        .collect();
    plan(
        data,
        "inbox".into(),
        ids,
        None,
        BRIEF.into(),
        30,
        false,
        p,
        &[],
    )
    .unwrap()
}
fn proposal() -> Value {
    json!({"agenda":[{"minutes":10,"title":"核对接口兼容窗口"},{"minutes":20,"title":"梳理离线反馈"}],"invitation":"请带上反馈清单参加交接会。","actions":["复核旧客户端的兼容窗口","将四条离线反馈去重"],"facts":[{"source":1,"quote":"仍需确认旧客户端的兼容窗口"},{"source":2,"quote":"苔石支持组收集到四条离线反馈，尚未完成去重。"}]})
}
#[test]
fn model_cannot_invent_evidence_ignore_a_report_or_change_duration() {
    let dir = tempfile::tempdir().unwrap();
    let j = setup(dir.path(), &Default::default());
    let make = |v| material(&j, v, "turn".into(), "candidate".into());
    let m = make(proposal()).unwrap();
    assert_eq!(m.sources.len(), 2);
    assert!(m.sources[0].id.ends_with(":2-2"));
    assert!(m.agenda.contains("inkstone-source:v1/"));
    let mut informational = proposal();
    informational["actions"] = json!([]);
    let informational = make(informational).unwrap();
    assert!(informational.actions.is_empty());
    assert!(!informational.answer.contains("## 建议行动"));
    let mut wrong = proposal();
    wrong["agenda"][1]["minutes"] = json!(21);
    assert!(make(wrong).is_err());
    let mut wrong = proposal();
    wrong["facts"][0]["quote"] = json!("已经完成上线");
    assert!(make(wrong).is_err());
    let mut wrong = proposal();
    wrong["facts"][1] = wrong["facts"][0].clone();
    assert!(make(wrong).is_err());
}
#[test]
fn reopening_after_partial_save_reuses_note_and_preserves_user_edits() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let j = setup(d, &Default::default());
    let m = material(&j, proposal(), "t".into(), "c".into()).unwrap();
    change(d, &j.id, |j| {
        j.material = Some(m.clone());
        j.status = "review".into();
        Ok(())
    })
    .unwrap();
    let first = save(d, &j.id, "agenda", "议程.md", &m.agenda).unwrap();
    let agenda = first.agenda_id.as_deref().unwrap();
    let doc = library::get(d, agenda).unwrap();
    let root = library::project_root(d, "inbox").unwrap();
    std::fs::write(root.join(doc.path), "用户改过的议程").unwrap();
    assert!(save(d, &j.id, "invitation", "bad.exe", &m.invitation).is_err());
    // Recover a lost acknowledgment by looking up the persistent write key.
    change(d, &j.id, |j| {
        j.agenda_id = None;
        Ok(())
    })
    .unwrap();
    let retry = save(d, &j.id, "agenda", "新标题.md", "不应覆盖").unwrap();
    assert_eq!(retry.agenda_id, first.agenda_id);
    assert_eq!(
        std::fs::read_to_string(root.join(library::get(d, agenda).unwrap().path)).unwrap(),
        "用户改过的议程"
    );
    let both = save(d, &j.id, "invitation", "邀请.md", &m.invitation).unwrap();
    assert_ne!(both.invitation_id, both.agenda_id);
    assert_eq!(
        get(&store(d).unwrap(), &j.id).unwrap().invitation_id,
        both.invitation_id
    );
}
#[test]
fn source_read_excludes_unselected_notes_and_rejects_moved_or_changed_reports() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let j = setup(d, &Default::default());
    let decoy = library::create_document(d, "inbox", "诱饵.md", "另一个项目下周上线").unwrap();
    assert!(j.reports.iter().all(|s| s.id != decoy.id));
    let space = library::create_project(d, "另一个空间").unwrap();
    assert!(read_reports(d, &space.id, &[j.reports[0].id.clone()]).is_err());
    let root = library::project_root(d, "inbox").unwrap();
    std::fs::write(
        root.join(library::get(d, &j.reports[0].id).unwrap().path),
        "已修订",
    )
    .unwrap();
    assert!(current(d, &j).is_err());
}

#[tokio::test]
#[ignore = "Explicitly authorized synthetic reports and one configured text request"]
async fn configured_two_reports_one_request() {
    use std::io::Write;
    assert_eq!(std::env::var("INKSTONE_OFFICE_LIVE").as_deref(), Ok("1"));
    let path = std::env::var("INKSTONE_OFFICE_REPORT").unwrap();
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .unwrap();
    let config = evaluation_v086::saved_settings().unwrap();
    assert!(config.chat.enabled);
    let dir = tempfile::tempdir().unwrap();
    let state = evaluation_v086::isolated_state(
        dir.path(),
        config.clone(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    let informational = std::env::var("INKSTONE_OFFICE_INFORMATIONAL").as_deref() == Ok("1");
    let j = if informational {
        let doc = library::create_document(dir.path(), "inbox", "合成阅览室通报.md",
            "# 阅览室通报\n阅览室已更换三张标牌，值班表照旧。\n本次只通报完成情况，没有会后任务。").unwrap();
        plan(dir.path(), "inbox".into(), vec![doc.id], None, "准备十分钟通报会的议程和邀请，只通报已完成事项，没有会后待办。".into(), 10, false, &config.chat, &[]).unwrap()
    } else { setup(dir.path(), &config.chat) };
    let trace = crate::eval_trace::Trace::new(1, 100);
    let result = evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(
            evaluation_v086::saved_credential_directory().unwrap(),
            crate::eval_trace::TRACE.scope(
                trace.clone(),
                run(&state, &j.id, &uuid::Uuid::new_v4().to_string()),
            ),
        )
        .await;
    let mut out = json!({"transport":trace.snapshot(),"model":config.chat.model,"success":false,"syntheticReports":j.reports.iter().map(|r| (&r.title,&r.text)).collect::<Vec<_>>(),"brief":j.brief});
    if let Ok(j) = result {
        let m = j.material.unwrap();
        let source_count = m.sources.len();
        let saved = save(dir.path(), &j.id, "agenda", "合成议程.md", &m.agenda).unwrap();
        let both = save(
            dir.path(),
            &j.id,
            "invitation",
            "合成邀请.md",
            &m.invitation,
        )
        .unwrap();
        let retry = save(dir.path(), &j.id, "agenda", "新标题.md", "不覆盖").unwrap();
        out["answer"] = json!(m.answer);
        out["sourceCount"] = json!(source_count);
        out["actions"] = json!(m.actions);
        out["success"] = json!(
            source_count == if informational { 1 } else { 2 }
                && (!informational || m.actions.is_empty())
                && saved.agenda_id == retry.agenda_id
                && both.invitation_id.is_some()
                && j.attempts == 1
        );
    } else if let Err(e) = result {
        out["errorCategory"] = json!(if e.contains("结构") || e.contains("校验") {
            "proposal-validation"
        } else if e.contains("超") {
            "limit-or-timeout"
        } else {
            "provider-or-state"
        });
    }
    file.write_all(&serde_json::to_vec_pretty(&out).unwrap())
        .unwrap();
    assert_eq!(out["success"], true, "See sanitized synthetic receipt");
}

#[test]
fn reopen_discovers_saved_outputs_after_confirmation_callback_is_lost() {
    let dir = tempfile::tempdir().unwrap();
    let data = dir.path();
    let j = setup(data, &Default::default());
    let c = super::super::get(data, GENERAL_OWNER, &j.id).unwrap();
    let started = super::super::begin_with_sources(
        data,
        GENERAL_OWNER,
        &j.id,
        c.revision,
        &j.brief,
        None,
        None,
        "fixture-request",
        "keyword",
        None,
        Some(WebAccess::LocalOnly),
    )
    .unwrap();
    let m = material(
        &j,
        proposal(),
        started.turn_id.clone(),
        started.candidate_id.clone(),
    )
    .unwrap();
    change(data, &j.id, |j| {
        j.material = Some(m);
        Ok(())
    })
    .unwrap();
    let task_doc = library::create_document(data, "inbox", "待办.md", "- [ ] 复核").unwrap();
    let pixel = Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/native/fixtures/media-board.png"
    ));
    let image_hash = crate::files::hash(std::fs::read(pixel).unwrap());
    let cover_doc = crate::media::import_into_folder(data, "inbox", pixel, false, "")
        .unwrap()
        .document;
    let db = store(data).unwrap();
    db.execute("INSERT INTO task_origins(document_id,task_id,conversation_id,turn_id,candidate_id,start_char,char_count,digest) VALUES(?,?,?,?,?,0,2,?)",params![task_doc.id,uuid::Uuid::new_v4().to_string(),j.id,started.turn_id,started.candidate_id,"a".repeat(64)]).unwrap();
    let catalog = library::conn(data).unwrap();
    catalog.execute_batch("CREATE TABLE image_origins(request TEXT PRIMARY KEY, document TEXT NOT NULL, hash TEXT NOT NULL, metadata TEXT NOT NULL)").unwrap();
    catalog
        .execute(
            "INSERT INTO image_origins VALUES(?,?,?,?)",
            params![
                "synthetic",
                cover_doc.id,
                image_hash,
                json!({"taskKey":j.id}).to_string()
            ],
        )
        .unwrap();
    let loaded = restored(data, &db, &j.id, None).unwrap();
    assert!(loaded
        .links
        .iter()
        .any(|l| l.kind == "tasks" && l.id == task_doc.id));
    assert!(loaded
        .links
        .iter()
        .any(|l| l.kind == "cover" && l.id == cover_doc.id));
    catalog
        .execute(
            "UPDATE documents SET status='trashed' WHERE id=?",
            [&cover_doc.id],
        )
        .unwrap();
    assert_eq!(restored(data, &db, &j.id, None).unwrap().links.len(), 1);
}

#[test]
fn meeting_ranges_are_bound_to_the_original_and_never_silently_fall_back() {
    let late = "清单提交日定于 12 月 14 日，上线仍待确认。";
    for text in [
        format!("# 前言\n{}\n## 结论\n{late}", "旧资料。\n".repeat(780)),
        format!("{}{late}", "旧资料。".repeat(750)),
        format!(
            "{}\n预算为 1,208.50 元。\n\n仅为报价，尚未签字。{late}",
            "旧资料。".repeat(750)
        ),
        format!("{}\n{late}", "旧资料。".repeat(1500)),
        format!("## 讨论\n旧资料。\n## 最新\n{late}"),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let doc = library::create_document(d, "inbox", "纪要.md", &text).unwrap();
        let first = crate::brief::meeting_excerpt(d, "inbox", &doc.id, None).unwrap();
        let key = if text.contains("## 最新") {
            "h3"
        } else if text.starts_with("# 前言") || text.chars().count() > 6000 {
            "s3" // the long chapter occupies two excerpts
        } else {
            "s2"
        };
        let selection = ExcerptChoice {
            document_id: doc.id.clone(),
            hash: first.hash,
            excerpt_id: key.into(),
        };
        let make = |choice: &ExcerptChoice| {
            plan(
                d,
                "inbox".into(),
                vec![doc.id.clone()],
                None,
                BRIEF.into(),
                30,
                false,
                &Provider::default(),
                std::slice::from_ref(choice),
            )
        };
        let j = make(&selection).unwrap();
        assert_eq!(j.attempts, 0);
        assert!(j.reports[0].text.ends_with(late));
        assert!(!j.reports[0].text.contains("旧资料"));
        if text.contains("预算") {
            assert_eq!(
                j.reports[0].text,
                format!("预算为 1,208.50 元。\n\n仅为报价，尚未签字。{late}")
            );
        }
        assert!(current(d, &j).is_ok());
        assert!(make(&ExcerptChoice {
            hash: "changed".into(),
            ..selection.clone()
        })
        .is_err());
        let restored = get(&store(d).unwrap(), &j.id).unwrap();
        assert!(current(d, &restored).is_ok());
        let raw = json!({"agenda":[{"minutes":30,"title":"确认交付计划"}],"invitation":"请核对交付安排。","actions":["跟进验收"],"facts":[{"source":1,"quote":late}]});
        let m = material(&j, raw, "turn".into(), "candidate".into()).unwrap();
        assert!(m.sources[0].id.ends_with(&format!(
            ":{}-{}",
            text.lines().count(),
            text.lines().count()
        )));
        let ws = documents::library_workspace(d, "inbox").unwrap();
        documents::save(&ws, d, &doc.path, "材料已变更", &j.reports[0].hash).unwrap();
        assert!(current(d, &restored).is_err());
        assert!(make(&selection).is_err());
    }
}

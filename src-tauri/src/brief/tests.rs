use super::*;
use crate::{credentials, evaluation_v086};
use serde_json::json;

fn input(data: &Path, target: &str, reports: &[&str], goal: &str) -> Input {
    let create = |name: &str, text: &str| {
        let id = library::create_document(data, "inbox", name, text)
            .unwrap()
            .id;
        document(data, "inbox", &id).unwrap()
    };
    let t = create("待更新简报.md", target);
    let documents = reports
        .iter()
        .enumerate()
        .map(|(i, body)| {
            let d = create(&format!("周报{}.md", i + 1), body);
            Selected {
                document_id: d.document_id,
                hash: d.hash,
                excerpt_id: d.excerpts.last().unwrap().id.clone(),
            }
        })
        .collect();
    Input {
        project_id: "inbox".into(),
        target_id: t.document_id,
        target_hash: t.hash,
        paragraph_ids: t.paragraphs.into_iter().map(|p| p.id).collect(),
        documents,
        topic: None,
        brief: goal.into(),
        english: false,
    }
}

#[test]
fn sending_only_the_confirmed_excerpt_and_paragraphs_is_local_and_scope_bound() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let report = format!(
        "不发送这段话\n{}\n## 最新\n验收改至 12 月 11 日。",
        "前文\n".repeat(1100)
    );
    let mut i = input(
        data,
        "选择这段。\n\n不发送原稿其他段。",
        &[&report],
        "核对验收",
    );
    library::create_document(data, "inbox", "同名诱饵.md", "其他项目周五已上线。").unwrap();
    i.paragraph_ids.truncate(1);
    let p = Provider::default();
    let j = plan(data, i, &p).unwrap();
    let body = payload(&j, &p).unwrap();
    for s in ["选择这段", "验收改至 12 月 11 日"] {
        assert!(body.contains(s));
    }
    for s in ["不发送", "周五已上线", "前文"] {
        assert!(!body.contains(s));
    }
    assert_eq!(j.attempts, 0);
    assert!(current_sources(data, &j).is_ok());
    assert_eq!(get(data, &j.id).unwrap().reports, j.reports);
    assert!(payload(
        &j,
        &Provider {
            context_chars: 100,
            ..p
        }
    )
    .is_err());
    let other = library::create_project(data, "其他空间").unwrap();
    assert!(document(data, &other.id, &j.target_id).is_err());
}

#[test]
fn self_reference_missing_evidence_duplicate_selection_and_stale_hash_block_planning() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let mut i = input(data, "目标。", &["资料。"], "更新");
    i.documents[0].hash = "outdated".into();
    assert!(plan(data, i, &Provider::default()).is_err());
    let mut i = input(data, "目标。", &["资料。"], "更新");
    i.documents[0].document_id = i.target_id.clone();
    i.documents[0].hash = i.target_hash.clone();
    assert!(plan(data, i, &Provider::default()).is_err());
    let mut i = input(data, "目标。", &["资料。"], "更新");
    i.paragraph_ids.push(i.paragraph_ids[0].clone());
    assert!(plan(data, i, &Provider::default()).is_err());
    let i = input(data, "目标。", &[], "更新");
    assert!(plan(data, i, &Provider::default()).is_err());
}

#[tokio::test]
async fn recovery_marks_abandoned_requests_and_redacts_changed_sources_without_an_api_call() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let state = evaluation_v086::isolated_state(
        data,
        Default::default(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    let mut j = plan(
        data,
        input(data, "原文。", &["当时的资料。"], "更新"),
        &crate::settings(&state).unwrap().chat,
    )
    .unwrap();
    j.status = "running".into();
    j.request_id = Some(uuid::Uuid::new_v4().to_string());
    j.suggestions.push(Suggestion::default());
    j.unresolved.push("当时的问题".into());
    store(data)
        .unwrap()
        .execute(
            "UPDATE brief_jobs SET job=?1 WHERE id=?2",
            params![serde_json::to_string(&j).unwrap(), j.id],
        )
        .unwrap();
    assert_eq!(restored(&state, &j.id).unwrap().status, "interrupted");
    let path = library::get(data, &j.reports[0].document_id).unwrap().path;
    std::fs::write(
        library::project_root(data, "inbox").unwrap().join(path),
        "已修订",
    )
    .unwrap();
    let stale = restored(&state, &j.id).unwrap();
    assert!(
        stale.stale_sources
            && stale.reports.is_empty()
            && stale.suggestions.is_empty()
            && stale.unresolved.is_empty()
    );
    assert!(model::run(&state, &j.id, &uuid::Uuid::new_v4().to_string())
        .await
        .is_err());
    let failed = get(data, &j.id).unwrap();
    assert_eq!(failed.status, "failed");
    assert_eq!(failed.attempts, 0);
}

#[derive(Deserialize)]
struct Case {
    id: String,
    target: String,
    notes: [String; 2],
    goal: String,
    must: Vec<String>,
}

#[tokio::test]
#[ignore = "Explicit opt-in only: synthetic cases with one configured text request each"]
async fn live_synthetic_briefs() {
    assert_eq!(std::env::var("INKSTONE_BRIEF_LIVE").as_deref(), Ok("1"));
    let dir = std::path::PathBuf::from(std::env::var("INKSTONE_BRIEF_FIXTURES").unwrap());
    let cases: Vec<Case> =
        serde_json::from_slice(&std::fs::read(dir.join("brief-cases.json")).unwrap()).unwrap();
    let path = dir.join(std::env::var("INKSTONE_BRIEF_REPORT").unwrap());
    let limit: usize = std::env::var("INKSTONE_BRIEF_LIMIT")
        .unwrap()
        .parse()
        .unwrap();
    let skip: usize = std::env::var("INKSTONE_BRIEF_SKIP")
        .unwrap_or_default()
        .parse()
        .unwrap_or(0);
    assert!((1..=16).contains(&limit) && skip + limit <= cases.len());
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .unwrap();
    let config = evaluation_v086::saved_settings().unwrap();
    assert!(config.chat.enabled);
    let mut rows = Vec::new();
    for case in cases.into_iter().skip(skip).take(limit) {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let state = evaluation_v086::isolated_state(
            data,
            config.clone(),
            credentials::CredentialReader::default(),
        )
        .unwrap();
        let i = input(
            data,
            &case.target,
            &[&case.notes[0], &case.notes[1]],
            &case.goal,
        );
        let job = plan(data, i, &config.chat).unwrap();
        let before = read_note(data, "inbox", &job.target_id).unwrap();
        let trace = crate::eval_trace::Trace::new(1, 80);
        let result = evaluation_v086::CREDENTIAL_DIRECTORY
            .scope(
                evaluation_v086::saved_credential_directory().unwrap(),
                crate::eval_trace::TRACE.scope(
                    trace.clone(),
                    model::run(&state, &job.id, &uuid::Uuid::new_v4().to_string()),
                ),
            )
            .await;
        let j = restored(&state, &job.id).unwrap();
        let normalize = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>();
        let text = normalize(
            &j.suggestions
                .iter()
                .map(|s| s.replacement.as_str())
                .chain(j.unresolved.iter().map(String::as_str))
                .collect::<String>(),
        );
        let missing: Vec<_> = case
            .must
            .iter()
            .filter(|s| !text.contains(&normalize(s)))
            .collect();
        let unchanged = before.content == read_note(data, "inbox", &job.target_id).unwrap().content;
        let success = result.is_ok() && j.status == "review" && j.attempts == 1 && unchanged;
        let row = json!({"id":case.id,"success":success,"model":j.model,"status":j.status,
            "suggestions":j.suggestions,"unresolved":j.unresolved,"attempts":j.attempts,
            "transport":trace.snapshot(),"missing":missing,"unchanged":unchanged});
        eprintln!(
            "{}: {} suggestions, {} unresolved, {} literal misses, status {}",
            case.id,
            j.suggestions.len(),
            j.unresolved.len(),
            missing.len(),
            j.status
        );
        rows.push(row);
        std::fs::write(&path, serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
        if trace.provider_denied() {
            break;
        }
    }
    assert_eq!(rows.len(), limit);
    assert!(rows.iter().all(|r| r["success"] == true));
}

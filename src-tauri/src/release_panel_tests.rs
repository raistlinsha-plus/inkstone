//! Opt-in evaluation through the same durable command as both desktop composers.
use super::*;
use crate::{db, documents, eval_trace, evaluation_v086};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    fs::OpenOptions,
    io::Write,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
struct Case {
    id: String,
    group: String,
    question: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    history: Vec<(String, String)>,
}

fn seed(
    data: &Path,
    owner: &str,
    mut c: assistant::Conversation,
    case: &Case,
) -> assistant::Conversation {
    for (q, a) in &case.history {
        let started = assistant::begin_with_sources(
            data,
            owner,
            &c.id,
            c.revision,
            q,
            c.active_leaf_id.as_deref(),
            None,
            &uuid::Uuid::new_v4().to_string(),
            "keyword",
            None,
            Some(crate::assistant_sources::WebAccess::LocalOnly),
        )
        .unwrap();
        let answer = ChatResponse {
            finish_reason: "stop".into(),
            text: a.clone(),
            model: "prior-model".into(),
            external_sources: vec![],
            sources: vec![],
            trace: None,
            scope: None,
            memory: None,
            warning: None,
            retrieval_mode: "direct".into(),
            rerank_status: "not-requested".into(),
            chart_warnings: vec![],
            rejected_charts: vec![],
            citation_checks: vec![],
        };
        c = assistant::finish(data, owner, &started, Ok(&answer), false).unwrap();
    }
    c
}

fn result_row(answer: Result<assistant::Conversation, String>) -> Value {
    let Ok(c) = answer else {
        return json!({"error":"command error"});
    };
    let candidate = c.turns.last().unwrap().candidates.last().unwrap();
    let mut row =
        json!({"candidateStatus":candidate.status, "transportReceipt":candidate.transport});
    row["contextReceipt"] = json!(candidate.context_receipt);
    let Some(a) = candidate.response.as_ref() else {
        row["error"] = json!(candidate.error.as_deref().unwrap_or("candidate failed"));
        return row;
    };
    let mut ranges = Vec::new();
    for h in a["sources"].as_array().into_iter().flatten() {
        ranges.push(format!("{}-{}", h["startLine"], h["endLine"]));
    }
    for h in a["externalSources"].as_array().into_iter().flatten() {
        if let Some(id) = h["id"].as_str() {
            ranges.push(id.rsplit(':').next().unwrap_or(id).to_owned());
        }
    }
    row["model"] = a["model"].clone();
    row["text"] = a["text"].clone();
    row["finish"] = a["finishReason"].clone();
    row["trace"] = a["trace"].clone();
    row["sources"] = json!(ranges);
    row
}

#[tokio::test]
#[ignore = "Needs explicit use of the locally configured model with synthetic data"]
async fn qa1113_release_panel() {
    let set = std::env::var("INKSTONE_QA_SET").unwrap();
    let corpus = match set.as_str() {
        "v201" => include_str!("../../evals/v2.0.1/questions.json"),
        "v114-confirmation" => include_str!("../../evals/v1.11.4/confirmation.json"),
        "v122-confirmation" => include_str!("../../evals/v1.12.2/confirmation.json"),
        "v200" => include_str!("../../evals/v2.0.0/questions.json"),
        "v161-confirm" => include_str!("../../evals/v1.16.1/confirmation.json"),
        "v161-holdout" => include_str!("../../evals/v1.16.1/holdout.json"),
        "v161" => include_str!("../../evals/v1.16.1/questions.json"),
        "v123-scope" => include_str!("../../evals/v1.12.3/scope-recheck.json"),
        "v123-confirmation" => include_str!("../../evals/v1.12.3/confirmation.json"),
        "v123" => include_str!("../../evals/v1.12.3/questions.json"),
        "v122" => include_str!("../../evals/v1.12.2/questions.json"),
        "v114" => include_str!("../../evals/v1.11.4/questions.json"),
        "confirmation" => include_str!("../../evals/v1.11.3/confirmation.json"),
        "new" => include_str!("../../evals/v1.11.3/questions.json"),
        "original" => include_str!("../../evals/v1.11.1/questions.json"),
        "transfer" => include_str!("../../evals/v1.11.1/transfer.json"),
        _ => panic!("unknown corpus"),
    };
    let entry = std::env::var("INKSTONE_QA_ENTRY").unwrap();
    assert!(matches!(entry.as_str(), "sidebar" | "standalone"));
    let general = entry == "standalone";
    let mut report = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(std::env::var("INKSTONE_QA_REPORT").unwrap())
        .unwrap();
    let settings = evaluation_v086::saved_settings().unwrap();
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap();
    let mut cases: Vec<Case> = serde_json::from_str(corpus).unwrap();
    // Alternate groups to avoid attributing one contiguous provider outage to a category.
    cases.sort_by_key(|c| (c.id.rsplit('-').next().unwrap().to_owned(), c.group.clone()));
    let filter = std::env::var("INKSTONE_QA_ONLY").ok();
    let skip = std::env::var("INKSTONE_QA_DONE").unwrap_or_default();
    evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(
            evaluation_v086::saved_credential_directory().unwrap(),
            async {
                for case in cases {
                    if filter
                        .as_ref()
                        .is_some_and(|allow| !allow.split(',').any(|id| id == case.id))
                        || skip.split(',').any(|id| id == case.id)
                    {
                        continue;
                    }
                    let data = tempfile::tempdir().unwrap();
                    let mut config = settings.clone();
                    config.embedding.enabled = false;
                    config.rerank.enabled = false;
                    config.candidate_reading = false;
                    let mut state =
                        evaluation_v086::isolated_state(data.path(), config, Default::default())
                            .unwrap();
                    state.client = client.clone();
                    let auto = set == "v201";
                    if auto {
                        std::fs::write(state.config_file.with_file_name("web-search.json"), r#"{"enabled":true}"#).unwrap();
                    }
                    let text = if case.body.is_empty() {
                        "# 隔离面板\n档架标签为玄禾；本页与日常提问无关。"
                    } else {
                        &case.body
                    };
                    let doc = library::create_document(data.path(), "inbox", "阅读测试.md", text)
                        .unwrap();
                    let ws = documents::library_workspace(data.path(), "inbox").unwrap();
                    *state.workspace.lock().unwrap() = Some(ws.clone());
                    db::index_text(
                        &mut db::open(&ws.db).unwrap(),
                        &doc.path,
                        &files::hash(text),
                        &db::local_chunks(text, &doc.path, 1800),
                    )
                    .unwrap();
                    let owner = if general {
                        assistant::GENERAL_OWNER.to_owned()
                    } else {
                        assistant::workspace_id(data.path(), &ws)
                    };
                    let convo = assistant::create(
                        data.path(),
                        &owner,
                        (!general).then(|| doc.path.clone()),
                        "阅读测试.md".into(),
                        None,
                    )
                    .unwrap();
                    let convo = seed(data.path(), &owner, convo, &case);
                    let attach = general && !case.body.is_empty();
                    let input = Ask {
                        conversation_id: convo.id,
                        question: case.question,
                        expected_revision: convo.revision,
                        parent_turn_id: convo.active_leaf_id,
                        regenerate_turn_id: None,
                        request_id: uuid::Uuid::new_v4().to_string(),
                        semantic: Some(false),
                        retrieval_mode: Some("keyword".into()),
                        memory_options: None,
                        general: Some(general),
                        sources: attach.then(|| crate::assistant_sources::Selection {
                            project_id: Some(doc.project_id),
                            document_ids: vec![doc.id],
                            ..Default::default()
                        }),
                        vision_consent: None,
                        web_access: Some(if auto {
                            crate::assistant_sources::WebAccess::Auto
                        } else {
                            crate::assistant_sources::WebAccess::LocalOnly
                        }),
                    };
                    let trace = eval_trace::Trace::new(6, if auto { 255 } else { 125 });
                    let start = Instant::now();
                    let answer = eval_trace::TRACE
                        .scope(trace.clone(), Box::pin(run_ask(None, &state, input)))
                        .await;
                    let mut row = result_row(answer);
                    row["ms"] = json!(start.elapsed().as_millis());
                    row["entry"] = json!(entry);
                    row["id"] = json!(case.id);
                    row["transport"] = trace.snapshot();
                    writeln!(report, "{row}").unwrap();
                }
            },
        )
        .await;
}

#[test]
fn release_panel_seed_is_an_available_conversation_branch() {
    let data = tempfile::tempdir().unwrap();
    let owner = assistant::GENERAL_OWNER;
    let c = assistant::create(data.path(), owner, None, "测试".into(), None).unwrap();
    let pairs = vec![
        ("第一问".into(), "此前采用铜牌".into()),
        ("第二问".into(), "接着采用木牌".into()),
    ];
    let case = Case {
        id: "fixture".into(),
        group: "history".into(),
        question: "回顾此前的方案".into(),
        body: String::new(),
        history: pairs.clone(),
    };
    let c = seed(data.path(), owner, c, &case);
    let s = assistant::begin_with_sources(
        data.path(),
        owner,
        &c.id,
        c.revision,
        &case.question,
        c.active_leaf_id.as_deref(),
        None,
        &uuid::Uuid::new_v4().to_string(),
        "keyword",
        None,
        Some(crate::assistant_sources::WebAccess::LocalOnly),
    )
    .unwrap();
    assert_eq!(s.history_turn_numbers, [1, 2]);
    assert_eq!(s.exchanges, pairs);
}

#[tokio::test]
async fn ambient_sidebar_routes_the_seen_writing_and_history_set_without_document_bytes() {
    use super::parallel_tests::{receive, reply};
    use tokio::net::TcpListener;
    let cases: Vec<Case> = serde_json::from_str(include_str!("../../evals/v1.12.2/questions.json")).unwrap();
    let data = tempfile::tempdir().unwrap();
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut settings = Settings::default();
    settings.chat = Provider {
        enabled: true, base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
        model: "local-chat".into(), ..Default::default()
    };
    let mut state = evaluation_v086::isolated_state(data.path(), settings, Default::default()).unwrap();
    state.client = reqwest::Client::builder().no_proxy().build().unwrap();
    let text = "# 隔离面板\n档架标签为玄禾；本页与日常提问无关。";
    let doc = library::create_document(data.path(), "inbox", "阅读测试.md", text).unwrap();
    let ws = documents::library_workspace(data.path(), "inbox").unwrap();
    *state.workspace.lock().unwrap() = Some(ws.clone());
    db::index_text(&mut db::open(&ws.db).unwrap(), &doc.path, &files::hash(text),
        &db::local_chunks(text,&doc.path,1800)).unwrap();
    let owner = assistant::workspace_id(data.path(), &ws);
    let mut count = 0;
    for case in cases.into_iter().filter(|case|matches!(case.group.as_str(),"history"|"general")) {
        let c = assistant::create(data.path(), &owner, Some(doc.path.clone()), doc.title.clone(), None).unwrap();
        let c = seed(data.path(), &owner, c, &case);
        let input = Ask {
            conversation_id: c.id, question: case.question.clone(), expected_revision: c.revision,
            parent_turn_id: c.active_leaf_id, request_id: uuid::Uuid::new_v4().to_string(),
            regenerate_turn_id: None, semantic: Some(false), retrieval_mode: Some("keyword".into()),
            general: Some(false), sources: None, vision_consent: None, memory_options: None,
            web_access: Some(crate::assistant_sources::WebAccess::LocalOnly),
        };
        let capture = async {
            let (mut socket, packet) = receive(&listener).await;
            reply(&mut socket,"完成").await;
            packet["messages"].clone()
        };
        let (wire,answer) = tokio::time::timeout(Duration::from_secs(8), async {
            tokio::join!(capture, Box::pin(run_ask(None, &state, input)))
        }).await.unwrap_or_else(|_| panic!("{} did not reach the provider",case.id));
        let row = result_row(answer);
        assert_eq!(row["trace"]["route"],"direct","{}: {}",case.id,row["trace"]);
        assert!(!wire.to_string().contains("玄禾"),"{}",case.id);
        if case.group == "history" {
            assert!(wire.as_array().unwrap().iter().any(|m|m["role"]=="assistant"), "{}",case.id);
        }
        count += 1;
    }
    assert_eq!(count,24);
}

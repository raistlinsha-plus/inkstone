//! Optional release acceptance with a user's address-bound service and synthetic sources.
use crate::{
    assistant, assistant_runtime,
    assistant_sources::{Selection, WebAccess},
    credentials, eval_trace, evaluation_v086, library,
};
use serde_json::{json, Value};

const BRIEF: &str = "# 合成试用简报\n青岚资料室开放至 19:30，日常入口在北门。\n青岚资料室的备用入口是西侧连廊。\n松塔档案室开放至 18:45，日常入口在南门，备用入口是西门。";

async fn evaluate(vision: bool) {
    assert_eq!(std::env::var("INKSTONE_WORKBENCH_LIVE").as_deref(), Ok("1"));
    let report = std::env::var("INKSTONE_WORKBENCH_REPORT").expect("receipt path");
    assert!(
        !std::path::Path::new(&report).exists(),
        "receipt already exists"
    );
    let mut config = evaluation_v086::saved_settings().expect("saved settings");
    assert!(config.chat.enabled);
    config.candidate_reading = false;
    let data = tempfile::tempdir().unwrap();
    let state = evaluation_v086::isolated_state(
        data.path(),
        config.clone(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    let cred = evaluation_v086::saved_credential_directory().unwrap();
    let mut rows = vec![];
    evaluation_v086::CREDENTIAL_DIRECTORY.scope(cred,async {
        let key=evaluation_v086::saved_key(&state,"chat",&config.chat.base_url).await.expect("address-bound chat credential");
        drop(key);
        let note=library::create_document(data.path(),"inbox","合成简报.md",if vision {"# 合成会议笔记\n这次会议的项目代号为 MICA-71。"} else {BRIEF}).unwrap();
        let mut c=assistant::create(data.path(),assistant::GENERAL_OWNER,None,"合成验收".into(),None).unwrap();
        let questions=if vision {vec!["请指出图片上的英文标题及年份，并从会议笔记找出项目代号。每项分别附引用。"]} else {vec!["请用一句话总结青岚资料室的开放截止时间与日常入口，并附引用。","那它的备用入口呢？请用一句话总结并标注出处。"]};
        let mut selected=Selection{project_id:Some("inbox".into()),document_ids:vec![note.id.clone()],..Default::default()};
        let photo = if vision {
            let fixture = std::path::Path::new(concat!(env!("CARGO_MANIFEST_DIR"), "/native/fixtures/media-board.png"));
            let photo = crate::media::import_into_folder(data.path(), "inbox", fixture, false, "").unwrap().document;
            let preview = crate::assistant_images::preview(data.path(), "inbox", &photo.id).unwrap();
            selected.document_ids.push(photo.id.clone());
            selected.image = Some(crate::assistant_images::ImageSelection { document_id:photo.id.clone(), mode:crate::assistant_images::ImageMode::Vision });
            Some((photo.id,preview.hash))
        } else {None};
        for (index,q) in questions.iter().enumerate(){
            let request=format!("live-workbench-{index}");
            let mut started=assistant::begin_with_sources(data.path(),assistant::GENERAL_OWNER,&c.id,c.revision,q,c.active_leaf_id.as_deref(),None,&request,"keyword",Some(selected.clone()),Some(WebAccess::LocalOnly)).unwrap();
            if let Some((id, hash))=&photo {
                started.vision_consent = Some(crate::assistant_images::VisionConsent { reference:None,document_id:id.clone(), preview_hash:hash.clone(),base_url:config.chat.base_url.clone(),model:config.chat.model.clone() });
            }
            let trace=eval_trace::Trace::new(1,45);
            let result=eval_trace::TRACE.scope(trace.clone(),assistant_runtime::general(None,&state,&started,&request,"keyword",&Default::default())).await;
            let mut row=json!({"question":q,"transport":trace.snapshot(),"completed":result.is_ok()});
            match &result {
                Ok(answer) => {
                    let citations=crate::answer_validation::cited_numbers(&answer.text);
                    let sources=answer.external_sources.iter().map(|s|json!({"source":if s.document_id.as_ref()==Some(&note.id) {"note"} else {"image"},"number":s.citation,"cited":citations.contains(&s.citation),"excerpt":s.excerpt})).collect::<Vec<_>>();
                    row["answer"]=Value::String(answer.text.clone());row["sources"]=json!(sources);row["finish"]=json!(answer.finish_reason);
                }
                Err(_) => {row["failure"]=json!("provider or local request did not complete");}
            }
            rows.push(row);
            if result.is_err() {break;}
            c=assistant::finish(data.path(),assistant::GENERAL_OWNER,&started,result.as_ref().map_err(String::as_str),false).unwrap();
        }
    }).await;
    let report_data = json!({"model":config.chat.model,"syntheticOnly":true,"fixtureHash":crate::files::hash(BRIEF),"rows":rows});
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(report)
        .unwrap();
    file.write_all(&serde_json::to_vec_pretty(&report_data).unwrap())
        .unwrap();
}

#[tokio::test]
#[ignore = "Opt-in: one public GitHub repository and one authorized chat completion, isolated store"]
async fn live_public_repository_answer() {
    use std::io::Write;
    assert_eq!(std::env::var("INKSTONE_PUBLIC_LINK_LIVE").as_deref(), Ok("1"));
    assert!(!cfg!(feature = "desktop-e2e"));
    let report = std::env::var("INKSTONE_PUBLIC_LINK_REPORT").expect("new receipt file");
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(report)
        .unwrap();
    let mut config = evaluation_v086::saved_settings().expect("saved settings");
    crate::model_catalog::hydrate(&mut config);
    assert!(config.chat.enabled);
    config.embedding.enabled = false;
    config.rerank.enabled = false;
    config.candidate_reading = false;
    let data = tempfile::tempdir().unwrap();
    let state = evaluation_v086::isolated_state(
        data.path(),
        config,
        credentials::CredentialReader::default(),
    ).unwrap();
    assert!(!crate::web_retrieval::is_enabled(&state));
    let owner = assistant::GENERAL_OWNER;
    let c = assistant::create(data.path(), owner, None, "公开链接验收".into(), None).unwrap();
    let question = "https://github.com/raistlinsha-plus/inkstone，分析下这个项目";
    let request = "public-link-acceptance";
    let started = assistant::begin_with_sources(
        data.path(), owner, &c.id, c.revision, question, None, None, request, "keyword",
        Some(Selection::default()), Some(WebAccess::Auto),
    ).unwrap();
    let attempts = eval_trace::Trace::new(1, 60);
    let credentials = evaluation_v086::saved_credential_directory().unwrap();
    let answer = evaluation_v086::CREDENTIAL_DIRECTORY.scope(
        credentials,
        eval_trace::TRACE.scope(
            attempts.clone(),
            assistant_runtime::general(None, &state, &started, request, "keyword", &Default::default()),
        ),
    ).await;
    let mut receipt = json!({"publicFixtureOnly":true, "searchEnabled":false,
        "transport":attempts.snapshot(),"question":question,"passed":false});
    if let Ok(value) = &answer {
        let cited = crate::answer_validation::cited_numbers(&value.text);
        receipt["finish"] = json!(value.finish_reason);
        receipt["answer"] = json!(value.text);
        receipt["warning"] = json!(value.warning);
        receipt["trace"] = json!(value.trace);
        receipt["sources"] = json!(value.external_sources);
        receipt["passed"] = json!(value.finish_reason == "stop" && value.sources.is_empty()
            && value.external_sources.iter().any(|s| s.kind == "web" && cited.contains(&s.citation))
            && value.trace.as_ref().is_some_and(|t| t.route == "web")
            && attempts.snapshot()["httpAttempts"] == 1);
    }
    file.write_all(&serde_json::to_vec_pretty(&receipt).unwrap()).unwrap();
    assistant::finish(data.path(), owner, &started, answer.as_ref().map_err(String::as_str), false).unwrap();
    assert_eq!(receipt["passed"], true, "check the isolated public-link receipt");
}

#[tokio::test]
#[ignore = "Uses an explicitly authorized chat model, up to two HTTP attempts"]
async fn live_workbench_notes() {
    evaluate(false).await;
}

#[tokio::test]
#[ignore = "Uses an explicitly authorized vision model, one synthetic image and one HTTP attempt"]
async fn live_workbench_vision() {
    evaluate(true).await;
}

#[tokio::test]
#[ignore = "Two synthetic turns against an explicitly started local model on port 19876"]
async fn loopback_notification_revision() {
    let path = std::env::var("INKSTONE_WRITING_REPORT").expect("set an unused report path");
    let mut output = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .unwrap();
    let mut config = crate::models::Settings::default();
    config.chat.enabled = true;
    config.chat.base_url = "http://127.0.0.1:19876/v1".into();
    config.chat.model =
        std::env::var("INKSTONE_LOOPBACK_MODEL").unwrap_or_else(|_| "qwen-local".into());
    config.embedding.enabled = false;
    config.rerank.enabled = false;
    config.candidate_reading = false;
    let temp = tempfile::tempdir().unwrap();
    let state = evaluation_v086::isolated_state(
        temp.path(),
        config.clone(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    let mut convo = assistant::create(
        temp.path(),
        assistant::GENERAL_OWNER,
        None,
        "合成通知".into(),
        None,
    )
    .unwrap();
    let mut parent = None;
    let mut rows = vec![];
    let questions: Vec<String> = match std::env::var_os("INKSTONE_WRITING_PACKET") {
        Some(path) => {
            let packet: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            serde_json::from_value(packet["questions"].clone()).unwrap()
        }
        None => [
        "请起草一封发给同事的会议通知。限 150 字，时间是周五上午九点，地点是桂花厅。只给通知正文。",
        "改给客户，语气柔和一点，仍然只给正文。",
    ].into_iter().map(str::to_owned).collect(),
    };
    assert_eq!(questions.len(), 2);
    for question in &questions {
        let request = uuid::Uuid::new_v4().to_string();
        let started = assistant::begin_with_sources(
            temp.path(),
            assistant::GENERAL_OWNER,
            &convo.id,
            convo.revision,
            question,
            parent.as_deref(),
            None,
            &request,
            "keyword",
            None,
            Some(WebAccess::LocalOnly),
        )
        .unwrap();
        let trace = eval_trace::Trace::new(1, 60);
        let result = eval_trace::TRACE
            .scope(
                trace.clone(),
                assistant_runtime::general(
                    None,
                    &state,
                    &started,
                    &request,
                    "keyword",
                    &Default::default(),
                ),
            )
            .await
            .unwrap();
        assert_eq!(trace.snapshot()["httpAttempts"], 1);
        assert_eq!(result.finish_reason, "stop");
        assert!(result.external_sources.is_empty());
        rows.push(json!({"question":question,"answer":result.text,"chars":result.text.chars().count(),"httpAttempts":1}));
        convo = assistant::finish(
            temp.path(),
            assistant::GENERAL_OWNER,
            &started,
            Ok(&result),
            false,
        )
        .unwrap();
        parent = Some(started.turn_id);
    }
    use std::io::Write;
    output
        .write_all(
            &serde_json::to_vec_pretty(
                &json!({"source":"isolated native app path","model":config.chat.model,"rows":rows}),
            )
            .unwrap(),
        )
        .unwrap();
}

#[tokio::test]
#[ignore = "Explicit opt-in: verify a synthetic claim, one text HTTP attempt"]
async fn live_review_claim_with_two_sources() {
    use std::io::Write;
    let path = std::env::var("INKSTONE_CLAIM_LIVE_RECEIPT").expect("new receipt file");
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .unwrap();
    let temp = tempfile::tempdir().unwrap();
    let mut config = evaluation_v086::saved_settings().unwrap();
    config.candidate_reading = false;
    let state = evaluation_v086::isolated_state(
        temp.path(),
        config.clone(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    let docs = [
        (
            "栖湾产品周报.md",
            "栖湾试点的上线日期待确认，需在验收后另行决定。",
        ),
        (
            "栖湾实施周报.md",
            "栖湾试点定于周五做验收，周五没有安排上线。",
        ),
    ]
    .map(|(title, body)| {
        library::create_document(temp.path(), "inbox", title, body)
            .unwrap()
            .id
    });
    let conversation = assistant::create(
        temp.path(),
        assistant::GENERAL_OWNER,
        None,
        "合成核对".into(),
        None,
    )
    .unwrap();
    let sources = Selection {
        project_id: Some("inbox".into()),
        document_ids: docs.to_vec(),
        ..Default::default()
    };
    let prompt = "请仅按本轮指定资料核对这句话：“栖湾试点周五已上线”。分开列出有原句支持、与原句冲突及资料未提及的部分，给出引用和一个谨慎的改写。";
    let started = assistant::begin_with_sources(
        temp.path(),
        assistant::GENERAL_OWNER,
        &conversation.id,
        conversation.revision,
        prompt,
        None,
        None,
        "claim-review",
        "keyword",
        Some(sources),
        Some(WebAccess::LocalOnly),
    )
    .unwrap();
    let trace = eval_trace::Trace::new(1, 90);
    let answer = evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(
            evaluation_v086::saved_credential_directory().unwrap(),
            eval_trace::TRACE.scope(
                trace.clone(),
                assistant_runtime::general(
                    None,
                    &state,
                    &started,
                    "claim-review",
                    "keyword",
                    &Default::default(),
                ),
            ),
        )
        .await;
    let mut row = json!({"model":config.chat.model,"transport":trace.snapshot(),"success":false});
    if let Ok(answer) = answer {
        row["syntheticOutput"] = json!(answer.text);
        row["success"] = json!(
            answer.text.contains("验收")
                && answer.text.contains("上线")
                && !crate::answer_validation::cited_numbers(&answer.text).is_empty()
                && !answer.external_sources.is_empty()
                && answer
                    .external_sources
                    .iter()
                    .all(|s| s.document_id.as_ref().is_some_and(|id| docs.contains(id)))
        );
    }
    file.write_all(&serde_json::to_vec_pretty(&row).unwrap())
        .unwrap();
    assert_eq!(row["success"], true, "see sanitized receipt");
}

mod paired;

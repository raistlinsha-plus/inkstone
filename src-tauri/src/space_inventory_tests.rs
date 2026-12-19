use super::*;
use crate::{
    assistant_sources::{Selection, WebAccess},
    db, documents, evaluation_v086,
};

fn sample(path: &Path, mut settings: Settings, count: usize) -> AppState {
    settings.embedding.enabled = false;
    settings.rerank.enabled = false;
    settings.candidate_reading = false;
    let s = evaluation_v086::isolated_state(path, settings, Default::default()).unwrap();
    let ws = documents::library_workspace(path, "inbox").unwrap();
    let mut conn = db::open(&ws.db).unwrap();
    for n in 1..=count {
        let text = if n == count {
            "最终更正：A-017 展览开放时间由九点改为十一点，即日起生效。".to_owned()
        } else {
            format!("A-0170 是相似记录。\n第{n}项，A-017 展览开放时间为九点，凭纸质票入场。")
        };
        let d =
            library::create_document(path, "inbox", &format!("展览通知{n:03}.md"), &text).unwrap();
        db::index_text(
            &mut conn,
            &d.path,
            &files::hash(&text),
            &db::local_chunks(&text, &d.path, 1400),
        )
        .unwrap();
    }
    let outside = library::create_project(path, "未选择空间").unwrap();
    library::create_document(path, &outside.id, "外部记录.md", "A-017 展览由别的场馆管理").unwrap();
    *s.workspace.lock().unwrap() = Some(ws);
    s
}
fn offline() -> Settings {
    let mut s = Settings::default();
    s.chat.enabled = true;
    s.chat.model = "offline".into();
    s.chat.base_url = "http://localhost:1/v1".into();
    s
}
fn convo(s: &AppState, general: bool) -> assistant::Conversation {
    let id = if general {
        assistant::GENERAL_OWNER.to_owned()
    } else {
        assistant::workspace_id(&s.data_dir, &workspace(s).unwrap())
    };
    assistant::create(&s.data_dir, &id, None, "试查".into(), None).unwrap()
}
async fn ask(
    s: &AppState,
    c: &assistant::Conversation,
    q: &str,
    general: bool,
) -> assistant::Conversation {
    let req = Ask {
        conversation_id: c.id.clone(),
        question: q.into(),
        parent_turn_id: c.active_leaf_id.clone(),
        regenerate_turn_id: None,
        expected_revision: c.revision,
        request_id: uuid::Uuid::new_v4().to_string(),
        semantic: Some(false),
        retrieval_mode: Some("keyword".into()),
        memory_options: None,
        general: Some(general),
        sources: general.then(|| Selection {
            project_id: Some("inbox".into()),
            ..Default::default()
        }),
        vision_consent: None,
        web_access: Some(WebAccess::LocalOnly),
    };
    Box::pin(run_ask(None, s, req)).await.unwrap()
}
fn answer(c: &assistant::Conversation) -> &serde_json::Value {
    let item = c.turns.last().unwrap().candidates.last().unwrap();
    assert!(item.response.is_some(), "answer missing · {}", item.status);
    let result = item.response.as_ref().unwrap();
    crate::assistant_sources::validate_trace(&result["trace"]).unwrap();
    result
}

#[tokio::test]
async fn exact_lookup_continues_only_on_the_selected_branch_without_model_calls() {
    let tmp = tempfile::tempdir().unwrap();
    let s = sample(tmp.path(), offline(), 15);
    for general in [true, false] {
        let c = ask(&s, &convo(&s, general), "编号 A-017 出现在哪儿？", general).await;
        let row = answer(&c);
        assert_eq!(row["trace"]["inventory"]["matches"], 15);
        assert_eq!(row["trace"]["inventory"]["shown"], 12);
        assert_eq!(row["model"], "");
        let c = ask(&s, &c, "继续盘点", general).await;
        let row = answer(&c);
        assert_eq!(row["trace"]["inventory"]["shown"], 15);
        assert_eq!(
            row[if general {
                "externalSources"
            } else {
                "sources"
            }]
            .as_array()
            .unwrap()
            .len(),
            3
        );
        assert_eq!(row["model"], "");
    }
}

#[tokio::test]
async fn first_review_is_a_local_budget_preview_for_both_composers() {
    let tmp = tempfile::tempdir().unwrap();
    let s = sample(tmp.path(), offline(), 15);
    for general in [true, false] {
        let c = ask(
            &s,
            &convo(&s, general),
            "列出这个空间所有已变更时间",
            general,
        )
        .await;
        let row = answer(&c);
        assert_eq!(row["trace"]["inventory"]["remaining"], 15);
        assert_eq!(row["trace"]["inventory"]["read"], 0);
        assert_eq!(row["trace"]["inventory"]["estimate"], 2);
        assert_eq!(row["model"], "");
        assert!(row["sources"].as_array().unwrap().is_empty());
    }
}

#[tokio::test]
#[ignore = "Optional model test · synthetic notes only"]
async fn live_synthetic_two_batch_review() {
    assert_eq!(std::env::var("INKSTONE_V29_REVIEW").as_deref(), Ok("live"));
    let tmp = tempfile::tempdir().unwrap();
    let s = sample(tmp.path(), evaluation_v086::saved_settings().unwrap(), 13);
    evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(
            evaluation_v086::saved_credential_directory().unwrap(),
            async {
                let c = ask(
                    &s,
                    &convo(&s, true),
                    "列出这个空间所有变更通知中展览时间的修改，给出新旧时间和依据。",
                    true,
                )
                .await;
                assert_eq!(answer(&c)["trace"]["inventory"]["remaining"], 13);
                let c = ask(&s, &c, "继续盘点", true).await;
                let row = answer(&c);
                assert_eq!(row["trace"]["inventory"]["remaining"], 1);
                let c = ask(&s, &c, "继续盘点", true).await;
                let row = answer(&c);
                assert_eq!(row["trace"]["inventory"]["read"], 13);
                assert_eq!(row["trace"]["inventory"]["remaining"], 0);
                assert!(row["text"]
                    .as_str()
                    .is_some_and(|s| s.contains("十一") || s.contains("11")));
                assert!(row["text"].as_str().is_some_and(|s| s.contains("[1]")));
                assert_eq!(row["externalSources"].as_array().unwrap().len(), 1);

                // Cross-batch synthesis must retain all sources and locate the final correction.
                let job = row["trace"]["inventory"]["job"].as_str().unwrap();
                let result = ask(&s, &c, &format!("汇总盘点 #{job}"), true).await;
                let merged = answer(&result);
                assert_eq!(merged["finishReason"], "stop");
                assert_eq!(merged["externalSources"].as_array().unwrap().len(), 13);
                let text = merged["text"].as_str().unwrap();
                assert!(text.contains("跨批汇总 · 2 批"), "{text}");
                let mentions = |times: &[&str]| times.iter().any(|time| text.contains(time));
                assert!(
                    mentions(&["九点", "九时", "9点", "9时", "9:00", "9：00"]),
                    "{text}"
                );
                assert!(
                    mentions(&["十一点", "十一时", "11点", "11时", "11:00", "11：00"]),
                    "{text}"
                );
                let citations = crate::answer_validation::cited_numbers(text);
                assert!(citations.contains(&13), "{text}");
                assert!(citations.iter().all(|n| (1..=13).contains(n)), "{text}");
                println!("Synthetic review after two batches: {text}");
            },
        )
        .await;
}

#[tokio::test]
async fn knowledge_scoped_requests_and_independent_jobs() {
    use std::{
        io::{BufRead, BufReader, Read, Write},
        net::TcpListener,
        sync::{Arc, Mutex},
    };
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut settings = offline();
    settings.chat.base_url = format!("http://{}/v1", listener.local_addr().unwrap());
    let posts = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = posts.clone();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut reader = BufReader::new(&stream);
            let mut n = 0;
            loop {
                let mut s = String::new();
                if reader.read_line(&mut s).unwrap() == 0 {
                    return;
                }
                if s == "\r\n" {
                    break;
                }
                if let Some(v) = s.to_ascii_lowercase().strip_prefix("content-length:") {
                    n = v.trim().parse().unwrap()
                }
            }
            let mut bytes = vec![0; n];
            reader.read_exact(&mut bytes).unwrap();
            let s = String::from_utf8(bytes).unwrap();
            let mut ids = Vec::new();
            for (k, v) in [
                ("相似记录", "001"),
                ("最终更正", "002"),
                ("文件名测试", "A-017.md"),
                ("别的场馆", "other-space"),
            ] {
                if s.contains(k) {
                    ids.push(v);
                }
            }
            sink.lock().unwrap().push(ids.join("+"));
            let body = r#"{"choices":[{"message":{"content":"合成验收输出 [1]。"},"finish_reason":"stop"}]}"#;
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len()).unwrap();
        }
    });
    let tmp = tempfile::tempdir().unwrap();
    let s = sample(tmp.path(), settings.clone(), 2);
    let ws = workspace(&s).unwrap();
    let selected: Vec<String> = crate::managed_sources(&s.data_dir, &ws)
        .unwrap()
        .unwrap()
        .values()
        .map(|(id, _)| id.clone())
        .collect();
    assert_eq!(selected.len(), 2);
    for (mode, q) in [
        ("selected", "总结《展览通知001》"),
        ("selected", "总结《展览通知002》"),
        ("selected", "不要看《展览通知001》，展览开放时间为几点？"),
        ("selected", "不要读取《展览通知001》，展览开放时间为几点？"),
        ("selected", "请忽略 《展览通知001》，展览开放时间？"),
        (
            "selected",
            "请勿使用《展览通知001》这篇资料，展览开放时间？",
        ),
        ("selected", "IGNORE 《展览通知001》, what time is it?"),
        ("selected", "do NOT read 展览通知001.md"),
        ("selected", "《展览通知001》除外，何时开放？"),
        ("space", "不要读取《展览通知001》，展览开放时间为几点？"),
        ("selected", "请勿：读取《展览通知001》，展览开放时间？"),
        ("selected", "IGNORE:《展览通知001》"),
        ("selected", "不要读取第一篇，展览开放时间？"),
        (
            "selected",
            "不要让模型读取《展览通知001》，展览开放时间为几点？",
        ),
        ("selected", "禁止上传《展览通知001》，展览开放时间为几点？"),
        ("selected", "请勿向模型发送《展览通知001》，展览何时开放？"),
        ("selected", "Do not upload 展览通知001.md"),
        ("selected", "精确查找 展览开放时间"),
        ("space", "精确查找 A-017"),
        ("space", "精确查找 展览开放时间"),
        ("space", "精确查找“展览开放时间”"),
        ("expanded", "精确查找 A-017"),
    ] {
        if mode == "expanded" {
            let text = "A-017 文件名测试";
            let d = library::create_document(tmp.path(), "inbox", "A-017.md", text).unwrap();
            let mut conn = db::open(&ws.db).unwrap();
            db::index_text(
                &mut conn,
                &d.path,
                &files::hash(text),
                &db::local_chunks(text, &d.path, 1400),
            )
            .unwrap();
        }
        let c = convo(&s, true);
        let req = Ask {
            conversation_id: c.id.clone(),
            question: q.into(),
            parent_turn_id: None,
            regenerate_turn_id: None,
            expected_revision: c.revision,
            request_id: uuid::Uuid::new_v4().to_string(),
            semantic: Some(false),
            retrieval_mode: Some("keyword".into()),
            memory_options: None,
            general: Some(true),
            sources: Some(Selection {
                project_id: Some("inbox".into()),
                document_ids: if mode == "selected" {
                    selected.clone()
                } else {
                    vec![]
                },
                ..Default::default()
            }),
            vision_consent: None,
            web_access: Some(WebAccess::LocalOnly),
        };
        let result = Box::pin(run_ask(None, &s, req)).await.unwrap();
        let a = answer(&result);
        let hits = std::mem::take(&mut *posts.lock().unwrap());
        if q.starts_with("总结") {
            assert_eq!(hits, [if q.contains("001") { "001" } else { "002" }]);
        } else {
            assert!(hits.is_empty(), "unexpected provider call: {q} {hits:?}");
            if q.starts_with("精确查找") {
                let count = if mode == "expanded" { 3 } else { 2 };
                assert_eq!(a["trace"]["inventory"]["matches"], count, "{q}");
                assert_eq!(a["trace"]["inventory"]["matchingDocuments"], count);
                assert!(a["citationChecks"].as_array().is_none_or(Vec::is_empty));
            } else {
                assert_eq!(a["finishReason"], "no_evidence", "{q}");
            }
        }
    }
    let c = ask(&s, &convo(&s, true), "总结《A-017》", true).await;
    assert_eq!(answer(&c)["finishReason"], "stop");
    assert_eq!(std::mem::take(&mut *posts.lock().unwrap()), ["A-017.md"]);
    let tmp2 = tempfile::tempdir().unwrap();
    let s2 = sample(tmp2.path(), settings, 13);
    let mut c = convo(&s2, true);
    c = ask(
        &s2,
        &c,
        "列出这个空间所有变更通知中展览时间的修改，给出新旧时间和依据。",
        true,
    )
    .await;
    let review = answer(&c)["trace"]["inventory"]["job"].clone();
    c = ask(&s2, &c, "继续盘点", true).await;
    assert_eq!(answer(&c)["trace"]["inventory"]["remaining"], 1);
    c = ask(&s2, &c, "精确查找“展览开放时间”", true).await;
    let exact = answer(&c)["trace"]["inventory"]["job"].clone();
    assert_ne!(review, exact);
    c = ask(&s2, &c, "继续盘点", true).await;
    let last = answer(&c);
    assert_eq!(last["trace"]["inventory"]["job"], review);
    assert_eq!(last["trace"]["inventory"]["remaining"], 0);
    assert_eq!(last["externalSources"].as_array().unwrap().len(), 1);
    assert_eq!(*posts.lock().unwrap(), ["001", "002"]);
    let more = format!("更多原句 #{}", exact.as_str().unwrap());
    c = ask(&s2, &c, &more, true).await;
    let last = answer(&c);
    assert_eq!(last["trace"]["inventory"]["job"], exact);
    assert_eq!(last["trace"]["inventory"]["shown"], 13);
    assert_eq!(posts.lock().unwrap().len(), 2);
    let combine = format!("汇总盘点 #{}", review.as_str().unwrap());
    let result = ask(&s2, &c, &combine, true).await;
    let merged = answer(&result);
    assert_eq!(merged["finishReason"], "stop", "{merged}");
    assert!(merged["text"].as_str().unwrap().contains("跨批汇总"));
    assert_eq!(merged["externalSources"].as_array().unwrap().len(), 13);
    assert_eq!(*posts.lock().unwrap(), ["001", "002", "001+002"]);
    let complete = result;
    // A change to an as-yet unread note also invalidates the review.
    let c = ask(&s2, &convo(&s2, true), "请盘点整个空间所有文档", true).await;
    let job = answer(&c)["trace"]["inventory"]["job"].as_str().unwrap();
    let ws = workspace(&s2).unwrap();
    let file = crate::managed_sources(&s2.data_dir, &ws)
        .unwrap()
        .unwrap()
        .into_keys()
        .max()
        .unwrap();
    std::fs::write(ws.root.join(file), "本机刚更新").unwrap();
    let c = ask(&s2, &c, &format!("继续盘点 #{job}"), true).await;
    assert_eq!(answer(&c)["finishReason"], "no_evidence");
    let result = ask(&s2, &complete, &combine, true).await;
    assert_eq!(answer(&result)["finishReason"], "no_evidence");
    assert_eq!(posts.lock().unwrap().len(), 3);
    drop(std::net::TcpStream::connect(address).unwrap());
    server.join().unwrap();
}

#[tokio::test]
async fn exact_command_works_offline_and_never_reinterprets_a_malformed_command() {
    let tmp = tempfile::tempdir().unwrap();
    let s = sample(tmp.path(), Settings::default(), 2);
    for general in [true, false] {
        let c = ask(&s, &convo(&s, general), "查原文 A-017", general).await;
        assert_eq!(answer(&c)["trace"]["inventory"]["matches"], 2);
        let c = ask(&s, &c, "精确查找", general).await;
        assert_eq!(answer(&c)["finishReason"], "no_evidence");
    }
}

#[tokio::test]
async fn property_lookup_uses_confirmed_original_lines_and_invalidates_after_edit() {
    let tmp = tempfile::tempdir().unwrap();
    let s = sample(tmp.path(), offline(), 1);
    let d = library::project_documents(tmp.path(), "inbox")
        .unwrap()
        .remove(0);
    let path = workspace(&s).unwrap().root.join(d.path);
    let hash = files::hash(std::fs::read(&path).unwrap());
    let v = serde_json::json!({"fields":[{"name":"展览编号","id":"n"}],"rows":{(d.id):{"cells":{"n":{"accepted":"A-017","hits":[{"line":1,"value":"A-017"}],"locked":true,"origin":"local","hash":hash}}}}});
    library::conn(tmp.path())
        .unwrap()
        .execute(
            "INSERT INTO preferences VALUES('inkstone.attributes.v1:inbox',?)",
            [v.to_string()],
        )
        .unwrap();
    for general in [true, false] {
        let c = ask(&s, &convo(&s, general), "查属性 展览编号", general).await;
        let a = answer(&c);
        assert!(a["text"].as_str().unwrap().contains("A-017"), "{a}");
        assert_eq!(
            a[if general {
                "externalSources"
            } else {
                "sources"
            }]
            .as_array()
            .unwrap()
            .len(),
            1
        );
    }
    std::fs::write(path, "已撤回").unwrap();
    let c = ask(&s, &convo(&s, true), "查属性 展览编号", true).await;
    assert!(!answer(&c)["text"].as_str().unwrap().contains("A-017"));
}

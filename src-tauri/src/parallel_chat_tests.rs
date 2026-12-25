use super::*;
use crate::{local_credentials, maintenance, model_catalog, settings};
use std::{sync::Arc, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};

pub(super) async fn receive(listener: &TcpListener) -> (TcpStream, serde_json::Value) {
    let (socket, _) = listener.accept().await.unwrap();
    let mut reader = BufReader::new(socket);
    let mut length = 0;
    loop {
        let mut line = String::new();
        assert_ne!(reader.read_line(&mut line).await.unwrap(), 0);
        if line == "\r\n" {
            break;
        }
        if let Some(text) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            length = text.trim().parse().unwrap();
        }
    }
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes).await.unwrap();
    (reader.into_inner(), serde_json::from_slice(&bytes).unwrap())
}
async fn next_request(listener: &TcpListener, question: &str) -> TcpStream {
    let (socket, body) = receive(listener).await;
    assert!(body.to_string().contains(question));
    socket
}
pub(super) async fn reply(socket: &mut TcpStream, text: &str) {
    let body = serde_json::json!({"choices":[{"message":{"content":text},"finish_reason":"stop"}]})
        .to_string();
    let res=format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{}",body.len(),body);
    socket.write_all(res.as_bytes()).await.unwrap();
}

#[tokio::test]
async fn desktop_command_overlaps_two_http_calls_and_rechecks_queued_model() {
    tokio::time::timeout(Duration::from_secs(12), async {
        let data = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut settings = Settings::default();
        settings.chat = Provider {
            enabled: true,
            base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
            model: "fixture-one".into(),
            ..Default::default()
        };
        let state = Arc::new(
            crate::evaluation_v086::isolated_state(data.path(), settings, Default::default())
                .unwrap(),
        );
        let ask = |label: &'static str| {
            let c = assistant::create(
                data.path(),
                assistant::GENERAL_OWNER,
                None,
                "普通问答".into(),
                None,
            )
            .unwrap();
            let state = state.clone();
            let id = c.id.clone();
            let ask = Ask {
                conversation_id: c.id,
                question: format!("写一行带有 {label} 的小诗"),
                parent_turn_id: None,
                regenerate_turn_id: None,
                request_id: label.to_owned(),
                expected_revision: c.revision,
                semantic: None,
                retrieval_mode: Some("keyword".into()),
                memory_options: None,
                general: Some(true),
                sources: None,
                vision_consent: None,
                web_access: Some(crate::assistant_sources::WebAccess::LocalOnly),
            };
            (
                id,
                tokio::spawn(async move { run_ask(None, &state, ask).await.unwrap() }),
            )
        };
        let (aid, a) = ask("alpha-token");
        let socket_a = next_request(&listener, "alpha-token").await;
        let out = tempfile::tempdir().unwrap();
        let archive = out.path().join("library.zip");
        assert!(maintenance::create_backup(data.path(), &archive)
            .err()
            .unwrap()
            .contains("有回答"));
        assert!(!archive.exists());
        let (bid, b) = ask("beta-token");
        let mut socket_b = next_request(&listener, "beta-token").await;
        let (cid, c) = ask("gamma-token");
        loop {
            let convo = assistant::get(data.path(), assistant::GENERAL_OWNER, &cid).unwrap();
            if convo.turns.len() == 1 {
                break;
            }
            tokio::task::yield_now().await;
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(50), listener.accept())
                .await
                .is_err()
        );
        state.settings.lock().unwrap().chat.model = "different-model".into();
        reply(&mut socket_b, "B 单独完成").await;
        let done = b.await.unwrap();
        assert_eq!(done.id, bid);
        assert_eq!(
            done.turns[0].candidates[0].response.as_ref().unwrap()["text"],
            "B 单独完成"
        );
        let queued = c.await.unwrap();
        assert_eq!(queued.id, cid);
        assert_eq!(queued.turns[0].candidates[0].status, "failed");
        assert!(queued.turns[0].candidates[0]
            .error
            .as_ref()
            .unwrap()
            .contains("排队期间"));
        state.chat_runs.cancel("alpha-token");
        drop(socket_a);
        let stopped = a.await.unwrap();
        assert_eq!(stopped.id, aid);
        assert_eq!(stopped.turns[0].candidates[0].status, "stopped");
        assert!(
            tokio::time::timeout(Duration::from_millis(50), listener.accept())
                .await
                .is_err()
        );
        let turn = &queued.turns[0];
        let input = Ask {
            conversation_id: cid,
            question: turn.question.clone(),
            parent_turn_id: None,
            regenerate_turn_id: Some(turn.id.clone()),
            request_id: "retry-gamma".into(),
            expected_revision: queued.revision,
            semantic: None,
            retrieval_mode: Some("keyword".into()),
            memory_options: Some(memory::Options {
                retry_model: model_catalog::Catalog::current(
                    data.path(),
                    &crate::settings(&state).unwrap(),
                )
                .unwrap()
                .defaults
                .get("chat")
                .cloned(),
                ..Default::default()
            }),
            general: Some(true),
            sources: None,
            vision_consent: None,
            web_access: None,
        };
        let retry = tokio::spawn({
            let state = state.clone();
            async move { run_ask(None, &state, input).await.unwrap() }
        });
        let mut socket = next_request(&listener, "gamma-token").await;
        reply(&mut socket, "重新生成成功").await;
        let retried = retry.await.unwrap();
        assert_eq!(retried.turns.len(), 1);
        assert_eq!(retried.turns[0].candidates.len(), 2);
        assert_eq!(retried.turns[0].candidates[0].status, "failed");
        assert_eq!(retried.turns[0].candidates[1].status, "complete");
        assert_eq!(
            done.turns[0].candidates[0]
                .context_receipt
                .as_ref()
                .unwrap()
                .attempts
                .len(),
            1
        );
        check_portable_conversations(&state, out.path(), &archive, &[stopped, done, retried]);
    })
    .await
    .unwrap();
}
fn check_portable_conversations(
    state: &AppState,
    out: &std::path::Path,
    archive: &std::path::Path,
    conversations: &[assistant::Conversation],
) {
    use std::io::Read;
    let data = &state.data_dir;
    let sample_key = "sentinel-key-only-for-portable-backup-test";
    let slot = "service-073e6bf6-6af3-43ed-9675-476188a1474c";
    let address = "https://fixture.invalid/v1";
    // This isolated profile resolves credentials into its own private directory.
    local_credentials::save(data, slot, address, Some(sample_key), false).unwrap();
    let mut s = settings(state).unwrap();
    s.model_catalog = Some(model_catalog::Catalog {
        services: vec![model_catalog::Service {
            credential_slot: slot.into(),
            address: address.into(),
            ..Default::default()
        }],
        ..Default::default()
    });
    let bytes = serde_json::to_vec(&s).unwrap();
    let config = String::from_utf8(bytes.clone()).unwrap();
    assert!(config.contains(slot) && !config.contains(sample_key));
    std::fs::write(data.join("settings.json"), bytes).unwrap();
    maintenance::create_backup(data, archive).unwrap();
    let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).unwrap();
        assert!(
            !file.name().unwrap().ends_with("settings.json")
                && !file.name().unwrap().contains("credentials.json")
        );
        let mut bytes = Vec::new();
        file.read_to_end(&mut bytes).unwrap();
        for private in [sample_key, slot] {
            assert!(!bytes
                .windows(private.len())
                .any(|b| b == private.as_bytes()));
        }
    }
    let restored = out.join("restored");
    maintenance::restore_backup(archive, &restored, data).unwrap();
    for original in conversations {
        assert!(original
            .turns
            .iter()
            .flat_map(|t| &t.candidates)
            .all(|c| c.model_reference.is_some()));
        let saved = assistant::get(&restored, assistant::GENERAL_OWNER, &original.id).unwrap();
        assert_eq!(
            serde_json::to_value(saved).unwrap(),
            serde_json::to_value(original).unwrap()
        );
    }
    let gate = maintenance::exclusive(data).unwrap();
    assert!(maintenance::begin_answer(data).is_err());
    drop(gate);
    assert!(maintenance::begin_answer(data).is_ok());
}
#[tokio::test]
async fn queued_document_rechecks_the_original_file_after_view_switch() {
    tokio::time::timeout(Duration::from_secs(5), async {
        let data = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut settings = Settings::default();
        settings.chat = Provider {
            enabled: true,
            base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
            model: "fixture".into(),
            ..Default::default()
        };
        let state = Arc::new(
            crate::evaluation_v086::isolated_state(data.path(), settings, Default::default())
                .unwrap(),
        );
        let doc = library::create_document(data.path(), "inbox", "来源.md", "第一版原文").unwrap();
        let ws = crate::documents::library_workspace(data.path(), "inbox").unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        let owner = assistant::workspace_id(data.path(), &ws);
        let held = state.chat_runs.register("hold1", "first").unwrap();
        let _other = state.chat_runs.register("hold2", "second").unwrap();
        let c = assistant::create(
            data.path(),
            &owner,
            Some(doc.path.clone()),
            "来源.md".into(),
            None,
        )
        .unwrap();
        let id = c.id.clone();
        let input = Ask {
            conversation_id: c.id,
            question: "总结一下这篇文档".into(),
            parent_turn_id: None,
            regenerate_turn_id: None,
            request_id: "queued-source".into(),
            expected_revision: c.revision,
            semantic: Some(false),
            retrieval_mode: Some("keyword".into()),
            memory_options: None,
            general: Some(false),
            sources: None,
            vision_consent: None,
            web_access: Some(crate::assistant_sources::WebAccess::LocalOnly),
        };
        let handle = tokio::spawn({
            let s = state.clone();
            async move { run_ask(None, &s, input).await.unwrap() }
        });
        loop {
            if !assistant::get(data.path(), &owner, &id)
                .unwrap()
                .turns
                .is_empty()
            {
                break;
            }
            tokio::task::yield_now().await;
        }
        *state.workspace.lock().unwrap() = None;
        state.workspace_generation.fetch_add(1, Ordering::SeqCst);
        std::fs::write(ws.root.join(doc.path), "第二版原文").unwrap();
        drop(held);
        let done = handle.await.unwrap();
        assert_eq!(done.turns[0].candidates[0].status, "failed");
        assert!(done.turns[0].candidates[0]
            .error
            .as_ref()
            .unwrap()
            .contains("排队期间"));
        assert!(
            tokio::time::timeout(Duration::from_millis(30), listener.accept())
                .await
                .is_err()
        );
    })
    .await
    .unwrap();
}

#[cfg(not(feature = "desktop-e2e"))]
#[tokio::test]
#[ignore = "two ordinary text requests to the configured service"]
async fn live_overlapping_synthetic_conversations() {
    assert_eq!(
        std::env::var("INKSTONE_VERIFY_CHAT_PAIR").as_deref(),
        Ok("1")
    );
    let data = tempfile::tempdir().unwrap();
    let config = crate::evaluation_v086::saved_settings().unwrap();
    let mut state =
        crate::evaluation_v086::isolated_state(data.path(), config, Default::default()).unwrap();
    state.client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap();
    let origin = std::time::Instant::now();
    let prepare = |q: &str| {
        let c = assistant::create(
            data.path(),
            assistant::GENERAL_OWNER,
            None,
            "普通问答".into(),
            None,
        )
        .unwrap();
        Ask {
            conversation_id: c.id,
            question: q.into(),
            parent_turn_id: None,
            regenerate_turn_id: None,
            request_id: uuid::Uuid::new_v4().to_string(),
            expected_revision: c.revision,
            semantic: Some(false),
            retrieval_mode: Some("keyword".into()),
            memory_options: None,
            general: Some(true),
            sources: None,
            vision_consent: None,
            web_access: Some(crate::assistant_sources::WebAccess::LocalOnly),
        }
    };
    let a = prepare("写一份虚构的周末观星清单，分为五点。以「星桥」开头。");
    let b = prepare("写一句虚构的图书馆开门通知，以「书湾」开头。");
    let run = |input| async {
        let start = origin.elapsed().as_millis();
        let next = run_ask(None, &state, input).await.unwrap();
        (next, start, origin.elapsed().as_millis())
    };
    let (a, b) = crate::evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(
            crate::evaluation_v086::saved_credential_directory().unwrap(),
            async { tokio::join!(Box::pin(run(a)), Box::pin(run(b))) },
        )
        .await;
    let mut passed = true;
    for ((c, start, end), marker, other) in [(&a, "星桥", "书湾"), (&b, "书湾", "星桥")] {
        let answer = &c.turns[0].candidates[0];
        let body = answer
            .response
            .as_ref()
            .and_then(|r| r["text"].as_str())
            .unwrap_or_default();
        let requests = answer
            .context_receipt
            .as_ref()
            .map_or(0, |r| r.attempts.len());
        println!("pair verification start_ms={start} end_ms={end} chars={} status={} requests={requests} marker={} isolated={}",body.chars().count(),answer.status,body.contains(marker),!body.contains(other));
        if let Some(error) = answer.error.as_ref() {
            let category = [
                "连接", "超时", "限流", "鉴权", "模型", "取消", "响应", "网络",
            ]
            .into_iter()
            .find(|word| error.contains(word))
            .unwrap_or("其他");
            println!("failure category={category}");
        }
        passed &= answer.status == "complete"
            && body.contains(marker)
            && !body.contains(other)
            && requests > 0;
    }
    assert!(a.1 < b.2 && b.1 < a.2 && passed);
}

#[tokio::test]
async fn both_chat_entries_preserve_the_original_request_across_six_transport_outcomes() {
    use crate::chat_transport::Phase;
    for general in [true, false] {
        for fault in [
            "connect",
            "auth",
            "limit",
            "before_text",
            "mid_text",
            "cancel",
        ] {
            tokio::time::timeout(Duration::from_secs(12), async {
                let data = tempfile::tempdir().unwrap();
                // Port zero cannot host an HTTP listener. A bound but non-listening
                // TCP socket can silently drop SYNs on macOS and test timeout instead.
                let listener = if fault == "connect" { None } else {
                    Some(TcpListener::bind("127.0.0.1:0").await.unwrap())
                };
                let port = listener.as_ref().map_or(0, |l| l.local_addr().unwrap().port());
                let mut settings = Settings::default();
                settings.chat = Provider {
                    enabled: true, base_url: format!("http://127.0.0.1:{port}/v1"),
                    model: "transport-fixture".into(), ..Default::default()
                };
                let mut fixture = crate::evaluation_v086::isolated_state(data.path(), settings, Default::default()).unwrap();
                // Local fixture traffic must never depend on a developer's proxy.
                fixture.client = reqwest::Client::builder().no_proxy().build().unwrap();
                let state = Arc::new(fixture);
                let ws = crate::documents::library_workspace(data.path(), "inbox").unwrap();
                *state.workspace.lock().unwrap() = Some(ws.clone());
                let doc = library::create_document(data.path(), "inbox", "交接单.md", "# 交接单\n\n绿柜由林师傅管理。").unwrap();
                let owner = if general {assistant::GENERAL_OWNER.to_owned()} else {assistant::workspace_id(data.path(), &ws)};
                let convo = assistant::create(data.path(), &owner, (!general).then_some(doc.path), "试验".into(), None).unwrap();
                let request_id = uuid::Uuid::new_v4().to_string();
                let question = if general {"写一句欢迎新同事的短诗"} else {"总结一下这篇文档"};
                let input = Ask {
                    conversation_id:convo.id.clone(), question:question.into(), parent_turn_id:None, regenerate_turn_id:None,
                    request_id:request_id.clone(), expected_revision:convo.revision, semantic:Some(false), retrieval_mode:Some("keyword".into()),
                    memory_options:None, general:Some(general), sources:None, vision_consent:None, web_access:Some(crate::assistant_sources::WebAccess::LocalOnly),
                };
                let job = tokio::spawn({let state=state.clone(); async move {run_ask(None, &state, input).await.unwrap()}});
                if let Some(listener) = &listener {
                    let mut socket = next_request(listener, "transport-fixture").await;
                    match fault {
                        "auth" | "limit" => {
                            let status = if fault == "auth" { "401 Unauthorized" } else { "429 Too Many Requests" };
                            socket.write_all(format!("HTTP/1.1 {status}\r\nRetry-After: 7\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes()).await.unwrap();
                        }
                        "before_text" | "mid_text" | "cancel" => {
                            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n").await.unwrap();
                            if fault != "before_text" {
                                socket.write_all("data: {\"choices\":[{\"delta\":{\"content\":\"保留前缀\"}}]}\n\n".as_bytes()).await.unwrap();
                            }
                            if fault == "cancel" {
                                // Keep the body open until the receiver has consumed the first chunk.
                                tokio::time::sleep(Duration::from_millis(150)).await;
                                state.chat_runs.cancel(&request_id);
                                let _ = socket.read_u8().await;
                            }
                        }
                        _ => unreachable!()
                    }
                }
                let result = job.await.unwrap();
                let turn = &result.turns[0];
                let candidate = &turn.candidates[0];
                let diagnostic = candidate.transport.as_ref().unwrap();
                assert_eq!(turn.question, question);
                assert_eq!(candidate.request_id, request_id);
                assert_eq!(candidate.status, if fault == "cancel" {"stopped"} else {"failed"}, "{general} {fault}: {:?}", candidate.error);
                assert_eq!(diagnostic.phase, match fault {
                    "connect" => Phase::Connecting, "mid_text" | "cancel" => Phase::Receiving, _ => Phase::Waiting
                }, "{general} {fault}: {:?} {:?}", candidate.error, diagnostic);
                assert_eq!(diagnostic.http_status, match fault { "connect" => None, "auth" => Some(401), "limit" => Some(429), _ => Some(200) });
                assert_eq!(diagnostic.retry_at.is_some(), fault == "limit");
                if fault == "mid_text" || fault == "cancel" {
                    assert_eq!(candidate.response.as_ref().unwrap()["text"], "保留前缀");
                    assert!(diagnostic.first_text_ms.is_some());
                } else if !general {
                    let response = candidate.response.as_ref().unwrap();
                    assert_eq!(response["finishReason"], "provider_error");
                    assert!(response["text"].as_str().unwrap().contains("本机原文摘录"));
                }
                let attempts = &candidate.context_receipt.as_ref().unwrap().attempts;
                assert_eq!(attempts.iter().filter(|row| matches!(row.service, crate::request_receipt::Service::Answer)).count(), 1);
                assistant::validate_snapshot(&data.path().join("assistant.sqlite3")).unwrap();
                if let Some(listener) = listener {
                    assert!(tokio::time::timeout(Duration::from_millis(20), listener.accept()).await.is_err());
                }
            }).await.unwrap_or_else(|_| panic!("timed out in {general} {fault}"));
        }
    }
}

#[tokio::test]
async fn one_hundred_interleaved_pairs_keep_command_replies_in_their_own_threads() {
    tokio::time::timeout(Duration::from_secs(120), async {
        let data = tempfile::tempdir().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut settings = Settings::default();
        settings.chat = Provider {
            enabled: true,
            base_url: format!("http://{}/v1", listener.local_addr().unwrap()),
            model: "pair-fixture".into(),
            ..Default::default()
        };
        let state = Arc::new(
            crate::evaluation_v086::isolated_state(data.path(), settings, Default::default())
                .unwrap(),
        );
        for round in 0..100 {
            let start = |suffix: &str| {
                let convo = assistant::create(
                    data.path(),
                    assistant::GENERAL_OWNER,
                    None,
                    "问答".into(),
                    None,
                )
                .unwrap();
                let marker = format!("round-{round}-{suffix}");
                let input = Ask {
                    conversation_id: convo.id.clone(),
                    question: format!("写一句包含 {marker} 的欢迎词"),
                    parent_turn_id: None,
                    regenerate_turn_id: None,
                    request_id: uuid::Uuid::new_v4().to_string(),
                    expected_revision: convo.revision,
                    semantic: Some(false),
                    retrieval_mode: Some("keyword".into()),
                    memory_options: None,
                    general: Some(true),
                    sources: None,
                    vision_consent: None,
                    web_access: Some(crate::assistant_sources::WebAccess::LocalOnly),
                };
                let state = state.clone();
                (
                    marker,
                    convo.id,
                    tokio::spawn(async move { run_ask(None, &state, input).await.unwrap() }),
                )
            };
            let a = start("a");
            let mut a_socket = next_request(&listener, &a.0).await;
            let b = start("b");
            let mut b_socket = next_request(&listener, &b.0).await;
            if round % 2 == 0 {
                reply(&mut b_socket, &b.0).await;
                reply(&mut a_socket, &a.0).await;
            } else {
                reply(&mut a_socket, &a.0).await;
                reply(&mut b_socket, &b.0).await;
            }
            for (marker, id, job) in [a, b] {
                let done = job.await.unwrap();
                assert_eq!(done.id, id);
                let candidate = &done.turns[0].candidates[0];
                assert_eq!(candidate.status, "complete");
                assert_eq!(candidate.response.as_ref().unwrap()["text"], marker);
                assert_eq!(
                    candidate.context_receipt.as_ref().unwrap().attempts.len(),
                    1
                );
            }
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(30), listener.accept())
                .await
                .is_err()
        );
    })
    .await
    .unwrap();
}

#[tokio::test]
async fn local_lookup_respects_keyword_mode_for_legacy_and_current_clients() {
    let tmp = tempfile::tempdir().unwrap();
    let state =
        crate::evaluation_v086::isolated_state(tmp.path(), Settings::default(), Default::default())
            .unwrap();
    let ws = crate::documents::library_workspace(tmp.path(), "inbox").unwrap();
    *state.workspace.lock().unwrap() = Some(ws.clone());
    crate::space_rules::save(
        tmp.path(),
        "managed:inbox",
        0,
        crate::space_rules::Rules {
            gap_lookup: true,
            ..Default::default()
        },
    )
    .unwrap();
    for (name, text) in [
        (
            "理据.md",
            "项目：远山展览\n评审编号：R-24\n支持理由：交通便利",
        ),
        ("反馈.md", "评审编号：R-24\n反对意见：租金高"),
    ] {
        let d = crate::library::create_document(tmp.path(), "inbox", name, text).unwrap();
        let mut conn = crate::db::open(&ws.db).unwrap();
        crate::db::index_text(
            &mut conn,
            &d.path,
            &files::hash(text),
            &crate::db::local_chunks(text, &d.path, 1024),
        )
        .unwrap();
    }
    for general in [true, false] {
        for (semantic, retrieval_mode, local) in [
            (Some(false), None, false),
            (Some(true), Some("keyword"), false),
            (Some(true), Some("hybrid"), true),
        ] {
            let owner = if general {
                assistant::GENERAL_OWNER
            } else {
                "managed:inbox"
            };
            let c = assistant::create(tmp.path(), owner, None, "评审".into(), None).unwrap();
            let input = Ask {
                conversation_id: c.id,
                question: "远山展览的支持理由和反对意见是什么？".into(),
                request_id: uuid::Uuid::new_v4().to_string(),
                expected_revision: c.revision,
                parent_turn_id: None,
                regenerate_turn_id: None,
                semantic,
                retrieval_mode: retrieval_mode.map(str::to_owned),
                general: Some(general),
                memory_options: None,
                vision_consent: None,
                sources: general.then(|| crate::assistant_sources::Selection {
                    project_id: Some("inbox".into()),
                    ..Default::default()
                }),
                web_access: Some(crate::assistant_sources::WebAccess::LocalOnly),
            };
            let turn = run_ask(None, &state, input).await.unwrap();
            let candidate = &turn.turns[0].candidates[0];
            if local {
                let reply = candidate.response.as_ref().unwrap();
                assert_eq!(reply["retrievalMode"], "local-decision");
                assert_eq!(reply["trace"]["lookup"]["sources"], 2);
                assert!(crate::assistant_sources::validate_trace(&reply["trace"]).is_ok());
                let mut invalid = reply["trace"].clone();
                invalid["lookup"]["searches"] = serde_json::json!(20);
                assert!(crate::assistant_sources::validate_trace(&invalid).is_err());
            } else {
                assert!(candidate.response.is_none());
                assert!(candidate
                    .error
                    .as_deref()
                    .is_some_and(|s| s.contains("启用问答服务")));
            }
        }
    }
}

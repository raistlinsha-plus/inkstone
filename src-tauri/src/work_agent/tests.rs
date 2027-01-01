use super::{mock::*, *};

#[tokio::test]
async fn multi_turn_retrieval_then_calendar_check_then_verified_draft() {
    let (_dir, state, server) = setup().await;
    let cancel = AtomicBool::new(false);
    let model = Model::new(&state, &cancel).unwrap();
    let doc = format!("{}\n开会改为 2027-01-01 10:00。", "旧版资料".repeat(4800));
    let log = std::sync::Mutex::new(vec![]);
    let progress = |s: String| log.lock().unwrap().push(s);
    let run = run_inner(
        &model,
        "核对开会日期，做一份报告、任务、日程和通知草稿",
        vec![("会议.md".into(), doc)],
        false,
        false,
        "Asia/Shanghai",
        &progress,
    );
    let mock = async {
        let (s, b) = receive(&server).await;
        assert_eq!(b["model"], "local-mock");
        assert_eq!(b["tools"].as_array().unwrap().len(), 4);
        assert!(!b.to_string().contains("2027-01-01 10:00"));
        reply(
            s,
            200,
            request(vec![call("hit", "find", json!({"text":"改为"}))]),
        )
        .await;
        let (s, b) = receive(&server).await;
        assert_eq!(b["messages"][2]["reasoning_content"], "private-reasoning");
        assert_eq!(b["messages"][3]["tool_call_id"], "hit");
        assert!(b["messages"][3]["content"]
            .as_str()
            .unwrap()
            .contains("2027-01-01 10:00"));
        reply(
            s,
            200,
            request(vec![call("date", "weekday", json!({"date":"2027-01-01"}))]),
        )
        .await;
        let (s, b) = receive(&server).await;
        assert_eq!(b["messages"][5]["tool_call_id"], "date");
        assert_eq!(b["messages"][5]["content"], "2027-01-01 Fri");
        let plan = json!({"answer":"根据会议材料 [1]，时间改至周五。",
        "items":[{"kind":"report","title":"会议","body":"## 日期变更 [1]"},
            {"kind":"task","title":"准备发言","start":"2026-12-31"},
            {"kind":"event","title":"开会","start":"2027-01-01T10:00","end":"2027-01-01T10:30"},
            {"kind":"desktop","title":"通知","body":"请按时出席。"}]});
        reply(s, 200, answer(&plan.to_string())).await;
    };
    let (run, ()) = tokio::join!(run, mock);
    let d = run.unwrap();
    assert_eq!(d.items.len(), 4);
    assert!(d
        .items
        .iter()
        .all(|i| i.receipt.is_empty() && i.state.is_empty()));
    assert!(d.sources[0].contains("第 2 行「开会改为 2027-01-01"));
    assert!(!format!("{d:?}").contains("private-reasoning"));
    let log = log.into_inner().unwrap().join(" ");
    assert!(log.contains("材料较长") && log.contains("75 tokens"));
    assert!(!log.contains("private-reasoning"));
}

#[tokio::test]
async fn tools_rejected_then_answer_without_actions() {
    let (_dir, state, server) = setup().await;
    let cancel = AtomicBool::new(false);
    let model = Model::new(&state, &cancel).unwrap();
    let run = run_inner(&model, "直接回答", vec![], false, true, "UTC", &|_| {});
    let mock = async {
        let (s, b) = receive(&server).await;
        assert!(b["tools"].is_array());
        reply(s, 400, json!({"error":"unavailable"})).await;
        let (s, b) = receive(&server).await;
        assert!(b.get("tools").is_none());
        let plan = json!({"answer":"测试回复","items":[{"kind":"task","title":"不创建"}]});
        reply(s, 200, answer(&plan.to_string())).await;
    };
    let (run, ()) = tokio::join!(run, mock);
    let d = run.unwrap();
    assert!(d.answer.contains("测试回复") && d.answer.contains("未接受工具"));
    assert!(d.items.is_empty());
}

#[tokio::test]
async fn probe_requires_exact_random_roundtrip() {
    for echo in [true, false] {
        let (_dir, state, server) = setup().await;
        let cancel = AtomicBool::new(false);
        let model = Model::new(&state, &cancel).unwrap();
        let mock = async {
            let (s, b) = receive(&server).await;
            assert_eq!(b["tools"][0]["function"]["name"], "read_test");
            assert_eq!(b["messages"].as_array().unwrap().len(), 1);
            reply(s, 200, request(vec![call("probe", "read_test", json!({}))])).await;
            let (s, b) = receive(&server).await;
            let code = b["messages"][2]["content"].as_str().unwrap();
            assert_eq!(code.len(), 10);
            reply(s, 200, answer(if echo { code } else { "wrong" })).await;
        };
        let (result, ()) = tokio::join!(model::probe(&model), mock);
        assert_eq!(result.unwrap(), echo);
    }
}

#[tokio::test]
async fn tool_loop_stops_after_same_error_and_malformed_citation_gets_one_repair() {
    let (_dir, state, server) = setup().await;
    let cancel = AtomicBool::new(false);
    let model = Model::new(&state, &cancel).unwrap();
    let run = run_inner(
        &model,
        "复核",
        vec![("示例.md".into(), "示例".into())],
        false,
        false,
        "UTC",
        &|_| {},
    );
    let mock = async {
        let (s, _) = receive(&server).await;
        reply(
            s,
            200,
            request(vec![
                call("bad", "execute", json!({})),
                call("bad2", "read", json!({"source":1,"part":1,"path":"hidden"})),
            ]),
        )
        .await;
        let (s, b) = receive(&server).await;
        assert!(b["tools"].is_null());
        for i in [3, 4] {
            assert!(b["messages"][i]["content"]
                .as_str()
                .unwrap()
                .starts_with("未执行"));
        }
        reply(s, 200, answer(&json!({"answer":"示例 [100]"}).to_string())).await;
        let (s, b) = receive(&server).await;
        assert!(b["tools"].is_null());
        assert!(b.to_string().contains("引用的材料编号不存在"));
        reply(s, 200, answer(&json!({"answer":"示例 [1]"}).to_string())).await;
    };
    let (run, ()) = tokio::join!(run, mock);
    assert_eq!(run.unwrap().answer, "示例 [1]");
}

#[tokio::test]
async fn cancelled_or_changed_service_never_sends_a_followup() {
    for stop in [true, false] {
        let (_dir, state, server) = setup().await;
        let cancel = AtomicBool::new(false);
        let model = Model::new(&state, &cancel).unwrap();
        let run = run_inner(&model, "核对日期", vec![], false, false, "UTC", &|_| {});
        let mock = async {
            let (s, _) = receive(&server).await;
            if stop {
                cancel.store(true, Ordering::SeqCst);
            } else {
                state.settings.lock().unwrap().chat.model = "other".into();
            }
            reply(
                s,
                200,
                request(vec![call("date", "weekday", json!({"date":"2027-01-01"}))]),
            )
            .await;
        };
        let (run, ()) = tokio::join!(run, mock);
        let error = run.unwrap_err();
        assert!(error.contains(if stop { "停止" } else { "变化" }));
    }
}

#[tokio::test]
async fn unsafe_links_and_cloud_service_in_local_only_mode_are_rejected_before_request() {
    let (_dir, state, _server) = setup().await;
    let cancel = AtomicBool::new(false);
    let model = Model::new(&state, &cancel).unwrap();
    let run = run_inner(
        &model,
        "读取 https://u:p@example.com/",
        vec![],
        true,
        false,
        "UTC",
        &|_| {},
    )
    .await;
    assert!(run.unwrap_err().contains("无法安全读取"));
    state.settings.lock().unwrap().chat.base_url = "https://synthetic.invalid/v1".into();
    let model = Model::new(&state, &cancel).unwrap();
    let run = run_inner(
        &model,
        "只用本机，检查材料",
        vec![],
        true,
        false,
        "UTC",
        &|_| {},
    )
    .await;
    assert!(run.unwrap_err().contains("未发送资料"));
}

#[test]
fn untrusted_tool_calls_and_invented_actions_are_rejected() {
    let mut corpus = Corpus::default();
    corpus.add("材料".into(), "本次标记".into());
    let (initial, _) = corpus.initial(200);
    assert!(initial[0]["excerpts"][0].as_str().unwrap().contains("标记"));
    let duplicate = call("same", "find", json!({"text":"关键词"}));
    assert!(model::parse(&request(vec![duplicate.clone(), duplicate])).is_err());
    let mut incomplete = answer("{}");
    incomplete["choices"][0]["finish_reason"] = json!("length");
    assert!(model::parse(&incomplete).is_err());
    for item in [
        json!({"kind":"desktop","title":"草稿","body":"正文","state":"done"}),
        json!({"kind":"task","title":"越权","receipt":"success"}),
        json!({"kind":"task","title":"错日期","start":"2026-02-29"}),
        json!({"kind":"event","title":"已结束","start":"2026-01-01T11:00","end":"2026-01-01T10:30"}),
        json!({"kind":"shell","title":"执行"}),
        json!({"kind":"report","title":"未核实","body":"资料 [9]"}),
    ] {
        let plan = json!({"answer":"资料 [1]","items":[item]});
        assert!(plan::finish(&plan.to_string(), &corpus, false).is_err());
    }
}

#[tokio::test]
async fn strict_local_requests_never_reach_even_a_loopback_proxy() {
    let (_, state, server) = setup().await;
    let cancel = AtomicBool::new(false);
    let model = Model::new(&state, &cancel).unwrap();
    for phrase in [
        "不要外发",
        "仅限本机",
        "资料不能传到云端",
        "只在这台电脑上处理",
        "Do not upload anything.",
        "offline only",
    ] {
        let goal = format!("{phrase} https://example.invalid/");
        assert!(built_in_only(&goal));
        let result = run_inner(
            &model,
            &goal,
            vec![("memo".into(), "secret".into())],
            true,
            false,
            "UTC",
            &|_| {},
        )
        .await;
        assert!(result.unwrap_err().contains("未发送资料"));
    }
    assert!(
        tokio::time::timeout(Duration::from_millis(75), server.accept())
            .await
            .is_err()
    );
}

#[test]
fn output_budget_retains_valid_json_cursor_and_latest_correction() {
    let view = json!({"observation":"token","nextCursor":"token","controls":[{"label":"标记".repeat(300),"element":1,"action":"press"}],
        "truncated":true,"title":"🔴".repeat(360),"excerpt":"正文".repeat(5000)});
    let result = json!({"ok":true,"result":view.to_string()});
    for budget in [700, 1000, 6500] {
        let text = structured_observation(result.clone(), budget);
        assert!(text.chars().count() <= budget);
        let decoded: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(decoded["result"]["nextCursor"], "token");
        assert_eq!(decoded["result"]["contextTruncated"], true);
    }
    assert!(preserve_tail(&format!("{} 改到周五", "文".repeat(2000)), 500).ends_with("改到周五"));
    let prompt = plan::contract();
    assert!(!prompt.contains("{items}"));
    assert!(prompt.contains("references") && prompt.contains("60000"));
}

//! Product-entry regression and opt-in text-model evaluation in a temporary library.
use super::*;
use serde::Deserialize;
use std::io::Write;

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

fn seed(f: &mut Fixture, pairs: &[(String, String)]) {
    for (q, a) in pairs {
        let c = &f.conversation;
        let s = assistant::begin_with_sources(
            f.data.path(),
            &f.owner,
            &c.id,
            c.revision,
            q,
            c.active_leaf_id.as_deref(),
            None,
            &uuid::Uuid::new_v4().to_string(),
            "keyword",
            None,
            Some(WebAccess::LocalOnly),
        )
        .unwrap();
        let answer = super::super::super::response(
            "stop",
            a.clone(),
            "prior-model",
            vec![],
            Trace {
                route: "direct".into(),
                ..Default::default()
            },
            vec![],
            None,
            "none",
            "not-requested",
        );
        f.conversation =
            assistant::finish(f.data.path(), &f.owner, &s, Ok(&answer), false).unwrap();
    }
}

#[tokio::test]
async fn earlier_assistant_turns_reach_both_endpoints_in_original_roles() {
    for general in [true, false] {
        let mut f = Fixture::new(general, "# 仅作背景\n未授权正文标记", false, 15000);
        let pairs = (1..=7)
            .map(|i| (format!("第{i}次提议"), format!("候选编号 {i}Z")))
            .collect::<Vec<_>>();
        seed(&mut f, &pairs);
        let capture = loopback(&f.listener);
        let a = f
            .ask_scoped(
                "将你第二轮列出的候选写成一行",
                Options::default(),
                "keyword",
                false,
            )
            .await
            .unwrap();
        let msgs = capture.join().unwrap()["messages"]
            .as_array()
            .unwrap()
            .clone();
        assert_eq!(msgs.len(), 16);
        for index in 1..=7 {
            assert_eq!(msgs[index * 2 - 1]["content"], format!("第{index}次提议"));
            assert!(msgs[0]["content"]
                .as_str()
                .unwrap()
                .contains(&format!("第{index}轮")));
        }
        assert_eq!(msgs[4]["role"], "assistant");
        assert_eq!(msgs[4]["content"], "候选编号 2Z");
        assert!(!serde_json::to_string(&msgs)
            .unwrap()
            .contains("未授权正文标记"));
        assert_eq!(a.trace.unwrap().history_context.unwrap().used, 7);
    }
}

#[tokio::test]
#[ignore = "Explicit access to the configured text model, synthetic questions only"]
async fn qa1111_release_panel() {
    let entry = std::env::var("INKSTONE_QA_ENTRY").unwrap();
    assert!(entry == "sidebar" || entry == "standalone");
    let report = std::env::var("INKSTONE_QA_REPORT").unwrap();
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(report)
        .unwrap();
    let corpus = match std::env::var("INKSTONE_QA_SET").as_deref() {
        Ok("transfer") => include_str!("../../evals/v1.11.1/transfer.json"),
        Err(_) | Ok("original") => include_str!("../../evals/v1.11.1/questions.json"),
        _ => panic!("unknown corpus"),
    };
    let cases: Vec<Case> = serde_json::from_str(corpus).unwrap();
    let cred = evaluation_v086::saved_credential_directory().unwrap();
    evaluation_v086::CREDENTIAL_DIRECTORY.scope(cred,async {
        // The desktop keeps its HTTP client across conversations. Keep identical
        // transport semantics while giving each test a fresh private library.
        let mut connection_pool = None;
        for case in cases {
            let mut f=Fixture::new(entry=="standalone", if case.body.is_empty() {"# 隔离测试空间\n当前未附资料。"} else {&case.body},true,16000);
            f.state.client = connection_pool.get_or_insert_with(|| f.state.client.clone()).clone();
            let ws=crate::workspace(&f.state).unwrap();
            if !case.body.is_empty() {
                let conn=&mut db::open(&ws.db).unwrap();
                db::index_text(conn,&f.doc.path,&files::hash(&case.body), &db::local_chunks(&case.body,&f.doc.path,1800)).unwrap();
            }
            seed(&mut f,&case.history);
            let options=Options{reading_mode:match case.group.as_str() {
                "general" | "history" if entry=="sidebar" => Some(ReadingMode::General),
                "evidence"=>Some(ReadingMode::Grounded),_=>None
            }, ..Default::default()};
            let trace=eval_trace::Trace::new(6,125);
            let start=Instant::now();
            let answer=eval_trace::TRACE.scope(trace.clone(),f.ask_scoped(&case.question,options,"keyword",!case.body.is_empty())).await;
            let mut row=json!({"id":case.id,"entry":entry,"ms":start.elapsed().as_millis(),"transport":trace.snapshot()});
            match answer {Ok(a)=>{row["text"]=json!(a.text);row["finish"]=json!(a.finish_reason);row["trace"]=json!(a.trace);row["sources"]=json!(intervals(&a));}, Err(e)=>{row["error"]=json!(if e.contains("超时"){"timeout"}else if e.contains("无法连接"){"connection"}else{"request failed"});}}
            writeln!(file,"{row}").unwrap();
        }
    }).await;
}

#[tokio::test]
async fn local_binary_facts_survive_restart_and_are_separate_from_the_document_version() {
    for general in [false, true] {
        let mut f = Fixture::new(general, SAMPLE, false, 12000);
        for (question, attach, expected_route, needle) in [
            (
                "Inkstone目前是哪个版本？本地的",
                false,
                "app-info",
                env!("CARGO_PKG_VERSION"),
            ),
            (
                "总结资料里的最新版本号是什么？",
                true,
                "direct-document",
                "v6.3.0",
            ),
        ] {
            let q = if attach {
                "这篇文档的当前版本号是多少？"
            } else {
                question
            };
            let a = f
                .ask_scoped(q, Options::default(), "keyword", attach)
                .await
                .unwrap();
            assert_eq!(a.trace.unwrap().route, expected_route);
            assert!(a.text.contains(needle), "{}", a.text);
        }
        let r = assistant::get(f.data.path(), &f.owner, &f.conversation.id).unwrap();
        assert_eq!(r.turns.len(), 2);
    }
}
#[test]
fn history_budget_never_splits_a_pair_or_exposes_another_turn() {
    let items = vec![
        ("短问题".into(), "答".into()),
        ("A".repeat(200), "B".repeat(1500)),
        ("C".into(), "D".repeat(3200)),
    ];
    for limit in [0, 1, 95, 96, 250, 500, 1200, 15000] {
        let result = assistant::brief::within_budget(&items, limit);
        assert!(result.chars <= limit);
        assert_eq!(
            result.chars,
            result
                .messages
                .iter()
                .map(|(q, a)| q.chars().count() + a.chars().count())
                .sum::<usize>()
        );
        if let Some((q, _)) = result.messages.last() {
            assert_eq!(q, "C");
        }
        if limit > 10000 {
            assert_eq!(result.messages, items);
            assert!(!result.shortened);
        }
    }
}

#[test]
fn cropped_history_keeps_the_visible_branch_ordinals() {
    let pairs = vec![
        ("apples".into(), "1".repeat(900)),
        ("pears".into(), "2".repeat(900)),
        ("lemons".into(), "3".repeat(900)),
    ];
    let w = assistant::brief::numbered_window(&pairs, &[7, 9, 10], 250);
    assert_eq!(w.messages.len(), 2);
    assert!(w.ordinals.contains("第9轮、第10轮"));
    assert!(w.chars + w.ordinals.chars().count() <= 250);
    assert!(!w.ordinals.contains("第7轮"));
}

#[tokio::test]
async fn a_space_default_reaches_its_provider_and_a_turn_override_reaches_a_different_one() {
    use crate::model_catalog::{save_catalog, Catalog, Model, Service};
    use std::collections::BTreeMap;
    for general in [true, false] {
        let mut f = Fixture::new(general, "# 周日活动\n活动于 10 点开始。", false, 15000);
        let alt = TcpListener::bind("127.0.0.1:0").unwrap();
        alt.set_nonblocking(true).unwrap();
        let mut c = Catalog::current(f.data.path(), &crate::settings(&f.state).unwrap()).unwrap();
        c.services.push(Service {
            id: uuid::Uuid::new_v4().to_string(),
            name: "Second".into(),
            address: format!("http://{}", alt.local_addr().unwrap()),
            enabled: true,
            models: vec![Model {
                id: "reader-2".into(),
                uses: vec!["chat".into()],
                ..Default::default()
            }],
            ..Default::default()
        });
        save_catalog(&f.state, c, BTreeMap::new()).unwrap();
        let c = crate::settings(&f.state).unwrap().model_catalog.unwrap();
        let alternate = c.services.last().unwrap().models[0].reference.clone();
        let primary = c.defaults["chat"].clone();
        let owner = "managed:inbox";
        let prev = crate::space_rules::settings_snapshot(f.data.path(), owner).unwrap();
        let mut rules = prev.rules;
        rules.model = alternate;
        crate::space_rules::save(f.data.path(), owner, prev.revision, rules).unwrap();
        for (listener, choice, id) in [
            (alt.try_clone().unwrap(), None, "reader-2"),
            (f.listener.try_clone().unwrap(), Some(primary), "loopback"),
        ] {
            let received = loopback(&listener);
            let result = f
                .ask_scoped(
                    "总结一下这篇文档",
                    Options {
                        model: choice,
                        ..Default::default()
                    },
                    "keyword",
                    true,
                )
                .await
                .unwrap();
            assert_eq!(received.join().unwrap()["model"], id);
            assert_eq!(result.model, id);
        }
    }
}

#[tokio::test]
async fn direct_short_document_returns_each_verified_fact_and_separates_missing_details() {
    let text = "# 交接记录\n前门由鲁敏值守。\n登记材料放置在绿柜。";
    for general in [true, false] {
        let mut f = Fixture::new(general, text, false, 16000);
        for (payload, finish, ranges) in [
            (
                json!({"quotes":[{"line":2,"quote":"前门由鲁敏值守。"},{"line":3,"quote":"登记材料放置在绿柜。"}],"missing":["轮班人数"]}),
                "stop",
                vec!["2-2", "3-3"],
            ),
            (
                json!({"quotes":[],"missing":["轮班人数"]}),
                "no_evidence",
                vec![],
            ),
            (
                json!({"quotes":[{"line":2,"quote":"中门由鲁敏值守。"}],"missing":[]}),
                "provider_error",
                vec![],
            ),
        ] {
            let server = respond_with(&f.listener, 200, payload.to_string());
            let answer = f
                .ask_scoped(
                    "只根据资料，谁值守、材料放在哪、每班几人？",
                    Options::default(),
                    "keyword",
                    true,
                )
                .await
                .unwrap();
            let request = server.join().unwrap();
            assert_eq!(request["stream"], false);
            assert!(request["messages"].to_string().contains("绿柜"));
            assert_eq!(answer.finish_reason, finish);
            assert_eq!(intervals(&answer), ranges);
            if finish == "stop" {
                assert!(
                    answer.text.contains("鲁敏")
                        && answer.text.contains("绿柜")
                        && answer.text.contains("未提供")
                );
                assert!(answer.trace.unwrap().reading.unwrap().full);
            }
        }
    }
}

#[tokio::test]
async fn concise_summary_reads_the_material_without_adding_editorial_advice() {
    let sample = "# 开放安排\n目前开放八间教室，增开两间仅为候选方案。";
    for general in [true, false] {
        let mut f = Fixture::new(general, sample, false, 16000);
        for q in [
            "用一句话总结文中已经采用的安排及仍在建议中的安排",
            "把本篇浓缩为一句话，交代教室的使用状态。",
        ] {
            let server = loopback(&f.listener);
            let answer = f
                .ask_scoped(q, Options::default(), "keyword", true)
                .await
                .unwrap();
            let prompt = server.join().unwrap()["messages"].to_string();
            assert_eq!(answer.trace.unwrap().route, "direct-document");
            assert!(prompt.contains("只写一个完整句子") && !prompt.contains("请分为"));
        }
    }
}

#[tokio::test]
#[ignore = "Explicitly permitted text service; synthetic concise summaries only"]
async fn qa1111_compact_summary_examples() {
    let out = std::env::var("INKSTONE_QA_REPORT").unwrap();
    let mut report = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(out)
        .unwrap();
    evaluation_v086::CREDENTIAL_DIRECTORY.scope(evaluation_v086::saved_credential_directory().unwrap(),async {
        for general in [true,false] {
            for (body,q) in [
                ("# 场地公告\n目前启用3间绘画室。另增2间版画室尚在讨论。","用一句话总结文中已开放与仍在建议中的房间。"),
                ("# 车间交接\n今天午班移交18套护目镜至夜班。值班牌另存。","请把这篇记录浓缩为一句话，交代移交了什么和数量。")
            ] {
                let mut f=Fixture::new(general,body,true,16000);
                let r=f.ask_scoped(q,Options::default(),"keyword",true).await;
                let row=match r {Ok(a)=>json!({"standalone":general,"q":q,"text":a.text,"ranges":intervals(&a),"finish":a.finish_reason}), Err(_)=>json!({"standalone":general,"q":q,"error":"request failed"})};
                writeln!(report,"{row}").unwrap();
            }
        }
    }).await;
}

#[tokio::test]
#[ignore = "Uses the configured text model for a paired desktop comparison, each question once"]
async fn paired_writing_conversations() {
    let packet = std::env::var("INKSTONE_PAIRED_QUESTIONS").unwrap();
    let groups: Vec<Vec<String>> = serde_json::from_slice(&fs::read(packet).unwrap()).unwrap();
    assert_eq!(groups.len(), 6);
    let mut report = fs::OpenOptions::new().create_new(true).write(true)
        .open(std::env::var("INKSTONE_PAIRED_REPORT").unwrap()).unwrap();
    let mut connection_pool = None;
    evaluation_v086::CREDENTIAL_DIRECTORY.scope(evaluation_v086::saved_credential_directory().unwrap(), async {
        let mut index = 0;
        for pair in groups {
            assert_eq!(pair.len(), 2);
            let mut f = Fixture::new(true, "# 隔离对话", true, 16000);
            f.state.client = connection_pool.get_or_insert_with(|| f.state.client.clone()).clone();
            for question in pair {
                index += 1;
                let trace = eval_trace::Trace::new(1, 125);
                let request = uuid::Uuid::new_v4().to_string();
                let started = Instant::now();
                let result = trace.clone();
                let (answer, diagnostics) = crate::chat_transport::observe(None, &request, async {
                    let answer = eval_trace::TRACE.scope(result, f.ask_scoped(&question, Default::default(), "keyword", false)).await;
                    (answer, crate::chat_transport::snapshot())
                }).await;
                let output = answer.ok();
                writeln!(report, "{}", serde_json::json!({"case":index, "text":output.as_ref().map(|a| &a.text),
                    "finish":output.as_ref().map(|a| &a.finish_reason), "durationMs":started.elapsed().as_millis(),
                    "transport":trace.snapshot(), "diagnostics":diagnostics})).unwrap();
            }
        }
    }).await;
}

#[tokio::test]
async fn ambient_note_and_rules_stay_off_wire_for_new_topics_and_pasted_source() {
    let mut f = Fixture::new(false, "# 储物须知\n库房暗号为铁青沙漏。", false, 16000);
    set_rules(f.data.path(), "inbox", "scoped-only", "PRIVATE-RULE");
    for q in ["讲讲植物如何利用晨露？", "Give me ideas for organising a birthday picnic.",
        "把下面的文字整理成两行：项目文档已入库。检查安排在周六。",
        "不用参考文档，送给新同事什么礼物合适？"] {
        let server = loopback(&f.listener);
        let answer = f.ask(q, Default::default(), "keyword").await.unwrap();
        let body = server.join().unwrap();
        assert_eq!(answer.trace.unwrap().route, "direct", "{q}");
        assert!(answer.sources.is_empty());
        assert_eq!(body["model"], "loopback");
        assert!(!body["messages"].to_string().contains("铁青沙漏"));
        assert!(!body["messages"].to_string().contains("PRIVATE-RULE"));
    }
    let server = loopback(&f.listener);
    let _ = f.ask("请根据这篇文档总结储物须知", Default::default(), "keyword").await.unwrap();
    let body = server.join().unwrap();
    assert_eq!(body["model"], "scoped-only");
    assert!(body["messages"].to_string().contains("铁青沙漏"));
}

#[tokio::test]
async fn pinpoint_reply_can_reach_back_beyond_the_normal_history_window() {
    for standalone in [false, true] {
        let mut f = Fixture::new(standalone, "# unrelated\nDO-NOT-SEND", false, 12000);
        let mut history = vec![("备选礼物".into(), "1. 黄铜夹\n2. 青梨书签\n3. 玻璃珠".into())];
        history.extend((0..34).map(|i|(format!("独立提问 {i}"), format!("回答 {i}"))));
        seed(&mut f, &history);
        let server = loopback(&f.listener);
        let reply = f.ask_scoped("把第一轮的第二个方案改成一句推荐语。", Default::default(), "keyword", false).await.unwrap();
        let body = server.join().unwrap()["messages"].to_string();
        assert!(body.contains("青梨书签") && !body.contains("DO-NOT-SEND"));
        assert_eq!(reply.trace.unwrap().route, "direct");
    }
}

#[tokio::test]
async fn explicit_source_exclusion_never_falls_through_to_strict_retrieval() {
    for standalone in [false, true] {
        let mut f = Fixture::new(standalone, "# Private\nSCOPED-SENTINEL", false, 16000);
        {
            let mut settings = f.state.settings.lock().unwrap();
            settings.rerank.enabled = true;
            settings.rerank.strict = true;
        }
        let q = "不参考当前文档，列三个周末活动。";
        let server = loopback(&f.listener);
        let answer = f.ask(q, Options::default(), "rerank").await.unwrap();
        assert_eq!(answer.trace.unwrap().route, "direct");
        assert!(!server.join().unwrap()["messages"].to_string().contains("SCOPED-SENTINEL"));
        let conflict = Options { reading_mode: Some(ReadingMode::Grounded), ..Default::default() };
        let answer = f.ask(q, conflict, "rerank").await.unwrap();
        assert!(answer.sources.is_empty() && answer.text.contains("资料范围"));
        assert!(f.listener.accept().is_err());
    }
}

#[tokio::test]
async fn named_free_reply_can_cross_a_grounded_turn_without_its_sources_or_answer() {
    for standalone in [false,true] {
        let mut f = Fixture::new(standalone, "# 工具清单\nPRIVATE-SOURCE-FOR-SECOND-TURN", false, 12000);
        seed(&mut f, &[("提供三件礼物".into(), "1. 彩纸\n2. 竹笛\n3. 水杯".into())]);
        let server = respond_with(&f.listener, 200, "PRIVATE-GROUNDED-ANSWER [1]".into());
        f.ask("总结这篇文档", Options::default(), "keyword").await.unwrap();
        assert!(server.join().unwrap()["messages"].to_string().contains("PRIVATE-SOURCE"));
        let server = loopback(&f.listener);
        let reply = f.ask_scoped("帮我把第一轮的第二个方案写成一条推荐。", Options::default(), "keyword", false).await.unwrap();
        let messages = server.join().unwrap()["messages"].to_string();
        assert!(messages.contains("竹笛"));
        assert!(!messages.contains("PRIVATE-SOURCE") && !messages.contains("PRIVATE-GROUNDED-ANSWER"));
        assert_eq!(reply.trace.unwrap().route,"direct");
    }
}

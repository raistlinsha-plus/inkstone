use super::*;

#[tokio::test]
async fn a_named_section_limits_the_paraphrase_before_model_selection() {
    let body = "# 交接手册\n## 旧办法\n关门后寄存的书包次日凭手牌在南楼领取。\n## 现行办法\n关门后寄存的书包次日凭手牌在北楼领取。\n## 其他\n不要发送。";
    let mut f = Fixture::new(false, body, false, 2300);
    let packet = json!({"quotes":[{"line":5,"quote":"北楼领取"}],"missing":[]});
    let server = respond_with(&f.listener, 200, packet.to_string());
    let a = f
        .ask(
            "只根据这篇手册里的现行办法回答。闭馆后存放处的东西明早去哪里领，用什么凭证？",
            Default::default(),
            "keyword",
        )
        .await
        .unwrap();
    let sent = server.join().unwrap()["messages"].to_string();
    assert!(sent.contains("北楼领取") && !sent.contains("南楼") && !sent.contains("不要发送"));
    assert_eq!(intervals(&a), ["5-5"]);
    let trace = a.trace.unwrap();
    assert_eq!(trace.route, "direct-selection");
    let scope = trace.reading.unwrap().selection.unwrap();
    assert_eq!((scope.start_line, scope.end_line), (4, 5));
}

#[tokio::test]
async fn summary_retrieves_named_subject_in_distinct_sections_amid_repeated_logs() {
    let mut body = String::from("# 夏季记录\n## 目标\n月湖行动旨在缩短排队时间。\n");
    for i in 0..160 {
        if i == 63 {
            body.push_str("## 阶段调查\n月湖行动有 92 人回复，其中 36 人要求延长开放时间。\n");
        }
        body.push_str(&format!(
            "## 例行打卡 {i}\n{}\n",
            "桌椅摆放正常。".repeat(18)
        ));
    }
    body.push_str("## 服务决定\n月湖行动延长至 21:50。增设窗口仍未确定。");
    let mut f = Fixture::new(false, &body, false, 8000);
    let server = loopback(&f.listener);
    let a = f
        .ask(
            "请概括这篇报告里「月湖行动」的目标、调查人数及服务决定。",
            Default::default(),
            "keyword",
        )
        .await
        .unwrap();
    let sent = server.join().unwrap()["messages"].to_string();
    for needle in [
        "缩短排队时间",
        "92 人",
        "36 人",
        "21:50",
        "增设窗口仍未确定",
    ] {
        assert!(sent.contains(needle), "missing {needle}");
    }
    assert!(!a.trace.unwrap().reading.unwrap().full);
}

#[tokio::test]
async fn a_unique_identifier_binds_both_money_values_even_after_a_sentence_boundary() {
    let body = format!("{}票据 AM-019-BX 的最终金额为 9900 元，最初为 4700 元。\n凭单 AM-019-B。终审可报销金额为 2840 元；最初申报的 5100 元已撤销。", "日常流程。\n".repeat(1600));
    let mut f = Fixture::new(true, &body, false, 2400);
    let q = "AM-019-B 的最终报销数是多少？和最早的金额相差多少？";
    let a = f.ask(q, Default::default(), "keyword").await.unwrap();
    assert_eq!(intervals(&a), ["1602-1602"]);
    assert!(
        a.text.contains("2840 元") && a.text.contains("少 2260 元"),
        "{}",
        a.text
    );
    assert!(!a.text.contains("9900"));
    assert!(f.listener.accept().is_err());
    for invalid in [
        "AM-019-BX 最初为 600 元，最终为 460 元。",
        "AM-019-B 最初为 600 元，预计最终为 460 元。",
        "AM-019-B 最初为 600 元，最终为 460 元已作废。",
        "AM-019-B 最初为 600 元，最终为 460 元，另付 80 元。",
        "AM-019-B 最初为 600 元，最终为 460.70 元。",
        "AM-019-B 最初为 600 元，最终为 460 元。\nAM-019-B 另行修订。",
    ] {
        assert!(
            passages::revision_difference(q, invalid).is_none(),
            "{invalid}"
        );
    }
}

#[tokio::test]
async fn a_paraphrase_requires_three_nearby_concepts_and_only_sends_that_record() {
    let q = "我落了东西在存放处，现在已经闭馆了。明早到哪里找，要用什么凭证？";
    let body = format!(
        "{}\n## 服务办法\n关门后寄存的书包转交至北楼。\n次日凭手牌领取。\n\n私人记录不要外发。",
        "桌椅清点正常。\n".repeat(840)
    );
    let mut f = Fixture::new(false, &body, false, 2300);
    let packet = json!({"quotes":[{"line":843,"quote":"书包转交至北楼"},{"line":844,"quote":"次日凭手牌领取"}],"missing":[]});
    let server = respond_with(&f.listener, 200, packet.to_string());
    let a = f.ask(q, Default::default(), "keyword").await.unwrap();
    let sent = server.join().unwrap()["messages"].to_string();
    assert!(sent.contains("转交至北楼") && sent.contains("次日凭手牌领取"));
    assert!(!sent.contains("私人记录") && !sent.contains("桌椅清点"));
    assert_eq!(intervals(&a), ["843-843", "844-844"]);
    assert_eq!(a.trace.unwrap().route, "direct-document");
    assert!(passages::related_lines(q, "关门后寄存的书包。\n\n次日凭手牌领取。").is_empty());
    assert!(
        passages::related_lines(q, "关门后寄存的书包。\n## 另一件事\n次日凭手牌领取。").is_empty()
    );
    assert!(!passages::paraphrase_request(&format!("不参考文档，{q}")));
}

#[tokio::test]
async fn literal_location_counts_distant_occurrences_without_a_provider_or_an_index() {
    let body = format!(
        "记录 [9]：秋灯 / 秋灯。\n{}{}秋灯。",
        "常规行。\n".repeat(720),
        "甲😄".repeat(2700)
    );
    for general in [false, true] {
        let mut f = Fixture::new(general, &body, false, 2000);
        let a = f
            .ask(
                "这篇文档里“秋灯”出现了几次，在哪几行？",
                Default::default(),
                "keyword",
            )
            .await
            .unwrap();
        assert!(
            a.text.contains("3 次") && a.text.contains("第 722 行"),
            "{}",
            a.text
        );
        assert!(a.text.chars().count() < 480);
        assert_eq!(intervals(&a), ["1-1", "722-722"]);
        assert_eq!(a.trace.unwrap().reading.unwrap().sent_chars, 0);
        assert!(f.listener.accept().is_err());
    }
}

#[tokio::test]
async fn local_locations_stop_at_the_selected_columns_and_keep_original_line_numbers() {
    let body = "秋灯\n左秋灯😄秋灯右秋灯\n秋灯";
    for general in [true, false] {
        let mut f = Fixture::new(general, body, false, 2000);
        let options = Options {
            selection: Some(Range {
                hash: files::hash(body),
                start_line: 2,
                end_line: 2,
                start_column: Some(6),
                end_column: Some(8),
            }),
            ..Default::default()
        };
        let a = f.ask("“秋灯”在第几行？", options, "keyword").await.unwrap();
        assert_eq!(intervals(&a), ["2-2"]);
        assert!(a.text.contains("1 次") && !a.text.contains(['左', '右', '😄']));
        assert_eq!(a.trace.unwrap().route, "direct-selection");
        assert!(f.listener.accept().is_err());
    }
}

#[tokio::test]
async fn overview_samples_middle_and_end_but_continuation_starts_right_after_the_prefix() {
    let mut body = String::from("# 首段\n开篇目标是打样。\n");
    for i in 0..900 {
        if i == 450 {
            body.push_str("## 风险\n中间例外为低温停工。\n");
        }
        body.push_str(&format!("例行记录编号 {i}。\n"));
    }
    body.push_str("## 结论\n末段结论为延后验收。");
    for general in [true, false] {
        let mut f = Fixture::new(general, &body, false, 2400);
        let server = loopback(&f.listener);
        let a = f
            .ask("概述这篇文档", Default::default(), "keyword")
            .await
            .unwrap();
        let prompt = server.join().unwrap()["messages"].to_string();
        for phrase in ["开篇目标", "中间例外", "末段结论"] {
            assert!(prompt.contains(phrase), "missing {phrase} in {prompt}");
        }
        let r = a.trace.unwrap().reading.unwrap();
        assert!(!r.full && r.lines.is_none() && r.sent_chars < 2400);
        let cursor = r.next.unwrap();
        assert!(cursor > 0 && cursor < body.find("## 风险").unwrap());
        let resume = body[cursor..].lines().next().unwrap();
        assert!(!prompt.contains(resume));
        let server = loopback(&f.listener);
        let b = f
            .ask("继续阅读", Default::default(), "keyword")
            .await
            .unwrap();
        assert!(server.join().unwrap()["messages"]
            .to_string()
            .contains(resume));
        assert_eq!(b.trace.unwrap().reading.unwrap().start, cursor);
    }
}

#[tokio::test]
async fn overview_never_visits_a_neighbouring_section_even_when_the_selection_is_long() {
    let body = format!(
        "# 前部禁发\n## 可读范围\n{}末尾允许发送。\n## 后部禁发\n末尾禁止发送。",
        "可读内容。\n".repeat(900)
    );
    let mut f = Fixture::new(true, &body, false, 2200);
    let server = loopback(&f.listener);
    let a = f
        .ask("只总结「可读范围」这一节", Default::default(), "keyword")
        .await
        .unwrap();
    let prompt = server.join().unwrap()["messages"].to_string();
    assert!(prompt.contains("末尾允许发送"));
    assert!(!prompt.contains("禁发") && !prompt.contains("末尾禁止发送"));
    let r = a.trace.unwrap().reading.unwrap();
    assert_eq!(r.selection.unwrap().end_line, 903);
}

#[tokio::test]
async fn distant_named_subjects_share_the_budget_and_only_their_originals_can_be_cited() {
    let body = format!(
        "青筒暂放北柜。\n{}赤袋由施南清点。未询问的暗号是桑叶。\n{}青筒现已移到东柜。",
        "其余记录不应送出。\n".repeat(600),
        "常规流程。\n".repeat(400)
    );
    for general in [true, false] {
        let mut f = Fixture::new(general, &body, false, 2100);
        let response = json!({"quotes":[{"line":1003,"quote":"现已移到东柜"},{"line":602,"quote":"由施南清点"}],"missing":[]});
        let server = respond_with(&f.listener, 200, response.to_string());
        let a = f
            .ask(
                "根据这篇文档，青筒和赤袋分别是什么情况？",
                Default::default(),
                "keyword",
            )
            .await
            .unwrap();
        let sent = server.join().unwrap()["messages"].to_string();
        assert!(
            sent.contains("暂放北柜") && sent.contains("现已移到东柜") && sent.contains("施南清点"),
            "{sent}"
        );
        assert!(!sent.contains("桑叶") && !sent.contains("其余记录"));
        assert_eq!(intervals(&a), ["1003-1003", "602-602"]);
        assert!(a.text.contains("青筒现已移到东柜") && a.text.contains("赤袋由施南清点"));
        let r = a.trace.unwrap().reading.unwrap();
        assert!(!r.full && r.sent_chars < 80);
    }
}

#[tokio::test]
async fn a_long_single_line_cannot_validate_an_untransmitted_quote_from_the_same_line() {
    let body = format!(
        "{}工单 QZ-77 由清河负责。私密记录不得发送。",
        "日常记录。".repeat(2000)
    );
    let mut f = Fixture::new(true, &body, false, 2100);
    let fabricated = json!({"quotes":[{"line":1,"quote":"私密记录不得发送。"}],"missing":[]});
    let server = respond_with(&f.listener, 200, fabricated.to_string());
    let a = f
        .ask(
            "这份文档中的工单 QZ-77 由谁负责？",
            Default::default(),
            "keyword",
        )
        .await
        .unwrap();
    let sent = server.join().unwrap()["messages"].to_string();
    assert!(sent.contains("清河负责") && !sent.contains("私密记录"));
    assert_eq!(a.finish_reason, "provider_error");
    assert!(intervals(&a).is_empty());
    assert!(!a.text.contains("私密记录"));
}

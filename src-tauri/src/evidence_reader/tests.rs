use super::*;

fn source(path: &str, start: usize, text: &str) -> SearchResult {
    SearchResult {
        id: start as i64,
        text: text.into(),
        path: path.into(),
        start_line: start,
        end_line: start + text.lines().count().saturating_sub(1),
        hash: crate::files::hash(text),
        document_id: None,
        title: None,
        heading: String::new(),
        score: 0.,
        bm25_rank: None,
        bm25_score: None,
        vector_rank: None,
        vector_distance: None,
        rerank_score: None,
        evidence: false,
        match_kind: "candidate".into(),
    }
}

#[test]
fn partial_compound_points_to_exact_sentence_and_line() {
    let hits = [source(
        "a.md",
        12,
        "# 服务\n本月试运营。云杉书屋营业至 19:30。",
    )];
    let read = prepare("云杉书屋几点打烊，钟楼展演几点开场？", &hits, 4000);
    assert_eq!(read.facets().len(), 2);
    let quote = &read.facets()[0].quotes[0];
    assert_eq!(
        (quote.source_index, quote.start_line, quote.end_line),
        (0, 13, 13)
    );
    assert_eq!(quote.text, "云杉书屋营业至 19:30。");
    assert!(read.facets()[1].quotes.is_empty());
    assert!(read.model_request().is_none());
}

#[test]
fn one_reviewable_facet_keeps_the_whole_pending_packet_and_original_ids() {
    let hits = [source(
        "a.md",
        1,
        "云杉书屋营业至 19:30。灯塔讲座安排另行通知。",
    )];
    let mut read = prepare_facets(
        &[
            "云杉书屋几点打烊？".to_string(),
            "钟楼展演几点开场？".to_string(),
            "灯塔讲座几点开始？".to_string(),
        ],
        &hits,
        4000,
    );
    let request: Value = serde_json::from_str(&read.model_request().unwrap()).unwrap();
    assert_eq!(
        request,
        json!({
            "facets":[{"id":2,"question":"钟楼展演几点开场？"},{"id":3,"question":"灯塔讲座几点开始？"}],
            "sentences":[{"id":1,"passage":1,"text":"云杉书屋营业至 19:30。"},{"id":2,"passage":1,"text":"灯塔讲座安排另行通知。"}]
        })
    );
    read.apply_model(
        &json!({"selections":[{"facet":2,"sentences":[2]},{"facet":3,"sentences":[2]}]}),
    )
    .unwrap();
    assert_eq!(read.facets()[0].quotes[0].text, "云杉书屋营业至 19:30。");
    assert!(read.facets()[1].quotes.is_empty());
    assert_eq!(read.facets()[2].quotes[0].text, "灯塔讲座安排另行通知。");
}

#[test]
fn preserves_conditions_units_and_actions_even_if_model_selects_otherwise() {
    for (question, text) in [
        ("云杉书屋周日几点打烊？", "云杉书屋周六 19:30 关闭。"),
        (
            "云杉书屋几点打烊？",
            "云杉书屋 09:30 开门，山丘影院 19:30 关闭。",
        ),
        (
            "北区滤芯更换时长是多少分钟？",
            "北区滤芯更换时长为 3 小时。",
        ),
        ("云杉书屋几点打烊？", "云杉书屋拟于 19:30 关闭。"),
        ("灯塔讲座几点开始？", "灯塔讲座地点另行通知。"),
        ("北门展览几点开场？", "南门展览于 10:30 开始。"),
        ("它几点打烊？", "云杉书屋营业至 19:30。"),
    ] {
        let hits = [source("a", 1, text)];
        let mut read = prepare(question, &hits, 4000);
        assert!(read.facets()[0].quotes.is_empty(), "{question}");
        assert!(read.model_request().is_none());
        if !read.sentences.is_empty() {
            read.apply_model(&json!({"selections":[{"facet":1,"sentences":[1]}]}))
                .unwrap();
            assert!(read.facets()[0].quotes.is_empty(), "{question} - {text}");
        }
    }
}

#[test]
fn model_can_bind_explicit_pending_notice_but_cannot_supply_quote_or_unknown_id() {
    let hits = [source("a", 8, "灯塔讲座安排另行通知。")];
    let question = "灯塔讲座几点开始？";
    let mut read = prepare(question, &hits, 4000);
    assert!(read.facets()[0].quotes.is_empty());
    assert!(read.model_request().is_some());
    read.apply_model(&json!({"selections":[{"facet":1,"sentences":[1]}]}))
        .unwrap();
    assert_eq!(read.facets()[0].quotes[0].text, hits[0].text);
    assert!(read.model_request().is_none());
    for invalid in [
        json!({"selections":[{"facet":1,"sentences":[3]}]}),
        json!({"selections":[{"facet":1,"sentences":[1],"answer":"10:00"}]}),
        json!({"selections":[{"facet":1,"sentences":[1,1]}]}),
        json!({"selections":[{"facet":1,"sentences":[1]},{"facet":1,"sentences":[]}]}),
        json!({"selections":[]}),
    ] {
        let mut read = prepare(question, &hits, 4000);
        assert!(read.apply_model(&invalid).is_err());
        assert!(read.facets()[0].quotes.is_empty());
        assert!(read.model_request().is_none());
    }
}

#[test]
fn table_cites_separate_original_header_and_matching_row() {
    let text="| 场馆 | 关闭时间 | 开放时间 |\n| --- | --- | --- |\n| 黄鹂室 | 17:00 | 06:00 |\n| 山雀室 | 19:00 | 07:00 |";
    let mut read = prepare("山雀室几点关门？", &[source("t", 31, text)], 4000);
    let quotes = &read.facets()[0].quotes;
    assert_eq!(quotes.len(), 2);
    assert_eq!((quotes[0].start_line, quotes[1].start_line), (31, 34));
    assert_eq!(quotes[1].text, "| 山雀室 | 19:00 | 07:00 |");
    read = prepare(
        "山雀室几点关门？",
        &[source("t", 31, &text.replace("19:00", "—"))],
        4000,
    );
    read.apply_model(&json!({"selections":[{"facet":1,"sentences":[2]}]}))
        .unwrap();
    assert!(read.facets()[0].quotes.is_empty());
}

#[test]
fn capped_packet_is_deduplicated_and_keeps_complete_unicode_sentences() {
    let mut hits: Vec<_> = (0..12)
        .map(|i| {
            source(
                &i.to_string(),
                1,
                &format!("灯塔讲座安排另行通知。灯塔{i}。{}", "晨光。".repeat(600)),
            )
        })
        .collect();
    let dup = hits[1].clone();
    hits[0] = dup;
    for budget in [0, 12, 3999, 7000] {
        let read = prepare("灯塔讲座几点开始？", &hits, budget);
        assert_eq!(read.model_request().is_some(), budget > 0);
        assert!(read.source_chars() <= budget.min(4000));
        assert!(read.passage_count() <= 7);
        if let Some(request) = read.model_request() {
            let request: Value = serde_json::from_str(&request).unwrap();
            let rows = request["sentences"].as_array().unwrap();
            assert!(rows
                .iter()
                .all(|s| s["text"].as_str().unwrap().ends_with('。')
                    && s["passage"].as_u64().unwrap() <= 8));
            assert_eq!(
                read.source_chars(),
                rows.iter()
                    .map(|s| s["text"].as_str().unwrap().chars().count())
                    .sum::<usize>()
            );
        }
    }
}

#[test]
fn preserves_contradictory_versions_and_never_splits_off_shared_restrictions() {
    let hits = [
        source("may", 4, "鹤鸣室 5 月通告规定 18:00 关闭。"),
        source("june", 2, "鹤鸣室 6 月通告规定 19:00 关闭。"),
    ];
    assert_eq!(
        prepare("鹤鸣室几点关门？", &hits, 4000).facets()[0]
            .quotes
            .len(),
        2
    );
    for question in [
        "仅根据六月记录，鹤鸣室几点关门？白鹤室几点关门？",
        "如果周日开放，鹤鸣室几点关门？白鹤室几点关门？",
        "鹤鸣室几点关门？其中几天提前？",
    ] {
        assert_eq!(split_facets(question), [question]);
    }
}

#[test]
fn rejects_denials_inverted_hours_and_nonanswers_of_the_same_topic() {
    for (question, text) in [
        ("云杉书屋几点关门？", "云杉书屋并非 20:00 关闭。"),
        ("云杉书屋几点开门？", "云杉书屋营业至 20:00。"),
        ("云杉书屋在哪里？", "云杉书屋在周五开放。"),
        ("云杉书屋负责人是谁？", "云杉书屋负责人演讲定于 09:30。"),
        ("云杉书屋编号是多少？", "云杉书屋编号复核流程是抽样。"),
    ] {
        let mut read = prepare(question, &[source("a", 1, text)], 4000);
        assert!(read.facets()[0].quotes.is_empty(), "{text}");
        read.apply_model(&json!({"selections":[{"facet":1,"sentences":[1]}]}))
            .unwrap();
        assert!(read.facets()[0].quotes.is_empty(), "{text}");
    }
}

#[test]
fn skips_draft_sections_until_another_section_at_the_same_level() {
    let body="# 记录\n## 草案\n云杉书屋 19:00 关闭。\n### 周日\n云杉书屋 18:00 关闭。\n## 已生效\n云杉书屋 20:00 关闭。";
    let read = prepare("云杉书屋几点打烊？", &[source("v", 1, body)], 4000);
    let quotes = &read.facets()[0].quotes;
    assert_eq!(quotes.len(), 1);
    assert_eq!(quotes[0].start_line, 7);
}

#[test]
fn source_heading_and_field_key_must_both_match_even_for_model_chosen_rows() {
    let body = "# 栗纹样片\n散射指数：K-71\n# 栗纹样盘\n散射指数：K-19\n散射指数复核方法：抽查";
    let hits = [source("private-path.md", 10, body)];
    let mut read = prepare("关于栗纹样片，散射指数一栏填了什么？", &hits, 4000);
    let request: Value = serde_json::from_str(&read.model_request().unwrap()).unwrap();
    assert_eq!(request["sentences"][0]["section"], "# 栗纹样片");
    assert!(!request.to_string().contains("private-path"));
    read.apply_model(&json!({"selections":[{"facet":1,"sentences":[1,2,3]}]}))
        .unwrap();
    let quotes = &read.facets()[0].quotes;
    assert_eq!(
        quotes
            .iter()
            .map(|s| (&*s.text, s.start_line))
            .collect::<Vec<_>>(),
        [("# 栗纹样片", 10), ("散射指数：K-71", 11)]
    );
}

#[test]
fn parallel_schedule_keeps_each_literal_owner_condition_and_value_together() {
    let hits=[source("r",1,"赤湾的夜班席由墨雪看管，换岗时间是周三 05:10。\n青沙的夜班席由松霭看管，换岗时间为周五 07:20。\n青沙的日班席已安排，换岗时间为周四 10:20。\n青沙的夜班席已安排，赤湾换岗时间为周四 19:40。\n赤湾的夜班席有两处，集合时间为周三 08:40。")];
    let read = prepare("赤湾和青沙夜班换岗分别在星期几、几点？", &hits, 4000);
    let q = &read.facets()[0].quotes;
    assert_eq!(q.iter().map(|s| s.start_line).collect::<Vec<_>>(), [1, 2]);
}

#[test]
fn explicit_record_keeps_conflicting_values_and_checks_the_column_unit() {
    let rows = [
        source(
            "a",
            1,
            "| 样品 | 形变量（米） |\n| --- | --- |\n| 五叶环 | 32 |\n| 五叶圈 | 44 |",
        ),
        source(
            "b",
            1,
            "| 样品 | 形变量（米） |\n| --- | --- |\n| 五叶环 | 33 |",
        ),
        source(
            "c",
            1,
            "| 样品 | 形变量（升） |\n| --- | --- |\n| 五叶环 | 39 |",
        ),
    ];
    let r = prepare("关于五叶环，形变量是多少米？", &rows, 4000);
    let q = &r.facets()[0].quotes;
    assert_eq!(
        q.iter()
            .filter(|s| s.text.contains("五叶"))
            .map(|s| s.text.as_str())
            .collect::<Vec<_>>(),
        ["| 五叶环 | 32 |", "| 五叶环 | 33 |"]
    );
}

#[test]
fn record_identity_is_whole_and_a_second_clause_cannot_disown_the_value() {
    for text in [
        "棕石二号的刻度为 4 米。",
        "棕石的刻度复核办法为 4 米。",
        "棕石的刻度为 4 米，但该数值已废止。",
        "棕石的刻度为 4 升。",
    ] {
        let mut read = prepare("棕石的刻度是多少米？", &[source("r", 1, text)], 4000);
        assert!(read.facets()[0].quotes.is_empty(), "{text}");
        assert!(read.model_request().is_none());
        if !read.sentences.is_empty() {
            read.apply_model(&json!({"selections":[{"facet":1,"sentences":[1]}]}))
                .unwrap();
            assert!(read.facets()[0].quotes.is_empty(), "{text}");
        }
    }
    let read = prepare(
        "和光试盘的饱和度是什么？",
        &[source("r", 1, "和光试盘的饱和度为 K-19。")],
        4000,
    );
    assert_eq!(read.facets()[0].quotes.len(), 1);
}

#[test]
fn coordinated_record_binds_non_time_quantities_with_an_explicit_unit() {
    let hits=[source("r",1,"东樽的满载样件已收，净重为 34 克。\n西尊的满载样件已收，净重为 37 克。\n西尊的空载样件已收，净重为 28 克。\n东樽的满载样件已收，净重为 7 升。")];
    let r = prepare("东樽与西尊满载净重分别是多少克？", &hits, 4000);
    assert_eq!(
        r.facets()[0]
            .quotes
            .iter()
            .map(|q| q.start_line)
            .collect::<Vec<_>>(),
        [1, 2]
    );
}

#[test]
fn enumerated_named_fields_preserve_the_missing_slot() {
    let r = prepare(
        "关于芦纹盘，刻度和表面涂层分别是什么？",
        &[source(
            "r",
            1,
            "# 芦纹盘\n刻度：四档\n# 芦纹袋\n表面涂层：漆面",
        )],
        4000,
    );
    assert_eq!(r.facets().len(), 2);
    assert_eq!(r.facets()[0].quotes[1].text, "刻度：四档");
    assert!(r.facets()[1].quotes.is_empty());
}

fn claim(subject: &str, predicate: &str, value: &str) -> Value {
    json!({"selections":[{"facet":1,"sentences":[{"id":1,"subject":subject,"predicate":predicate,"value":value}]}]})
}

#[test]
fn semantic_read_can_resolve_novel_predicates_only_from_bound_verbatim_spans() {
    let hits = [source(
        "local/private.md",
        7,
        "霜灯站把捡到的雨具寄存在蓝木箱。",
    )];
    let question = "霜灯站遗失的伞应该去哪里领？";
    let mut read = prepare(question, &hits, 4000);
    assert!(read.facets()[0].quotes.is_empty());
    assert!(read.model_request().is_some());
    read.apply_model(&claim("霜灯站", "寄存在", "蓝木箱"))
        .unwrap();
    assert_eq!(read.facets()[0].quotes[0].text, hits[0].text);
    assert_eq!(read.facets()[0].quotes[0].start_line, 7);
    for wrong in [
        claim("霜灯", "寄存在", "蓝木箱"),
        claim("霜灯站", "领取处", "蓝木箱"),
        claim("霜灯站", "寄存在", "门卫室"),
        json!({"selections":[{"facet":1,"sentences":[1]}]}),
    ] {
        let mut read = prepare(question, &hits, 4000);
        read.apply_model(&wrong).unwrap();
        assert!(read.facets()[0].quotes.is_empty());
    }
}

#[test]
fn whole_section_can_bind_a_paraphrased_label_and_keeps_its_citation() {
    let hits = [source(
        "private/heading",
        14,
        "# 纹绢样张\n避潮诀窍：装入封口袋\n# 纹绢样张二号\n避潮诀窍：放在玻璃柜",
    )];
    let question = "关于纹绢样张，防潮措施是什么？";
    let mut read = prepare(question, &hits, 4000);
    let packet = read.model_request().unwrap();
    assert!(!packet.contains("private/heading"));
    read.apply_model(&json!({"selections":[{"facet":1,"sentences":[
        {"id":1,"subject":"纹绢样张","predicate":"避潮诀窍","value":"装入封口袋"},
        {"id":2,"subject":"纹绢样张","predicate":"避潮诀窍","value":"放在玻璃柜"}
    ]}]}))
    .unwrap();
    assert_eq!(
        read.facets()[0]
            .quotes
            .iter()
            .map(|q| q.start_line)
            .collect::<Vec<_>>(),
        [14, 15]
    );
}

#[test]
fn scope_ellipsis_requires_an_explicit_document_and_a_matching_clause() {
    let mut hit = source("p", 5, "先用软刷扫掉碎屑，然后用湿布擦拭表面。");
    let q = "这份笔记建议怎么清理表面？";
    let mut read = prepare(q, &[hit.clone()], 4000);
    assert!(read.model_request().is_none());
    hit.match_kind = "scoped-original".into();
    read = prepare(q, &[hit.clone()], 4000);
    assert!(read.model_request().is_some());
    read.apply_model(&claim("", "擦拭", "湿布")).unwrap();
    assert_eq!(read.facets()[0].quotes[0].start_line, 5);
    let mut cross = prepare(q, &[hit], 4000);
    cross.apply_model(&claim("", "擦拭", "软刷")).unwrap();
    assert!(cross.facets()[0].quotes.is_empty());
}

#[test]
fn shared_weekday_is_required_for_each_independent_answer() {
    let hit = source("p", 1, "鹭羽社周六营业至 18:30。长石馆周日 16:10 关闭。");
    let read = prepare("只看周六，鹭羽社几点打烊，长石馆几点关门？", &[hit], 4000);
    assert_eq!(read.facets().len(), 2);
    assert!(read.facets().iter().all(|f| f.question.contains("周六")));
    assert_eq!(read.facets()[0].quotes[0].text, "鹭羽社周六营业至 18:30。");
    assert!(read.facets()[1].quotes.is_empty());
    assert!(read.model_request().is_none());
}

#[test]
fn local_procedure_requires_an_explicit_action_with_its_steps() {
    let hit = source("p", 1, "星野组整理图册时先夹入无酸衬纸。");
    let read = prepare("星野组怎么整理图册？", &[hit], 4000);
    assert_eq!(
        read.facets()[0].quotes[0].text,
        "星野组整理图册时先夹入无酸衬纸。"
    );
}

#[test]
fn registered_dates_versions_units_and_denials_reject_an_unreliable_model() {
    for (q, original, subject, predicate, value) in [
        (
            "桐漆板应该刷多少毫升？",
            "桐漆板的封层耗用 4 升。",
            "桐漆板",
            "耗用",
            "4 升",
        ),
        (
            "桐漆板周六该怎么包装？",
            "桐漆板周日用牛皮纸缠紧。",
            "桐漆板",
            "缠紧",
            "牛皮纸",
        ),
        (
            "桐漆板 2027-04-11 怎么包装？",
            "桐漆板 2027-04-12 用牛皮纸缠紧。",
            "桐漆板",
            "缠紧",
            "牛皮纸",
        ),
        (
            "桐漆板 v1 怎么包装？",
            "桐漆板 v10 用牛皮纸缠紧。",
            "桐漆板",
            "缠紧",
            "牛皮纸",
        ),
        (
            "桐漆板怎么包装？",
            "桐漆板不得用牛皮纸缠紧。",
            "桐漆板",
            "缠紧",
            "牛皮纸",
        ),
        (
            "桐漆板怎么包装？",
            "桐漆板二号用牛皮纸缠紧。",
            "桐漆板",
            "缠紧",
            "牛皮纸",
        ),
        (
            "桐漆板怎么包装？",
            "# 桐漆板\n桐漆板二号的包材：牛皮纸",
            "桐漆板",
            "包材",
            "牛皮纸",
        ),
    ] {
        let mut read = prepare(q, &[source("p", 1, original)], 4000);
        assert!(read.facets()[0].quotes.is_empty(), "{original}");
        assert!(read.model_request().is_none(), "{original}");
        read.apply_model(&claim(subject, predicate, value)).unwrap();
        assert!(read.facets()[0].quotes.is_empty(), "{original}");
    }
}

#[test]
fn leading_weekday_can_bind_the_heading_of_an_explicit_deferred_time() {
    let r = prepare(
        "周六阅览室几点关，讲座几点开始？",
        &[source(
            "p",
            11,
            "# 周六\n阅览室 18:00 关闭。讲座开始时间另行通知。",
        )],
        4000,
    );
    assert_eq!(r.facets().len(), 2);
    assert!(r
        .facets()
        .iter()
        .all(|f| f.question.contains("周六") && f.quotes.len() == 2));
    assert_eq!(r.facets()[1].quotes[1].text, "讲座开始时间另行通知。");
    let r = prepare(
        "周六阅览室几点关，周日讲座几点开始？",
        &[source(
            "p",
            11,
            "阅览室周六 18:00 关闭。讲座周日 14:20 开始。",
        )],
        4000,
    );
    assert_eq!(r.facets()[1].quotes[0].text, "讲座周日 14:20 开始。");
}

#[test]
fn named_scope_title_is_only_in_packet_if_repeated_in_question() {
    let mut hit = source("p", 8, "先用清水冲洗表面。");
    hit.match_kind = "scoped-original".into();
    hit.title = Some("云木工序.md".into());
    let mut read = prepare("《云木工序》怎么清理？", &[hit.clone()], 4000);
    let packet = read.model_request().unwrap();
    assert!(packet.contains("scopeTitle"));
    read.apply_model(&claim("云木工序", "冲洗", "清水"))
        .unwrap();
    assert_eq!(read.facets()[0].quotes[0].text, "先用清水冲洗表面。");
    let read = prepare("这份笔记建议怎么清理表面？", &[hit], 4000);
    assert!(!read.model_request().unwrap().contains("云木工序"));
}

#[test]
fn explicit_display_title_is_budgeted_once_and_cannot_be_an_internal_locator() {
    let body = "先用清水冲洗表面。然后用细布擦净。";
    let mut hit = source("p", 2, body);
    hit.title = Some("云木工序.md".into());
    hit.match_kind = "scoped-original".into();
    let q = "《云木工序》怎么清理？";
    let n = body.chars().count() + 4;
    let r = prepare(q, &[hit.clone()], n);
    let packet: Value = serde_json::from_str(&r.model_request().unwrap()).unwrap();
    assert_eq!(packet["scopeTitles"], json!({"云木工序":[1]}));
    assert_eq!(r.source_chars(), n);
    assert!(prepare(q, &[hit.clone()], n - 1).source_chars() < n);
    for title in [
        "relative/private.md",
        "/Users/x/note.md",
        r"D:\private\note",
        "页_00000000-0000-0000-0000-000000000010.md",
    ] {
        hit.title = Some(title.into());
        let q = format!("这份笔记建议怎么清理？{title}");
        let r = prepare_facets(&[q], &[hit.clone()], 4000);
        assert!(r.scope_titles.is_empty(), "{title}");
    }
}

#[test]
fn local_schedule_binds_a_whole_heading_and_bare_action_field() {
    let hit = source(
        "p",
        1,
        "# 罗纹厅\n关闭时间：18:20\n售票口关闭时间：17:50\n# 罗纹厅二号\n关闭时间：20:40",
    );
    let r = prepare("罗纹厅几点打烊？", &[hit], 4000);
    assert_eq!(
        r.facets()[0]
            .quotes
            .iter()
            .map(|q| q.start_line)
            .collect::<Vec<_>>(),
        [1, 2]
    );
}

#[test]
fn numeric_prefixes_are_part_of_the_unit_and_numbered_variants_keep_their_name() {
    for (q, text, subject, predicate, value) in [
        (
            "绿锦组需要多少克？",
            "绿锦组需要 3 千克。",
            "绿锦组",
            "需要",
            "3 千克",
        ),
        (
            "绿锦组需要多少毫克？",
            "绿锦组需要 3 克。",
            "绿锦组",
            "需要",
            "3 克",
        ),
        (
            "穗蓝馆几点关闭？",
            "穗蓝馆二号于 18:30 关闭。",
            "穗蓝馆",
            "关闭",
            "18:30",
        ),
    ] {
        let mut read = prepare(q, &[source("p", 1, text)], 4000);
        assert!(read.facets()[0].quotes.is_empty(), "{text}");
        assert!(read.model_request().is_none(), "{text}");
        read.apply_model(&claim(subject, predicate, value)).unwrap();
        assert!(read.facets()[0].quotes.is_empty(), "{text}");
    }
}

#[test]
fn naming_requires_the_whole_owner_and_relation_and_preserves_conflicts() {
    let hits = [source("a.md", 7, "海湾组本次领用的号牌名为云梯。\n海湾组上次领用的号牌名为青苔。\n海湾组本次借出的号牌名为飞鱼。\n海湾组本次领用的号牌名为石门。")];
    let read = prepare("这次由海湾组领用的号牌叫什么？", &hits, 4000);
    let lines = read.facets()[0]
        .quotes
        .iter()
        .map(|q| q.start_line)
        .collect::<Vec<_>>();
    assert_eq!(lines, [7, 10]);
}

#[test]
fn conditioned_reading_keeps_only_current_object_and_condition_as_related_originals() {
    let question = "白沙仓在检修期间要留几箱水，用什么登记领取人？";
    let frame = scoped_clause::Frame::parse(question).unwrap();
    let body = "# 正本\n白沙仓在检修期间留存三箱水。\n白沙仓在营业期间登记领取人。\n白沙仓二号库在检修期间登记领取人。\n黑沙仓在检修期间留存六箱水。\n# 草案\n## 操作说明\n白沙仓在检修期间留存九箱水。";
    let hit = source("b.md", 11, body);
    let related = frame.related(&hit);
    assert_eq!(related.len(), 1);
    assert_eq!((related[0].start_line, related[0].end_line), (12, 12));
    assert_eq!(related[0].match_kind, "related-original");
    assert!(frame
        .related(&source("c.md", 2, "白沙仓在检修期间停电。"))
        .is_empty());
}

#[test]
fn numbered_platform_is_not_a_second_day_in_a_dated_source() {
    let request = semantic::Request::new("核对8月12日的发车时间", "核对发车时间");
    assert!(request.compatible_original_conditions("首班在07:20由4号站台发车。", "8月12日值班表"));
    assert!(!request
        .compatible_original_conditions("8月11号首班在07:20由4号站台发车。", "8月12日值班表"));
}

#[test]
fn current_inventory_preserves_unit_owner_and_period_in_a_partial_answer() {
    let hit = source("spec.md", 3, "红玉柜目前安装三层滤片。\n上期红玉柜安装五层滤片。\n红玉柜二号机目前安装七层滤片。\n红玉柜目前安装九片滤棉。\n红玉柜目前计划安装六层滤片。");
    let read = prepare("红玉柜现在装几层滤片？保修期是哪年？", &[hit], 4000);
    let points = read.facets();
    assert_eq!(points.len(), 2);
    assert_eq!(
        points[0]
            .quotes
            .iter()
            .map(|q| q.start_line)
            .collect::<Vec<_>>(),
        [3]
    );
    assert!(points[1].quotes.is_empty());
}

#[test]
fn scoped_followup_uses_current_clause_and_keeps_negative_source() {
    let hit=source("board.md", 8, "# 运行说明\n晨星车在夜间检修时停靠北库。\n夜间检修的晨星车不允许充电。\n晨星车在白天检修时允许充电。\n晨星车二号在夜间检修时允许充电。\n# 草案\n## 夜间安排\n晨星车在夜间检修时允许充电。");
    let originals = concordance::originals(
        "晨星车在夜间检修时，停靠哪里，可以充电吗？",
        &hit,
        Some("晨星车"),
    )
    .unwrap();
    let mut ids = originals.iter().map(|s| s.start_line).collect::<Vec<_>>();
    ids.sort();
    assert_eq!(ids, [9, 10]);
    assert!(originals
        .iter()
        .all(|s| s.start_line == s.end_line && !s.evidence));
}

#[test]
fn ambiguous_identification_never_anchors_to_one_name() {
    let hit = source(
        "desk.md",
        1,
        "桂台本轮登记的是青原号。\n桂台本轮登记的是海原号。\n青原号周末发车。\n海原号周末发车。",
    );
    let results = concordance::originals("桂台本轮登记的是哪辆车？", &hit, None);
    assert!(!results
        .unwrap_or_default()
        .iter()
        .any(|s| s.match_kind == "subject-anchor"));
}

#[test]
fn a_transition_after_the_referenced_noun_keeps_the_new_stage() {
    let hit = source(
        "pump.md",
        5,
        "灰羽泵例行保养由蓝组签字。\n灰羽泵交接复验由青组签字。",
    );
    let results =
        concordance::originals("灰羽泵 那台泵到交接复验，谁来签字？", &hit, Some("灰羽泵"))
            .unwrap();
    assert_eq!(
        results.iter().map(|s| s.start_line).collect::<Vec<_>>(),
        [6]
    );
}

#[test]
fn independently_asked_questions_keep_their_own_shift_and_origin() {
    let question = "展品破损几天内登记？夜班暂存区用哪种托盘？";
    let mut hit = source(
        "a.md",
        8,
        "展品破损需在两天内登记。\n托盘下周更换。\n草案建议展品破损暂缓登记。",
    );
    hit.evidence = true;
    let lines = compatible_original_lines(question, &hit);
    assert_eq!(lines.iter().map(|r| r.start_line).collect::<Vec<_>>(), [8]);
    assert_eq!(lines[0].text, "展品破损需在两天内登记。");
    assert_eq!(lines[0].match_kind, "related-original");

    let mut other = source("other.md", 1, "大厅储物箱破损需在两天内登记。");
    other.evidence = true;
    assert!(compatible_original_lines(question, &other).is_empty());

    let restricted = "只看周一，展品破损几天内登记？暂存区用哪种托盘？";
    assert!(compatible_original_lines(restricted, &hit).is_empty());
}

#[test]
fn deadline_weekday_can_differ_from_the_named_event_day() {
    let question = "周三讲座什么时候截止报名？";
    let query = semantic::Request::new(question, question);
    assert!(query.compatible_original_conditions("讲座报名于周一17:00截止。", "青禾周三讲座通知"));
    for (line, label) in [
        ("周一讲座报名截止。", "青禾周三讲座通知"),
        ("讲座报名于周一17:00截止。", "周三展览通知"),
        ("展览报名于周一17:00截止。", "青禾周三讲座通知"),
    ] {
        assert!(!query.compatible_original_conditions(line, label));
    }
}

#[test]
fn requested_fields_share_the_condition_and_reject_similar_subjects() {
    let doc = source("handoff.md", 10, "# 交接\n雪岭画册在夜班移交时于一层盖章。\n夜班移交雪岭画册使用铜色封皮。\n日班移交雪岭画册在前台盖章，使用金色封皮。\n夜班移交雪岭画册抄件用白色封皮。\n夜班移交雪岭画纸用绿色封皮。\n雪岭画册在日班归档，夜班移交另外一本时使用银色封皮。\n夜班移交雪岭画册。对面的书架使用黑色封皮。");
    let result =
        concordance::originals("请列出雪岭画册在夜班移交的盖章地点与封皮颜色。", &doc, None)
            .unwrap();
    assert_eq!(
        result
            .iter()
            .map(|s| (s.start_line, s.end_line))
            .collect::<Vec<_>>(),
        [(11, 11), (12, 12)]
    );
    assert!(result
        .iter()
        .all(|s| !s.evidence && s.match_kind == "related-original"));
}

#[test]
fn shared_name_prefix_does_not_attach_a_sibling_or_different_condition() {
    let doc = source("notes.md", 1, "# 校对\n初版松月样册复核时，核对签字栏。\n松月样册抄件归档。\n修订的松月样册复核时，需要重新签字。\n初版松月样册的复核由夜班签字。\n杏月样册复核时，由印刷厂签字。");
    let answer =
        concordance::originals("给初版的松月样册复核时，要核对哪处，由谁签字？", &doc, None)
            .unwrap();
    assert!(answer.iter().any(|s| s.text.contains("夜班")));
    assert!(!answer
        .iter()
        .any(|s| s.text.contains("修订") || s.text.contains("抄件") || s.text.contains("印刷厂")));
}

#[test]
fn explicitly_named_locations_bind_the_item_and_the_full_subject() {
    let doc = source("notes.md", 1, "# 暂存\n《晚潮》寄存在竹柜。\n《晚潮》副本寄存在铁架。\n《夜潮》寄存在木箱。\n《晚潮》印着银字，库房位于南坡。\n红柜接晚班，画卷放在左格。\n青柜接白班，画卷挂在二层。\n青柜抄件旁的画卷放在四层。\n青柜接夜班，围巾挂在门边。");
    for (q, expected) in [
        ("《晚潮》的样书放在哪个书柜？", 2),
        ("换到青柜呢？画卷该放在哪里？", 7),
    ] {
        let result = concordance::originals(q, &doc, None).unwrap();
        assert_eq!(
            result.iter().map(|v| v.start_line).collect::<Vec<_>>(),
            [expected]
        );
        assert!(result.iter().all(|v| !v.evidence));
    }
    assert!(concordance::originals("《晚潮》什么时候出版？", &doc, None).is_none());
}

#[test]
fn short_scope_keeps_adjacent_named_rows_and_excludes_other_owners() {
    let text = "# 原始记录\n设计院归档时，编号由领班填写。\n设计院归档用纸盒。\n技术部归档也用纸盒。\n## 意见稿\n设计院归档使用胶带和纸盒。";
    let mut hit = crate::candidate_reading::explicit_passage(
        "one",
        "记录",
        "hash",
        1,
        text.lines().count(),
        text.into(),
    );
    let ask = "设计院归档要怎样使用纸盒与编号？";
    let got = concordance::short_related(ask, &hit);
    assert_eq!(got.iter().map(|s| s.start_line).collect::<Vec<_>>(), [2, 3]);
    assert!(got
        .iter()
        .all(|s| !s.evidence && s.text == text.lines().nth(s.start_line - 1).unwrap()));
    assert!(concordance::short_related("请对比设计院归档的纸盒与编号", &hit).is_empty());
    assert!(concordance::short_related("未见过的“银塔”归档纸盒编号？", &hit).is_empty());
    hit.id = 10;
    assert!(concordance::short_related(ask, &hit).is_empty());
}

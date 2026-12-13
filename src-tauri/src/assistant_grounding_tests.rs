use super::*;
fn response(sources: Vec<SearchResult>) -> ChatResponse {
    ChatResponse {
        external_sources: vec![],
        trace: None,
        memory: None,
        finish_reason: "stop".into(),
        text: "OLD_MODEL_UNSUPPORTED_满意度100%".into(),
        sources,
        warning: None,
        retrieval_mode: "bm25".into(),
        rerank_status: "disabled".into(),
        model: "local-fixture".into(),
        scope: None,
        chart_warnings: vec![],
        rejected_charts: vec![],
        citation_checks: vec![],
    }
}
fn fixture(data: &Path) -> (Workspace, Conversation, String, Vec<SearchResult>) {
    let mut sources = vec![];
    for (title, body) in [
        ("青石阅读站.md", "人数：甲方案120人。日期：周二。场地：北岸馆。年龄：12岁。渠道：现场报名。时长：60分钟。费用：0元。容量：200人。老师：青禾。电话：未提供。地址：北岸路。路线：步行。座位：120个。图书：20册。"),
        ("白帆读书社.md", "人数：乙方案80人。日期：周四。场地：白帆馆。年龄：15岁。渠道：线上报名。时长：90分钟。费用：0元。容量：100人。老师：白帆。电话：未提供。地址：白帆路。路线：步行。座位：80个。图书：20册。"),
    ] {
        let d = library::create_document(data, "inbox", title, body).unwrap();
        sources.push(serde_json::from_value(serde_json::json!({"id":sources.len()+1,"path":d.path,"documentId":d.id,"title":d.title,"text":body,"heading":"人数","hash":files::hash(body),"startLine":1,"endLine":1,"score":1.0,"bm25Rank":1,"evidence":true,"matchKind":"keyword"})).unwrap());
    }
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let space = workspace_id(data, &ws);
    let c = create(data, &space, None, "当前空间".into(), None).unwrap();
    let start = begin_with_mode(
        data,
        &space,
        &c.id,
        c.revision,
        "比较青石阅读站与白帆读书社的人数、日期、场地、年龄、渠道、时长、费用、容量、老师、电话、地址、路线、座位和图书",
        None,
        None,
        "grounding-first",
        "keyword",
    )
    .unwrap();
    let c = finish(data, &space, &start, Ok(&response(sources.clone())), false).unwrap();
    (ws, c, start.turn_id, sources)
}
fn follow(data: &Path, ws: &Workspace, c: &Conversation, parent: &str, question: &str) -> Started {
    begin_with_mode(
        data,
        &workspace_id(data, ws),
        &c.id,
        c.revision,
        question,
        Some(parent),
        None,
        &Uuid::new_v4().to_string(),
        "hybrid",
    )
    .unwrap()
}
#[test]
fn current_satisfaction_requirement_cannot_be_granted_by_previous_count_question_or_model_claim() {
    let data = tempfile::tempdir().unwrap();
    let (ws, c, parent, mut candidates) = fixture(data.path());
    // Reproduce the unsafe old approach: many prior attributes outvote one missing
    // new attribute under the global 2/3 evidence rule.
    let unsafe_history_query = format!("{}\n追问：它们哪个满意度更高？", c.turns[0].question);
    crate::retrieval::mark_lexical_evidence(&unsafe_history_query, &mut candidates);
    assert!(
        candidates.iter().all(|r| r.evidence),
        "fixture must reproduce historical predicate dilution"
    );
    let start = follow(data.path(), &ws, &c, &parent, "它们哪个满意度更高？");
    let prepared = prepare(data.path(), &ws, &start).unwrap();
    assert!(prepared.clarification.is_none());
    assert!(prepared.retrieval_question.contains("青石阅读站"));
    assert!(prepared.retrieval_question.contains("满意度"));
    assert!(!prepared.retrieval_question.contains("人数"));
    assert!(!prepared.retrieval_question.contains("100%"));
    assert!(!start.prompt_question.contains("OLD_MODEL_UNSUPPORTED"));
    tighten(prepared.gate.as_ref().unwrap(), &mut candidates);
    assert!(candidates.iter().all(|r| !r.evidence));
    assert!(crate::retrieval::generation_context(&ws, &candidates, 16000, false).is_empty());
}
#[test]
fn trusted_names_assist_same_attribute_recall_but_never_upgrade_a_rerank_reject() {
    let data = tempfile::tempdir().unwrap();
    let (ws, c, parent, mut candidates) = fixture(data.path());
    let start = follow(data.path(), &ws, &c, &parent, "它们的人数呢？");
    let prepared = prepare(data.path(), &ws, &start).unwrap();
    crate::retrieval::mark_lexical_evidence(&prepared.retrieval_question, &mut candidates);
    assert!(candidates.iter().all(|r| r.evidence));
    let gate = prepared.gate.unwrap();
    assert_eq!(gate.attributes, vec!["人数"]);
    tighten(&gate, &mut candidates);
    assert!(candidates.iter().all(|r| r.evidence));
    candidates[0].evidence = false;
    tighten(&gate, &mut candidates);
    assert!(!candidates[0].evidence);
    assert!(candidates[1].evidence);
    let mut foreign = candidates[1].clone();
    foreign.path = "other.md".into();
    foreign.evidence = true;
    tighten(&gate, std::slice::from_mut(&mut foreign));
    assert!(!foreign.evidence);
}
#[test]
fn no_trusted_source_or_no_current_attribute_returns_local_clarification() {
    let data = tempfile::tempdir().unwrap();
    let (ws, c, parent, _) = fixture(data.path());
    let start = follow(data.path(), &ws, &c, &parent, "哪个更高？");
    assert!(prepare(data.path(), &ws, &start)
        .unwrap()
        .clarification
        .is_some());
    let empty = begin_with_mode(
        data.path(),
        &workspace_id(data.path(), &ws),
        &c.id,
        get(data.path(), &workspace_id(data.path(), &ws), &c.id)
            .unwrap()
            .revision,
        "它们的满意度呢",
        None,
        None,
        "no-source",
        "keyword",
    )
    .unwrap();
    assert!(prepare(data.path(), &ws, &empty)
        .unwrap()
        .clarification
        .is_some());
}
#[test]
fn changed_or_removed_referents_cannot_silently_bind_to_new_content() {
    let data = tempfile::tempdir().unwrap();
    let (ws, c, parent, sources) = fixture(data.path());
    let start = follow(data.path(), &ws, &c, &parent, "它们的人数呢？");
    let path = files::resolve(&ws.root, &sources[0].path, false).unwrap();
    fs::write(path, "外部修改后的新内容").unwrap();
    assert!(prepare(data.path(), &ws, &start)
        .unwrap()
        .clarification
        .is_some());
}

#[test]
fn explicit_subject_prefixes_are_not_mistaken_for_a_missing_pronoun() {
    assert!(!is_followup("再生能源的补贴条件是什么", true));
    assert!(!is_followup("那曲县的人口是多少", true));
    assert!(!is_followup("那青禾方案的报名人数是多少", true));
    assert!(!is_followup("分别列出青禾方案和白帆方案的人数", false));
    assert!(is_followup("它的预算是多少", false));
    assert!(!is_followup("这些资料里有灯具的订购价格吗？", false));
    assert!(!is_followup("这些记录给了烤箱品牌吗？", false));
    assert!(is_followup("这些记录里还有其他安排吗？", true));
    assert!(is_followup("那它的预算呢", true));
    assert!(is_followup("分别列出报名人数", true));
}

#[test]
fn a_bare_service_followup_inherits_only_an_explicit_time_request() {
    assert_eq!(
        followup_clock("那最后一班呢？", Some("周日首班几点？")),
        Some("末班")
    );
    assert_eq!(
        followup_clock("那最后一班呢？", Some("周日首班哪个门发车？")),
        None
    );
    assert_eq!(
        followup_clock("那最后一班几点发车？", Some("周日首班哪个门发车？")),
        Some("末班")
    );
    assert_eq!(
        followup_clock("那最后一班7月15日几点？", Some("周日首班几点？")),
        None
    );
}

#[test]
fn first_question_resolves_fixed_document_or_explicit_name_but_not_unsupported_pronouns() {
    let data = tempfile::tempdir().unwrap();
    let doc = library::create_document(
        data.path(),
        "inbox",
        "青禾方案.md",
        "报名人数120人，未提供预算。",
    )
    .unwrap();
    let ws = crate::documents::library_workspace(data.path(), "inbox").unwrap();
    let space = workspace_id(data.path(), &ws);
    for (scope, q, clarify) in [
        (
            Some(doc.path.clone()),
            "这份青禾方案的报名人数是多少？",
            false,
        ),
        (Some(doc.path.clone()), "这份文档的预算是多少？", false),
        (None, "这份青禾方案的报名人数是多少？", false),
        (None, "它们的预算是多少？", true),
    ] {
        let c = create(data.path(), &space, scope, "当前范围".into(), None).unwrap();
        let s = begin_with_mode(
            data.path(),
            &space,
            &c.id,
            c.revision,
            q,
            None,
            None,
            &Uuid::new_v4().to_string(),
            "keyword",
        )
        .unwrap();
        let prepared = prepare(data.path(), &ws, &s).unwrap();
        assert_eq!(prepared.clarification.is_some(), clarify, "{q}");
        assert!(prepared.retrieval_question.contains(if q.contains("预算") {
            "预算"
        } else {
            "报名人数"
        }));
    }
}

#[test]
fn an_unanswered_parent_can_name_one_current_document_but_never_supply_the_fact() {
    let data = tempfile::tempdir().unwrap();
    let (ws, c, parent, sources) = fixture(data.path());
    let mut s = follow(data.path(), &ws, &c, &parent, "它的容量呢？");
    s.followup_sources = Some(vec![]);
    s.previous_questions = vec!["青石阅读站的预算是999元吗？".into()];
    let p = prepare(data.path(), &ws, &s).unwrap();
    let gate = p.gate.unwrap();
    assert_eq!(gate.sources.len(), 1);
    assert_eq!(gate.sources[0].path, sources[0].path);
    assert!(!p.retrieval_question.contains("999"));
    assert!(!p.retrieval_question.contains("预算"));
    s.previous_questions = vec!["青石阅读站和白帆读书社的预算是多少？".into()];
    assert!(prepare(data.path(), &ws, &s)
        .unwrap()
        .clarification
        .is_some());
}

#[test]
fn day_only_after_two_independent_subjects_asks_which_of_those_items_to_verify() {
    let history = vec!["周六云杉书屋几点打烊，灯塔讲座几点开始？".to_owned()];
    let message = weekday_question("那周日呢？", &history)
        .unwrap()
        .unwrap_err();
    assert!(
        message.contains("周日") && message.contains("云杉书屋") && message.contains("灯塔讲座"),
        "{message}"
    );
}

#[test]
fn a_bare_weekday_followup_uses_the_previous_request_and_preserves_ambiguity_checks() {
    let prior = ["阅览室周一几点开门？".to_string()];
    for question in ["周三？", "那，周三？", "那么周三呢。"] {
        assert_eq!(
            weekday_question(question, &prior),
            Some(Ok("阅览室周三几点开门？".to_owned()))
        );
    }
    assert!(matches!(weekday_question("周二？", &[]), Some(Err(_))));
    assert_eq!(day_pointer("周三的票价是多少？"), None);
    assert_eq!(day_pointer("周三或周四呢？"), None);
}

#[test]
fn bare_period_reuses_the_previous_question_only_for_a_single_time_slot() {
    assert!(
        matches!(temporal_question("那下午呢？", &["青莲馆上午几点开门？".into()]),Some(Ok(q)) if q=="青莲馆下午几点开门？")
    );
    assert!(matches!(
        temporal_question("那下午呢？", &["上午两馆的场地和费用分别是多少？".into()]),
        Some(Err(_))
    ));
    assert!(temporal_question("下午场有什么？", &[]).is_none());
}

#[test]
fn omitted_subject_keeps_only_the_current_original_and_requested_maintenance_field() {
    let data = tempfile::tempdir().unwrap();
    let body="# 赤榆滤机\n设备装在南侧支架。\n清洗滤芯需要温水，每三周做一次。\n## 雾青压机\n清洗滤芯只用冷水，每周一次。";
    let doc = library::create_document(data.path(), "inbox", "轮组检修手册.md", body).unwrap();
    let ws = crate::documents::library_workspace(data.path(), "inbox").unwrap();
    let space = workspace_id(data.path(), &ws);
    let c = create(
        data.path(),
        &space,
        Some(doc.path.clone()),
        "单文档".into(),
        None,
    )
    .unwrap();
    let start = begin_with_mode(
        data.path(),
        &space,
        &c.id,
        c.revision,
        "赤榆滤机装在哪里？",
        None,
        None,
        "anchor",
        "keyword",
    )
    .unwrap();
    let hit=serde_json::from_value(serde_json::json!({"id":1,"path":doc.path,"documentId":doc.id,"title":doc.title,"text":body,"heading":"","hash":files::hash(body),"startLine":2,"endLine":2,"score":1.0,"evidence":true,"matchKind":"keyword"})).unwrap();
    let c = finish(data.path(), &space, &start, Ok(&response(vec![hit])), false).unwrap();
    let next = follow(
        data.path(),
        &ws,
        &c,
        &start.turn_id,
        "那多久清洗滤芯，保修费用是多少？",
    );
    let prepared = prepare(data.path(), &ws, &next).unwrap();
    let gate = prepared.gate.unwrap();
    assert_eq!(gate.named_subject.as_deref(), Some("赤榆滤机"));
    let mut original = crate::candidate_reading::explicit_passage(
        &doc.path,
        &doc.title,
        &files::hash(body),
        1,
        body.lines().count(),
        body.into(),
    );
    original.document_id = Some(doc.id);
    assert!(in_followup_range(&gate, &original));
    let actual = crate::evidence_reader::concordance::originals(
        &prepared.retrieval_question,
        &original,
        gate.named_subject.as_deref(),
    )
    .unwrap();
    assert_eq!(actual.iter().map(|s| s.start_line).collect::<Vec<_>>(), [3]);
    assert!(!actual[0].evidence);
    original.path = "其他手册.md".into();
    assert!(!in_followup_range(&gate, &original));
    assert!(!is_followup("那雾青压机的保修费用是多少？", true));
}

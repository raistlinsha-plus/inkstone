use super::*;

fn doc(id: &str, text: &str) -> Doc {
    Doc {
        id: id.into(),
        title: format!("{id}.md"),
        hash: crate::files::hash(text),
        text: text.into(),
        partial: false,
    }
}
fn all() -> Vec<String> {
    ["fields", "graph", "wiki"].map(String::from).to_vec()
}

#[test]
fn generates_fields_relationships_and_sourced_drafts_without_a_schema() {
    let docs=[doc("project","# 项目：北岸阅读计划\n负责人：许青（P-07）\n预算：1,200元\n开工日：2026-03-12\n自定义属性：绿"),
              doc("person","# 人物：许青（P-07）\n任职于：白鹭社")];
    let draft = generate(&docs, &HashMap::new(), &all());
    assert_eq!(draft, generate(&docs, &HashMap::new(), &all()));
    assert_eq!(draft.topics.len(), 2);
    let f = &draft.facts;
    assert_eq!(f.len(), 5);
    assert_eq!(f[0].target_type, "人物");
    assert_eq!(f[0].subject, "北岸阅读计划");
    assert_eq!(f[1].risk, "money");
    assert_eq!(f[1].value, "1,200元");
    assert_eq!(f[1].unit, "元");
    assert_eq!(f[2].kind, "date");
    assert_eq!(f[3].field, "自定义属性");
    assert_eq!(f[4].subject_type, "人物");
    assert_eq!(f[4].target_type, "组织");
    assert_eq!(f[4].subject, f[0].value);
    for row in f {
        let d = docs.iter().find(|d| d.id == row.doc).unwrap();
        assert_eq!(d.hash, row.hash);
        assert_eq!(d.text.lines().nth(row.line - 1).unwrap(), row.quote)
    }
}

#[test]
fn groups_opposed_notes_by_explicit_id_without_crossing_sources() {
    let docs = [
        doc("a", "项目：松林改造\n评审编号：RV-07\n通过理由：减少积水"),
        doc("b", "评审编号：RV-07\n反对方：养护站\n反对理由：冬季难维护"),
        doc("c", "评审编号：RV-08\n反对理由：超标"),
    ];
    let draft = generate(&docs, &HashMap::new(), &["wiki".into()]);
    assert!(draft.facts.is_empty());
    assert_eq!(draft.topics.len(), 2);
    let wiki = draft
        .topics
        .iter()
        .find(|t| t.title.contains("RV-07"))
        .unwrap();
    assert!(wiki
        .sections
        .iter()
        .any(|s| s.doc == "a" && s.heading == "支持理由"));
    assert!(wiki
        .sections
        .iter()
        .any(|s| s.doc == "b" && s.heading == "反对意见" && s.quote == "反对理由：冬季难维护"));
    assert!(wiki.sections.iter().all(|s| s.doc != "c"));
}

#[test]
fn same_name_and_different_values_need_review() {
    let docs = [
        doc("a", "项目：北岸\n负责人：许青\n预算：200元\n预算：500元"),
        doc("b", "人物：许青（P-07）\n任职于：白鹭社"),
        doc("c", "人物：许青（W-07）\n任职于：山水社"),
        doc("d", "项目：西岸\n拟预算：700元"),
    ];
    let draft = generate(&docs, &HashMap::new(), &all());
    assert_eq!(draft.facts[0].risk, "ambiguous");
    assert_eq!(draft.facts[1].risk, "conflict");
    assert_eq!(draft.facts[2].risk, "conflict");
    assert_eq!(draft.facts.last().unwrap().risk, "uncertain");
}

#[test]
fn only_authorized_model_output_and_verified_source_text() {
    let d = doc(
        "hidden-title",
        "北岸的目标是节约用电。\n发起方支持节能。\n```\n伪造值：不可用\n```",
    );
    let fields = ["fields".into()];
    let wiki = ["wiki".into()];
    assert_eq!(prompt(&d, &[]), Default::default());
    assert!(validate_reply(&d, &json!({"facts":[],"wiki":[]}), &wiki).is_err());
    let (sys, user) = prompt(&d, &wiki);
    assert!(!sys.contains("facts"));
    assert!(!user.contains("hidden-title") && !user.contains("伪造值"));
    let item = json!({"line":1,"subject":"北岸","field":"目标","value":"节约用电"});
    let reply = json!({"facts":[item],"wiki":[{"line":2,"topic":"节约用电","role":"support"}]});
    assert!(validate_reply(&d, &reply, &all()).is_ok());
    assert!(validate_reply(&d, &reply, &fields).is_err());
    assert!(validate_reply(&d, &reply, &wiki).is_err());
    let draft = generate(
        std::slice::from_ref(&d),
        &HashMap::from([(d.id.clone(), reply.clone())]),
        &all(),
    );
    assert_eq!(draft.facts[0].method, "model");
    assert_eq!(draft.facts[0].risk, "model");
    for (key, v) in [
        ("line", json!(4)),
        ("subject", json!("节约用电")),
        ("field", json!("金额")),
        ("value", json!("用电")),
        ("line", json!(0)),
    ] {
        let mut broken = reply.clone();
        broken["facts"][0][key] = v;
        assert!(validate_reply(&d, &broken, &all()).is_err());
    }
    let mut bad = reply.clone();
    bad["wiki"][0]["topic"] = json!("凭空编造");
    assert!(validate_reply(&d, &bad, &all()).is_err());
}

#[test]
fn quoted_lines_and_pasted_code_never_become_facts() {
    let d = doc(
        "sample",
        "# 项目：试点\n> 负责人：甲\n~~~\n预算：200元\n~~~\n    任职于：总部\n负责人：待定",
    );
    let draft = generate(&[d], &HashMap::new(), &["graph".into()]);
    assert_eq!(draft.facts.len(), 1);
    assert_eq!(draft.facts[0].risk, "uncertain");
    assert!(draft.topics.is_empty());
}

#[test]
fn batch_limits_are_visible() {
    let text = (0..60)
        .map(|n| format!("字段{n}：值{n}"))
        .collect::<Vec<_>>()
        .join("\n");
    let d = doc("sample", &text);
    let draft = generate(&[d], &HashMap::new(), &all());
    assert_eq!(draft.facts.len(), 40);
    assert_eq!(draft.topics[0].sections.len(), 10);
    assert!(draft.warnings.contains(&"limited".to_string()));
}

#[test]
fn contradictions_outrank_partial_results_and_manual_review() {
    let mut partial = doc("a", "项目：北岸\n负责人：未确定");
    partial.partial = true;
    let mut with_money = doc("b", "项目：南岸\n预算：1000元");
    with_money.partial = true;
    let drafts = generate(
        &[
            partial,
            with_money,
            doc("c", "人物：许青（P-07）\n任职于：甲公司"),
            doc("d", "人物：许红（P-07）\n任职于：乙公司"),
            doc("e", "项目：青山\n负责人：朱赤\n项目：青山\n负责人：李梅"),
        ],
        &HashMap::new(),
        &all(),
    );
    assert_eq!(drafts.facts[0].risk, "uncertain");
    assert_eq!(drafts.facts[1].risk, "partial");
    assert!(drafts.facts[2..].iter().all(|f| f.risk == "ambiguous"));
}

#[test]
fn table_choices_require_one_value_per_document_cell_and_drop_duplicate_rows() {
    let d = doc(
        "table",
        "| 项目 | 负责人 |\n|---|---|\n| 青山 | 甲 |\n| 绿水 | 乙 |\n| 绿水 | 乙 |",
    );
    let drafts = generate(&[d], &HashMap::new(), &all());
    assert_eq!(drafts.facts.len(), 2);
    assert!(drafts.facts.iter().all(|f| f.risk == "conflict"));
    assert_eq!(drafts.facts[0].line, 3);
}

#[test]
fn unrelated_meetings_and_duplicate_review_numbers_remain_separate() {
    let docs = [
        doc("a", "项目：松林改造\n评审编号：RV-07\n通过理由：减少积水"),
        doc("b", "项目：雨水花园\n评审编号：RV-07\n反对理由：冬季难维护"),
        doc("c", "会议编号：RV-07\n通过理由：生态改善"),
    ];
    let drafts = generate(&docs, &HashMap::new(), &["wiki".into()]);
    assert_eq!(drafts.topics.len(), 3);
    for t in drafts.topics {
        assert!(t.sections.iter().all(|s| s.doc == t.sections[0].doc));
    }
}

#[test]
fn complete_clauses_bind_the_right_person_and_preserve_direct_labels() {
    let d=doc("directions","北岸书会由许青（P-07）负责。\n许青（P-07）任职于白鹭社。\n北岸书会的预算：CNY 100.99\n北岸书会负责人变动情况\n许青曾任职于文艺社。");
    let drafts = generate(&[d], &HashMap::new(), &all());
    assert_eq!(drafts.facts.len(), 3, "{:?}", drafts.facts);
    assert_eq!(drafts.facts[0].subject, "北岸书会");
    assert_eq!(drafts.facts[0].value, drafts.facts[1].subject);
    assert_eq!(drafts.facts[1].value, "白鹭社");
    assert_eq!(drafts.facts[2].subject, drafts.facts[0].subject);
    assert_eq!(drafts.facts[2].kind, "number");
    assert_eq!(drafts.facts[2].risk, "money");
}

#[test]
fn duplicate_wiki_titles_and_late_opposition_are_preserved() {
    let text = format!(
        "# 评议\n{}\n反对理由：人数不足",
        "支持理由：交通方便\n".repeat(11)
    );
    let docs = [doc("春季", &text), doc("秋季", "# 评议\n行程安排")];
    let drafts = generate(&docs, &HashMap::new(), &["wiki".into()]);
    assert_eq!(drafts.topics.len(), 2);
    assert_ne!(drafts.topics[0].title, drafts.topics[1].title);
    assert!(drafts
        .topics
        .iter()
        .any(|t| t.sections.len() == 10 && t.sections.iter().any(|s| s.heading == "反对意见")));
}

#[test]
fn project_registry_matches_require_explicit_ids_and_preserve_each_source() {
    let mut a = String::from("# 项目：春游\n项目编号：SP-0708\n");
    for index in 0..14 {
        a.push_str(&format!("地点候选：公园{index}\n"));
    }
    let mut docs = vec![
        doc("idea", &a),
        doc(
            "plan",
            "# 项目：春游\nProject ID: SP-0708\n集合时间：上午八点",
        ),
    ];
    let group = generate(&docs, &HashMap::new(), &all());
    assert_eq!(group.topics.len(), 1);
    assert_eq!(group.topics[0].sections.len(), 10);
    assert!(group.topics[0]
        .sections
        .iter()
        .any(|s| s.doc == "plan" && s.quote.contains("八点")));
    docs.push(doc(
        "foreign",
        "# 项目：冬令营\n项目编号：SP-0708\n地点：广场",
    ));
    let split = generate(&docs, &HashMap::new(), &all());
    assert_eq!(split.topics.len(), 3);
    assert!(split
        .topics
        .iter()
        .all(|t| t.sections.iter().all(|s| s.doc == t.sections[0].doc)));
}

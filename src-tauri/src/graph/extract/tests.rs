use super::*;
use crate::graph::{default_schema, validate, Source};

fn base() -> Graph {
    Graph {
        schema: default_schema(),
        ..Default::default()
    }
}
fn input(txt: &str) -> Input {
    Input {
        doc: "notice".into(),
        hash: crate::files::hash(txt),
        text: txt.into(),
        ..Default::default()
    }
}
fn propose(g: &Graph, txt: &str) -> Proposed {
    let src = input(txt);
    let p = local(g, &src);
    assert!(p
        .facts
        .iter()
        .all(|f| f.status == "pending" && f.method == "local"));
    assert_eq!(p, local(g, &src));
    let mut accepted = g.clone();
    accepted.entities.extend(p.entities.clone());
    accepted.facts.extend(p.facts.clone());
    accepted
        .facts
        .iter_mut()
        .for_each(|f| f.status = "accepted".into());
    accepted.sources.push(Source {
        doc: src.doc.clone(),
        hash: src.hash.clone(),
        partial: false,
        ..Default::default()
    });
    validate::shape(&accepted).unwrap();
    validate::evidence(&accepted, &HashMap::from([(src.doc.clone(), src)])).unwrap();
    p
}

#[test]
fn single_note_multiple_subjects_and_equal_names_keep_separate_identities() {
    let p=propose(&base(),"# 项目：潮汐\n负责人：许青\n\n# 项目：灯塔\n负责人：许青\n# 项目：沙滩\n负责人：拟由王明\n");
    assert_eq!(p.facts.len(), 2);
    assert_ne!(p.facts[0].subject, p.facts[1].subject);
    assert_ne!(p.facts[0].object, p.facts[1].object);
    assert_eq!(p.entities.iter().filter(|e| e.name == "许青").count(), 2);
}

#[test]
fn ignores_code_examples_negation_and_uncertainty() {
    let p=propose(&base(),"项目：潮汐\n```md\n负责人：示例\n```\n> 负责人：摘抄\n负责人：待定\n负责人：不再由王明担任\n潮汐拟由林青负责。\n潮汐由李明负责。");
    assert_eq!(p.facts.len(), 1);
    assert_eq!(p.facts[0].line, 9);
    assert_eq!(p.facts[0].quote, "潮汐由李明负责。");
}

#[test]
fn custom_schema_table_preserves_units_and_links() {
    let mut g = base();
    g.schema.types.push("部门".into());
    g.schema.fields.push(Field {
        id: "budget".into(),
        name: "预算".into(),
        from: "部门".into(),
        kind: "number".into(),
        unit: "万元".into(),
        ..Default::default()
    });
    g.schema.fields.push(Field {
        id: "lead".into(),
        name: "主任".into(),
        from: "部门".into(),
        kind: "relation".into(),
        to: "人物".into(),
        ..Default::default()
    });
    let p=propose(&g,"| 部门 | 预算 | 主任 |\n|---|---|---|\n|甲|24.75 万元|李甲|\n|乙|202 美元|张乙|\n|丙|0万元|待定|");
    assert_eq!(p.facts.len(), 4);
    assert_eq!(p.facts[0].value, "24.75");
    assert_eq!(p.facts[0].line, 3);
    assert_eq!(p.facts.last().unwrap().value, "0");
}

#[test]
fn supports_english_fields_and_calendar_validation() {
    let p=propose(&base(),"# Event: A tour\nEvent ID: AC-123\nDate: 2028-02-29\nDate: 2027-02-29\nVenue: Room 207\nRegistrations: 0");
    assert_eq!(p.facts.len(), 4);
    assert!(p.facts.iter().any(|f| f.value == "2028-02-29"));
    assert!(!p.facts.iter().any(|f| f.value == "2027-02-29"));
}

#[test]
fn new_correction_is_a_proposal_without_automatic_overwrite() {
    let p = propose(
        &base(),
        "4 月 8 日，枫桥分馆 207 室的导览，登记人数由 33 人更正为 29 人。",
    );
    assert_eq!(p.facts.len(), 1);
    assert_eq!(p.facts[0].value, "29");
}

#[test]
fn venue_requires_a_single_approved_qualified_identity_to_reuse() {
    let mut g = base();
    let a=propose(&g,"# 2026年枫桥分馆春季导览记录\n活动编号 YH-0505。\n枫桥分馆春季导览，状态为已举办，登记人数33人。\n报名名额为40人。\n场地为枫桥分馆207室。\n活动日期为4月8日。\n主持人代号为HX64。");
    assert_eq!(a.facts.len(), 10);
    assert!(a
        .entities
        .iter()
        .any(|e| e.name == "2026 枫桥分馆 春季导览 YH-0505"));
    let room = a
        .facts
        .iter()
        .find(|f| f.predicate == "venue")
        .unwrap()
        .object
        .clone();
    g.entities = a.entities;
    g.facts = a.facts;
    let roster = input("2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。");
    assert_ne!(local(&g, &roster).facts[0].subject, room);
    g.facts
        .iter_mut()
        .for_each(|f| f.status = "accepted".into());
    let p = local(&g, &roster);
    assert_eq!(p.facts[0].subject, room);
    assert_eq!(p.facts[0].date, "2026-04-08");
    g.entities.push(Entity {
        id: "name-collision".into(),
        kind: "场地".into(),
        name: "枫桥分馆207室".into(),
        aliases: vec![],
    });
    assert_ne!(local(&g, &roster).facts[0].subject, room);
}

#[test]
fn unqualified_and_malformed_rosters_are_not_published() {
    let p = propose(
        &base(),
        "枫桥分馆207室由陈曦值班。\n2026年2月29日，枫桥分馆207室由陈曦值班。",
    );
    assert!(p.facts.is_empty());
}

#[test]
fn a_revised_day_does_not_transport_old_places_or_people() {
    let p = propose(&base(), "RD-017 改至 2027 年 3 月 14 日上午十一点。");
    assert_eq!(p.facts.len(), 2);
    assert!(p
        .facts
        .iter()
        .any(|f| f.predicate == "code" && f.value == "RD-017"));
    assert!(p.facts.iter().any(|f| f.predicate == "day"
        && f.value == "2027-03-14"
        && f.quote.contains("上午十一点")));
}

#[test]
fn a_project_owner_is_not_an_attendee_or_a_proposed_lead() {
    let p = propose(
        &base(),
        "许青参与远航项目。\n许青拟负责远航项目。\n许青不再负责远航项目。\n许青负责灯塔项目。",
    );
    assert_eq!(p.facts.len(), 1);
    let f = &p.facts[0];
    assert!(p
        .entities
        .iter()
        .any(|e| e.id == f.subject && e.kind == "项目" && e.name == "灯塔项目"));
    assert!(p
        .entities
        .iter()
        .any(|e| e.id == f.object && e.kind == "人物" && e.name == "许青"));
}

fn projects() -> Graph {
    let mut g = base();
    g.schema.fields.push(Field {
        id: "fund".into(),
        name: "预算".into(),
        from: "项目".into(),
        kind: "number".into(),
        unit: "元".into(),
        ..Default::default()
    });
    g
}

#[test]
fn grouped_values_are_exact_and_unsupported_rows_are_visible() {
    let g = projects();
    let table = "| 项目 | 预算 |\n|---|---|\n|海风|100元|\n|夜航|1,200元|";
    let p = propose(&g, table);
    assert_eq!(
        p.facts.iter().map(|f| f.value.as_str()).collect::<Vec<_>>(),
        ["100", "1200"]
    );
    assert!(p.issues.is_empty());
    assert_eq!(p.facts[1].quote, "|夜航|1,200元|");
    for bad in [
        "1.2万美元",
        "1.0000001万元",
        "1.001元",
        "1,20元",
        "1，200元",
        "1,200美元",
        "1,200",
        "1,,200元",
        "1,200元/天",
        "N/A",
        "-",
        "非公开",
        "1,200.0000123元",
        "0,120元",
    ] {
        let p = propose(&g, &table.replace("1,200元", bad));
        assert_eq!(p.facts.len(), 1, "{bad}");
        assert_eq!(p.issues.len(), 1, "{bad}");
        assert!(p.issues[0].starts_with("第 4 行 · 预算 · "), "{bad}");
        assert!(!p.issues[0].contains("夜航"));
    }
    let p = propose(
        &g,
        &format!("{table}\n|甲|1|2|\n|乙||\n|丙|-1,200,345.75 元|"),
    );
    assert_eq!(p.issues.len(), 2);
    assert_eq!(p.facts.last().unwrap().value, "-1200345.75");
    let p = propose(&g, "# 项目：海风\n预算：1,200元\n预算：12,34元");
    assert_eq!(p.facts.len(), 1);
    assert_eq!(p.facts[0].value, "1200");
    assert_eq!(p.issues.len(), 1);
}

#[test]
fn diagnostics_are_bounded_and_duplicates_are_deterministic() {
    let text = format!("|项目|预算|\n|---|---|\n{}", "|夜航|N/A|\n".repeat(124));
    let p = propose(&projects(), &text);
    assert_eq!(p.issues.len(), 101);
    assert!(p.issues.last().unwrap().contains("24"));
}

#[test]
fn custom_keys_aliases_and_effective_dates_are_row_bound() {
    let mut g = projects();
    g.schema.fields.push(Field {
        id: "key".into(),
        from: "项目".into(),
        kind: "text".into(),
        name: "项目编号".into(),
        aliases: vec!["代码".into()],
        identity: true,
        ..Default::default()
    });
    g.schema.fields.push(Field {
        id: "stage".into(),
        from: "项目".into(),
        kind: "text".into(),
        name: "阶段".into(),
        aliases: vec!["当前进度".into()],
        temporal: true,
        ..Default::default()
    });
    let p=propose(&g,"|项目|代码|当前进度|生效日期|\n|---|---|---|---|\n|海风|PR-0004|试用|2026-03-04|\n|夜航|PR-0005|交付|2026-02-29|");
    assert_eq!(p.facts.len(), 3);
    assert_eq!(p.facts[0].date, "");
    assert_eq!(p.facts[0].value, "PR-0004");
    assert_eq!(p.facts[1].subject, p.facts[0].subject);
    assert_eq!(p.facts[1].date, "2026-03-04");
    assert!(p.issues[0].contains("第 4 行 · 阶段"));
    let p=propose(&g,"# 项目：海风\n代码：PR-0004\n2026年4月8日，当前进度：试用\n当前进度：交付\n2026-05-08，海风的阶段为验收。");
    assert_eq!(p.facts.len(), 3);
    assert_eq!(p.facts[1].date, "2026-04-08");
    assert_eq!(p.facts[2].date, "2026-05-08");
    assert_eq!(p.issues.len(), 1);
    assert!(p.issues[0].contains("第 4 行"));
    g.schema.fields.last_mut().unwrap().identity = true;
    assert!(validate::schema(&g.schema).is_err());
    g.schema.fields.last_mut().unwrap().identity = false;
    g.schema
        .fields
        .last_mut()
        .unwrap()
        .aliases
        .push("代码".into());
    assert!(validate::schema(&g.schema).is_err());
}

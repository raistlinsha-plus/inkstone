use super::*;
use crate::graph::{default_schema, Entity};

fn graph() -> Graph {
    Graph {
        schema: default_schema(),
        ..Default::default()
    }
}
fn check(text: &str, row: Value) -> Result<Proposed, String> {
    let input = Input {
        text: text.into(),
        doc: "d".into(),
        hash: "h".into(),
        ..Default::default()
    };
    verify(&graph(), &input, &json!({"items":[row]}))
}
fn owner() -> Value {
    json!({"subject":"潮汐","value":"陈曦","line":1,"field":"owner","trigger":"负责人"})
}

#[test]
fn model_has_no_access_to_existing_graph_or_unquoted_text() {
    let mut g = graph();
    g.entities.push(Entity {
        id: "other-id".into(),
        kind: "人物".into(),
        name: "other-space".into(),
        ..Default::default()
    });
    let text = prompt(
        &g,
        &Input {
            text: "潮汐负责人是陈曦\n```\nsecret-example\n```".into(),
            title: "hidden-title".into(),
            ..Default::default()
        },
    );
    for name in ["other-space", "other-id", "secret-example", "hidden-title"] {
        assert!(!text.contains(name));
    }
    let p = check("潮汐负责人是陈曦。", owner()).unwrap();
    assert_eq!(p.facts.len(), 1);
    assert_eq!(p.facts[0].quote, "潮汐负责人是陈曦。");
    assert_eq!(p.facts[0].status, "pending");
    assert_eq!(p.facts[0].method, "ai");
}

#[test]
fn fabricated_inverted_or_speculative_candidates_fail_closed() {
    for s in [
        "陈曦负责人是潮汐",
        "潮汐负责人不是陈曦",
        "潮汐负责人拟为陈曦",
        "潮汐负责人：李明。陈曦。",
        "潮汐\n负责人：陈曦",
        "潮汐、陈曦",
        "潮汐负责人：陈曦或陈曦",
    ] {
        assert!(check(s, owner()).is_err(), "{s}");
    }
    for (k, v) in [
        ("line", json!(0)),
        ("value", json!("李明")),
        ("status", json!("accepted")),
        ("subject", json!("")),
        ("field", json!("unknown")),
        ("date", json!("2026-03-14")),
    ] {
        let mut row = owner();
        row[k] = v;
        assert!(check("潮汐负责人是陈曦。", row).is_err());
    }
}
#[test]
fn reject_identifier_and_measurement_prefixes() {
    let row =
        json!({"field":"registered","trigger":"登记人数","value":"33","subject":"YH-05","line":1});
    for bad in ["YH-050 登记人数 33 人", "YH-05 登记人数 333 人"] {
        assert!(check(bad, row.clone()).is_err());
    }
    assert_eq!(
        check("YH-05 登记人数 33 人", row).unwrap().facts[0].value,
        "33"
    );
}
#[test]
fn duty_requires_an_evidenced_calendar_date() {
    let row = json!({"field":"duty","trigger":"值班","value":"陈曦","subject":"枫桥分馆207室","line":1,"date":"2026年4月8日"});
    assert!(check("2026年4月9日，枫桥分馆207室由陈曦值班。", row.clone()).is_err());
    let p = check("2026年4月8日，枫桥分馆207室由陈曦值班。", row).unwrap();
    assert_eq!(p.facts[0].date, "2026-04-08");
}

#[test]
fn an_adjacent_role_or_a_different_unit_does_not_support_the_fact() {
    for text in ["潮汐负责人是许青，另有陈曦参与。", "潮汐负责人是陈曦？"]
    {
        assert!(check(text, owner()).is_err());
    }
    let row =
        json!({"field":"registered","trigger":"登记人数","value":"33","subject":"YH-05","line":1});
    for text in [
        "YH-05 登记人数 3 人，名额 33 人",
        "YH-05 登记人数 33.2人",
        "YH-05 登记人数 33 万人",
    ] {
        assert!(check(text, row.clone()).is_err());
    }
}

#[test]
fn model_field_alias_requires_same_line_temporal_evidence() {
    let mut g = graph();
    g.schema.fields.push(Field {
        id: "stage".into(),
        from: "项目".into(),
        kind: "text".into(),
        name: "阶段".into(),
        aliases: vec!["进度".into()],
        temporal: true,
        ..Default::default()
    });
    let input = Input {
        doc: "d1".into(),
        hash: "h".into(),
        text: "2026-05-04，潮汐的进度为试用。".into(),
        ..Default::default()
    };
    let mut response = json!({"items":[{"line":1,"subject":"潮汐","field":"stage","trigger":"进度","value":"试用","date":"2026-05-04"}]});
    let p = verify(&g, &input, &response).unwrap();
    assert_eq!(p.facts[0].date, "2026-05-04");
    g.entities = p.entities.clone();
    assert!(crate::graph::validate::supported(&g, &p.facts[0], &input));
    for date in ["", "2026-05-05"] {
        response["items"][0]["date"] = json!(date);
        assert!(verify(&g, &input, &response).is_err());
    }
}

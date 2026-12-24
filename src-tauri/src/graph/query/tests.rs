use super::super::{default_schema, extract, Input, Source};
use super::*;

fn graph() -> Graph {
    Graph {
        schema: default_schema(),
        ..Default::default()
    }
}
fn add(g: &mut Graph, path: &str, body: &str) {
    let source = Input {
        doc: path.into(),
        hash: crate::files::hash(body),
        text: body.into(),
        title: path.into(),
        ..Default::default()
    };
    let draft = extract::local(g, &source);
    g.sources.push(Source {
        doc: source.doc,
        hash: source.hash,
        partial: false,
        ..Default::default()
    });
    g.entities.extend(draft.entities);
    g.facts.extend(draft.facts.into_iter().map(|mut f| {
        f.status = "accepted".into();
        f
    }));
}
const GUIDE:&str="# 2026年枫桥分馆春季导览记录\n活动编号 YH-0505。\n枫桥分馆春季导览，状态为已举办，登记人数33人。\n报名名额为40人。\n场地为枫桥分馆207室。\n活动日期为4月8日。\n主持人代号为HX64。";
const TOUR:&str="# 2026年枫桥分馆春季晨读记录\n活动编号 YH-0501。\n枫桥分馆春季晨读，状态为已举办，登记人数17人。";
const SUM: &str = "2026 年枫桥分馆春季活动登记人数合计多少？排除取消和并场记录。";

#[test]
fn register_queries_and_all_required_originals() {
    let (data, _) = crate::evaluation_v065::load("v3.1-rc", "local.json");
    let mut g = graph();
    for d in &data.documents {
        add(&mut g, &d.path, &d.text);
    }
    let mut tested = 0;
    let mut required = 0;
    // Known development corpus, with explicit simulated approval of each candidate.
    for c in &data.cases {
        if !matches!(c.kind.as_str(), "编号" | "比较" | "统计") {
            continue;
        }
        let r = ask(&g, &c.question).unwrap_or_else(|| panic!("No answer for {}", c.id));
        let rubric = c.rubric.as_str().unwrap();
        match c.kind.as_str() {
            "编号" => {
                let value = rubric.trim_end_matches('。').split_once('为').unwrap().1;
                let matched = if c.question.contains("活动日期") {
                    r.text
                        .contains(&extract::calendar_day(value, Some(2026)).unwrap())
                } else {
                    r.text.contains(value)
                };
                assert!(matched, "{} {rubric}: {}", c.id, r.text);
            }
            "比较" => assert!(
                r.text.starts_with("2026 ") && r.text.lines().next().unwrap().ends_with(rubric),
                "{} {rubric}: {}",
                c.id,
                r.text
            ),
            _ => {
                let expected = rubric
                    .split_once('共')
                    .unwrap()
                    .1
                    .split_once('人')
                    .unwrap()
                    .0;
                assert!(
                    r.text
                        .starts_with(&format!("已核对的图谱记录合计 {expected}人次")),
                    "{} {rubric}: {}",
                    c.id,
                    r.text
                );
                assert!(r.text.contains("排除 2"));
            }
        }
        for source in &c.gold_sources {
            assert!(
                g.facts.iter().any(|f| f.doc == source.path
                    && f.line == source.line
                    && f.quote.contains(&source.quote)
                    && r.ids.contains(&f.id)),
                "{} {}:{}",
                c.id,
                source.path,
                source.line
            );
            required += 1;
        }
        tested += 1;
    }
    assert_eq!((tested, required), (24, 84));
}

#[test]
fn timed_path_needs_both_steps_and_correct_day() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(&mut g,"duty","2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。\n2026 年 4 月 9 日，枫桥分馆 207 室由顾云值班。");
    let q = "导览当天，场地由谁值班？";
    let r = ask(&g, q).unwrap();
    assert!(
        r.text.contains("207室") && r.text.contains("陈曦") && !r.text.contains("顾云"),
        "{}",
        r.text
    );
    for p in ["venue", "day", "duty"] {
        assert!(
            g.facts
                .iter()
                .any(|f| f.predicate == p && r.ids.contains(&f.id)),
            "{p}"
        );
    }
    g.sources.retain(|s| s.doc != "duty");
    let r = ask(&g, q).unwrap();
    assert!(
        r.text.contains("207室") && !r.text.contains("陈曦"),
        "{}",
        r.text
    );
}

#[test]
fn partial_and_pending_or_incompatible_values_are_not_totals() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(&mut g, "tour", TOUR);
    assert!(ask(&g, SUM).unwrap().text.contains("合计 50人次"));
    g.sources[0].partial = true;
    assert!(ask(&g, SUM).unwrap().text.contains("小计"));
    g.sources[0].partial = false;
    let n = g
        .facts
        .iter()
        .position(|f| f.predicate == "registered")
        .unwrap();
    g.facts[n].status = "pending".into();
    assert!(ask(&g, SUM).unwrap().text.contains("小计 17人次"));
    g.facts[n].status = "accepted".into();
    g.facts[n].value = "6 kg".into();
    assert!(ask(&g, SUM).unwrap().text.contains("小计 17人次"));
}

#[test]
fn corrections_conflicts_and_originals() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    let mut new = g
        .facts
        .iter()
        .find(|f| f.predicate == "registered")
        .unwrap()
        .clone();
    new.id = "new".into();
    new.value = "29".into();
    new.quote = "更正为29人".into();
    g.facts.push(new);
    let q = "YH-0505 登记人数是多少？";
    let r = ask(&g, q).unwrap();
    assert!(r.text.contains("冲突") && r.text.contains("29人") && r.text.contains("33人"));
    g.facts
        .iter_mut()
        .find(|f| f.predicate == "registered")
        .unwrap()
        .status = "history".into();
    assert!(ask(&g, q).unwrap().text.contains("29人"));
    assert!(ask(&g, "YH-0505 之前登记人数是多少？")
        .unwrap()
        .text
        .contains("33人"));
}

fn project() -> Graph {
    let mut g = graph();
    g.schema.fields.push(Field {
        id: "fund".into(),
        name: "Budget".into(),
        from: "项目".into(),
        kind: "number".into(),
        unit: "元".into(),
        ..Default::default()
    });
    g.entities = [
        ("p", "远航计划", "项目"),
        ("a", "张三", "人物"),
        ("c", "石桥公司", "组织"),
    ]
    .into_iter()
    .map(|(id, name, kind)| Entity {
        id: id.into(),
        name: name.into(),
        kind: kind.into(),
        ..Default::default()
    })
    .collect();
    g.entities[0].aliases.push("Alpha".into());
    g.sources.push(Source {
        doc: "d".into(),
        hash: "v".into(),
        partial: false,
        ..Default::default()
    });
    for (p, s, o, v) in [
        ("owner", "p", "a", ""),
        ("employer", "a", "c", ""),
        ("fund", "p", "", "2.45"),
    ] {
        g.facts.push(Fact {
            id: p.into(),
            doc: "d".into(),
            hash: "v".into(),
            line: 1,
            subject: s.into(),
            predicate: p.into(),
            object: o.into(),
            value: v.into(),
            status: "accepted".into(),
            method: "manual".into(),
            quote: "远航计划负责人张三任职于石桥公司，Budget 2.45元。".into(),
            ..Default::default()
        });
    }
    g
}

#[test]
fn custom_fields_aliases_inverse_and_two_hops() {
    let g = project();
    for (q, needle) in [
        ("What is Alpha's budget?", "2.45元"),
        ("张三负责哪些项目？", "远航计划"),
        ("Who is the owner of Alpha?", "张三"),
        ("石桥公司的成员有哪些？", "张三"),
        ("远航计划的负责人任职于哪里？", "石桥公司"),
        ("What is the total budget of all projects?", "2.45元"),
    ] {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert!(
            r.text.contains(needle) && !r.ids.is_empty(),
            "{q}: {}",
            r.text
        );
    }
}

#[test]
fn homonyms_require_disambiguation() {
    let mut g = project();
    let mut same = g.entities[1].clone();
    same.id = "other".into();
    g.entities.push(same);
    let mut fact = g.facts[1].clone();
    fact.id = "other_job".into();
    fact.subject = "other".into();
    g.facts.push(fact);
    let r = ask(&g, "张三任职于哪里？").unwrap();
    assert!(r.ids.is_empty() && !r.text.contains("石桥公司"));
}
#[test]
fn writing_and_unrelated_questions_defer() {
    assert!(ask(&graph(), "项目的负责人是谁？").is_none());
    let g = project();
    for q in [
        "给远航计划的负责人写一封邮件。",
        "Why is Alpha's budget high?",
        "What is the cost of Beta?",
        "AlphaBeta Budget",
        "张三不负责哪些项目？",
        "总计北区项目的 Budget。",
    ] {
        assert!(ask(&g, q).is_none(), "{q}");
    }
}
#[test]
fn exact_math_and_duplicate_sources() {
    let mut g = project();
    let mut copy = g.facts[2].clone();
    copy.id = "same".into();
    g.facts.push(copy);
    let q = "项目 Budget 合计多少？";
    let r = ask(&g, q).unwrap();
    assert!(r.text.contains("计入 1") && r.text.contains("2.45元"));
    let f = g.schema.fields.last().unwrap();
    for raw in ["-0.125", "0", "0.000001", "18446744073710.123456"] {
        assert_eq!(numbers::show(numbers::amount(raw, f).unwrap()), raw);
    }
    for invalid in ["", "1.0人", "-", "...", "0.0000009", "-1e9", "1.3.4", "1."] {
        assert!(numbers::amount(invalid, f).is_none(), "{invalid}");
    }
}

#[test]
fn only_unambiguous_reviewed_seeds_expand_retrieval() {
    let mut g = project();
    assert_eq!(seeds(&g, "总结 Alpha 的立项历程"), vec!["p"]);
    assert_eq!(seeds(&g, "介绍石桥公司和张三"), vec!["c", "a"]);
    assert!(seeds(&g, "AlphaBeta 的进度").is_empty());
    for f in &mut g.facts {
        f.status = "pending".into();
    }
    assert!(seeds(&g, "远航计划").is_empty());

    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    let first = seeds(&g, "YH-0505 的原始记录");
    assert_eq!(first.len(), 1);
    assert!(seeds(&g, "YH-0505A 的原始记录").is_empty());
    assert!(seeds(&g, "介绍导览").is_empty());
    add(&mut g, "earlier", &GUIDE.replace("2026年", "2025年"));
    assert!(seeds(&g, "YH-0505 的原始记录").is_empty());
    assert_eq!(seeds(&g, "2026年 YH-0505 的原始记录"), first);
}

#[test]
fn graph_ui_examples_work_in_both_languages() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(
        &mut g,
        "duty",
        "2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。",
    );
    for (q, needle) in [
        (
            "Total spring 2026 event registrations, excluding canceled and merged events?",
            "33 registrations",
        ),
        (
            "Who was on duty at the venue on the day of YH-0505?",
            "陈曦",
        ),
        ("YH-0505 当天的场地由谁值班？", "陈曦"),
        ("2026 枫桥分馆 春季导览 YH-0505的年份是什么？", "2026"),
        ("What is 2026 枫桥分馆 春季导览 YH-0505's Year?", "2026"),
        ("枫桥分馆春季导览当天谁值班？", "陈曦"),
    ] {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert!(
            r.text.contains(needle) && !r.ids.is_empty(),
            "{q} {}",
            r.text
        );
    }
}

#[test]
fn stale_exclusion_and_repeated_keys_cannot_create_a_total() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(&mut g, "tour", &TOUR.replace("已举办", "并场"));
    let answer = ask(&g, SUM).unwrap();
    assert!(answer.text.contains("计入 1，排除 1"));
    g.facts
        .retain(|f| !(f.doc == "tour" && f.predicate == "state"));
    assert!(ask(&g, SUM).unwrap().text.contains("小计 33人次"));
    add(&mut g, "duplicate", GUIDE);
    let answer = ask(&g, SUM).unwrap();
    assert!(!answer.text.contains("66人次") && answer.text.contains("待核"));
    assert!(seeds(&g, "YH-0505 活动情况").is_empty());
}

#[test]
fn two_dated_relations_must_agree() {
    let mut g = project();
    g.facts[0].date = "2026-01-01".into();
    g.facts[1].date = "2026-01-02".into();
    let reply = ask(&g, "远航计划的负责人任职于哪里？").unwrap();
    assert!(!reply.text.contains("石桥公司") && reply.ids == vec!["owner"]);
    g.facts[1].date = "2026-01-01".into();
    assert!(ask(&g, "远航计划的负责人任职于哪里？")
        .unwrap()
        .text
        .contains("石桥公司"));
}

#[test]
fn missing_sources_and_zero_are_different() {
    let mut g = project();
    g.facts[2].value = "0".into();
    let q = "项目 Budget 合计多少？";
    assert!(ask(&g, q).unwrap().text.contains("合计 0元"));
    g.sources[0].hash = "new-digest".into();
    assert!(ask(&g, q).is_none());
    assert!(seeds(&g, "Alpha").is_empty());
}

#[test]
fn requested_day_must_be_supported() {
    let mut g = graph();
    add(&mut g, "event", GUIDE);
    add(
        &mut g,
        "roster",
        "2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。",
    );
    for q in [
        "4 月 8 日导览场地谁值班？",
        "2026 年 4 月 8 日枫桥分馆207室谁值班？",
    ] {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert!(r.text.contains("陈曦"), "{}", r.text);
    }
    for q in [
        "4 月 9 日导览场地谁值班？",
        "2026-04-09 枫桥分馆207室谁值班？",
    ] {
        assert!(ask(&g, q).is_none_or(|r| !r.text.contains("陈曦")), "{q}");
    }
    assert!(!ask(&project(), "Alpha's owner on 2024-05-01?")
        .unwrap()
        .text
        .contains("张三"));
}

#[test]
fn concise_questions_and_unknown_filter_do_not_change_the_denominator() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(&mut g, "tour", TOUR);
    let r = ask(&g, "把枫桥分馆春季实际举办的活动登记人数加起来。").unwrap();
    assert!(r.text.contains("合计 50人次") && r.text.contains("YH-0505 (33)"));
    assert!(ask(&g, "枫桥分馆春季活动共有几场？")
        .unwrap()
        .text
        .contains("合计 2"));
    assert!(ask(&g, "秋季已举办的活动登记人数合计多少？").is_none());
    assert!(ask(&g, "活动总共多少人次？").is_none());
}

#[test]
fn unknown_tail_or_qualifier_must_not_interrupt_document_qa() {
    let mut g = project();
    add(&mut g, "guide", GUIDE);
    add(&mut g, "tour", TOUR);
    for q in [
        "远航计划的负责人电话是多少？",
        "远航计划的负责人有几人？",
        "比较 YH-0505 和 YH-0501 的登记人数，并说明张三的意见。",
        "远航计划的负责人任职于哪里的哪个部门？",
        "What is the phone number of the owner of Alpha?",
        "远航计划的负责人是谁？请区分其他同名人员。",
        "YH-0505 的登记人数是多少？请区分 YH-0501 的报名名额。",
        "比较 YH-0505 和 YH-0501 去年之前的登记人数。",
        "YH-0505 和 YH-0501 哪一场登记人数更多，差几人？另列负责人。",
    ] {
        assert!(ask(&g, q).is_none(), "{q}");
    }
    assert_eq!(seeds(&g, "远航计划的负责人电话是多少？"), vec!["p"]);
    assert!(ask(&g, "YH-0505 的登记人数是多少？请区分 YH-0501。")
        .unwrap()
        .text
        .contains("33人"));
}

#[test]
fn status_phrases_cannot_reverse_inclusion() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(&mut g, "tour", &TOUR.replace("已举办", "取消"));
    for q in [
        "排除已举办活动，登记人数合计多少？",
        "已举办和取消活动登记人数合计多少？",
        "已举办活动登记人数合计多少？排除并场，包含取消。",
        "Total registrations excluding held events?",
        "Total registrations for held events and canceled events?",
    ] {
        assert!(ask(&g, q).is_none(), "{q}");
    }
    for q in [SUM, "已举办活动登记人数合计多少？"] {
        assert!(ask(&g, q).unwrap().text.contains("合计 33人次"));
    }
}

#[test]
fn canonical_ids_and_incomplete_duplicate_keys_prevent_double_counting() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(&mut g, "copy", &GUIDE.replace("YH-0505", "yh-0505"));
    let q = "已举办活动登记人数合计多少？";
    assert!(ask(&g, SUM).unwrap().text.contains("待核 2"));
    for f in g.facts.iter_mut().filter(|f| f.doc == "copy") {
        match f.predicate.as_str() {
            "code" => f.value = " yh-0505 ".into(),
            "year" => f.value = "2026年".into(),
            _ => (),
        }
    }
    assert!(ask(&g, q).unwrap().text.contains("待核 2"));
    g.facts
        .iter_mut()
        .find(|f| f.doc == "copy" && f.predicate == "year")
        .unwrap()
        .value = "2025".into();
    assert!(ask(&g, q).unwrap().text.contains("合计 66人次"));
    g.facts
        .retain(|f| !(f.doc == "copy" && f.predicate == "branch"));
    assert!(ask(&g, q).unwrap().text.contains("待核 2"));
}

#[test]
fn inactive_homonyms_do_not_block_a_reviewed_record() {
    let mut g = project();
    for status in ["history", "rejected", "empty"] {
        let mut copy = g.entities[0].clone();
        copy.id = status.into();
        g.entities.push(copy);
        if status != "empty" {
            let mut f = g.facts[2].clone();
            f.id = status.into();
            f.subject = status.into();
            f.status = status.into();
            g.facts.push(f);
        }
    }
    assert_eq!(seeds(&g, "Alpha"), vec!["p"]);
    assert!(ask(&g, "What is Alpha's budget?")
        .unwrap()
        .text
        .contains("2.45元"));
    let r = ask(&g, "项目 Budget 合计多少？").unwrap();
    assert!(r.text.contains("合计 2.45元") && r.text.contains("待核 0"));
}

#[test]
fn missing_links_have_a_different_route_from_conflicting_evidence() {
    let mut g = project();
    let q = "远航计划的负责人任职于哪里？";
    assert_eq!(ask(&g, q).unwrap().status, "full");
    g.facts[1].status = "pending".into();
    assert_eq!(ask(&g, q).unwrap().status, "conflict");
    g.facts.remove(1);
    assert_eq!(ask(&g, q).unwrap().status, "missing");
    g.facts.remove(0);
    assert_eq!(ask(&g, "远航计划负责人是谁？").unwrap().status, "missing");
    for q in [
        "本次项目 Budget 合计多少？",
        "本次活动一共几场？",
        "Total budget of this project?",
    ] {
        let r = ask(&g, q).unwrap();
        assert!(r.status == "clarify" && r.ids.is_empty(), "{q} {}", r.text);
    }
    add(&mut g, "a", GUIDE);
    add(
        &mut g,
        "b",
        "2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。",
    );
    for q in ["导览当天，教室由谁值班？", "YH-0505 在哪里举办？"] {
        let r = ask(&g, q).unwrap();
        assert!(
            r.status == "full" && r.text.contains("207室"),
            "{q}: {}",
            r.text
        );
    }
}

#[test]
fn mixed_codes_and_missing_rows_never_pass_for_complete_totals() {
    let mut g = graph();
    add(&mut g, "a", GUIDE);
    add(&mut g, "b", GUIDE);
    let a = g
        .facts
        .iter()
        .find(|f| f.doc == "a" && f.predicate == "code")
        .unwrap()
        .subject
        .clone();
    let b = g
        .facts
        .iter()
        .find(|f| f.doc == "b" && f.predicate == "code")
        .unwrap()
        .subject
        .clone();
    g.facts.retain(|f| !(f.doc == "b" && f.predicate == "code"));
    g.entities.iter_mut().find(|e| e.id == b).unwrap().name = "导览".into();
    let r = ask(&g, SUM).unwrap();
    assert!(
        r.status == "partial" && r.text.contains("待核 2") && !r.text.contains("66人次"),
        "{}",
        r.text
    );
    g.schema.separate.push(vec![b, a]);
    assert!(ask(&g, SUM).unwrap().text.contains("合计 66人次"));
    g.sources[0].issues.push("第 3 行无法识别".into());
    let r = ask(&g, SUM).unwrap();
    assert!(
        r.status == "partial" && r.text.contains("小计 66人次") && r.text.contains("#1"),
        "{}",
        r.text
    );
}

#[test]
fn separate_correction_excludes_matching_old_amount_while_review_is_pending() {
    let mut g = graph();
    let (packet, _) = crate::evaluation_v065::load("v3.1-rc", "local.json");
    for d in packet
        .documents
        .iter()
        .filter(|d| d.text.starts_with("# 2026年枫桥分馆春季"))
    {
        add(&mut g, &d.path, &d.text);
    }
    assert!(ask(&g, SUM).unwrap().text.contains("合计 206人次"));
    let old = g
        .facts
        .iter()
        .find(|f| f.value == "YH-0505")
        .unwrap()
        .subject
        .clone();
    add(
        &mut g,
        "change",
        "4 月 8 日，枫桥分馆 207 室的导览，登记人数由 33 人更正为 29 人。",
    );
    for f in g.facts.iter_mut().filter(|f| f.doc == "change") {
        f.status = "pending".into();
    }
    let r = ask(&g, SUM).unwrap();
    assert!(
        r.status == "partial" && r.text.contains("小计 173人次"),
        "{}",
        r.text
    );
    assert_eq!(
        ask(&g, "YH-0505 登记人数是多少？").unwrap().status,
        "conflict"
    );
    for f in &mut g.facts {
        if f.subject == old && f.predicate == "registered" {
            f.status = "history".into();
        }
        if f.doc == "change" {
            f.subject = old.clone();
            f.status = "accepted".into();
        }
    }
    let r = ask(&g, SUM).unwrap();
    assert!(
        r.status == "full" && r.text.contains("合计 202人次"),
        "{}",
        r.text
    );
    assert!(ask(&g, "YH-0505 之前登记人数是多少？")
        .unwrap()
        .text
        .contains("33人"));
}

fn keyed_project() -> Graph {
    let mut g = project();
    g.schema.fields.push(Field {
        id: "sku".into(),
        name: "项目号".into(),
        kind: "text".into(),
        from: "项目".into(),
        identity: true,
        ..Default::default()
    });
    g.schema
        .fields
        .iter_mut()
        .find(|f| f.id == "fund")
        .unwrap()
        .aliases = vec!["预算".into(), "批准金额".into()];
    g.schema
        .fields
        .iter_mut()
        .find(|f| f.id == "owner")
        .unwrap()
        .aliases = vec!["牵头人".into()];
    g.facts.push(Fact {
        id: "sku-a".into(),
        predicate: "sku".into(),
        value: "P-001".into(),
        quote: "远航计划，项目号 P-001".into(),
        ..g.facts[2].clone()
    });
    g
}

#[test]
fn reviewed_user_defined_ids_and_synonyms_are_usable_and_cited() {
    let mut g = keyed_project();
    let r = ask(&g, "P-001的牵头人任职于哪个组织？").unwrap();
    assert!(
        r.ids.contains(&"sku-a".into()) && r.text.contains("石桥公司"),
        "{}",
        r.text
    );
    assert_eq!(seeds(&g, "解释 P-001 的变化"), vec!["p"]);
    assert!(ask(&g, "p-001的批准金额是多少？")
        .unwrap()
        .text
        .contains("2.45元"));
    assert!(ask(&g, "P-001A的预算？").is_none());
    g.facts.last_mut().unwrap().status = "pending".into();
    assert!(ask(&g, "P-001的预算？").is_none() && seeds(&g, "P-001").is_empty());
    assert_eq!(ask(&g, "项目预算合计多少？").unwrap().status, "partial");
}

#[test]
fn same_name_different_keys_and_same_keys_different_name() {
    let mut g = keyed_project();
    g.entities.push(Entity {
        id: "b".into(),
        aliases: vec![],
        ..g.entities[0].clone()
    });
    g.facts.push(Fact {
        id: "fund-b".into(),
        subject: "b".into(),
        value: "4".into(),
        ..g.facts[2].clone()
    });
    g.facts.push(Fact {
        id: "sku-b".into(),
        subject: "b".into(),
        value: "P-002".into(),
        ..g.facts[3].clone()
    });
    let comparison = ask(&g, "远航计划预算是多少？").unwrap();
    assert_eq!(comparison.status, "ambiguous");
    assert!(comparison.candidates.contains(&"fund-b".to_string()));
    assert!(comparison.candidates.contains(&g.facts[2].id));
    assert!(comparison.ids.is_empty() && !comparison.text.contains("2.45"));
    let mut pending = g.clone();
    pending.facts[4].status = "pending".into();
    assert!(!ask(&pending, "远航计划预算是多少？")
        .unwrap()
        .candidates
        .contains(&"fund-b".to_string()));
    assert!(ask(&g, "项目预算合计多少？")
        .unwrap()
        .text
        .contains("合计 6.45元"));
    g.entities.last_mut().unwrap().name = "星河".into();
    g.facts.last_mut().unwrap().value = "p-001".into();
    assert_eq!(ask(&g, "项目预算合计多少？").unwrap().status, "partial");
    assert_eq!(ask(&g, "P-001预算是多少？").unwrap().status, "ambiguous");
}
#[test]
fn dated_metrics_cannot_mix_snapshots() {
    let mut g = keyed_project();
    g.schema
        .fields
        .iter_mut()
        .find(|f| f.id == "fund")
        .unwrap()
        .temporal = true;
    g.facts[2].date = "2026-04-08".into();
    g.facts.push(Fact {
        id: "fund-new".into(),
        value: "3.5".into(),
        date: "2026-04-09".into(),
        ..g.facts[2].clone()
    });
    for q in ["P-001预算是多少？", "项目预算合计多少？"] {
        assert_eq!(ask(&g, q).unwrap().status, "clarify");
    }
    for q in [
        "2026年4月8日 P-001预算是多少？",
        "项目预算 2026-04-08 合计多少？",
    ] {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert!(
            r.status == "full" && r.text.contains("2.45元") && !r.text.contains("3.5元"),
            "{}",
            r.text
        );
    }
    assert_eq!(
        ask(&g, "2026-04-10 P-001 预算是多少？").unwrap().status,
        "missing"
    );
}

#[test]
fn arbitrary_categorical_filters_use_only_reviewed_values_and_keep_their_sources() {
    let mut g = keyed_project();
    g.schema.fields.push(Field {
        id: "division".into(),
        name: "地区".into(),
        from: "项目".into(),
        kind: "text".into(),
        aliases: vec!["片区".into()],
        ..Default::default()
    });
    g.facts.push(Fact {
        id: "div".into(),
        predicate: "division".into(),
        value: "北区".into(),
        ..g.facts[3].clone()
    });
    for q in ["北区项目预算合计多少？", "片区为北区的项目预算合计多少？"]
    {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert!(
            r.status == "full" && r.ids.contains(&"div".into()) && r.text.contains("2.45元"),
            "{}",
            r.text
        );
    }
    assert!(ask(&g, "北区和南区项目预算合计多少？").is_none());
    assert!(ask(&g, "排除北区项目预算合计多少？").is_none());
    g.facts.last_mut().unwrap().status = "pending".into();
    assert!(ask(&g, "北区项目预算合计多少？").is_none());
}

#[test]
fn empty_intersection_should_still_search_documents() {
    let mut g = graph();
    add(&mut g, "guide", GUIDE);
    add(
        &mut g,
        "other",
        &TOUR.replace("2026", "2025").replace("春季", "夏季"),
    );
    let r = ask(&g, &SUM.replace("2026", "2025")).unwrap();
    assert_eq!(r.status, "missing", "{}", r.text);
    assert!(r.ids.is_empty() && !r.text.contains("0人次"));
    assert_eq!(ask(&g, SUM).unwrap().status, "full");
}

#[test]
fn workplace_questions_need_the_typed_employer_and_both_links() {
    let mut g = keyed_project();
    for q in [
        "远航计划的负责人在哪家单位工作？",
        "请帮我查一下 P-001 的牵头人在哪个单位任职？",
        "麻烦查一下远航计划负责人在哪家单位上班。",
    ] {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert_eq!(r.status, "full");
        assert!(r.text.ends_with("石桥公司"));
        assert!(r.ids.contains(&"owner".into()) && r.ids.contains(&"employer".into()));
    }
    let q = "远航计划的负责人在哪家单位工作？";
    for index in [0, 1] {
        g.facts[index].status = "pending".into();
        assert!(ask(&g, q).is_none_or(|r| r.status != "full" && !r.text.contains("石桥公司")));
        g.facts[index].status = "accepted".into();
    }
    g.facts.remove(1);
    assert!(ask(&g, q).is_none_or(|r| r.status != "full" && !r.text.contains("石桥公司")));
}

#[test]
fn conversational_language_cannot_swallow_conditions_or_guess_a_namesake() {
    let mut g = project();
    for q in [
        "张三不在哪家单位工作？",
        "张三可能在哪家单位工作？",
        "张三在哪里工作？",
        "张三在哪家单位工作的哪个部门？",
        "请帮我查一下远航计划负责人在哪家单位工作，电话是多少？",
        "张三不再在哪家单位任职？",
        "石桥公司在哪家单位工作？",
        "远航计划的负责人在哪家单位工作？请用英文说明。",
        "张三在哪家单位工作，哪天？",
    ] {
        assert!(ask(&g, q).is_none(), "{q}");
    }
    let q = "张三在哪家单位工作？";
    let r = ask(&g, q).unwrap();
    assert_eq!(r.ids, vec!["employer"]);
    g.entities.push(Entity {
        id: "b".into(),
        ..g.entities[1].clone()
    });
    g.facts.push(Fact {
        id: "b-job".into(),
        subject: "b".into(),
        ..g.facts[1].clone()
    });
    let r = ask(&g, q).unwrap();
    assert_eq!(r.status, "ambiguous");
    assert!(r.ids.is_empty());
    assert_eq!(r.choices.len(), 2);
    assert!(clarify(&g, q, "unrelated").is_none());
    g.schema
        .fields
        .iter_mut()
        .find(|f| f.id == "employer")
        .unwrap()
        .name = "实习于".into();
    assert!(ask(&g, q).is_none());
}

#[test]
fn polite_queries_preserve_ids_and_date_phrases_require_date_fields() {
    let mut g = keyed_project();
    add(&mut g, "guide", GUIDE);
    assert!(ask(&g, "请帮我查一下远航计划的预算。")
        .unwrap()
        .text
        .ends_with("2.45元"));
    assert!(ask(&g, "请帮我查一下 P-001A 的预算。").is_none());
    for q in [
        "YH-0505 活动日期是哪天？",
        "请查一下 YH-0505 的活动日期是几月几日？",
    ] {
        let r = ask(&g, q).unwrap_or_else(|| panic!("{q}"));
        assert_eq!(r.status, "full");
        assert!(r.text.ends_with("2026-04-08"));
    }
    for q in [
        "YH-0505 活动日期推迟到哪天？",
        "YH-0505 的主持人代号是哪天？",
        "不要帮我查一下远航计划的预算。",
    ] {
        assert!(ask(&g, q).is_none(), "{q}");
    }
}

#[test]
fn reviewed_project_titles_and_employer_wording_do_not_force_another_choice() {
    for inline in [false, true] {
        let mut g = keyed_project();
        g.schema.fields.last_mut().unwrap().name = "项目编号".into();
        if inline {
            g.entities[0].name = "猫咪相册整理（P-001）".into();
            g.facts.pop();
        } else {
            g.entities[0].name = "猫咪相册整理".into();
        }
        let mut namesake = g.entities[1].clone();
        namesake.id = "other".into();
        g.entities.push(namesake);
        g.facts.push(Fact {
            subject: "other".into(),
            id: "other-job".into(),
            ..g.facts[1].clone()
        });
        for name in ["猫咪相册整理", "P-001"] {
            for term in ["任职于哪里", "在哪里工作", "在哪家单位工作"] {
                let q = format!("{name}的负责人{term}？");
                let r = ask(&g, &q).unwrap_or_else(|| panic!("{q}"));
                assert_eq!(r.status, "full", "{q}");
                assert!(r.ids.contains(&"owner".into()) && r.ids.contains(&"employer".into()));
                assert!(!r.ids.contains(&"other-job".into()));
                assert!(r.text.ends_with("石桥公司"));
                if term == "在哪里工作" {
                    assert!(r.text.contains("任职单位"));
                }
                assert_eq!(seeds(&g, &q), vec!["p"]);
            }
        }
        for q in [
            "请帮我整理猫咪相册整理的负责人在哪里工作？",
            "猫咪相册整理的负责人在哪里工作，地址呢？",
            "P-001A 的负责人在哪里工作？",
            "猫咪相册整理的负责人在哪里工作过？",
        ] {
            assert!(ask(&g, q).is_none(), "{q}");
        }
        let q = "猫咪相册整理的负责人在哪里工作？";
        g.facts[1].status = "pending".into();
        assert_ne!(ask(&g, q).unwrap().status, "full");
        g.facts[1].status = "accepted".into();
        g.schema.fields.push(Field {
            id: "office".into(),
            name: "办公地点".into(),
            kind: "text".into(),
            from: "人物".into(),
            ..Default::default()
        });
        g.facts.push(Fact {
            subject: "a".into(),
            id: "office-a".into(),
            predicate: "office".into(),
            value: "北区".into(),
            ..g.facts[2].clone()
        });
        let r = ask(&g, q).unwrap();
        assert_eq!(r.status, "clarify");
        assert!(r.choices.is_empty() && !r.text.contains("石桥公司"));
    }
}

#[test]
fn project_header_ids_are_read_only_and_conflicts_are_not_counted() {
    let mut g = keyed_project();
    g.schema.fields.last_mut().unwrap().name = "项目编号".into();
    g.entities[0].name = "远航计划（P-002）".into();
    for name in ["远航计划", "P-002", "P-001"] {
        let q = format!("{name}的负责人在哪里工作？");
        assert_eq!(ask(&g, &q).unwrap().status, "conflict");
        assert!(seeds(&g, &q).is_empty());
    }
    let total = "项目预算合计多少？";
    assert_ne!(ask(&g, total).unwrap().status, "full");
    g.facts.pop();
    let r = ask(&g, total).unwrap();
    assert_eq!(r.status, "full", "{}", r.text);
    assert!(r.text.contains("2.45元"));
    g.entities.push(Entity {
        id: "dup".into(),
        name: "另一个计划（P-002）".into(),
        kind: "项目".into(),
        ..Default::default()
    });
    g.facts.push(Fact {
        id: "dup-budget".into(),
        subject: "dup".into(),
        ..g.facts[2].clone()
    });
    assert_ne!(ask(&g, total).unwrap().status, "full");
    assert_eq!(ask(&g, "P-002的预算是多少？").unwrap().status, "ambiguous");
}

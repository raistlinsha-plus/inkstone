use super::*;

fn snapshot() -> service::Snapshot {
    service::Snapshot {
        graph: Graph {
            schema: default_schema(),
            ..Default::default()
        },
        paths: HashMap::new(),
        key_headings: HashMap::new(),
        rev: String::new(),
        stale: vec![],
    }
}

fn add(s: &mut service::Snapshot, path: &str, raw: &str) {
    let input = Input {
        doc: path.into(),
        text: raw.into(),
        title: path.into(),
        hash: files::hash(raw),
        ..Default::default()
    };
    let g = &mut s.graph;
    let proposal = extract::local(g, &input);
    g.sources.push(Source {
        doc: path.into(),
        hash: input.hash,
        ..Default::default()
    });
    g.entities.extend(proposal.entities);
    g.facts.extend(proposal.facts.into_iter().map(|mut f| {
        f.status = "accepted".into();
        f
    }));
    s.paths.insert(path.into(), (path.into(), path.into()));
}

#[test]
fn two_hops_keep_the_bridge_and_only_the_verified_day() {
    let mut s = snapshot();
    add(&mut s, "event", "# 2026年枫桥分馆春季导览记录\n活动编号 YH-0505。\n枫桥分馆春季导览，状态为已举办，登记人数33人。\n报名名额为40人。\n场地为枫桥分馆207室。\n活动日期为4月8日。");
    add(
        &mut s,
        "early",
        "2026 年 4 月 7 日，枫桥分馆 207 室由张宏值班。",
    );
    add(
        &mut s,
        "duty",
        "2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。",
    );
    let q = "YH-0505 当天的场地由谁值班？";
    let rows = ranked(&s, q, None);
    assert!(rows[0].text.contains("场地"));
    assert!(rows[1].text.contains("陈曦"));
    assert!(!rows.iter().any(|r| r.text.contains("张宏")));
    assert!(rows.iter().any(|r| r.text.contains("4月8日")));
    assert!(rows.iter().any(|r| r.text.contains("YH-0505")));
    assert_eq!(rows.len(), 4);
    assert!(ranked(&s, q, Some("event"))
        .iter()
        .all(|r| r.path == "event"));
    assert!(ranked(&s, q, Some("duty")).is_empty());
    s.graph
        .facts
        .iter_mut()
        .find(|r| r.predicate == "venue")
        .unwrap()
        .status = "pending".into();
    assert!(ranked(&s, q, None).iter().all(|r| r.path == "event"));
}

#[test]
fn cohort_looks_up_only_selected_sources_and_ranks_field_aliases() {
    let mut s = snapshot();
    for (id, name, aliases, identity) in [
        ("region", "地区", vec![], false),
        ("key", "项目编号", vec![], true),
        ("year2", "启动年", vec![], false),
        ("cost", "预算", vec!["Plan cost".to_owned()], false),
    ] {
        s.graph.schema.fields.push(Field {
            id: id.into(),
            from: "项目".into(),
            name: name.into(),
            aliases,
            identity,
            kind: "text".into(),
            ..Default::default()
        });
    }
    for i in 0..15 {
        let region = if i == 0 { "南区" } else { "北区" };
        add(
            &mut s,
            &format!("file{i}"),
            &format!(
                "# 项目：远航{i}\n地区：{region}\n项目编号：PX-{i:02}\n启动年：2026\n预算：{i}万元"
            ),
        );
    }
    let rows = ranked(&s, "请分析北区项目的 plan cost", None);
    assert_eq!(rows.len(), 12);
    assert!(rows
        .iter()
        .all(|r| r.path != "file0" && r.text.starts_with("预算：") && !r.evidence));
    let rows = ranked(&s, "请分析 PX-01 的 PLAN COST", None);
    assert!(rows[0].text.starts_with("预算："));
    assert!(rows[1].text.contains("PX-01"));
    assert!(rows.iter().all(|r| r.path == "file1"));
    assert!(ranked(&s, "请分析 PX-01A 的 PLAN COST", None).is_empty());
}

#[test]
fn ambiguous_sources_are_candidates_only() {
    let mut s = snapshot();
    add(&mut s, "A", "# 项目：北岛\n负责人：许青");
    add(&mut s, "B", "# 项目：北岛\n负责人：李梅");
    let q = "北岛的负责人是谁？";
    assert!(ranked(&s, q, None).is_empty());
    let reply = query::ask(&s.graph, q).unwrap();
    assert_eq!(reply.status, "ambiguous");
    let result = response(&s, q, reply).unwrap();
    assert_eq!(result.sources.len(), 2);
    assert!(result.sources.iter().all(|r| !r.evidence));
    assert_eq!(result.finish_reason, "no_evidence");
    assert!(result.text.contains("候选原文") && !result.text.contains("图谱已核对原文"));
}

#[test]
fn overlapping_lines_only_receive_one_graph_vote() {
    let root = tempfile::tempdir().unwrap();
    let d = root.path();
    let (ws, g) = super::super::tests::sample(d);
    let mut c = library::conn(d).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    let mut hit = item(&snap, &g.facts[0], 0).unwrap();
    let mut set = vec![hit.clone()];
    hit.id = -2_000_000;
    let before = set[0].score;
    fuse(&mut set, vec![hit.clone(), hit.clone(), hit]);
    assert_eq!(set.len(), 1);
    assert_eq!(set[0].score, 2. * before);
}

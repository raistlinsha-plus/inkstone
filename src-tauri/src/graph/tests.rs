use super::*;
const BODY: &str = "# 项目：北岛\n负责人：许青\n";
pub(super) fn sample(data: &Path) -> (Workspace, Graph) {
    let d = library::create_document(data, "inbox", "meeting.md", BODY).unwrap();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let hash = files::hash(BODY);
    let g = Graph {
        schema: default_schema(),
        enabled: true,
        entities: vec![
            Entity {
                id: "a".into(),
                name: "北岛".into(),
                kind: "项目".into(),
                aliases: vec!["北方计划".into()],
            },
            Entity {
                id: "b".into(),
                name: "许青".into(),
                kind: "人物".into(),
                ..Default::default()
            },
            Entity {
                id: "c".into(),
                name: "独立保留".into(),
                kind: "人物".into(),
                ..Default::default()
            },
        ],
        facts: vec![Fact {
            id: "f".into(),
            subject: "a".into(),
            predicate: "owner".into(),
            object: "b".into(),
            doc: d.id.clone(),
            hash: hash.clone(),
            line: 2,
            quote: "负责人：许青".into(),
            status: "accepted".into(),
            method: "manual".into(),
            ..Default::default()
        }],
        sources: vec![Source {
            doc: d.id,
            hash,
            partial: false,
            ..Default::default()
        }],
    };
    (ws, g)
}
#[test]
fn optimistic_edits_graph_recovery_and_purge() {
    let root = tempfile::tempdir().unwrap();
    let out = tempfile::tempdir().unwrap();
    let d = root.path();
    let (ws, g) = sample(d);
    let mut c = library::conn(d).unwrap();
    assert!(!store::active(&c, "inbox").unwrap());
    let rev = service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    assert!(service::save(&mut c, &ws, "inbox", "", &g).is_err());
    assert_eq!(service::load(&c, &ws, "inbox").unwrap().graph, g);
    assert_eq!(store::read(&c, "inbox").unwrap().0, rev);
    let mut bad = g.clone();
    bad.facts[0].quote = "负责人：周伟".into();
    assert!(service::save(&mut c, &ws, "inbox", &rev, &bad).is_err());
    let mut bad = g.clone();
    bad.entities[1].name = "周伟".into();
    assert!(service::save(&mut c, &ws, "inbox", &rev, &bad).is_err());
    let mut bad = g.clone();
    bad.entities[1].kind = "活动".into();
    assert!(service::save(&mut c, &ws, "inbox", &rev, &bad).is_err());
    drop(c);
    let file = out.path().join("backup.zip");
    crate::maintenance::create_backup(d, &file).unwrap();
    let restored = out.path().join("restored");
    crate::maintenance::restore_backup(&file, &restored, d).unwrap();
    let ws2 = crate::documents::library_workspace(&restored, "inbox").unwrap();
    assert_eq!(
        service::snapshot(&restored, &ws2, "inbox", true)
            .unwrap()
            .unwrap()
            .graph,
        g
    );
    purge_document(d, "inbox", &g.sources[0].doc).unwrap();
    let snap = service::snapshot(d, &ws, "inbox", true).unwrap().unwrap();
    assert!(snap.graph.facts.is_empty() && snap.graph.sources.is_empty());
    assert_eq!(snap.graph.entities, vec![g.entities[2].clone()]);
    assert_ne!(snap.rev, rev);
}
#[test]
fn storage_is_scoped_and_stale_text_never_reaches_views() {
    let root = tempfile::tempdir().unwrap();
    let d = root.path();
    let (ws, g) = sample(d);
    let mut c = library::conn(d).unwrap();
    c.execute("INSERT INTO projects VALUES('other','Other',1)", [])
        .unwrap();
    assert!(store::write(&mut c, "other", "", &g).is_err());
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    assert!(!store::active(&c, "other").unwrap());
    library::trash(d, &g.sources[0].doc, false).unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    assert!(snap.graph.sources[0].partial && snap.graph.facts.is_empty());
    assert!(snap.graph.entities.iter().all(|e| e.name != "许青"));
    library::trash(d, &g.sources[0].doc, true).unwrap();
    assert_eq!(service::load(&c, &ws, "inbox").unwrap().graph, g);
    let path = library::get(d, &g.sources[0].doc).unwrap().path;
    std::fs::write(ws.root.join(path), "no longer available").unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    assert_eq!(snap.stale, vec![g.sources[0].doc.clone()]);
    assert!(snap.graph.facts.is_empty());
    assert!(service::save(&mut c, &ws, "inbox", &snap.rev, &g).is_err());
}

#[tokio::test]
async fn offline_chat_hybrid_scopes_and_graph_revocation() {
    use std::sync::atomic::AtomicBool;
    let root = tempfile::tempdir().unwrap();
    let d = root.path();
    let (ws, mut g) = sample(d);
    let s =
        crate::evaluation_v086::isolated_state(d, Default::default(), Default::default()).unwrap();
    *s.workspace.lock().unwrap() = Some(ws.clone());
    let mut c = library::conn(d).unwrap();
    let path = library::get(d, &g.sources[0].doc).unwrap().path;
    let other = library::create_document(d, "inbox", "other.md", "北岛介绍").unwrap();
    let rev = service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let ask = |q| {
        crate::ask_pipeline(
            None,
            &s,
            q,
            q,
            None,
            "ask-graph",
            Some(true),
            Some("hybrid".into()),
            None,
            None,
            None,
            crate::assistant_sources::WebAccess::LocalOnly,
            None,
        )
    };
    let reply = ask("北方计划的负责人是谁？").await.unwrap();
    assert_eq!(reply.retrieval_mode, "graph");
    assert!(reply.text.contains("许青") && reply.sources[0].path == path);
    assert!(reply.model.is_empty());
    let cancel = AtomicBool::new(false);
    let search = |scope, mode| {
        crate::search_inner(&s, "北方计划负责人", scope, true, Some(mode), &cancel, None)
    };
    let search_all = search(None, "hybrid").await.unwrap();
    let token = search_all.graph_revision.as_deref().unwrap();
    assert!(recall::still_current(d, &ws, token));
    library::trash(d, &g.sources[0].doc, false).unwrap();
    assert!(!recall::still_current(d, &ws, token));
    library::trash(d, &g.sources[0].doc, true).unwrap();
    assert!(search_all
        .results
        .iter()
        .any(|r| r.path == path && r.text.contains("许青")));
    assert!(search(None, "keyword")
        .await
        .unwrap()
        .graph_revision
        .is_none());
    assert!(search(Some(&other.path), "hybrid")
        .await
        .unwrap()
        .results
        .iter()
        .all(|r| r.path == other.path));
    let mut index = crate::db::open(&ws.db).unwrap();
    crate::db::index_text(
        &mut index,
        &path,
        &files::hash(BODY),
        &crate::db::local_chunks(BODY, &path, 1200),
    )
    .unwrap();
    let both = crate::search_inner(&s, "北岛负责人", None, true, Some("hybrid"), &cancel, None)
        .await
        .unwrap();
    assert!(both
        .results
        .iter()
        .any(|r| r.path == path && r.bm25_rank.is_some() && r.score > 1. / 61.));
    let mut ranked = both.results;
    crate::retrieval::rerank_failed(&mut ranked, true);
    assert!(ranked.iter().all(|r| !r.evidence));
    g.enabled = false;
    service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
    assert!(!recall::still_current(d, &ws, token));
    assert!(search(None, "hybrid")
        .await
        .unwrap()
        .graph_revision
        .is_none());
    assert!(recall::direct(d, &ws, "北岛负责人是谁").unwrap().is_none());
}

#[test]
fn all_register_rows_round_trip_and_incomplete_groups_cannot_claim_totals() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let mut g = Graph {
        schema: default_schema(),
        enabled: true,
        ..Default::default()
    };
    let (packet, _) = crate::evaluation_v065::load("v3.1-rc", "local.json");
    let mut changed = None;
    for doc in &packet.documents {
        let d = library::create_document(data, "inbox", &doc.path, &doc.text).unwrap();
        let input = Input {
            doc: d.id.clone(),
            hash: files::hash(&doc.text),
            text: doc.text.clone(),
            title: d.title,
            ..Default::default()
        };
        let p = extract::local(&g, &input);
        if doc.path == "登记册-055.md" {
            changed = Some(d.path)
        }
        g.entities.extend(p.entities);
        g.sources.push(Source {
            doc: d.id,
            hash: input.hash,
            partial: false,
            ..Default::default()
        });
        g.facts.extend(p.facts.into_iter().map(|mut f| {
            f.status = "accepted".into();
            f
        }));
    }
    let mut c = library::conn(data).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let restored = service::load(&c, &ws, "inbox").unwrap();
    assert_eq!(restored.graph, g);
    let q = "2026年枫桥分馆春季活动登记人数合计多少？排除取消和并场记录。";
    let reply = recall::direct(data, &ws, q).unwrap().unwrap();
    assert!(reply.text.contains("206人次"), "{}", reply.text);
    let referenced: HashSet<_> = reply.sources.iter().map(|r| &r.path).collect();
    assert_eq!(referenced.len(), 9);
    std::fs::write(ws.root.join(changed.unwrap()), "revoked").unwrap();
    let reply = recall::direct(data, &ws, q).unwrap().unwrap();
    assert!(
        reply.text.contains("小计") && !reply.text.contains("206人次"),
        "{}",
        reply.text
    );
}

#[test]
fn saving_unrelated_changes_preserves_hidden_reviews_and_rejects_stale_editor() {
    let root = tempfile::tempdir().unwrap();
    let d = root.path();
    let (ws, mut g) = sample(d);
    for status in ["pending", "rejected", "history"] {
        g.facts.push(Fact {
            id: status.into(),
            status: status.into(),
            ..g.facts[0].clone()
        });
    }
    let mut c = library::conn(d).unwrap();
    let rev = service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let doc = &g.sources[0].doc;
    library::trash(d, doc, false).unwrap();
    let mut snap = service::load(&c, &ws, "inbox").unwrap();
    assert!(snap.graph.facts.is_empty());
    snap.graph.enabled = false;
    assert!(service::save(&mut c, &ws, "inbox", &rev, &snap.graph).is_err());
    service::save(&mut c, &ws, "inbox", &snap.rev, &snap.graph).unwrap();
    let stale = service::load(&c, &ws, "inbox").unwrap();
    library::trash(d, doc, true).unwrap();
    assert!(service::save(&mut c, &ws, "inbox", &stale.rev, &stale.graph).is_err());
    let again = service::load(&c, &ws, "inbox").unwrap();
    assert!(!again.graph.enabled);
    assert_eq!(again.graph.facts, g.facts);
    assert_eq!(again.graph.sources, g.sources);
    assert_eq!(again.graph.entities.len(), g.entities.len());
}

#[test]
fn withdrawn_name_cannot_cross_merged_nodes_even_after_purge() {
    let root = tempfile::tempdir().unwrap();
    let d = root.path();
    let (ws, mut g) = sample(d);
    let shared = "北方计划的负责人：许青";
    let b = library::create_document(d, "inbox", "public.md", shared).unwrap();
    g.sources.push(Source {
        doc: b.id.clone(),
        hash: files::hash(shared),
        partial: false,
        ..Default::default()
    });
    g.facts.push(Fact {
        id: "public".into(),
        doc: b.id.clone(),
        hash: files::hash(shared),
        line: 1,
        quote: shared.into(),
        ..g.facts[0].clone()
    });
    let mut c = library::conn(d).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let doc = &g.sources[0].doc;
    library::trash(d, doc, false).unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    assert!(!serde_json::to_string(&snap.graph).unwrap().contains("北岛"));
    assert!(recall::direct(d, &ws, "北方计划负责人是谁")
        .unwrap()
        .is_none());
    service::save(&mut c, &ws, "inbox", &snap.rev, &snap.graph).unwrap();
    library::trash(d, doc, true).unwrap();
    assert_eq!(
        service::load(&c, &ws, "inbox").unwrap().graph.facts,
        g.facts
    );
    purge_document(d, "inbox", doc).unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    assert!(!serde_json::to_string(&snap.graph).unwrap().contains("北岛"));
    assert_eq!(snap.graph.facts[0].status, "pending");
    assert!(snap.graph.entities.iter().any(|e| e.name == "北方计划"));
}

#[test]
fn two_hops_link_to_both_passages_and_revocation_blocks_prior_ranking() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let (ws, mut g) = sample(data);
    let work = "许青任职于白鹭社。";
    let b = library::create_document(data, "inbox", "person.md", work).unwrap();
    g.entities.push(Entity {
        id: "publisher".into(),
        name: "白鹭社".into(),
        kind: "组织".into(),
        aliases: vec![],
    });
    g.sources.push(Source {
        doc: b.id.clone(),
        hash: files::hash(work),
        partial: false,
        ..Default::default()
    });
    g.facts.push(Fact {
        id: "job".into(),
        subject: "b".into(),
        predicate: "employer".into(),
        object: "publisher".into(),
        doc: b.id.clone(),
        hash: files::hash(work),
        line: 1,
        quote: work.into(),
        ..g.facts[0].clone()
    });
    let mut c = library::conn(data).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let q = "北方计划的负责人任职于哪个组织？";
    let reply = recall::direct(data, &ws, q).unwrap().unwrap();
    assert!(
        reply.text.contains("白鹭社") && reply.sources.len() == 2,
        "{}",
        reply.text
    );
    let mut result = vec![];
    let token = recall::enrich(data, &ws, q, &mut result).unwrap().unwrap();
    assert_eq!(result.len(), 2);
    assert!(recall::still_current(data, &ws, &token));
    let mut db = crate::db::open(&ws.db).unwrap();
    let chunks = crate::db::local_chunks(work, &b.path, 1200);
    crate::db::index_text(&mut db, &b.path, &files::hash(work), &chunks).unwrap();
    let mut one = serde_json::to_value(&chunks[0]).unwrap();
    one["excluded"] = true.into();
    let layout = serde_json::json!({"strategy":"manual","maxChars":1200,"parts":[one]});
    db.execute(
        "INSERT OR REPLACE INTO slice_layout(path,layout,excluded) VALUES(?,?,1)",
        params![b.path, layout.to_string()],
    )
    .unwrap();
    assert!(!crate::chunk_manager::allows_full_text(&db, &b.path).unwrap());
    assert!(!recall::still_current(data, &ws, &token));
    let safe = service::load(&c, &ws, "inbox").unwrap();
    assert!(!serde_json::to_string(&safe.graph)
        .unwrap()
        .contains("白鹭社"));
    let mut result = vec![];
    recall::enrich(data, &ws, q, &mut result).unwrap();
    assert!(result.iter().all(|hit| hit.path != b.path));
    assert!(recall::direct(data, &ws, q)
        .unwrap()
        .is_none_or(|reply| !reply.text.contains("白鹭社")));
}

/// Measures original quote coverage, not the quality of a generated answer.
/// The fixture simulates human approval and does not contact a provider.
#[tokio::test]
#[ignore = "Explicit paired probe for 100 synthetic managed documents"]
async fn managed_graph_coverage() {
    use crate::{db, evaluation_v065 as fixture, retrieval};
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let s = crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
        .unwrap();
    *s.workspace.lock().unwrap() = Some(ws.clone());
    let (packet, hash) = fixture::load("v3.1-rc", "local.json");
    let mut g = Graph {
        schema: default_schema(),
        ..Default::default()
    };
    let mut index = db::open(&ws.db).unwrap();
    let mut names = HashMap::new();
    for doc in &packet.documents {
        let d = library::create_document(data, "inbox", &doc.path, &doc.text).unwrap();
        names.insert(doc.path.clone(), d.path.clone());
        let input = Input {
            doc: d.id.clone(),
            hash: files::hash(&doc.text),
            text: doc.text.clone(),
            title: d.title,
            ..Default::default()
        };
        let proposal = extract::local(&g, &input);
        g.entities.extend(proposal.entities);
        g.facts.extend(proposal.facts.into_iter().map(|mut f| {
            f.status = "accepted".into();
            f
        }));
        g.sources.push(Source {
            doc: d.id,
            hash: input.hash.clone(),
            partial: false,
            ..Default::default()
        });
        db::refresh_lexical(
            &mut index,
            &d.path,
            &input.hash,
            &db::local_chunks(&doc.text, &d.path, 1200),
            &d.path,
        )
        .unwrap();
    }
    println!(
        "KG32_INPUT {hash} {} docs {} facts, simulated acceptance, context 6000",
        g.sources.len(),
        g.facts.len()
    );
    let mut c = library::conn(data).unwrap();
    let mut rev = String::new();
    for enabled in [false, true] {
        g.enabled = enabled;
        rev = service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
        let mut stats = std::collections::BTreeMap::new();
        let start = std::time::Instant::now();
        for case in &packet.cases {
            let direct = recall::direct(data, &ws, &case.question).unwrap();
            let is_direct = direct.is_some();
            let sources = if let Some(reply) = direct {
                reply.sources
            } else {
                let query = retrieval::knowledge_query(&case.question);
                let found = crate::search_inner(
                    &s,
                    &query,
                    None,
                    true,
                    Some("hybrid"),
                    &std::sync::atomic::AtomicBool::new(false),
                    None,
                )
                .await
                .unwrap();
                retrieval::generation_context(&ws, &found.results, 6000, false)
            };
            let covered = case
                .gold_sources
                .iter()
                .filter(|g| {
                    sources.iter().any(|r| {
                        r.path == names[&g.path]
                            && (r.start_line..=r.end_line).contains(&g.line)
                            && r.text.contains(&g.quote)
                    })
                })
                .count();
            let full = if case.answerable {
                covered == case.gold_sources.len()
            } else {
                sources.is_empty()
            };
            let row = stats.entry(&case.kind).or_insert([0; 5]);
            row[0] += 1;
            row[1] += is_direct as usize;
            row[2] += full as usize;
            row[3] += covered;
            row[4] += case.gold_sources.len();
            println!(
                "KG32_CASE enabled={enabled} {} direct={is_direct} covered={covered} pass={full}",
                case.id
            );
            if enabled && matches!(case.kind.as_str(), "编号" | "比较" | "统计") {
                assert!(is_direct && full, "{}", case.id);
            }
            if !case.answerable {
                assert!(!is_direct, "{}", case.id);
            }
        }
        println!("KG32_SUMMARY enabled={enabled} elapsed_ms={} [cases, direct, full_or_empty_if_negative, found_quotes, expected_quotes] {}",start.elapsed().as_millis(),serde_json::to_string(&stats).unwrap());
    }
}

#[test]
fn review_manual_link_cannot_promote_an_unrelated_contact() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let (ws, mut g) = sample(d);
    let body = "# 项目：东岸\n联系人：许青";
    let b = library::create_document(d, "inbox", "contact.md", body).unwrap();
    g.sources[0] = Source {
        doc: b.id.clone(),
        hash: files::hash(body),
        ..Default::default()
    };
    g.facts[0] = Fact {
        doc: b.id.clone(),
        hash: files::hash(body),
        quote: "联系人：许青".into(),
        ..g.facts[0].clone()
    };
    let mut c = library::conn(d).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let saved = service::load(&c, &ws, "inbox").unwrap();
    assert_eq!(saved.graph.facts[0].status, "note");
    assert!(recall::direct(d, &ws, "北岛负责人是谁？")
        .unwrap()
        .is_none());
}

#[test]
fn space_reader_can_fill_a_missing_field_while_local_panel_reports_gap() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let (ws, mut g) = sample(d);
    let mut c = library::conn(d).unwrap();
    g.schema.fields.push(Field {
        id: "phase".into(),
        name: "阶段".into(),
        from: "项目".into(),
        kind: "text".into(),
        ..Default::default()
    });
    let q = "北岛的阶段是什么？";
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let panel = query::ask(&g, q).unwrap();
    assert_eq!(panel.status, "missing");
    assert!(recall::direct(d, &ws, q).unwrap().is_none());
    assert!(recall::direct(d, &ws, "北岛的负责人是谁？")
        .unwrap()
        .is_some());
}

#[test]
fn upgrade_old_source_rows_on_first_write_and_keep_coverage_warnings() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let (ws, mut g) = sample(d);
    let mut c = library::conn(d).unwrap();
    let rev = service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    c.execute_batch("ALTER TABLE knowledge_source_v1 DROP COLUMN issues")
        .unwrap();
    assert_eq!(service::load(&c, &ws, "inbox").unwrap().graph, g);
    g.sources[0]
        .issues
        .push("第 3 行 · 预算 · 单位不匹配".into());
    service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
    let reopened = service::load(&c, &ws, "inbox").unwrap();
    assert!(reopened.graph.sources[0].partial);
    assert_eq!(reopened.graph.sources[0].issues, g.sources[0].issues);
}

#[test]
fn decisions_survive_a_unique_reanchored_fact_but_not_a_different_subject() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let (ws, g) = sample(data);
    let mut c = library::conn(data).unwrap();
    let doc = &g.sources[0].doc;
    let path = library::get(data, doc).unwrap().path;
    let mut original = g.clone();
    original.entities[0].aliases.clear();
    original.facts[0].method = "local".into();
    service::save(&mut c, &ws, "inbox", "", &original).unwrap();
    for (body, expected) in [
        (
            "# 项目：北岛\n\n负责人：许青\n备注：这一行不影响负责人",
            "accepted",
        ),
        ("# 项目：南岛\n负责人：许青", "pending"),
    ] {
        std::fs::write(ws.root.join(&path), body).unwrap();
        let mut projected = service::load(&c, &ws, "inbox").unwrap();
        let input = Input {
            doc: doc.clone(),
            hash: files::hash(body),
            text: body.into(),
            ..Default::default()
        };
        let p = extract::local(&projected.graph, &input);
        let next = &mut projected.graph;
        next.entities.extend(p.entities);
        next.facts.extend(p.facts);
        next.sources[0] = Source {
            doc: doc.clone(),
            hash: input.hash,
            ..Default::default()
        };
        service::save(&mut c, &ws, "inbox", &projected.rev, next).unwrap();
        let after = service::load(&c, &ws, "inbox").unwrap();
        assert_eq!(after.graph.facts.len(), 1);
        assert_eq!(after.graph.facts[0].status, expected);
    }
}

#[test]
fn withdrawn_roster_keeps_independently_named_room() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let mut g = Graph {
        enabled: true,
        schema: default_schema(),
        ..Default::default()
    };
    for (name,body) in [("activity.md","# 2026年枫桥分馆春季导览记录\n活动编号 YH-0505。\n枫桥分馆春季导览，状态为已举办，登记人数33人。\n场地为枫桥分馆207室。\n活动日期为4月8日。"),("roster.md","2026 年 4 月 8 日，枫桥分馆 207 室由陈曦值班。")]{
        let d=library::create_document(data,"inbox",name,body).unwrap();
        let source=Input{doc:d.id.clone(),hash:files::hash(body),text:body.into(),..Default::default()};
        let p=extract::local(&g,&source);
        g.entities.extend(p.entities);
        g.facts.extend(p.facts.into_iter().map(|mut f|{f.status="accepted".into();f}));
        g.sources.push(Source{doc:d.id,hash:source.hash,..Default::default()});
    }
    let mut c = library::conn(data).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    library::trash(data, &g.sources[1].doc, false).unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    let result = query::ask(&snap.graph, "YH-0505 当天的场地由谁值班？").unwrap();
    assert!(
        result.text.contains("207室") && !result.text.contains("陈曦"),
        "{}",
        result.text
    );
    service::save(&mut c, &ws, "inbox", &snap.rev, &snap.graph).unwrap();
    library::trash(data, &g.sources[1].doc, true).unwrap();
    assert_eq!(
        service::load(&c, &ws, "inbox").unwrap().graph.facts.len(),
        g.facts.len()
    );
}

#[test]
fn bundled_templates_examples_work_from_extraction_to_saved_answer() {
    let packs: Vec<Schema> =
        serde_json::from_str(include_str!("../../../src/knowledge/graph/domains.json")).unwrap();
    for (i, (body, q, want)) in [
        (
            "# 项目：远航计划\n项目编号：PX-17\n预算：1,200元\n2026-05-01，进度：试用",
            "PX-17 的预算是多少？",
            "1200元",
        ),
        (
            "# 文献：阅读观察\n文献编号：REF-08\n作者：许青\n提出观点：分段复习更易记忆",
            "REF-08 的作者是谁？",
            "许青",
        ),
    ]
    .into_iter()
    .enumerate()
    {
        let root = tempfile::tempdir().unwrap();
        let data = root.path();
        let mut g = Graph {
            schema: default_schema(),
            enabled: true,
            ..Default::default()
        };
        for kind in &packs[i].types {
            if !g.schema.types.contains(kind) {
                g.schema.types.push(kind.clone())
            }
        }
        g.schema.fields.extend(packs[i].fields.clone());
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let d = library::create_document(data, "inbox", "example.md", body).unwrap();
        let input = Input {
            doc: d.id.clone(),
            hash: files::hash(body),
            text: body.into(),
            ..Default::default()
        };
        let p = extract::local(&g, &input);
        assert!(p.issues.is_empty(), "{:?}", p.issues);
        if i == 0 {
            assert!(p
                .facts
                .iter()
                .any(|f| f.value == "试用" && f.date == "2026-05-01"));
        }
        g.sources.push(Source {
            doc: d.id,
            hash: input.hash,
            ..Default::default()
        });
        g.entities = p.entities;
        g.facts = p
            .facts
            .into_iter()
            .map(|mut f| {
                f.status = "accepted".into();
                f
            })
            .collect();
        let mut c = library::conn(data).unwrap();
        service::save(&mut c, &ws, "inbox", "", &g).unwrap();
        let actual = recall::direct(data, &ws, q)
            .unwrap()
            .unwrap_or_else(|| panic!("question {q} unanswered: {:?}", g.facts));
        assert!(actual.text.contains(want), "{}", actual.text);
        assert!(actual.sources.iter().any(|r| r.start_line == 1
            && r.end_line == 1
            && r.text == body.lines().next().unwrap()));
        let en = [
            "What is the budget of PX-17?",
            "Who is the author of REF-08?",
        ][i];
        let english = query::ask(&g, en).unwrap_or_else(|| panic!("{en}"));
        assert!(english.text.contains(want), "{}", english.text);
        if i == 0 {
            let first = query::ask(&g, "2026 年 5 月 1 日 PX-17 的进度是什么？").unwrap();
            assert_eq!(first.anchor, "PX-17", "{}", first.text);
            assert!(first.text.contains("试用"));
            let second = query::ask(&g, &format!("{} 的预算是多少？", first.anchor)).unwrap();
            assert!(second.text.contains(want));
            assert!(query::ask(&g, "PX-17 预算是多少万元？").is_none());
            assert!(query::ask(&g, "全部项目的预算合计多少万元？").is_none());
            assert!(query::ask(&g, "PX-17 预算是多少元？")
                .unwrap()
                .text
                .contains(want));
        } else {
            for q in ["REF-08 的提出观点是什么？", "What is the Claim of REF-08?"] {
                let answer = query::ask(&g, q).unwrap_or_else(|| panic!("{q}"));
                assert!(answer.text.contains("分段复习更易记忆"), "{}", answer.text);
            }
        }
    }
}

#[test]
fn published_walkthrough_links_the_two_notes_and_cites_both() {
    let packs: Vec<Schema> =
        serde_json::from_str(include_str!("../../../src/knowledge/graph/domains.json")).unwrap();
    let mut g = Graph {
        schema: default_schema(),
        enabled: true,
        ..Default::default()
    };
    for kind in &packs[0].types {
        if !g.schema.types.contains(kind) {
            g.schema.types.push(kind.clone());
        }
    }
    g.schema.fields.extend(packs[0].fields.clone());
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let mut c = library::conn(data).unwrap();
    for (title, body) in [
        (
            "项目计划.md",
            include_str!("../../../examples/knowledge/项目计划.md"),
        ),
        (
            "成员资料.md",
            include_str!("../../../examples/knowledge/成员资料.md"),
        ),
    ] {
        let d = library::create_document(data, "inbox", title, body).unwrap();
        let input = Input {
            doc: d.id.clone(),
            hash: files::hash(body),
            text: body.into(),
            title: d.title,
            ..Default::default()
        };
        let p = extract::local(&g, &input);
        assert!(p.issues.is_empty(), "{:?}", p.issues);
        g.entities.extend(p.entities);
        g.sources.push(Source {
            doc: d.id,
            hash: input.hash,
            ..Default::default()
        });
        // Simulate the user's explicit review and save after each note.
        for mut f in p.facts {
            assert_eq!(f.status, "pending");
            f.status = "accepted".into();
            g.facts.push(f);
        }
        let rev = service::load(&c, &ws, "inbox").unwrap().rev;
        service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
        g = service::load(&c, &ws, "inbox").unwrap().graph;
    }
    // The same name alone is not proof of identity. Reproduce the graph
    // editor's verified merge only after checking both passages.
    let question = "北岸阅读计划的负责人任职于哪里？";
    assert!(recall::direct(data, &ws, question).unwrap().is_none());
    let into = g
        .facts
        .iter()
        .find(|f| f.predicate == "owner")
        .unwrap()
        .object
        .clone();
    let from = g
        .facts
        .iter()
        .find(|f| f.predicate == "employer")
        .unwrap()
        .subject
        .clone();
    assert_ne!(from, into);
    g.entities.retain(|e| e.id != from);
    for fact in &mut g.facts {
        if fact.subject == from {
            fact.subject = into.clone();
        }
        if fact.object == from {
            fact.object = into.clone();
        }
    }
    let rev = service::load(&c, &ws, "inbox").unwrap().rev;
    service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
    let answer = |q| {
        recall::direct(data, &ws, q)
            .unwrap()
            .unwrap_or_else(|| panic!("no graph answer for {q}"))
    };
    assert!(answer("北岸阅读计划的预算是多少？").text.contains("1200元"));
    let reply = answer(question);
    assert!(reply.text.contains("白鹭社"));
    for line in ["负责人：许青", "任职于：白鹭社"] {
        assert!(reply
            .sources
            .iter()
            .any(|s| s.text.contains(line) && s.start_line == 2));
    }
}

#[tokio::test]
async fn sag2_and_regular_search_pin_reviewed_graph_before_and_after_source_change() {
    use std::sync::atomic::AtomicBool;
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let (ws, g) = sample(data);
    let state =
        crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
            .unwrap();
    *state.workspace.lock().unwrap() = Some(ws.clone());
    crate::documents::refresh_project(data, "inbox").unwrap();
    let mut c = library::conn(data).unwrap();
    service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let cancel = AtomicBool::new(false);
    let q = "北方计划";
    let mut revisions = vec![];
    for mode in ["hybrid", "bridges"] {
        let found = crate::search_guarded(
            &state,
            q,
            None,
            true,
            Some(mode),
            &cancel,
            None,
            Some(ws.clone()),
            None,
            None,
        )
        .await
        .unwrap();
        assert!(
            found
                .results
                .iter()
                .any(|h| h.match_kind == "graph" && h.text.contains("许青")),
            "{mode} {:?}",
            found.results
        );
        revisions.push(found.graph_revision.unwrap());
    }
    let doc = library::get(data, &g.sources[0].doc).unwrap();
    std::fs::write(ws.root.join(&doc.path), "# 项目：南岛\n负责人：林琪").unwrap();
    assert!(revisions
        .iter()
        .all(|rev| !recall::still_current(data, &ws, rev)));
    for mode in ["hybrid", "bridges"] {
        let found = crate::search_guarded(
            &state,
            q,
            None,
            true,
            Some(mode),
            &cancel,
            None,
            Some(ws.clone()),
            None,
            None,
        )
        .await
        .unwrap();
        assert!(!found.results.iter().any(|h| h.text.contains("许青")));
    }
}

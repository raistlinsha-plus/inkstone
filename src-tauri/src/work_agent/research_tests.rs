use super::{mock::*, research::Attachment, *};
use crate::{db, files, library, models::Workspace};
use std::path::Path;

fn fixtures(data: &Path, title: &str, rows: &[(&str, &str)]) -> Workspace {
    let project = library::create_project(data, title).unwrap();
    let root = library::project_root(data, &project.id).unwrap();
    let ws = Workspace {
        db: crate::workspace_index_path(data, &root),
        root,
    };
    std::fs::create_dir_all(ws.db.parent().unwrap()).unwrap();
    let mut c = db::open(&ws.db).unwrap();
    for (name, body) in rows {
        let doc = library::create_document(data, &project.id, name, body).unwrap();
        let text = files::read_text(&ws.root.join(&doc.path)).unwrap();
        db::index_text(
            &mut c,
            &doc.path,
            &files::hash(&text),
            &db::local_chunks(&text, &doc.path, 1024),
        )
        .unwrap();
    }
    ws
}

#[tokio::test]
async fn explicit_space_parallel_search_recovers_no_tool_answer_and_rechecks_before_write() {
    let (dir, state, server) = setup().await;
    let a = fixtures(
        dir.path(),
        "资料 A",
        &[
            ("旧方案", "orchid 迁移时间：12 月 2 日"),
            ("更正", "cobalt 更正为 12 月 9 日"),
        ],
    );
    let b = fixtures(dir.path(), "资料 B", &[("更正", "cobalt 非授权文本")]);
    *state.workspace.lock().unwrap() = Some(a.clone());
    let scope = Research {
        space: a.root.to_string_lossy().into_owned(),
        ..Default::default()
    };
    let cancel = AtomicBool::new(false);
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&scope);
    let run = run_inner(
        &model,
        "orchid",
        vec![],
        false,
        false,
        "Asia/Shanghai",
        &|_| {},
    );
    let mock = async {
        let (s, b) = receive(&server).await;
        assert!(b["tools"].to_string().contains("investigate"));
        assert!(!b.to_string().contains("迁移时间"));
        reply(s, 200, answer("先答一次")).await;
        let (s, b) = receive(&server).await;
        assert!(b.to_string().contains("迁移时间"), "{b}");
        reply(
            s,
            200,
            request(vec![call(
                "check",
                "investigate",
                json!({"queries":["cobalt","missing","new"]}),
            )]),
        )
        .await;
        let (s, b) = receive(&server).await;
        let data = b.to_string();
        assert!(data.contains("更正为"), "{b}");
        assert!(!data.contains("非授权文本"));
        assert!(!data.contains(&scope.space));
        reply(s,200,answer(&json!({"answer":"原计划 [1]，改到 9 日 [2]。","items":[{"kind":"task","title":"修改方案","references":[2,2]}]}).to_string())).await;
    };
    let (result, ()) = tokio::join!(run, mock);
    let d = result.unwrap();
    assert_eq!(d.items[0].references, vec![2]);
    assert_eq!(d.evidence.len(), 2);
    scope.verify(dir.path(), &d.evidence).unwrap();
    *state.workspace.lock().unwrap() = Some(b);
    assert!(model.check().is_err());
    *state.workspace.lock().unwrap() = Some(a.clone());
    std::fs::write(a.root.join(&d.evidence[1].path), "再次更正").unwrap();
    assert!(scope.verify(dir.path(), &d.evidence).is_err());
    assert!(model.check().is_err());
}

#[tokio::test]
async fn old_version_same_title_or_outside_scope_never_goes_to_model() {
    let (dir, state, _server) = setup().await;
    let a = fixtures(dir.path(), "甲", &[("同名", "原文")]);
    let b = fixtures(dir.path(), "乙", &[("同名", "后文")]);
    *state.workspace.lock().unwrap() = Some(a.clone());
    let path = db::inspect(&a.db)
        .unwrap()
        .query_row("SELECT path FROM documents LIMIT 1", [], |row| {
            row.get::<_, String>(0)
        })
        .unwrap();
    let (id, _) = library::title_for(dir.path(), &a.root, &path).unwrap();
    let text = files::read_text(&a.root.join(&path)).unwrap();
    let mut r = Research {
        attachments: vec![Attachment {
            root: a.root.to_string_lossy().into_owned(),
            path,
            label: "我的材料".into(),
            version: files::hash(&text),
            text,
            document_id: id,
            ..Default::default()
        }],
        ..Default::default()
    };
    r.validate().unwrap();
    r.scope(&state).unwrap();
    r.verify(dir.path(), &[]).unwrap();
    r.space = b.root.to_string_lossy().into_owned();
    assert!(r.scope(&state).is_err());
    r.space.clear();
    r.attachments[0].document_id = "not-the-same-document".into();
    assert!(r.verify(dir.path(), &[]).is_err());
}

#[tokio::test]
async fn independent_review_uses_no_tools_and_returns_to_parent_for_the_final_call() {
    let (_dir, state, server) = setup().await;
    let r = Research {
        review: true,
        ..Default::default()
    };
    let cancel = AtomicBool::new(false);
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&r);
    let run = run_inner(
        &model,
        "核对日期",
        vec![("初稿".into(), "3 日待定".into())],
        false,
        false,
        "Asia/Shanghai",
        &|_| {},
    );
    let mock = async {
        let (s, _) = receive(&server).await;
        reply(s, 200, answer("假设成立")).await;
        for text in ["有例外", "时间待定"] {
            let (s, b) = receive(&server).await;
            assert!(b["tools"].is_null());
            assert_eq!(b["messages"].as_array().unwrap().len(), 2);
            assert!(b.to_string().contains("3 日待定"));
            assert!(!b.to_string().contains("假设成立"));
            reply(s, 200, answer(text)).await;
        }
        let (s, b) = receive(&server).await;
        assert!(b.to_string().contains("有例外") && b.to_string().contains("时间待定"));
        reply(s, 200, answer(r#"{"answer":"日期待定 [1]。"}"#)).await;
    };
    let (result, ()) = tokio::join!(run, mock);
    let d = result.unwrap();
    assert!(d.items.is_empty());
    assert!(d.answer.contains("待定"));
}

#[test]
fn invalid_item_reference_cannot_be_adopted() {
    let mut corpus = Corpus::default();
    corpus.add("x".into(), "one".into());
    corpus.initial(500);
    assert!(plan::finish(
        r#"{"answer":"task [1]","items":[{"kind":"task","title":"task","references":[3]}]}"#,
        &corpus,
        false
    )
    .is_err());
}

#[tokio::test]
async fn hybrid_reuses_knowledge_embedding_and_reranking_only_with_scoped_services() {
    let (dir, state, server) = setup().await;
    let ws = fixtures(dir.path(), "试验", &[("A", "orchid cobalt cedar")]);
    *state.workspace.lock().unwrap() = Some(ws.clone());
    let cfg = {
        let mut cfg = state.settings.lock().unwrap();
        cfg.embedding = cfg.chat.clone();
        cfg.embedding.model = "mock-embed".into();
        cfg.rerank.enabled = true;
        cfg.rerank.endpoint = format!("{}/rerank", cfg.chat.base_url);
        cfg.rerank.model = "mock-rank".into();
        cfg.clone()
    };
    let mut c = db::open(&ws.db).unwrap();
    let (path, id) = c
        .query_row("SELECT path,id FROM chunks LIMIT 1", [], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?))
        })
        .unwrap();
    db::put_vectors(
        &mut c,
        &path,
        &crate::providers::fingerprint(&cfg.embedding),
        &[id],
        &[vec![1., 0.]],
    )
    .unwrap();
    drop(c);
    let scope = Research {
        space: ws.root.to_string_lossy().into_owned(),
        services: Some(research::Services {
            embedding: cfg.embedding.base_url,
            embedding_model: cfg.embedding.model,
            rerank: cfg.rerank.endpoint,
            rerank_model: cfg.rerank.model,
        }),
        ..Default::default()
    };
    let cancel = AtomicBool::new(false);
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&scope);
    let mut investigation = research::Investigation::default();
    let mut corpus = Corpus::default();
    let run = investigation.retrieve(
        vec!["orchid".into()],
        &scope,
        &model,
        &mut corpus,
        1200,
        &|_| {},
    );
    let mock = async {
        let (s, b) = receive(&server).await;
        assert_eq!(b["input"], json!(["orchid"]));
        reply(s, 200, json!({"data":[{"index":0,"embedding":[1.0,0.0]}]})).await;
        let (s, b) = receive(&server).await;
        assert!(b["documents"][0].as_str().unwrap().contains("cobalt"));
        reply(
            s,
            200,
            json!({"results":[{"index":0,"relevance_score":0.91}]}),
        )
        .await;
    };
    let (result, ()) = tokio::join!(run, mock);
    assert!(result.unwrap().contains("cobalt"));
    let used = model.hits.lock().unwrap();
    assert_eq!(used[0].rerank_score, Some(0.91));
    assert!(used[0].vector_rank.is_some());
    drop(used);
    state
        .settings
        .lock()
        .unwrap()
        .rerank
        .endpoint
        .push_str("/changed");
    assert!(model.check().is_err());
}

// Thirty independent fixtures for the host checks. No model or network calls,
// and intentionally not scored as model quality or human-reviewed holdouts.
#[test]
fn thirty_local_source_integrity_fixtures() {
    for i in 0..30 {
        let mut corpus = Corpus::default();
        let correct = format!("更正条款 {i}：{} 日结算", 1 + i % 28);
        corpus.add(
            "说明".into(),
            format!("草稿日期未定\n{}\n{correct}", "旧稿".repeat(6000 + i)),
        );
        corpus.add("说明".into(), format!("其他部门 {i}"));
        let (initial, short) = corpus.initial(1800);
        assert!(short && !initial[0].to_string().contains(&correct));
        let mut history = History::default();
        let hit = history.observe(
            &mut corpus,
            &model::Call {
                id: "verify".into(),
                name: "find".into(),
                arguments: json!({"source":1,"text":"更正条款"}).to_string(),
            },
            1200,
            &|_| {},
        );
        assert!(hit.to_string().contains(&correct));
        let draft = json!({"answer":format!("{correct} [1]"),"items":[{"kind":"task","title":"核对结算","references":[1]}]});
        let result = plan::finish(&draft.to_string(), &corpus, false).unwrap();
        assert!(result.evidence[0]
            .quotes
            .iter()
            .any(|q| q.line == 3 && q.text == correct));
        let mut bad = draft;
        bad["items"][0]["references"] = json!([i + 3]);
        assert!(plan::finish(&bad.to_string(), &corpus, false).is_err());
    }
}

#[tokio::test]
async fn no_tool_service_gets_one_scoped_lookup_and_marks_skipped_review() {
    let (dir, state, server) = setup().await;
    let ws = fixtures(
        dir.path(),
        "普通模型",
        &[("示例", "orchid 仅在授权空间出现的内容")],
    );
    let scope = Research {
        space: ws.root.to_string_lossy().into_owned(),
        review: true,
        ..Default::default()
    };
    *state.workspace.lock().unwrap() = Some(ws);
    let cancel = AtomicBool::new(false);
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&scope);
    let run = run_inner(&model, "orchid", vec![], false, false, "UTC", &|_| {});
    let mock = async {
        let (s, b) = receive(&server).await;
        assert!(b["tools"].is_array());
        reply(s, 400, json!({"error":"unsupported"})).await;
        let (s, b) = receive(&server).await;
        assert!(b.get("tools").is_none());
        assert!(b.to_string().contains("仅在授权空间出现的内容"));
        reply(s, 200, answer(r#"{"answer":"查到一份材料 [1]"}"#)).await;
    };
    let (result, ()) = tokio::join!(run, mock);
    let draft = result.unwrap();
    assert!(draft.review_incomplete);
    assert_eq!(draft.evidence.len(), 1);
    assert!(!draft.answer.contains("未取得"));
    assert!(draft.answer.contains("未能完成独立复核"));
}

#[tokio::test]
async fn sag2_work_rescores_the_shared_pool_without_out_of_scope_text() {
    let (dir, state, server) = setup().await;
    let ws = fixtures(
        dir.path(),
        "范围内",
        &[
            ("纪要", "本次发布暂缓。阻塞项见 INC-047。"),
            ("缺陷", "INC047，缺少图片。复测批次为 B318。"),
            ("回归", "B318，记录审核通过。"),
        ],
    );
    let _unrelated = fixtures(
        dir.path(),
        "其他空间",
        &[("合同", "本次发布 INC047 未授权项目。")],
    );
    *state.workspace.lock().unwrap() = Some(ws.clone());
    let cfg = {
        let mut cfg = state.settings.lock().unwrap();
        cfg.rerank.enabled = true;
        cfg.rerank.strict = true;
        cfg.rerank.endpoint = format!("{}/rerank", cfg.chat.base_url);
        cfg.rerank.model = "mock-rank".into();
        cfg.clone()
    };
    let cancel = AtomicBool::new(false);
    let scope = Research {
        space: ws.root.to_string_lossy().into_owned(),
        deep: true,
        services: Some(research::Services {
            rerank: cfg.rerank.endpoint,
            rerank_model: cfg.rerank.model,
            ..Default::default()
        }),
        ..Default::default()
    };
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&scope);
    let mut investigation = research::Investigation::default();
    let mut corpus = Corpus::default();
    let run = investigation.retrieve(
        vec!["这次发布为什么延期，后来解决了吗？".into()],
        &scope,
        &model,
        &mut corpus,
        3200,
        &|_| {},
    );
    let mock = async {
        for n in 1..=3 {
            let (s, b) = receive(&server).await;
            let docs = b["documents"].as_array().unwrap();
            assert_eq!(docs.len(), n, "{b}");
            let prompt = b["query"].as_str().unwrap();
            assert_eq!(prompt.contains("INC-047"), n > 1);
            assert_eq!(prompt.contains("B318"), n > 2);
            assert!(!b.to_string().contains("未授权项目"));
            assert!(!b.to_string().contains(&scope.space));
            let scores = (0..n)
                .map(|i| json!({"index":i,"relevance_score":0.95}))
                .collect::<Vec<_>>();
            reply(s, 200, json!({"results":scores})).await;
        }
    };
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(12), async {
        tokio::join!(run, mock)
    })
    .await
    .unwrap();
    let result = result.unwrap();
    assert!(
        result.contains("审核通过") && result.contains("2:B318"),
        "{result}"
    );
    assert_eq!(model.hits.lock().unwrap().len(), 3);
}

#[tokio::test]
async fn sag2_a_broken_judge_cannot_silently_pass_strict_mode() {
    let (dir, state, server) = setup().await;
    let ws = fixtures(
        dir.path(),
        "测试",
        &[
            ("纪要", "发布暂停，见 INC047。"),
            ("退回记录", "INC047 验收退回。"),
        ],
    );
    *state.workspace.lock().unwrap() = Some(ws);
    let cancel = AtomicBool::new(false);
    for strict in [true, false] {
        {
            let mut cfg = state.settings.lock().unwrap();
            cfg.rerank.enabled = true;
            cfg.rerank.strict = strict;
            cfg.rerank.endpoint = format!("{}/rerank", cfg.chat.base_url);
            cfg.rerank.model = "mock-rank".into();
        }
        let run = crate::search_guarded(
            &state,
            "发布",
            None,
            true,
            Some("deep"),
            &cancel,
            None,
            None,
            None,
            None,
        );
        let mock = async {
            let (s, _) = receive(&server).await;
            reply(s, 200, json!({"results":[]})).await;
        };
        let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(8), async {
            tokio::join!(run, mock)
        })
        .await
        .unwrap();
        let r = result.unwrap();
        assert_eq!(r.retrieval_mode, "bridges");
        assert!(r.warning.is_some());
        assert_eq!(r.evidence_count, if strict { 0 } else { 1 });
        assert_eq!(
            r.rerank_status,
            if strict {
                "strict-unavailable"
            } else {
                "fallback"
            }
        );
        assert!(r.results.iter().all(|h| h.rerank_score.is_none()));
    }
}

#[tokio::test]
async fn sag2_branches_preserve_late_ids_shared_hits_and_individual_gaps() {
    let (dir, state, _server) = setup().await;
    let ws = fixtures(
        dir.path(),
        "多路",
        &[("甲", "A01 计划"), ("乙", "B01 采购"), ("丙", "C99 放行")],
    );
    *state.workspace.lock().unwrap() = Some(ws.clone());
    let scope = Research {
        space: ws.root.to_string_lossy().into_owned(),
        deep: true,
        ..Default::default()
    };
    let cancel = AtomicBool::new(false);
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&scope);
    let query = |prefix: char| {
        (1..=16)
            .map(|n| format!("{prefix}{n:02}"))
            .collect::<Vec<_>>()
            .join(" ")
    };
    let mut queries = vec![query('A'), query('B'), "C99".into()];
    for _ in 0..3 {
        let mut corpus = Corpus::default();
        let raw = research::Investigation::default()
            .retrieve(queries.clone(), &scope, &model, &mut corpus, 3200, &|_| {})
            .await
            .unwrap();
        let result: serde_json::Value = serde_json::from_str(&raw).unwrap();
        for (index, q) in queries.iter().enumerate() {
            assert!(
                result
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|row| row["branch"] == index + 1 && row.to_string().contains(&q[..3])),
                "{raw}"
            );
        }
        queries.rotate_left(1);
    }
    let raw = research::Investigation::default()
        .retrieve(
            vec!["C99".into(), "NONEXISTENT".into(), "放行".into()],
            &scope,
            &model,
            &mut Corpus::default(),
            3200,
            &|_| {},
        )
        .await
        .unwrap();
    let result: serde_json::Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(result["excerpts"][0]["branches"], json!([1, 3]), "{raw}");
    assert_eq!(result["missing_branches"], json!([2]));
}

#[tokio::test]
async fn sag2_cancel_after_first_request_does_not_expand_the_next_round() {
    let (dir, state, server) = setup().await;
    let ws = fixtures(
        dir.path(),
        "取消",
        &[("纪要", "发布 INC047"), ("缺陷", "INC047 复测")],
    );
    *state.workspace.lock().unwrap() = Some(ws.clone());
    {
        let mut cfg = state.settings.lock().unwrap();
        cfg.rerank.enabled = true;
        cfg.rerank.endpoint = format!("{}/rerank", cfg.chat.base_url);
        cfg.rerank.model = "mock-rank".into();
    }
    let cancel = AtomicBool::new(false);
    let query = crate::search_guarded(
        &state,
        "发布",
        None,
        true,
        Some("deep"),
        &cancel,
        None,
        Some(ws),
        None,
        None,
    );
    let mock = async {
        let (socket, _) = receive(&server).await;
        cancel.store(true, std::sync::atomic::Ordering::SeqCst);
        drop(socket);
    };
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(12), async {
        tokio::join!(query, mock)
    })
    .await
    .unwrap();
    assert!(result.is_err());
    assert!(
        tokio::time::timeout(std::time::Duration::from_millis(100), server.accept())
            .await
            .is_err()
    );
}

#[tokio::test]
async fn sag2_and_regular_work_use_only_published_wiki_originals_and_recheck_withdrawal() {
    use crate::{
        organize::engine,
        wiki::{eval37, organize},
    };
    let (dir, state, _server) = setup().await;
    let data = dir.path();
    let text="# 项目：北岸阅读计划\n负责人：许青（P-07）\n预算：1200元\n支持理由：借阅方便\n反对意见：雨天缺少场地";
    let doc = library::create_document(data, "inbox", "原文.md", text).unwrap();
    crate::documents::refresh_project(data, "inbox").unwrap();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    *state.workspace.lock().unwrap() = Some(ws.clone());
    let docs = [engine::Doc {
        id: doc.id.clone(),
        title: doc.title.clone(),
        hash: files::hash(text),
        text: text.into(),
        partial: false,
    }];
    let draft = engine::generate(&docs, &Default::default(), &["wiki".into()]);
    let mut topic = draft.topics[0].clone();
    topic.title = "Orchid".into();
    {
        let mut c = library::conn(data).unwrap();
        organize::attach(&c, data).unwrap();
        let tx = c.transaction().unwrap();
        assert!(
            organize::apply(&tx, &ws, "inbox", &[&topic], &docs, &mut vec![])
                .unwrap()
                .changed()
        );
        tx.commit().unwrap();
    }
    let cancel = AtomicBool::new(false);
    for deep in [false, true] {
        let scope = Research {
            space: ws.root.to_string_lossy().into_owned(),
            deep,
            ..Default::default()
        };
        let mut model = Model::new(&state, &cancel).unwrap();
        model.research = Some(&scope);
        let mut corpus = Corpus::default();
        research::Investigation::default()
            .retrieve(
                vec!["Orchid".into()],
                &scope,
                &model,
                &mut corpus,
                4000,
                &|_| {},
            )
            .await
            .unwrap();
        assert!(corpus.evidence().is_empty(), "Pending Wiki leaked");
    }
    eval37::authorize(data, vec![doc.id.clone()]);
    eval37::publish(data, "Cobalt", "Cobalt", vec![eval37::original(&doc, text)]);
    let mut evidence = vec![];
    for deep in [false, true] {
        let scope = Research {
            space: ws.root.to_string_lossy().into_owned(),
            deep,
            ..Default::default()
        };
        let mut model = Model::new(&state, &cancel).unwrap();
        model.research = Some(&scope);
        let mut corpus = Corpus::default();
        let raw = research::Investigation::default()
            .retrieve(
                vec!["Cobalt".into()],
                &scope,
                &model,
                &mut corpus,
                4000,
                &|_| {},
            )
            .await
            .unwrap();
        assert!(raw.contains("许青") && !raw.contains("Cobalt"), "{raw}");
        assert!(corpus.evidence()[0].knowledge.is_some());
        model.check().unwrap();
        scope.verify(data, &corpus.evidence()).unwrap();
        evidence.push((scope, corpus.evidence()));
    }
    eval37::authorize(data, vec![]);
    for (scope, items) in evidence {
        assert!(scope.verify(data, &items).is_err());
    }
}

#[tokio::test]
async fn sag2_work_passes_only_the_scored_excerpt_to_the_reader() {
    let (dir, state, server) = setup().await;
    let body = format!("OMITTED {} C99 verified", "甲".repeat(490));
    let ws = fixtures(dir.path(), "实际送评", &[("资料", &body)]);
    *state.workspace.lock().unwrap() = Some(ws.clone());
    let scope = {
        let mut cfg = state.settings.lock().unwrap();
        cfg.rerank.enabled = true;
        cfg.rerank.max_input_chars = 128;
        cfg.rerank.endpoint = format!("{}/rerank", cfg.chat.base_url);
        cfg.rerank.model = "mock-rank".into();
        Research {
            space: ws.root.to_string_lossy().into_owned(),
            deep: true,
            services: Some(research::Services {
                rerank: cfg.rerank.endpoint.clone(),
                rerank_model: cfg.rerank.model.clone(),
                ..Default::default()
            }),
            ..Default::default()
        }
    };
    let cancel = AtomicBool::new(false);
    let mut model = Model::new(&state, &cancel).unwrap();
    model.research = Some(&scope);
    let mut investigation = research::Investigation::default();
    let mut corpus = Corpus::default();
    let run = investigation.retrieve(
        vec!["C99".into()],
        &scope,
        &model,
        &mut corpus,
        4000,
        &|_| {},
    );
    let mock = async {
        let (socket, request) = receive(&server).await;
        let sent = request["documents"][0].as_str().unwrap();
        assert!(sent.contains("C99") && !sent.contains("OMITTED"));
        reply(
            socket,
            200,
            json!({"results":[{"index":0,"relevance_score":0.96}]}),
        )
        .await;
    };
    let (result, ()) = tokio::time::timeout(std::time::Duration::from_secs(12), async {
        tokio::join!(run, mock)
    })
    .await
    .unwrap();
    let raw = result.unwrap();
    assert!(raw.contains("C99") && !raw.contains("OMITTED"), "{raw}");
    scope.verify(dir.path(), &corpus.evidence()).unwrap();
}

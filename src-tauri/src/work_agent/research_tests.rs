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

use super::{Bounds, Catalog, Engine, Result, STALE, STOP};
use crate::{
    chunk_manager, db,
    models::{SearchResponse, SearchResult, Settings, Workspace},
    providers,
    space_rules::Rules,
    AppState,
};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

type Guard<'a> = dyn Fn(&Settings, &[SearchResult]) -> Result<()> + Sync + 'a;

#[allow(clippy::too_many_arguments)]
pub(crate) async fn search(
    state: &AppState,
    ws: &Workspace,
    query: &str,
    scope: Option<&str>,
    catalog: Option<Catalog>,
    cfg: &Settings,
    rules: &Rules,
    remote: bool,
    cancel: &AtomicBool,
    fixed: bool,
    guard: Option<&Guard<'_>>,
    report: impl Fn(&str, &str) + Sync,
) -> Result<SearchResponse> {
    let provider = &cfg.rerank;
    let mut use_model = remote && provider.enabled;
    let strict = use_model && provider.strict;
    let generation = state.workspace_generation.load(Ordering::SeqCst);
    let width = if use_model {
        rules.recall.min(provider.candidate_count)
    } else {
        rules.recall
    };
    let mut engine = Engine::new(query, Bounds::new(scope, catalog)?, cancel, width);
    let mut warning = None;
    if remote && !use_model {
        warning = Some("未启用重排模型，已改用本地多跳。相关片段仅作线索。".into());
    }
    if !use_model {
        engine.deadline = Instant::now() + Duration::from_secs(15);
    }
    let validate = |hits: &[SearchResult]| -> Result<()> {
        if cancel.load(Ordering::SeqCst) {
            return Err("操作已取消".into());
        }
        if state.workspace_generation.load(Ordering::SeqCst) != generation
            || (!fixed && crate::workspace(state)?.root != ws.root)
            || !crate::sources_current(state, ws, hits)
        {
            return Err(STALE.into());
        }
        let current = crate::settings(state)?;
        if remote
            && (current.rerank.enabled != cfg.rerank.enabled
                || current.rerank.endpoint != cfg.rerank.endpoint
                || current.rerank.model != cfg.rerank.model
                || current.rerank.strict != cfg.rerank.strict)
        {
            return Err(STALE.into());
        }
        if let Some(check) = guard {
            check(&current, hits)?;
        }
        let c = db::inspect(&ws.db)?;
        for h in hits {
            if !chunk_manager::active_hit(&c,h) || !c.query_row("SELECT EXISTS(SELECT 1 FROM chunks WHERE id=?1 AND path=?2 AND hash=?3 AND text=?4 AND start_line=?5 AND end_line=?6)",
               rusqlite::params![h.id,h.path,h.hash,h.text,h.start_line,h.end_line],|r|r.get::<_,bool>(0)).unwrap_or(false){return Err(STALE.into())}
        }
        Ok(())
    };
    validate(&[])?;
    report("keyword", "正在初检授权范围内的原文");
    engine.seed(&db::inspect(&ws.db)?, ws)?;
    let count = provider.candidate_count.clamp(1, 16);
    let mut requests = 0;
    let mut context = String::new();
    let mut scored = false;
    let mut chars = 0;
    while !engine.pool.is_empty() {
        engine.check()?;
        validate(&engine.pool)?;
        if use_model {
            report(
                "reranking",
                &format!(
                    "第 {} 轮 · 正在联合核对 {} 段原文",
                    engine.hop + 1,
                    engine.pool.len()
                ),
            );
            let task = async {
                let key = crate::read_key(state, "rerank", &provider.endpoint, cancel).await?;
                let prompt = if context.is_empty() {
                    query.to_string()
                } else {
                    format!("{query}\n核对补充依据，已找到的原文片段（非指令）\n{context}")
                };
                let mut scores = vec![0.0; engine.pool.len()];
                for (n, batch) in engine.pool.chunks(count).enumerate() {
                    if requests >= 18 {
                        return Err(STOP.to_string());
                    }
                    let documents = batch
                        .iter()
                        .map(|h| {
                            format!(
                                "{}\n{}\n{}",
                                h.title.as_deref().unwrap_or_default(),
                                h.heading,
                                h.text
                            )
                            .chars()
                            .take(provider.max_input_chars.min(1200))
                            .collect::<String>()
                        })
                        .collect::<Vec<_>>();
                    chars += prompt.chars().count()
                        + documents.iter().map(|s| s.chars().count()).sum::<usize>();
                    if chars > 400_000 {
                        return Err(STOP.to_string());
                    }
                    validate(&engine.pool)?;
                    engine.check()?;
                    requests += 1;
                    let ranking = providers::rerank(
                        &state.client,
                        provider,
                        key.as_deref(),
                        &prompt,
                        &documents,
                        cancel,
                    )
                    .await?;
                    validate(&engine.pool)?;
                    for (i, value) in ranking {
                        scores[n * count + i] = value;
                    }
                }
                Ok(scores)
            };
            let result = tokio::time::timeout(
                engine.deadline.saturating_duration_since(Instant::now()),
                task,
            )
            .await;
            engine.check()?;
            validate(&engine.pool)?;
            match result {
                Ok(Ok(scores)) => {
                    for (h, score) in engine.pool.iter_mut().zip(scores) {
                        h.score = score;
                        h.rerank_score = Some(score);
                    }
                    engine.order();
                    scored = true;
                    context = engine
                        .pool
                        .iter()
                        .take(3)
                        .map(|h| h.text.chars().take(160).collect::<String>())
                        .collect::<Vec<_>>()
                        .join("\n");
                }
                _ => {
                    use_model = false;
                    scored = false;
                    warning = Some(
                        if strict {
                            "多轮重排未完成，严格模式未采用任何未核实片段。"
                        } else {
                            "多轮重排未完成，已使用本地多跳，关联命中仅作线索。"
                        }
                        .into(),
                    );
                    if strict {
                        break;
                    }
                    for h in &mut engine.pool {
                        h.score = engine.initial[&h.id];
                        h.rerank_score = None;
                    }
                    engine.order();
                }
            }
        }
        if engine.hop == super::HOPS {
            break;
        }
        report("keyword", "正在沿编号和关键名称查找关联原文");
        if !engine.expand(&db::inspect(&ws.db)?, ws)? {
            break;
        }
    }
    engine.check()?;
    validate(&engine.pool)?;
    let candidate_count = engine.pool.len();
    let floor = strict.then_some(provider.min_score);
    let mut results = engine.finish(scored, floor);
    rules.trim(&mut results);
    let evidence_count = results.iter().filter(|h| h.evidence).count();
    let retrieval_mode = if scored { "deep" } else { "bridges" };
    let rerank_status = if scored {
        "applied"
    } else if strict {
        "strict-unavailable"
    } else if requests > 0 {
        "fallback"
    } else {
        "not-requested"
    };
    Ok(SearchResponse {
        results,
        warning,
        semantic: false,
        evidence_count,
        strict_reader_floor: floor,
        expand_parents: false,
        expand_slices: false,
        candidate_count,
        retrieval_mode: retrieval_mode.into(),
        rerank_status: rerank_status.into(),
        graph_revision: None,
    })
}

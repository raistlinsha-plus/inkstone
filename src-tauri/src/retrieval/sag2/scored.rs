use super::{backed_by_index, Bounds, Catalog, Engine, Knowledge, Result, STALE, STOP};
use crate::{
    db,
    models::{SearchResponse, SearchResult, Settings, Workspace},
    providers,
    space_rules::Rules,
    AppState,
};
use std::{
    collections::{HashMap, HashSet},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

type Guard<'a> = dyn Fn(&Settings, &[SearchResult]) -> Result<()> + Sync + 'a;

// The planned subqueries share one wall-clock deadline and one debit
// ledger. No lock is held across an await, including failed provider calls.
pub(crate) struct Budget {
    pub(super) deadline: Instant,
    used: std::sync::Mutex<(usize, usize)>,
    branches: usize,
    sent: std::sync::Mutex<HashMap<String, HashMap<i64, super::window::Window>>>,
}
impl Budget {
    pub(crate) fn new(branches: usize) -> Self {
        Self {
            deadline: Instant::now() + Duration::from_secs(45),
            used: Default::default(),
            branches: branches.clamp(1, 3),
            sent: Default::default(),
        }
    }
    // The Work reader receives exactly the body that earned this score.
    // Keep the complete indexed hit separately for source verification.
    pub(crate) fn excerpt<'a>(&self, query: &str, h: &'a SearchResult) -> Result<(&'a str, usize)> {
        let sent = self.sent.lock().map_err(|_| STALE)?;
        let window = sent
            .get(&crate::retrieval::knowledge_query(query))
            .and_then(|batch| batch.get(&h.id))
            .ok_or(STALE)?;
        let body = window.excerpt(h).ok_or(STALE)?;
        let line = h.start_line + h.text[..window.body.start].matches('\n').count();
        Ok((body, line))
    }
    pub(super) fn debit(&self, chars: usize) -> Result<()> {
        let mut used = self.used.lock().map_err(|_| STOP)?;
        if Instant::now() >= self.deadline || used.0 >= 18 || chars > 400_000 - used.1 {
            return Err(STOP.into());
        }
        used.0 += 1;
        used.1 += chars;
        Ok(())
    }
}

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
    shared: Option<&Budget>,
    allow_knowledge: bool,
) -> Result<SearchResponse> {
    let owned;
    let budget = match shared {
        Some(b) => b,
        None => {
            owned = Budget::new(1);
            &owned
        }
    };
    let count = cfg.rerank.candidate_count.clamp(1, 16);
    let provider = &cfg.rerank;
    let mut use_model = remote && provider.enabled;
    let strict = use_model && provider.strict;
    let generation = state.workspace_generation.load(Ordering::SeqCst);
    let width = if use_model {
        rules
            .recall
            .min(provider.candidate_count)
            .min(count * (3 / budget.branches))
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
    engine.deadline = engine.deadline.min(budget.deadline);
    let validate = |hits: &[SearchResult], stamp: &Knowledge| -> Result<()> {
        if cancel.load(Ordering::SeqCst) {
            return Err("操作已取消".into());
        }
        stamp.verify(&state.data_dir, ws)?;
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
            if !backed_by_index(&c, h) {
                return Err(STALE.into());
            }
        }
        Ok(())
    };
    validate(&[], &Knowledge::default())?;
    report("keyword", "正在初检授权范围内的原文");
    engine.seed(&db::inspect(&ws.db)?, ws)?;
    let stamp = if allow_knowledge {
        engine.route(&state.data_dir, ws, rules)?
    } else {
        Knowledge::default()
    };
    let mut requests = 0;
    let mut context = String::new();
    let mut scored = false;

    while !engine.pool.is_empty() {
        engine.check()?;
        validate(&engine.pool, &stamp)?;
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
                let mut windows = std::collections::HashMap::new();
                for (n, batch) in engine.pool.chunks(count).enumerate() {
                    let documents = batch
                        .iter()
                        .map(|h| {
                            let window = engine.window(h, provider.max_input_chars);
                            let body = window.excerpt(h).ok_or(STALE)?;
                            let remaining = provider
                                .max_input_chars
                                .min(1200)
                                .saturating_sub(body.chars().count());
                            let header = format!(
                                "{}\n{}\n",
                                h.title.as_deref().unwrap_or_default(),
                                h.heading
                            );
                            let prefix = if remaining > 1 {
                                header.chars().take(remaining - 1).collect::<String>() + "\n"
                            } else {
                                String::new()
                            };
                            windows.insert(h.id, window);
                            Ok(prefix + body)
                        })
                        .collect::<Result<Vec<_>>>()?;
                    validate(&engine.pool, &stamp)?;
                    engine.check()?;
                    budget.debit(
                        prompt.chars().count()
                            + documents.iter().map(|s| s.chars().count()).sum::<usize>(),
                    )?;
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
                    validate(&engine.pool, &stamp)?;
                    for (i, value) in ranking {
                        scores[n * count + i] = value;
                    }
                }
                Ok::<_, String>((scores, windows))
            };
            let result = tokio::time::timeout(
                engine.deadline.saturating_duration_since(Instant::now()),
                task,
            )
            .await;
            engine.check()?;
            validate(&engine.pool, &stamp)?;
            match result {
                Ok(Ok((scores, windows))) => {
                    engine.windows = windows;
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
                        .filter_map(|h| engine.windows.get(&h.id)?.excerpt(h))
                        .map(|s| s.chars().take(160).collect::<String>())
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
    validate(&engine.pool, &stamp)?;
    let candidate_count = engine.pool.len();
    let floor = strict.then_some(provider.min_score);
    let parents: HashMap<_, _> = engine
        .links
        .iter()
        .map(|(id, link)| (*id, link.parent))
        .collect();
    let mut windows = if shared.is_some() && scored {
        engine.windows.clone()
    } else {
        HashMap::new()
    };
    let mut results = engine.finish(scored, floor);
    rules.trim(&mut results);
    // Per-document limits can remove a middle hop. The remaining tail
    // must not stand in for a chain whose parent cannot be cited.
    let mut retained = HashSet::new();
    results.retain(|h| {
        parents
            .get(&h.id)
            .is_none_or(|parent| retained.contains(parent))
            && retained.insert(h.id)
    });
    if !windows.is_empty() {
        windows.retain(|id, _| retained.contains(id));
        budget
            .sent
            .lock()
            .map_err(|_| STALE)?
            .insert(query.to_string(), windows);
    }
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
        graph_revision: stamp.graph,
    })
}

//! Bounded, query-time multi-hop search. The lexical graph is implicit in
//! FTS5. An optional contextual reranker judges the pool anew before each
//! expansion. Local-only consumers get a distinct, unscored route.
mod index;
mod knowledge;
pub(crate) use knowledge::{backed_by_index, Knowledge};
mod scored;
mod terms;
mod window;

use crate::{
    chunk_manager, db,
    models::{SearchResult, Workspace},
};
use index::{Bounds, Catalog};
use rusqlite::Connection;
pub(crate) use scored::{search, Budget};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use terms::Term;

type Result<T> = std::result::Result<T, String>;
const SEEDS: usize = 6;
const LANES: usize = 2 * SEEDS;
const RESULT_LIMIT: usize = 10;
const NEW_PER_HOP: usize = 48;
const HOPS: usize = 2;
const STOP: &str = "查证已达到时限，请缩小检索范围。";
const STALE: &str = "资料、授权或检索服务已变化，请重新查证。";

struct Link {
    parent: i64,
    term: Term,
    hop: usize,
}

struct Engine<'a> {
    question: &'a str,
    bounds: Bounds,
    query: Vec<Term>,
    words: String,
    cancel: &'a AtomicBool,
    deadline: Instant,
    width: usize,
    hop: usize,
    seen: HashSet<i64>,
    expanded: HashSet<i64>,
    activated: HashSet<String>,
    links: HashMap<i64, Link>,
    windows: HashMap<i64, window::Window>,
    pool: Vec<SearchResult>,
    // Local signal retained independently of the model for honest fallback.
    initial: HashMap<i64, f64>,
    frequency: HashMap<String, usize>,
}

impl<'a> Engine<'a> {
    fn new(question: &'a str, bounds: Bounds, cancel: &'a AtomicBool, width: usize) -> Self {
        let query = terms::question(question);
        let words = query
            .iter()
            .map(|t| t.fts.as_str())
            .collect::<Vec<_>>()
            .join(" OR ");
        Self {
            question,
            bounds,
            query,
            words,
            cancel,
            deadline: Instant::now() + Duration::from_secs(45),
            width: width.clamp(1, NEW_PER_HOP),
            hop: 0,
            seen: HashSet::new(),
            expanded: HashSet::new(),
            activated: HashSet::new(),
            links: HashMap::new(),
            windows: HashMap::new(),
            pool: vec![],
            initial: HashMap::new(),
            frequency: HashMap::new(),
        }
    }

    fn check(&self) -> Result<()> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err("操作已取消".into());
        }
        if Instant::now() >= self.deadline {
            return Err(STOP.into());
        }
        Ok(())
    }

    fn seed(&mut self, c: &Connection, ws: &Workspace) -> Result<()> {
        self.check()?;
        if self.words.is_empty() {
            return Ok(());
        }
        let ranked = self
            .bounds
            .lane(c, &self.words, &self.seen, self.width * 2)?;
        let mut hits = db::merge_candidates(c, ws, &ranked, &[])?;
        hits.retain_mut(|h| self.bounds.apply(h) && chunk_manager::active_hit(c, h));
        hits.truncate(self.width);
        super::mark_lexical_evidence(self.question, &mut hits);
        for (rank, h) in hits.iter_mut().enumerate() {
            let text = format!(
                "{} {} {}",
                h.title.as_deref().unwrap_or(""),
                h.heading,
                h.text
            );
            let mut matched = 0;
            for term in &self.query {
                if terms::contains(&text, term) {
                    matched += 1;
                }
            }
            let coverage = matched as f64 / self.query.len() as f64;
            h.score = 0.30
                + 0.3 * coverage
                + 0.2 / (rank + 1) as f64
                + if h.evidence { 0.15 } else { 0. };
            self.seen.insert(h.id);
            self.initial.insert(h.id, h.score);
        }
        self.pool = hits;
        self.order();
        self.check()
    }

    fn order(&mut self) {
        self.pool
            .sort_by(|a, b| b.score.total_cmp(&a.score).then(a.id.cmp(&b.id)));
    }

    fn terms(&mut self, c: &Connection) -> Result<Vec<(i64, Term)>> {
        let n = self.bounds.documents(c)? as f64;
        let idf = |df: usize| ((n + 1.) / (df as f64 + 0.5)).ln().max(0.);
        let mut q = BTreeMap::new();
        for t in &self.query {
            self.check()?;
            q.insert(t.key.clone(), idf(self.bounds.df(c, t)?));
        }
        let mut best = HashMap::<String, (f64, i64, Term)>::new();
        let peak = self
            .pool
            .iter()
            .find(|h| !self.expanded.contains(&h.id))
            .map_or(0., |h| h.score);
        let mut count = 0;
        for h in &self.pool {
            if count == SEEDS.min(self.width) {
                break;
            }
            if !self.expanded.insert(h.id) {
                continue;
            }
            count += 1;
            let weight = 0.5 + if peak > 0. { 0.5 * h.score / peak } else { 0. };
            let excerpt = h.text.chars().take(2800).collect::<String>();
            for candidate in terms::extract(&excerpt, &q, &self.activated) {
                self.check()?;
                let t = candidate.term;
                let df = match self.frequency.get(&t.key) {
                    Some(df) => *df,
                    None => {
                        let df = self.bounds.df(c, &t)?;
                        self.frequency.insert(t.key.clone(), df);
                        df
                    }
                };
                // Body DF of one cannot bridge two separate bodies. An
                // identifier may legitimately land in a title or heading.
                if df == 0 || (!t.code && df == 1) {
                    continue;
                }
                let priority =
                    weight * (1. + (candidate.tf as f64).ln()) * idf(df) * (1. + candidate.overlap);
                if best.get(&t.key).is_none_or(|(old, _, _)| priority > *old) {
                    best.insert(t.key.clone(), (priority, h.id, t));
                }
            }
        }
        let mut chosen = best.into_values().collect::<Vec<_>>();
        chosen.sort_by(|a, b| {
            b.2.code
                .cmp(&a.2.code)
                .then(b.0.total_cmp(&a.0))
                .then(a.2.key.cmp(&b.2.key))
        });
        let lanes = LANES.min(self.width);
        if chosen.len() > lanes {
            // Give each contributing source one bridge before letting a single
            // identifier-heavy chunk consume the whole expansion budget.
            let mut parents = HashSet::new();
            let (mut lead, tail): (Vec<_>, Vec<_>) = chosen
                .into_iter()
                .partition(|(_, id, _)| parents.insert(*id));
            lead.extend(tail);
            chosen = lead;
        }
        chosen.truncate(lanes);
        for (_, _, t) in &chosen {
            self.activated.insert(t.key.clone());
        }
        Ok(chosen.into_iter().map(|(_, id, t)| (id, t)).collect())
    }

    fn expand(&mut self, c: &Connection, ws: &Workspace) -> Result<bool> {
        if self.hop >= HOPS || self.pool.is_empty() {
            return Ok(false);
        }
        self.check()?;
        let next = self.terms(c)?;
        if next.is_empty() {
            return Ok(false);
        }
        let all = next
            .iter()
            .map(|(_, t)| t.fts.as_str())
            .collect::<Vec<_>>()
            .join(" OR ");
        let mut lanes = vec![];
        for (_, term) in &next {
            self.check()?;
            // Require the bridge term, use all terms for within-lane ranking.
            let expr = format!("{} AND ({} OR {})", term.fts, all, self.words);
            lanes.push(self.bounds.lane(c, &expr, &self.seen, self.width)?);
        }
        let mut round = vec![];
        let mut source = HashMap::new();
        'rank: for rank in 0..self.width {
            for (lane, rows) in lanes.iter().enumerate() {
                let Some(row) = rows.get(rank) else { continue };
                if self.seen.insert(row.id) {
                    source.insert(row.id, lane);
                    round.push(row.clone());
                    if round.len() >= self.width {
                        break 'rank;
                    }
                }
            }
        }
        if round.is_empty() {
            return Ok(false);
        }
        let hits = db::merge_candidates(c, ws, &round, &[])?;
        let mut accepted = 0;
        for mut hit in hits {
            self.check()?;
            if !self.bounds.apply(&mut hit) || !chunk_manager::active_hit(c, &hit) {
                continue;
            }
            let (parent, term) = &next[source[&hit.id]];
            let text = format!(
                "{} {} {}",
                hit.title.as_deref().unwrap_or(""),
                hit.heading,
                hit.text
            );
            if !terms::contains(&text, term) {
                continue;
            }
            hit.evidence = false;
            hit.score = self.initial[parent] * if term.code { 0.96 } else { 0.62 };
            self.initial.insert(hit.id, hit.score);
            self.links.insert(
                hit.id,
                Link {
                    parent: *parent,
                    term: term.clone(),
                    hop: self.hop + 1,
                },
            );
            self.pool.push(hit);
            accepted += 1;
        }
        if accepted > 0 {
            self.hop += 1;
            self.order();
        }
        Ok(accepted > 0)
    }

    // Only a live, scored chain rooted at an approved original can be
    // promoted. A plain lexical link remains an explicit candidate.
    fn finish(mut self, scored: bool, floor: Option<f64>) -> Vec<SearchResult> {
        for h in &mut self.pool {
            if !scored {
                h.rerank_score = None;
                h.score = self.initial[&h.id];
            }
            if let Some(link) = self.links.get(&h.id) {
                h.match_kind = format!("bridge:{}:{}", link.hop, link.term.display);
                h.evidence = false;
            } else if floor.is_some_and(|min| h.rerank_score.is_none_or(|s| s < min)) {
                h.evidence = false;
            }
        }
        if scored {
            let valid_edges: HashSet<i64> = self
                .pool
                .iter()
                .filter_map(|h| {
                    let link = self.links.get(&h.id)?;
                    let parent = self.pool.iter().find(|p| p.id == link.parent)?;
                    (self.sent(parent, &link.term) && self.sent(h, &link.term)).then_some(h.id)
                })
                .collect();
            let valid_roots: HashSet<i64> = self
                .pool
                .iter()
                .filter(|h| {
                    !self.links.contains_key(&h.id)
                        && self.query.iter().any(|t| self.sent(h, t))
                        && self
                            .query
                            .iter()
                            .filter(|t| t.code)
                            .all(|t| self.sent(h, t))
                })
                .map(|h| h.id)
                .collect();
            // A multi-part question often asks for an explanation that is
            // absent from the first passage. Accept an anchor for the chain
            // only if a separately scored child confirms the *same* ID in
            // both bodies. No title-only match or model score suffices.
            let threshold = floor.unwrap_or(0.5).max(0.7);
            let anchors = self
                .pool
                .iter()
                .filter_map(|h| {
                    let link = self.links.get(&h.id)?;
                    (link.hop == 1
                        && link.term.code
                        && h.rerank_score.is_some_and(|v| v >= threshold)
                        && valid_edges.contains(&h.id))
                    .then_some(link.parent)
                })
                .collect::<HashSet<_>>();
            for h in &mut self.pool {
                if !h.evidence
                    && anchors.contains(&h.id)
                    && h.rerank_score.is_some_and(|v| v >= threshold)
                    && valid_roots.contains(&h.id)
                {
                    h.evidence = true;
                    if !h.match_kind.starts_with("wiki") && h.match_kind != "graph" {
                        h.match_kind = "reranked".into();
                    }
                }
            }
            let mut supported = self
                .pool
                .iter()
                .filter(|h| h.evidence && h.rerank_score.is_some_and(|s| s >= floor.unwrap_or(0.5)))
                .map(|h| h.id)
                .collect::<HashSet<_>>();
            for depth in 1..=HOPS {
                for hit in &mut self.pool {
                    if let Some(link) = self.links.get(&hit.id) {
                        if link.hop == depth
                            && supported.contains(&link.parent)
                            && hit.rerank_score.is_some_and(|v| v >= floor.unwrap_or(0.5))
                            && valid_edges.contains(&hit.id)
                        {
                            hit.evidence = true;
                            supported.insert(hit.id);
                        }
                    }
                }
            }
        }
        self.order();
        // Return complete chains in top-rank order. Shared ancestors and
        // identical passages occupy one slot, not one slot per matching term.
        let mut out = vec![];
        let mut included = HashSet::new();
        let mut unique = HashSet::new();
        for h in &self.pool {
            let mut chain = vec![h];
            let mut node = h;
            while let Some(link) = self.links.get(&node.id) {
                let Some(parent) = self.pool.iter().find(|p| p.id == link.parent) else {
                    break;
                };
                chain.push(parent);
                node = parent;
            }
            if chain.iter().filter(|v| !included.contains(&v.id)).count() + out.len() > RESULT_LIMIT
            {
                continue;
            }
            for v in chain.into_iter().rev() {
                if included.insert(v.id)
                    && unique.insert(v.text.split_whitespace().collect::<Vec<_>>().join(" "))
                {
                    out.push(v.clone());
                }
            }
            if out.len() == RESULT_LIMIT {
                break;
            }
        }
        out
    }
}

pub(crate) fn local(
    c: &Connection,
    ws: &Workspace,
    catalog: Catalog,
    query: &str,
    cancel: &AtomicBool,
) -> Result<Vec<SearchResult>> {
    let mut engine = Engine::new(
        query,
        Bounds::new(None, Some(catalog))?,
        cancel,
        NEW_PER_HOP,
    );
    engine.seed(c, ws)?;
    while engine.expand(c, ws)? {}
    engine.check()?;
    Ok(engine.finish(false, None))
}

pub(crate) fn summary(found: &crate::models::SearchResponse) -> Option<String> {
    let mode = match found.retrieval_mode.as_str() {
        "deep" => "深度查证 · 模型联合评分",
        "bridges" => "本地多跳",
        _ => return None,
    };
    let hops = found
        .results
        .iter()
        .filter_map(|h| h.match_kind.strip_prefix("bridge:"))
        .filter_map(|suffix| suffix.split(':').next())
        .max()
        .unwrap_or("0");
    Some(format!("{mode} · 关联结果最远 {hops} 跳"))
}

#[cfg(test)]
mod tests;

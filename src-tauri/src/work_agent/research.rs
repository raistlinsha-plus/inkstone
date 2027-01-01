//! A run may read only user-attached snapshots or the current, explicitly
//! enabled managed index. Tool arguments contain search terms, never paths.
use super::evidence::clip;
use crate::retrieval::sag2::{backed_by_index, Budget, Knowledge};
use crate::{
    db, files, library,
    models::{SearchResult, Workspace},
    retrieval, AppState,
};
use serde::{Deserialize, Serialize};
use std::path::Path;
type Res<T> = Result<T, String>;
const CHANGED: &str = "资料已变更或不在本次范围内，请核对后重新选择。";
const SPACE: &str = "本次授权的空间已切换、归档或不可用，未继续发送。";

#[derive(Default, Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Attachment {
    pub label: String,
    pub text: String,
    pub root: String,
    pub path: String,
    pub version: String,
    pub line: usize,
    pub document_id: String,
    pub book_id: String,
    pub chapter: usize,
    pub paragraph: usize,
    pub page: usize,
}
#[derive(Default, Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Research {
    pub space: String,
    pub review: bool,
    pub deep: bool,
    pub services: Option<Services>,
    pub attachments: Vec<Attachment>,
}
#[derive(Default, Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Services {
    pub embedding: String,
    pub embedding_model: String,
    pub rerank: String,
    pub rerank_model: String,
}
impl Services {
    fn check(&self, cfg: &crate::models::Settings) -> Res<()> {
        let (a, b) = (&cfg.embedding, &cfg.rerank);
        if (a.enabled && (a.base_url != self.embedding || a.model != self.embedding_model))
            || (b.enabled && (b.endpoint != self.rerank || b.model != self.rerank_model))
            || (!a.enabled && !self.embedding.is_empty())
            || (!b.enabled && !self.rerank.is_empty())
        {
            return Err("检索服务已变化，请重新核对工作范围。".into());
        }
        Ok(())
    }
}
#[derive(Default, Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Quote {
    pub line: usize,
    pub text: String,
}
#[derive(Default, Clone, Serialize, Deserialize, Debug)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Evidence {
    pub id: usize,
    pub label: String,
    pub quotes: Vec<Quote>,
    pub root: String,
    pub path: String,
    pub version: String,
    pub document_id: String,
    pub book_id: String,
    pub chapter: usize,
    pub paragraph: usize,
    pub page: usize,
    pub url: String,
    pub indexed: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub knowledge: Option<Knowledge>,
}
impl From<&Attachment> for Evidence {
    fn from(a: &Attachment) -> Self {
        Self {
            label: a.label.clone(),
            root: a.root.clone(),
            path: a.path.clone(),
            version: a.version.clone(),
            document_id: a.document_id.clone(),
            book_id: a.book_id.clone(),
            chapter: a.chapter,
            paragraph: a.paragraph,
            page: a.page,
            ..Default::default()
        }
    }
}
fn managed(data: &Path, root: &str) -> Res<()> {
    let project = library::project_at_root(data, Path::new(root)).ok_or(SPACE)?;
    if crate::organization::is_archived(data, &project)? {
        return Err(SPACE.into());
    }
    Ok(())
}
fn source(data: &Path, root: &str, path: &str, version: &str, id: &str) -> Res<()> {
    if root.is_empty() && path.is_empty() {
        return Ok(());
    }
    let root = Path::new(root);
    let (doc, _) = library::title_for(data, root, path).ok_or(CHANGED)?;
    if !id.is_empty() && id != doc {
        return Err(CHANGED.into());
    }
    let file = files::resolve(root, path, false).map_err(|_| CHANGED)?;
    if file != root.join(path)
        || !file.is_file()
        || files::hash(files::read_text(&file).map_err(|_| CHANGED)?) != version
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

impl Research {
    pub(crate) fn enabled(&self) -> bool {
        self.review || !self.space.is_empty() || !self.attachments.is_empty()
    }
    pub(crate) fn validate(&self) -> Res<()> {
        if (self.deep || self.services.is_some()) && self.space.is_empty() {
            return Err(SPACE.into());
        }
        if self.space.len() > 4096
            || self.attachments.len() > 12
            || self.attachments.iter().map(|a| a.text.len()).sum::<usize>() > 1024 * 1024
            || self.attachments.iter().any(|a| {
                a.label.trim().is_empty()
                    || a.label.len() > 1024
                    || a.text.trim().is_empty()
                    || a.text.contains('\0')
                    || a.root.len() > 4096
                    || a.path.len() > 4096
                    || a.line > files::MAX_FILE as usize
                    || a.version.len() > 128
                    || a.document_id.len() > 128
                    || a.book_id.len() > 128
                    || a.chapter > 100000
                    || a.paragraph > 10000000
                    || a.page > 1000000
                    || a.root.is_empty() != a.path.is_empty()
                    || (!a.root.is_empty() && (a.version.len() != 64 || !a.book_id.is_empty()))
            })
        {
            return Err("请减少材料至 12 份及 1 MiB 内，并重新选择对应的原文。".into());
        }
        Ok(())
    }
    pub(crate) fn scope(&self, state: &AppState) -> Res<()> {
        if let Some(allowed) = &self.services {
            allowed.check(&crate::settings(state)?)?
        }
        let root = self
            .attachments
            .iter()
            .find(|a| !a.root.is_empty())
            .map(|a| a.root.as_str())
            .unwrap_or(&self.space);
        if root.is_empty() {
            return Ok(());
        }
        if (!self.space.is_empty() && self.space != root)
            || self
                .attachments
                .iter()
                .any(|a| !a.root.is_empty() && a.root != root)
            || state
                .workspace
                .lock()
                .map_err(|_| SPACE)?
                .as_ref()
                .is_none_or(|ws| ws.root != Path::new(root))
        {
            return Err(SPACE.into());
        }
        managed(&state.data_dir, root)
    }
    pub(crate) fn verify(&self, data: &Path, evidence: &[Evidence]) -> Res<()> {
        if !self.space.is_empty() {
            managed(data, &self.space)?;
        }
        for a in &self.attachments {
            if !a.root.is_empty() {
                managed(data, &a.root)?;
            }
            source(data, &a.root, &a.path, &a.version, &a.document_id)?;
        }
        let mut checked = vec![];
        for e in evidence.iter().filter(|e| e.indexed.is_some()) {
            if self.space.is_empty() || e.root != self.space {
                return Err(SPACE.into());
            }
            source(data, &e.root, &e.path, &e.version, &e.document_id)?;
            if let Some(stamp) = &e.knowledge {
                if !checked.contains(&stamp) {
                    stamp.verify(
                        data,
                        &Workspace {
                            root: e.root.clone().into(),
                            db: crate::workspace_index_path(data, Path::new(&e.root)),
                        },
                    )?;
                    checked.push(stamp);
                }
            }
            // A removed slice may leave the file byte-for-byte unchanged.
            let db = db::inspect(&crate::workspace_index_path(data, Path::new(&e.root)))
                .map_err(|_| CHANGED)?;
            for q in &e.quotes {
                let live=db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM chunks WHERE path=? AND hash=? AND (?<0 OR id=?) AND start_line<=? AND end_line>=? AND instr(text,?)>0)",
                    rusqlite::params![e.path,e.version,e.indexed,e.indexed,q.line,q.line,q.text],
                    |row| row.get::<_,bool>(0)).unwrap_or(false);
                if !live {
                    return Err(CHANGED.into());
                }
            }
        }
        Ok(())
    }
}

pub(super) fn check_hits(state: &AppState, hits: &[SearchResult]) -> Res<()> {
    if hits.is_empty() {
        return Ok(());
    }
    let ws = crate::workspace(state)?;
    let c = db::inspect(&ws.db)?;
    if !hits
        .iter()
        .all(|h| available(&state.data_dir, &ws, &c, h).is_some_and(|id| Some(id) == h.document_id))
        || !retrieval::source_versions_current(&ws, hits)
    {
        return Err(CHANGED.into());
    }
    Ok(())
}

fn available(
    data: &Path,
    ws: &Workspace,
    c: &rusqlite::Connection,
    h: &SearchResult,
) -> Option<String> {
    let (id, _) = library::title_for(data, &ws.root, &h.path)?;
    let path = files::resolve(&ws.root, &h.path, false).ok()?;
    if path != ws.root.join(&h.path)
        || !path.is_file()
        || h.start_line == 0
        || !backed_by_index(c, h)
    {
        return None;
    }
    Some(id)
}

fn lookup(ws: Workspace, data: &Path, query: &str) -> Res<Vec<SearchResult>> {
    let index = db::inspect(&ws.db)?;
    let query = retrieval::knowledge_query(query);
    let rank = db::lexical_scored(&index, &query, None)?;
    let mut hits = db::merge_candidates(&index, &ws, &rank, &[])?;
    let rules = crate::space_rules::resolve(data, &crate::assistant::workspace_id(data, &ws))?;
    if rules.wiki {
        if let Ok(originals) = crate::wiki::recall(data, &ws, &query, None) {
            retrieval::merge_wiki(&mut hits, originals);
        }
    }
    if rules.mode != "keyword" {
        let _ = crate::graph::recall::enrich(data, &ws, &query, &mut hits);
    }
    retrieval::mark_lexical_evidence(&query, &mut hits);
    retrieval::finish_ranking(&mut hits);
    rules.trim(&mut hits);
    hits.retain_mut(|h| {
        let Some(id) = available(data, &ws, &index, h) else {
            return false;
        };
        h.document_id = Some(id);
        true
    });
    retrieval::retain_current_sources(&ws, &mut hits);
    hits.truncate(4);
    Ok(hits)
}

// Up to three concurrent branches, ordered deterministically on merge.
// For a remote service, keep the authorized workspace pinned even across waits.
async fn branch(
    model: &Model<'_>,
    scope: &Research,
    query: &str,
    budget: &Budget,
    stamp: &Knowledge,
) -> Res<(Vec<SearchResult>, String)> {
    let state = model.state;
    let ws = crate::workspace(state)?;
    if ws.root != Path::new(&scope.space) {
        return Err(SPACE.into());
    }
    if scope.deep {
        let check = |settings: &crate::models::Settings, candidates: &[SearchResult]| {
            model.check()?;
            if let Some(services) = &scope.services {
                services.check(settings)?;
            }
            if let Some(used) = stamp.relevant(candidates) {
                used.verify(&state.data_dir, &ws)?;
            }
            check_hits(state, candidates)
        };
        let mode = if scope
            .services
            .as_ref()
            .is_some_and(|s| !s.rerank.is_empty())
        {
            "deep"
        } else {
            "bridges"
        };
        let result = crate::search_guarded_bounded(
            state,
            query,
            None,
            true,
            Some(mode),
            model.cancel,
            None,
            Some(ws.clone()),
            None,
            Some(&check),
            Some(budget),
        )
        .await?;
        model.check()?;
        let method = if result.retrieval_mode == "deep" {
            "深度查证 · 模型联合评分"
        } else if mode == "deep" {
            "重排未完成 · 本地多跳"
        } else {
            "本地多跳"
        };
        let mut hits = result.results;
        if result.strict_reader_floor.is_some() {
            hits.retain(|h| h.evidence);
        }
        let hops = hits
            .iter()
            .filter_map(|h| h.match_kind.strip_prefix("bridge:"))
            .filter_map(|s| s.split(':').next())
            .max()
            .unwrap_or("0");
        let note = format!("{method} · 扩展 {hops} 轮");
        return Ok((hits, note));
    }
    if let Some(services) = &scope.services {
        let generation = crate::chat_runs::generation(state);
        let check = |settings: &crate::models::Settings, candidates: &[SearchResult]| {
            model.check()?;
            services.check(settings)?;
            if generation != crate::chat_runs::generation(state)
                || crate::workspace(state)?.root != ws.root
            {
                return Err(SPACE.into());
            }
            if let Some(used) = stamp.relevant(candidates) {
                used.verify(&state.data_dir, &ws)?;
            }
            check_hits(state, candidates)
        };
        let res = crate::search_guarded(
            state,
            query,
            None,
            true,
            None,
            model.cancel,
            None,
            Some(ws.clone()),
            None,
            Some(&check),
        )
        .await?;
        model.check()?;
        let index = db::inspect(&ws.db)?;
        let mut hits = res.results;
        hits.retain(|h| {
            (res.strict_reader_floor.is_none() || h.evidence)
                && available(&state.data_dir, &ws, &index, h)
                    .is_some_and(|id| Some(id) == h.document_id)
        });
        hits.truncate(4);
        let mode = if res.semantic {
            "混合检索"
        } else {
            "关键词"
        };
        let rerank = match res.rerank_status.as_str() {
            "applied" => " · 已重排",
            "failed" | "strict-failure" => " · 重排失败",
            _ => "",
        };
        return Ok((hits, format!("{mode}{rerank}")));
    }
    let (data, q) = (state.data_dir.clone(), query.to_string());
    let hits = tokio::task::spawn_blocking(move || lookup(ws, &data, &q))
        .await
        .map_err(|_| "未完成本地检索")??;
    Ok((hits, "本地检索".into()))
}

#[derive(Default)]
struct Batch {
    hits: Vec<(usize, SearchResult)>,
    failed: Vec<usize>,
    stamps: Vec<Option<Knowledge>>,
}

async fn search(
    model: &Model<'_>,
    scope: &Research,
    queries: &[String],
    budget: &Budget,
    progress: &impl Fn(String),
) -> Res<Batch> {
    let state = model.state;
    let ws = crate::workspace(state)?;
    if ws.root != Path::new(&scope.space) {
        return Err(SPACE.into());
    }
    let rules = crate::space_rules::resolve(
        &state.data_dir,
        &crate::assistant::workspace_id(&state.data_dir, &ws),
    )?;
    let groups = futures_util::future::join_all(queries.iter().map(|q| async {
        model.check()?;
        let (stamp, _) = Knowledge::capture(
            &state.data_dir,
            &ws,
            &retrieval::knowledge_query(q),
            rules.wiki,
            rules.mode != "keyword",
        );
        let (hits, note) = branch(model, scope, q, budget, &stamp).await?;
        let stamp = stamp.relevant(&hits);
        if let Some(stamp) = &stamp {
            stamp.verify(&state.data_dir, &ws)?;
        }
        check_hits(state, &hits)?;
        Ok::<_, String>((hits, note, stamp))
    }))
    .await;
    model.check()?;
    let mut stamps = vec![];
    let groups = groups
        .into_iter()
        .map(|r| {
            stamps.push(r.as_ref().ok().and_then(|(_, _, stamp)| stamp.clone()));
            r.map(|(hits, note, _)| (hits, note))
        })
        .collect();
    let mut batch = merge(groups, progress);
    batch.stamps = stamps;
    Ok(batch)
}

fn merge(groups: Vec<Res<(Vec<SearchResult>, String)>>, progress: &impl Fn(String)) -> Batch {
    let mut hits = vec![];
    let mut failed = vec![];
    for (n, result) in groups.into_iter().enumerate() {
        match result {
            Ok((values, status)) => {
                progress(format!(
                    "线索 {} · {status} · {} 处命中",
                    n + 1,
                    values.len()
                ));
                for (rank, hit) in values.into_iter().enumerate() {
                    hits.push((rank, n + 1, hit));
                }
            }
            Err(_) => {
                failed.push(n + 1);
                progress(format!("线索 {} 检索失败，可单独重试该线索", n + 1))
            }
        }
    }
    hits.sort_by_key(|(rank, branch, _)| (*rank, *branch));
    Batch {
        hits: hits.into_iter().map(|(_, n, h)| (n, h)).collect(),
        failed,
        stamps: vec![],
    }
}

pub(super) fn entry(root: &str, h: &SearchResult) -> Evidence {
    Evidence {
        label: clip(h.title.as_deref().unwrap_or(&h.path), 160),
        root: root.into(),
        path: h.path.clone(),
        version: h.hash.clone(),
        document_id: h.document_id.clone().unwrap_or_default(),
        indexed: Some(h.id),
        ..Default::default()
    }
}

use super::{
    evidence::{function, Corpus},
    model::{Call, Model},
};
use serde_json::{json, Value};
use std::collections::HashSet;

pub(super) const INVESTIGATE:&str="本次已授权检索当前空间。先用 investigate 列出 1–3 个待查子问题并同时检索，参数为每个子问题的短关键词；核对命中内容是否真的支持结论，再换关键词补查遗漏。区分正式发布、预发布、README 与历史笔记，按时间区分旧判断、变化和建议。引用只用材料 id，绝不用片段号。未找到不等于不存在。冲突、过期、缺证需明确指出并停止有争议的写入。";
#[derive(Default)]
pub(super) struct Investigation {
    pub searched: bool,
    pub found: bool,
    asked: HashSet<String>,
    failed: HashSet<String>,
    attempts: usize,
    limited: bool,
    deep_budget: Option<Budget>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Branches {
    queries: Vec<String>,
}

impl Investigation {
    pub fn gap(&self) -> Option<String> {
        if !self.searched {
            Some("本次未执行空间检索，空间内容未核实。".into())
        } else if !self.failed.is_empty() {
            Some(format!(
                "有 {} 条空间检索线索未完成，相关结论仍需核实。",
                self.failed.len()
            ))
        } else if self.limited {
            Some("检索预算已用尽，部分线索尚未核实。".into())
        } else if !self.found {
            Some("本次检索未取得可引用的空间片段。".into())
        } else {
            None
        }
    }
    fn reserve(&mut self, queries: &mut Vec<String>) {
        queries.retain(|s| {
            let key = s.trim().to_lowercase();
            if self.asked.contains(&key) {
                return false;
            }
            if self.attempts >= 12 {
                self.limited = true;
                return false;
            }
            self.attempts += 1;
            self.asked.insert(key)
        });
    }
    fn finish_batch(&mut self, queries: &[String], failed: &[usize], items: Vec<Value>) -> String {
        let mut retry = Vec::new();
        for (n, q) in queries.iter().enumerate() {
            let key = q.trim().to_lowercase();
            if failed.contains(&(n + 1)) {
                self.asked.remove(&key);
                self.failed.insert(key);
                retry.push(q);
            } else {
                self.failed.remove(&key);
            }
        }
        self.found |= !items.is_empty();
        if retry.is_empty() && !self.limited {
            if items.is_empty() {
                return "未取得可用片段。请换关键词或标注缺证。".into();
            }
            return Value::Array(items).to_string();
        }
        let hint = if self.attempts < 12 {
            "以下关键词检索失败，可只重试失败的关键词，未完成的部分必须标注缺证。"
        } else {
            "已达检索上限。失败或超出预算的线索未核实，请标注缺证。"
        };
        json!({"excerpts":items,"failed_queries":retry,"remaining":12-self.attempts,"notice":hint})
            .to_string()
    }

    pub fn register(&self, tools: &mut Value) {
        tools.as_array_mut().expect("tool array").push(function("investigate",
            "将目标拆成 1 到 3 个独立的资料线索，同时检索用户授权空间内的原文片段。用关键词分别查找各方或不同时期的材料。可继续换词追查。",
            json!({"queries":{"type":"array","minItems":1,"maxItems":3,"items":{"type":"string","maxLength":120}}}), &["queries"]));
    }
    pub async fn observe(
        &mut self,
        call: &Call,
        scope: &Research,
        model: &Model<'_>,
        corpus: &mut Corpus,
        budget: usize,
        progress: &impl Fn(String),
    ) -> Res<Option<Value>> {
        if call.name != "investigate" {
            return Ok(None);
        }
        let content = match serde_json::from_str::<Branches>(&call.arguments) {
            Ok(input) => {
                self.retrieve(input.queries, scope, model, corpus, budget, progress)
                    .await?
            }
            Err(_) => "请提供 queries 数组，包含 1 到 3 条关键词。".into(),
        };
        Ok(Some(
            json!({"role":"tool","tool_call_id":call.id,"content":content}),
        ))
    }
    pub async fn retrieve(
        &mut self,
        mut queries: Vec<String>,
        scope: &Research,
        model: &Model<'_>,
        corpus: &mut Corpus,
        budget: usize,
        progress: &impl Fn(String),
    ) -> Res<String> {
        if queries.is_empty()
            || queries.len() > 3
            || queries
                .iter()
                .any(|q| q.trim().is_empty() || q.chars().count() > 120)
        {
            return Ok("请提供 1 到 3 条各不超过 120 字的检索词。".into());
        }
        // Preserve branch identity and term limits. Repeated investigations
        // draw from the same budget, including retries of failed branches.
        self.reserve(&mut queries);
        if queries.is_empty() {
            return Ok(if self.limited {
                "已达到 12 条检索线索上限，请注明未覆盖的部分。"
            } else {
                "已查过这些关键词，请补查遗漏或完成核对。"
            }
            .into());
        }
        model.check()?;
        self.searched = true;
        progress(format!("正在查证 {} 条线索 · 当前空间", queries.len()));
        let ledger = self
            .deep_budget
            .get_or_insert_with(|| Budget::new(queries.len()));
        let Batch {
            hits,
            failed,
            stamps,
        } = search(model, scope, &queries, ledger, progress).await?;
        model.check()?;
        let mut used = model.hits.lock().map_err(|_| "资料暂不可用。")?;
        let mut seen = std::collections::HashMap::new();
        let mut covered = HashSet::new();
        let mut items: Vec<Value> = vec![];
        let mut guards = model.knowledge.lock().map_err(|_| "资料暂不可用。")?;
        let mut left = budget;
        for (branch, hit) in hits {
            let (body, line) = if scope.deep && hit.rerank_score.is_some() {
                ledger.excerpt(&queries[branch - 1], &hit)?
            } else {
                (hit.text.as_str(), hit.start_line)
            };
            let key = (
                files::hash(body),
                hit.path.clone(),
                hit.hash.clone(),
                hit.start_line,
                hit.end_line,
                hit.id,
            );
            if let Some(&index) = seen.get(&key) {
                let v: &mut Value = &mut items[index];
                if let Some(members) = v["branches"].as_array_mut() {
                    if !members.contains(&json!(branch)) {
                        members.push(json!(branch));
                    }
                }
                covered.insert(branch);
                continue;
            }
            if left < 120 || items.len() >= if scope.deep { 10 } else { 6 } {
                continue;
            }
            let cap = (budget / if scope.deep { 10 } else { 6 })
                .max(120)
                .min(left);
            let mut origin = entry(&scope.space, &hit);
            let stamp = stamps[branch - 1].as_ref();
            origin.knowledge = stamp.cloned();
            if let Some(mut item) = corpus.indexed(origin, body.to_owned(), line, cap) {
                if let Some(stamp) = stamp {
                    if !guards.contains(stamp) {
                        guards.push(stamp.clone());
                    }
                }
                covered.insert(branch);
                seen.insert(key, items.len());
                item["branch"] = json!(branch);
                item["branches"] = json!([branch]);
                if let Some(via) = hit.match_kind.strip_prefix("bridge:") {
                    item["via"] = json!(via);
                    item["notice"] = json!("这是关联线索，只有原文直接支持的事实才能引用。");
                }
                if !used.iter().any(|h| {
                    h.id == hit.id
                        && h.path == hit.path
                        && h.start_line == hit.start_line
                        && h.end_line == hit.end_line
                        && h.text == hit.text
                }) {
                    used.push(hit)
                }
                left = left.saturating_sub(item.to_string().chars().count());
                items.push(item);
            }
        }
        if !items.is_empty() {
            progress(format!("查到 {} 处原文，正在核对上下文", items.len()));
        } else if failed.is_empty() {
            progress("本轮没有可引用的片段，可更换关键词".into());
        }
        let empty = (1..=queries.len())
            .filter(|i| !failed.contains(i) && !covered.contains(i))
            .collect::<Vec<_>>();
        let result = self.finish_batch(&queries, &failed, items);
        if !empty.is_empty() && queries.len() > 1 {
            let mut reply = match serde_json::from_str::<Value>(&result) {
                Ok(Value::Array(items)) => json!({"excerpts":items}),
                Ok(v) => v,
                Err(_) => json!({"excerpts":[]}),
            };
            reply["missing_branches"] = json!(empty);
            reply["coverage_note"] =
                json!("这些线索没有取得可用原文，仅对应部分缺证，请另换关键词核对。");
            return Ok(reply.to_string());
        }
        Ok(result)
    }
}

#[cfg(test)]
#[path = "bridge_tests.rs"]
mod bridge_tests;

#[test]
fn failed_queries_are_visible_and_retryable_but_requests_still_count() {
    let mut i = Investigation {
        searched: true,
        ..Default::default()
    };
    let mut initial = vec!["ready".into(), "missing".into()];
    i.reserve(&mut initial);
    let batch = merge(
        vec![Ok((vec![], "ok".into())), Err("internal detail".into())],
        &|_| {},
    );
    assert_eq!(batch.failed, vec![2]);
    let output = i.finish_batch(&initial, &batch.failed, vec![json!({"id":1})]);
    let parsed: Value = serde_json::from_str(&output).unwrap();
    assert_eq!(parsed["failed_queries"], json!(["missing"]));
    assert_eq!(parsed["excerpts"][0]["id"], 1);
    assert!(!output.contains("internal detail"));
    assert!(i.gap().unwrap().contains("未完成"));
    let mut retry = vec!["Ready".into(), "Missing".into()];
    i.reserve(&mut retry);
    assert_eq!(retry, vec!["Missing"]);
    i.finish_batch(&retry, &[], vec![json!({"id":2})]);
    assert!(i.gap().is_none());
    for _ in 0..15 {
        let mut q = vec!["timeout".into()];
        i.reserve(&mut q);
        if !q.is_empty() {
            i.finish_batch(&q, &[1], vec![]);
        }
    }
    assert_eq!(i.attempts, 12);
    assert!(i.limited);
    assert!(Investigation::default().gap().unwrap().contains("未执行"));
}

//! Managed-space audit and concordance. A cursor is tied to a completed
//! parent answer on the selected branch. Neither the caller nor the model
//! supplies file paths, source ranges or a list of documents to trust.
use super::{reading, response, scoped_web_requested};
use crate::{
    assistant,
    assistant_sources::Trace,
    candidate_reading::{self, knowledge},
    db, files,
    models::{ChatResponse, SearchResult, Workspace},
    providers, space_rules, AppState,
};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, path::Path, sync::atomic::Ordering};

const CURSOR_ERROR: &str = "上次盘点的范围或分支已变化，请重新选定空间并发送原问题。";
const CHANGED: &str = "资料或空间设置已变化，请核对后重新提问。";
const GUIDE: &str = "这是按空间清单逐批核对的其中一批。只写本批有原文依据的结果，逐项列出题目要求的事实和相邻引文。本批无匹配时仅说明本批没有。严禁把本批当作整个空间、计算整库总数或据此排除其他记录。若有修订，按对象、旧值、新值、生效依据并列对应引文，无法决定先后时保留分歧。";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    // A digest of identities, NOT a license to read old bodies. The content
    // hash on each cursor lets us detect changes before resuming.
    catalog: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    job: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    revision: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    matching_documents: Option<usize>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    review_hash: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    issue_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    ranges: Vec<(usize, String, usize)>,
    total: usize,
    read: usize,
    skipped: usize,
    failed: usize,
    remaining: usize,
    batch: usize,
    estimate: usize,
    characters: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    matches: Option<usize>,
    #[serde(default)]
    shown: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    literal_hash: Option<String>,
}
impl Receipt {
    pub(crate) fn valid(&self) -> bool {
        let hash = |s: &str| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit());
        hash(&self.catalog)
            && self.job.as_deref().is_none_or(valid_job)
            && self.review_hash.as_deref().is_none_or(hash)
            && self.issue_ids.len() <= 31
            && self
                .issue_ids
                .iter()
                .all(|id| !id.is_empty() && id.len() <= 128)
            && self.matching_documents.is_none_or(|n| {
                self.matches
                    .is_some_and(|count| n <= count && n <= self.read)
            })
            && self.total <= 100_000
            && self.batch <= 200
            && self
                .read
                .saturating_add(self.skipped)
                .saturating_add(self.failed)
                .saturating_add(self.remaining)
                == self.total
            && self.ranges.len() <= 12
            && self
                .ranges
                .iter()
                .all(|(n, h, end)| *n < self.total && hash(h) && *end <= files::MAX_FILE as usize)
            && match self.matches {
                Some(n) => {
                    self.shown <= n
                        && self.literal_hash.as_deref().is_some_and(hash)
                        && self.ranges.is_empty()
                }
                None => self.shown == 0 && self.literal_hash.is_none(),
            }
    }
    fn summary(&self) -> String {
        let prefix = if self.remaining + self.skipped + self.failed > 0 {
            "部分结果 · "
        } else {
            ""
        };
        format!(
            "{prefix}已读 {}/{} 篇 · 跳过 {} · 未能核对 {} · 待续读 {}",
            self.read, self.total, self.skipped, self.failed, self.remaining
        )
    }
}

fn valid_job(id: &str) -> bool {
    id.len() == 12 && id.bytes().all(|c| c.is_ascii_hexdigit())
}
fn cursor(q: &str) -> Option<&str> {
    let (label, id) = q.trim().rsplit_once(" #")?;
    (valid_job(id)
        && matches!(
            label.to_ascii_lowercase().as_str(),
            "继续盘点"
                | "continue space review"
                | "更多原句"
                | "more matches"
                | "汇总盘点"
                | "synthesize space review"
        ))
    .then_some(id)
}
pub(crate) fn resume(q: &str) -> bool {
    cursor(q).is_some()
        || matches!(
            q.trim()
                .trim_end_matches(['。', '.'])
                .to_ascii_lowercase()
                .as_str(),
            "继续盘点" | "继续核对空间" | "continue space review"
        )
}
fn synthesis(q: &str) -> bool {
    let label = q.trim().to_ascii_lowercase();
    cursor(q).is_some()
        && (label.starts_with("汇总盘点 #") || label.starts_with("synthesize space review #"))
}

fn more_matches(q: &str) -> bool {
    let label = q.trim().to_ascii_lowercase();
    label.starts_with("更多原句 #") || label.starts_with("more matches #")
}
// Deliberately parse an anchored user command before inferring names.
// A malformed command remains local; it never falls back to generation.
fn command(q: &str) -> Option<String> {
    let query = q
        .trim()
        .trim_start_matches('请')
        .trim_start()
        .to_ascii_lowercase();
    let text = ["精确查找", "逐字查找", "查原文", "exact search", "grep"]
        .iter()
        .find_map(|prefix| {
            query.strip_prefix(prefix).filter(|rest| {
                !prefix.is_ascii()
                    || rest.is_empty()
                    || rest.starts_with([':', '：'])
                    || rest.starts_with(char::is_whitespace)
            })
        })?
        .trim_start_matches(['：', ':', ' '])
        .trim()
        .trim_end_matches(['。', '？', '?'])
        .trim_end();
    for (open, close) in [
        ('“', '”'),
        ('「', '」'),
        ('"', '"'),
        ('\x60', '\x60'),
        ('《', '》'),
    ] {
        if let Some(rest) = text.strip_prefix(open) {
            return Some(
                rest.strip_suffix(close)
                    .unwrap_or_default()
                    .trim()
                    .to_owned(),
            );
        }
    }
    Some(text.to_owned())
}

fn property_query(q: &str) -> Option<&str> {
    let s = q.trim();
    let s = s.strip_prefix('请').unwrap_or(s).trim_start();
    let rest = s.strip_prefix("查属性").or_else(|| {
        let n = "/property".len();
        s.get(..n)
            .filter(|head| head.eq_ignore_ascii_case("/property"))
            .map(|_| &s[n..])
    })?;
    if !(rest.is_empty() || rest.starts_with([':', '：']) || rest.starts_with(char::is_whitespace))
    {
        return None;
    }
    Some(rest.trim_start().trim_start_matches([':', '：']).trim())
}

// A local-only lookup uses the exact same document scope as a concordance.
// A review is necessary, but no review alone is sufficient evidence.
fn property_answer(
    state: &AppState,
    ws: &Workspace,
    owner: &str,
    branch: Option<&assistant::Started>,
    query: &str,
) -> Result<ChatResponse, String> {
    let project = owner.strip_prefix("managed:").ok_or(CURSOR_ERROR)?;
    let (docs, digest) = catalog(state, ws, owner, branch)?;
    let data = &state.data_dir;
    let key = format!("inkstone.attributes.v1:{project}");
    let load = || {
        crate::library::conn(data)?
            .query_row("SELECT value FROM preferences WHERE key=?", [&key], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .map_err(|_| CHANGED.to_string())
    };
    let raw = load()?;
    let v: serde_json::Value =
        serde_json::from_str(raw.as_deref().unwrap_or("{}")).map_err(|_| CHANGED)?;
    let fields = v["fields"].as_array().into_iter().flatten();
    let query = query.to_lowercase();
    if query.is_empty() || query.chars().count() > 100 {
        return Ok(reading::blocked("请在查属性后输入属性名或值。", None));
    }
    let db = db::inspect(&ws.db)?;
    let mut hits = vec![];
    let mut valid = 0;
    let mut matches = 0;
    let mut list = String::new();
    let cancel = crate::chat_runs::cancel(state);
    for (path, (id, title)) in &docs {
        if cancel.load(Ordering::SeqCst) {
            return Err("已停止核对".into());
        }
        let row = &v["rows"][id];
        if row.is_null() || !crate::chunk_manager::allows_full_text(&db, path)? {
            continue;
        }
        let Ok(body) = files::resolve(&ws.root, path, false).and_then(|p| files::read_text(&p))
        else {
            continue;
        };
        let hash = files::hash(&body);
        if !db.query_row("SELECT EXISTS(SELECT 1 FROM documents d JOIN chunks c ON d.path=c.path AND c.hash=d.hash WHERE d.path=? AND d.hash=?)",[path,&hash],|r|r.get::<_,bool>(0)).map_err(|_|CHANGED)?{continue}
        let content = files::reading_text(&body);
        let content = crate::calendar::tasks::retrieval_text(&content);
        let mut counted = false;
        for field in fields.clone() {
            let (Some(key), Some(name)) = (field["id"].as_str(), field["name"].as_str()) else {
                continue;
            };
            let cell = &row["cells"][key];
            if cell["hash"] != hash
                || cell["locked"] != true
                || cell["rejected"] == true
                || !matches!(cell["origin"].as_str(), Some("ai" | "local"))
            {
                continue;
            }
            let Some(value) = cell["accepted"].as_str() else {
                continue;
            };
            if value.is_empty() {
                continue;
            }
            let Some(lines) = cell["hits"].as_array() else {
                continue;
            };
            let checked = lines
                .iter()
                .filter_map(|h| {
                    let n = h["line"].as_u64()? as usize;
                    let text = content.lines().nth(n.checked_sub(1)?)?;
                    let part = h["value"].as_str()?;
                    (!part.is_empty() && text.contains(part) && text.chars().count() <= 1800)
                        .then_some((n, text, part))
                })
                .collect::<Vec<_>>();
            if checked.is_empty()
                || checked.iter().map(|x| x.2).collect::<Vec<_>>().join("、") != value
            {
                continue;
            }
            counted = true;
            if !name.to_lowercase().contains(&query)
                && !value.to_lowercase().contains(&query)
                && !title.to_lowercase().contains(&query)
            {
                continue;
            }
            matches += 1;
            if hits.len() + checked.len() > 24 {
                continue;
            }
            let literal = candidate_reading::display_literal;
            list.push_str(&format!(
                "\n\n- {} · {}　{}",
                literal(title),
                literal(name),
                literal(value)
            ));
            for (n, text, _) in checked {
                hits.push(passage(path, id, title, &hash, n, text));
                list.push_str(&format!(" [{}]", hits.len()));
            }
        }
        if counted {
            valid += 1
        }
    }
    if raw != load()?
        || catalog(state, ws, owner, branch)?.1 != digest
        || !crate::sources_current(state, ws, &hits)
    {
        return Err(CHANGED.into());
    }
    let mut trace = Trace {
        route: "local".into(),
        ..Default::default()
    };
    trace.steps.push("本机核对已确认属性及来源版本".into());
    let answer=format!("{} 篇范围内，{} 篇含可核对的已确认属性。匹配 {} 项，最多展示 24 处引文。手填、来源变化或缺少原句的项目不计入。{}",docs.len(),valid,matches,list);
    let mut result = response(
        if hits.is_empty() {
            "no_evidence"
        } else {
            "stop"
        },
        answer,
        "",
        vec![],
        trace,
        vec![],
        None,
        "keyword",
        "not-requested",
    );
    attach_local_sources(&mut result, branch, owner, hits)?;
    result.scope = branch.and_then(|b| b.scope.clone());
    Ok(result)
}

pub(crate) fn local_command(q: &str) -> bool {
    property_query(q).is_some() || command(q).is_some() || more_matches(q)
}

pub(crate) async fn local_answer(
    state: &AppState,
    app: Option<&tauri::AppHandle>,
    request: &str,
    q: &str,
    branch: Option<&assistant::Started>,
    options: &assistant::memory::Options,
    ws: &Workspace,
) -> Result<ChatResponse, String> {
    let owner = assistant::workspace_id(&state.data_dir, ws);
    if let Some(query) = property_query(q) {
        if options.history.is_some()
            || options.selection.is_some()
            || !owner.starts_with("managed:")
        {
            return Ok(reading::blocked("请在单一知识空间中查询已确认属性。", None));
        }
        return property_answer(state, ws, &owner, branch, query);
    }
    let snap = space_rules::settings_snapshot(&state.data_dir, &owner)?;
    let config = crate::chat_runs::settings(state)?.chat;
    let approval = candidate_reading::ModelApproval::new(&config, &owner, None);
    let req = reading::Request {
        state,
        app,
        question: q,
        previous: None,
        request_id: request,
        branch,
        options,
        config: &config,
        approval: &approval,
        owner: &owner,
        policy: reading::mode(options, &snap.rules.reading_mode),
        strict: false,
    };
    let mut result = answer(req, ws, &snap.rules, snap.revision)
        .await?
        .unwrap_or_else(|| {
            reading::blocked(
                "本机查找需要可读取原文的知识空间和 1–100 字的短语，请核对范围或查找内容。",
                None,
            )
        });
    result.scope = branch.and_then(|b| b.scope.clone());
    Ok(result)
}

enum Task {
    Review,
    Synthesis,
    Locate(String),
}
fn task(q: &str) -> Option<Task> {
    if let Some(term) = command(q) {
        return ((1..=100).contains(&term.chars().count()) && !term.chars().any(char::is_control))
            .then_some(Task::Locate(term));
    }
    let lower = q.to_lowercase();
    if reading::explicitly_chat(q)
        || scoped_web_requested(q)
        || knowledge::excluded(q)
        || !knowledge::names(q).is_empty()
        || [
            "仅限",
            "只根据",
            "只看",
            "不要看",
            "不要读",
            "不读取",
            "不扫描",
            "不查",
            "不使用",
            "不包括",
            "排除",
            "除了",
            "除外",
            "不要用",
            "忽略",
            "exclude ",
            "except ",
            "only use ",
        ]
        .iter()
        .any(|s| lower.contains(s))
    {
        return None;
    }
    let any = |terms: &[&str]| terms.iter().any(|s| lower.contains(s));
    let needles = knowledge::literals(q);
    if let [needle] = needles.as_slice() {
        if any(&[
            "出现在哪",
            "在哪些文档",
            "在哪几篇",
            "哪几篇",
            "在哪儿出现",
            "哪里出现",
            "出现过几次",
            "出现几次",
            "出现了几次",
            "出现次数",
            "出现的位置",
            "精确查找",
            "逐字查找",
            "原句在哪",
            "哪些文档提到",
            "which documents",
            "how many times",
            "exact phrase",
            "grep ",
        ]) {
            return Some(Task::Locate(needle.clone()));
        }
    }
    let all = any(&[
        "整个空间",
        "这个空间",
        "此空间",
        "本空间",
        "空间里",
        "空间中",
        "整个知识库",
        "所有文档",
        "全体文档",
        "全部文档",
        "全部笔记",
        "所有笔记",
        "整库",
        "全库",
        "whole space",
        "all documents",
        "all notes",
        "entire space",
        "every document",
    ]);
    if all
        && (knowledge::overview(&lower)
            || any(&[
                "所有",
                "全部",
                "每一篇",
                "每篇",
                "逐篇",
                "全面盘点",
                "逐份",
                "盘点",
                "all documents",
                "all notes",
                "every document",
                "all changes",
            ]))
    {
        Some(Task::Review)
    } else {
        None
    }
}

type Catalog = Vec<(String, (String, String))>;
fn catalog(
    state: &AppState,
    ws: &Workspace,
    owner: &str,
    branch: Option<&assistant::Started>,
) -> Result<(Catalog, String), String> {
    let mut docs: Catalog = crate::managed_sources(&state.data_dir, ws)?
        .ok_or(CURSOR_ERROR)?
        .into_iter()
        .collect();
    if let Some(branch) = branch {
        if let Some(scope) = &branch.scope {
            docs.retain(|(path, _)| path == scope);
            if docs.len() != 1 {
                return Err(CHANGED.into());
            }
        }
        if let Some(s) = &branch.sources {
            if s.project_id
                .as_ref()
                .is_none_or(|id| owner != format!("managed:{id}"))
                || !s.attachments.is_empty()
                || s.topic.is_some()
                || s.image.is_some()
            {
                return Err(CURSOR_ERROR.into());
            }
            if !s.document_ids.is_empty() {
                docs.retain(|(_, (id, _))| s.document_ids.contains(id));
                if docs.len() != s.document_ids.len() {
                    return Err(CHANGED.into());
                }
            }
        }
    }
    docs.sort_by_key(|(path, (_, title))| (title.to_lowercase(), path.clone()));
    let digest = files::hash(serde_json::to_vec(&(owner, &docs)).map_err(|_| CURSOR_ERROR)?);
    Ok((docs, digest))
}

#[derive(Default)]
struct Previous {
    offsets: HashMap<usize, (String, usize)>,
    last: Receipt,
}
fn previous(
    req: &reading::Request<'_>,
    digest: &str,
    revision: i64,
) -> Result<(String, Previous), String> {
    // A job tag only disambiguates receipts. Eligibility always comes from the
    // selected parent chain and the current, independently resolved catalog.
    let branch = req.branch.ok_or(CURSOR_ERROR)?;
    let conn = assistant::open(&req.state.data_dir)?;
    let mut parent = conn.prepare(
            "SELECT p.id,p.question,CASE WHEN c.status='complete' AND json_extract(c.response,'$.finishReason')='stop'
                 THEN json_extract(c.response,'$.trace.inventory') END FROM turns t
         JOIN turns p ON p.id=t.parent_turn_id AND p.conversation_id=t.conversation_id
         LEFT JOIN candidates c ON c.id=p.selected_candidate_id AND c.turn_id=p.id
         WHERE t.id=?1 AND t.conversation_id=?2",
        ).map_err(|_| CURSOR_ERROR)?;
    let requested = cursor(req.question);
    let mut turn = branch.turn_id.clone();
    let mut pending = HashMap::new();
    let mut seen = std::collections::HashSet::new();
    let mut reviews = Vec::new();
    let mut searches = Vec::new();
    for depth in 0..200 {
        let row: Option<(String, String, Option<String>)> = parent
            .query_row([&turn, &branch.conversation_id], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .optional()
            .map_err(|_| CURSOR_ERROR)?;
        let Some((id, q, raw)) = row else { break };
        turn = id;
        let Some(raw) = raw else {
            if pending.contains_key("") {
                return Err(CURSOR_ERROR.into());
            }
            continue;
        };
        let receipt: Receipt = serde_json::from_str(&raw).map_err(|_| CURSOR_ERROR)?;
        let job = receipt.job.clone().unwrap_or_default();
        if requested.is_some_and(|r| r != job)
            || (job.is_empty() && depth > 0 && !pending.contains_key(""))
        {
            continue;
        }
        if !receipt.valid()
            || receipt.catalog != digest
            || receipt.revision.is_some_and(|rev| rev != revision)
        {
            if requested.is_some() || pending.contains_key(&job) {
                return Err(CURSOR_ERROR.into());
            }
            continue;
        }
        if seen.insert(job.clone()) {
            let more = receipt
                .matches
                .map_or(receipt.remaining > 0, |n| receipt.shown < n);
            if synthesis(req.question) {
                if more
                    || receipt.matches.is_some()
                    || receipt.batch < 2
                    || receipt.review_hash.is_none()
                {
                    return Err(CURSOR_ERROR.into());
                }
            } else if !more {
                continue;
            }
            pending.insert(
                job.clone(),
                Previous {
                    last: receipt.clone(),
                    ..Default::default()
                },
            );
        }
        let Some(group) = pending.get_mut(&job) else {
            continue;
        };
        for (n, h, end) in receipt.ranges {
            group.offsets.entry(n).or_insert((h, end));
        }
        if !resume(&q) {
            let prev = pending.remove(&job).ok_or(CURSOR_ERROR)?;
            if requested.is_some() || job.is_empty() {
                return Ok((q, prev));
            }
            if prev.last.matches.is_none() {
                reviews.push((q, prev))
            } else {
                searches.push((q, prev))
            }
        }
    }
    let mut options = if reviews.is_empty() {
        searches
    } else {
        reviews
    };
    if options.len() > 1 {
        return Err("有多项未完成的盘点，请从对应的进度卡继续。".into());
    }
    options.pop().ok_or_else(|| CURSOR_ERROR.into())
}

fn boundary(text: &str, max: usize) -> usize {
    let Some((at, _)) = text.char_indices().nth(max) else {
        return text.len();
    };
    let fragment = &text[..at];
    let cut = |c: char| {
        fragment
            .rfind(c)
            .filter(|n| *n >= at / 2)
            .map(|p| p + c.len_utf8())
    };
    cut('\n').or_else(|| cut('。')).unwrap_or(at)
}
fn passage(path: &str, id: &str, title: &str, hash: &str, line: usize, body: &str) -> SearchResult {
    let end = line + body.lines().count().saturating_sub(1);
    let mut hit = candidate_reading::explicit_passage(path, title, hash, line, end, body.into());
    hit.document_id = Some(id.into());
    hit.evidence = true;
    hit
}

struct Scan {
    receipt: Receipt,
    sources: Vec<SearchResult>,
    notes: Vec<String>,
    preview: bool,
}
fn scan(
    state: &AppState,
    ws: &Workspace,
    docs: &Catalog,
    digest: &str,
    task: &Task,
    previous: Option<&Previous>,
    budget: usize,
    rules: &space_rules::Rules,
) -> Result<Scan, String> {
    let conn = db::inspect(&ws.db)?;
    let mut statement=conn.prepare("SELECT d.hash FROM documents d WHERE d.path=?1 AND EXISTS (SELECT 1 FROM chunks c WHERE c.path=d.path AND c.hash=d.hash)").map_err(|_|CHANGED)?;
    let limit = rules.limit.min(rules.recall).min(12);
    let mut r = Receipt {
        catalog: digest.into(),
        total: docs.len(),
        ..Default::default()
    };
    let mut sources = vec![];
    let mut notes = vec![];
    let mut seen = 0usize;
    let mut matching_documents = 0;
    let mut index_state = String::new();
    let offset = previous.map_or(0, |p| p.last.shown);
    let mut left = budget;
    let mut outstanding = 0usize;
    let mut pending_chars = 0usize;
    let mut estimated_parts = 0;
    let mut doc_batches = 0;
    let mut changed = 0;
    let cancel = crate::chat_runs::cancel(state);
    for (n, (path, (id, title))) in docs.iter().enumerate() {
        if cancel.load(Ordering::SeqCst) {
            return Err("已停止盘点".into());
        }
        let indexed: Option<String> = statement
            .query_row([path], |row| row.get(0))
            .optional()
            .map_err(|_| CHANGED)?;
        if !files::supported(Path::new(path))
            || path.to_ascii_lowercase().ends_with(".json")
            || indexed.is_none()
            || !crate::chunk_manager::allows_full_text(&conn, path)?
        {
            r.skipped += 1;
            if notes.len() < 31 {
                r.issue_ids.push(id.clone());
                notes.push(format!(
                    "未纳入或存在排除范围 · {}",
                    title.chars().take(120).collect::<String>()
                ));
            }
            continue;
        }
        let Some((hash, original)) = indexed.and_then(|hash| {
            let src = files::read_text(&files::resolve(&ws.root, path, false).ok()?).ok()?;
            (files::hash(&src) == hash).then_some((hash, src))
        }) else {
            r.failed += 1;
            if notes.len() < 31 {
                r.issue_ids.push(id.clone());
                notes.push(format!(
                    "原文已改动或暂不可用 · {}",
                    title.chars().take(120).collect::<String>()
                ));
            }
            continue;
        };
        let body = files::reading_text(&original);
        index_state.push_str(&format!("{n}-{hash};"));
        match task {
            Task::Locate(term) => {
                r.read += 1;
                let start_count = seen;
                for (i, line) in body.lines().enumerate() {
                    let folded = line.to_ascii_lowercase();
                    for (pos, _) in folded.match_indices(term) {
                        if !knowledge::match_at(&folded, term, pos) {
                            continue;
                        }
                        seen += 1;
                        if seen <= offset || sources.len() >= limit {
                            continue;
                        }
                        let start = line[..pos]
                            .char_indices()
                            .rev()
                            .nth(68)
                            .map_or(0, |(i, _)| i);
                        let tail = pos + term.len();
                        let end = tail
                            + line[tail..]
                                .char_indices()
                                .nth(84)
                                .map_or(line.len() - tail, |(i, _)| i);
                        sources.push(passage(path, id, title, &hash, i + 1, &line[start..end]));
                    }
                }
                matching_documents += usize::from(seen > start_count);
            }
            Task::Synthesis => {
                // Re-open only documents completely covered by the selected receipt
                // chain. Neither old generated text nor user-supplied snippets are evidence.
                if !body.is_empty()
                    && !previous
                        .and_then(|p| p.offsets.get(&n))
                        .is_some_and(|(h, end)| h == &hash && *end == body.len())
                {
                    return Err(CHANGED.into());
                }
                let mut at = 0;
                let mut line = 1;
                while at < body.len() {
                    let end = at + boundary(&body[at..], 2400);
                    let part = &body[at..end];
                    let hit = passage(path, id, title, &hash, line, part);
                    let cost = providers::chat_source_text(std::slice::from_ref(&hit))
                        .chars()
                        .count()
                        + 8;
                    if cost > left || sources.len() >= 32 {
                        return Err("汇总超出单次模型预算或 32 段原文上限，本轮未发送。请使用本地批次总览或缩小范围。".into());
                    }
                    left -= cost;
                    r.characters += part.chars().count();
                    sources.push(hit);
                    line += part.bytes().filter(|b| *b == b'\n').count();
                    at = end;
                }
                r.read += 1;
            }
            Task::Review => {
                let old = previous.and_then(|p| p.offsets.get(&n));
                let mut at = match old {
                    Some((prev, end)) if prev == &hash && body.is_char_boundary(*end) => *end,
                    Some(_) => {
                        changed += 1;
                        0
                    }
                    None => 0,
                };
                if at >= body.len() {
                    r.read += 1;
                    continue;
                }
                let chars = body[at..].chars().count();
                pending_chars += chars;
                let parts = chars.div_ceil(2400);
                estimated_parts += parts;
                doc_batches = doc_batches.max(parts.div_ceil(rules.per_document));
                outstanding += 1;
                let mut line = 1 + body[..at].bytes().filter(|b| *b == b'\n').count();
                let mut taken = 0;
                while at < body.len() && sources.len() < limit && taken < rules.per_document {
                    let allowance = left.saturating_sub(140 + title.chars().count());
                    if allowance < 80 {
                        break;
                    }
                    let end = at + boundary(&body[at..], allowance.min(2400));
                    let part = &body[at..end];
                    let hit = passage(path, id, title, &hash, line, part);
                    let cost = providers::chat_source_text(std::slice::from_ref(&hit))
                        .chars()
                        .count()
                        + 8;
                    if cost > left {
                        break;
                    }
                    sources.push(hit);
                    left -= cost;
                    r.characters += part.chars().count();
                    line += part.bytes().filter(|b| *b == b'\n').count();
                    at = end;
                    taken += 1;
                }
                if taken > 0 {
                    r.ranges.push((n, hash, at));
                }
                if at == body.len() {
                    r.read += 1
                } else {
                    r.remaining += 1
                }
            }
        }
    }
    if changed > 0 {
        notes.insert(
            0,
            format!("{} 篇原文有更新，改动篇目将从头重新核对。", changed),
        );
    }
    let mut preview = false;
    if matches!(task, Task::Locate(_)) {
        let h = files::hash(&index_state);
        if previous.is_some_and(|p| p.last.literal_hash.as_ref() != Some(&h)) {
            return Err(CURSOR_ERROR.into());
        }
        r.matches = Some(seen);
        r.matching_documents = Some(matching_documents);
        r.shown = offset + sources.len();
        r.literal_hash = Some(h);
    } else if outstanding > 0 && sources.is_empty() {
        return Err("上下文预算过小，请缩短问题或增加模型的上下文上限。".into());
    } else if previous.is_none() && r.remaining > 0 {
        preview = true;
        sources.clear();
        r.ranges.clear();
        r.remaining = outstanding;
        r.read = 0;
        r.characters = pending_chars;
        r.estimate = estimated_parts
            .div_ceil(limit)
            .max(doc_batches)
            .max(pending_chars.div_ceil(budget.max(1)))
            .max(2);
    }
    if !matches!(task, Task::Locate(_)) {
        r.review_hash = Some(files::hash(index_state));
    }
    if !preview {
        r.batch = previous.map_or(1, |p| p.last.batch + 1);
    }
    for (i, hit) in sources.iter_mut().enumerate() {
        hit.id = (i + 1) as i64;
    }
    Ok(Scan {
        receipt: r,
        sources,
        notes,
        preview,
    })
}

pub(crate) async fn answer(
    req: reading::Request<'_>,
    ws: &Workspace,
    rules: &space_rules::Rules,
    revision: i64,
) -> Result<Option<ChatResponse>, String> {
    let state = req.state;
    let is_continue = resume(req.question);
    if !is_continue && task(req.question).is_none() {
        return Ok(None);
    }
    if req.strict
        || !rules.expand_parents
        || req.options.history.is_some()
        || req.options.selection.is_some()
        || req.policy == assistant::memory::ReadingMode::General
        || !req.owner.starts_with("managed:")
    {
        return if is_continue {
            Ok(Some(reading::blocked(CURSOR_ERROR, None)))
        } else {
            Ok(None)
        };
    }
    let generation = crate::chat_runs::generation(state);
    if assistant::workspace_id(&state.data_dir, ws) != req.owner {
        return Err(CHANGED.into());
    }
    let (docs, digest) = catalog(state, ws, req.owner, req.branch)?;
    let (q, prior) = if is_continue {
        let (q, previous) = previous(&req, &digest, revision)?;
        (q, Some(previous))
    } else {
        (req.question.to_owned(), None)
    };
    let Some(mut kind) = task(&q) else {
        return Err(CURSOR_ERROR.into());
    };
    // Never let an exact-search continuation trigger a model request.
    if local_command(req.question) && !matches!(kind, Task::Locate(_)) {
        return Err(CURSOR_ERROR.into());
    }
    if q.chars().count() > 1500 {
        return Err("请输入 1～1500 字符的查询内容".into());
    }
    if !matches!(kind, Task::Locate(_))
        && !knowledge::mentioned(&q, docs.iter().map(|(_, (_, title))| title.as_str())).is_empty()
    {
        return if is_continue {
            Err(CURSOR_ERROR.into())
        } else {
            Ok(None)
        };
    }
    if docs.is_empty() {
        return Ok(Some(reading::blocked("当前空间没有可盘点的文档。", None)));
    }
    let aggregate = synthesis(req.question);
    if aggregate {
        if !matches!(kind, Task::Review) {
            return Err(CURSOR_ERROR.into());
        }
        kind = Task::Synthesis;
    }
    let guide = if aggregate {
        "以下是该盘点每批读完的原始资料，按对象识别重复记录并合并各批结果。区分同名对象。按明确的修订关系确定当前值，列出旧值、新值和各自引文，不能仅凭排列顺序推断新旧。标出矛盾或缺失，不补造值。每个结论引用原文编号，只统计给定材料，禁止声称覆盖未读内容。"
    } else {
        GUIDE
    };
    let mut instruction = format!("用户请求：{q}\n{}\n{guide}", knowledge::GUIDANCE);
    let available = req.config.context_chars.saturating_sub(
        providers::ANSWER_SYSTEM.chars().count() + instruction.chars().count() + 280,
    );
    let (preferences, usage) = assistant::memory::compose(
        &state.data_dir,
        req.owner,
        None,
        req.options,
        available.saturating_sub(600),
    );
    instruction.push_str(&preferences);
    let budget = available.saturating_sub(preferences.chars().count());
    if let Some(app) = req.app {
        super::progress(
            app,
            req.request_id,
            "searching",
            "正在本机核对空间清单与原文版本…",
        );
    }
    let Scan {
        receipt: mut r,
        sources: hits,
        notes,
        preview,
    } = scan(
        state,
        ws,
        &docs,
        &digest,
        &kind,
        prior.as_ref(),
        budget,
        rules,
    )?;
    if let Some(prev) = &prior {
        if prev.last.review_hash.is_some() && prev.last.review_hash != r.review_hash {
            return Ok(Some(reading::blocked(
                "上次盘点后，原文或可用文档发生了变化。本轮未发送资料，请核对后重新发送原问题。",
                None,
            )));
        }
    }
    if aggregate {
        let previous = &prior.as_ref().ok_or(CURSOR_ERROR)?.last;
        if r.read != previous.read || r.skipped != previous.skipped || r.failed != previous.failed {
            return Err(CHANGED.into());
        }
    }
    if let Some(branch) = req.branch {
        r.job = if let Some(prior) = &prior {
            prior.last.job.clone()
        } else {
            Some(files::hash(&branch.turn_id)[..12].to_owned())
        };
        r.revision = Some(revision);
    }
    let verify = || -> Result<(), String> {
        if crate::chat_runs::generation(state) != generation
            || crate::chat_runs::cancel(state).load(Ordering::SeqCst)
        {
            return Err("已停止盘点".into());
        }
        if crate::space_rules::settings_snapshot(&state.data_dir, req.owner)?.revision != revision
            || catalog(state, ws, req.owner, req.branch)?.1 != digest
            || !crate::sources_current(state, ws, &hits)
        {
            return Err(CHANGED.into());
        }
        let conn = db::inspect(&ws.db)?;
        for hit in &hits {
            let exists=conn.query_row("SELECT EXISTS(SELECT 1 FROM documents d JOIN chunks c ON c.path=d.path AND c.hash=d.hash WHERE d.path=? AND d.hash=?)",[&hit.path,&hit.hash], |row|row.get::<_,bool>(0)).map_err(|_|CHANGED)?;
            if !exists || !crate::chunk_manager::allows_full_text(&conn, &hit.path)? {
                return Err(CHANGED.into());
            }
        }
        Ok(())
    };
    let mut trace = Trace {
        route: "local".into(),
        unread: notes,
        ..Default::default()
    };
    crate::space_rules::record(&mut trace, revision);
    trace.steps.push(r.summary());
    let mut model = String::new();
    let mut memory = None;
    let mut warning = Vec::new();
    let mut finish = "stop".to_string();
    let partial = r.remaining + r.failed + r.skipped > 0;
    let text = if let Some(count) = r.matches {
        verify()?;
        trace.steps.push("本机逐行精确核对，未请求模型".into());
        let mut text = if count > 0 && hits.is_empty() {
            format!("已列出全部 {count} 处匹配。")
        } else if count > 0 {
            format!(
                "在可核对的 {} 篇原文中共精确命中 **{} 次**。以下为第 {}–{} 处。",
                r.read,
                count,
                r.shown - hits.len() + 1,
                r.shown
            )
        } else {
            finish = "no_evidence".into();
            "本次可核对的原文中未找到完整匹配。相似编号不计入结果。".into()
        };
        for (i, h) in hits.iter().enumerate() {
            text.push_str(&format!(
                "\n\n- {} · 第 {} 行 [{}]　{}",
                candidate_reading::display_literal(h.title.as_deref().unwrap_or_default()),
                h.start_line,
                i + 1,
                candidate_reading::display_literal(h.text.trim())
            ));
        }
        if partial {
            text.push_str(&format!("\n\n{}", r.summary()))
        }
        text
    } else if preview {
        verify()?;
        trace.steps.push("已核对本机清单，尚未发出模型请求".into());
        format!("本机核对了 {} 篇资料，其中 {} 篇可读，共约 {} 字。预计至少分 {} 批，每批单独确认。\n\n本次尚未发送原文。继续后，每次只将原问题和一批文字交给问答模型，可能产生费用。每批回答单独保留，可随时停下。",r.total,r.remaining,r.characters,r.estimate)
    } else if hits.is_empty() {
        verify()?;
        finish = "no_evidence".into();
        format!(
            "没有可继续核对的文字，请检查空间的资料范围与索引。\n\n{}",
            r.summary()
        )
    } else {
        let prompt = format!(
            "资料开始\n{}\n资料结束\n\n{instruction}",
            providers::chat_source_text(&hits)
        );
        if prompt.chars().count() + providers::ANSWER_SYSTEM.chars().count()
            > req.config.context_chars
        {
            return Err("上下文预算不足，请缩小范围。".into());
        }
        let cancel = crate::chat_runs::cancel(state);
        let key = crate::model_catalog::chat_key(state, req.config, &cancel).await?;
        verify()?;
        if !req.approval.current(state, req.config)? {
            return Err(CHANGED.into());
        }
        if let Some(app) = req.app {
            super::progress(app, req.request_id, "generating", "正在核对本批原文与出处…");
        }
        let out = crate::request_receipt::with_sources(
            &hits,
            &[],
            providers::stream_chat(
                &state.client,
                req.config,
                key.as_deref(),
                providers::ANSWER_SYSTEM,
                &prompt,
                &cancel,
                None,
                req.request_id,
            ),
        )
        .await?;
        verify()?;
        if !req.approval.current(state, req.config)? {
            return Err(CHANGED.into());
        }
        if out.finish_reason != "stop" || out.text.trim().is_empty() {
            return Err("本批回答未完成，已保留上一批的位置。请在本轮选择重答。".into());
        }
        model = req.config.model.clone();
        memory = Some(usage);
        trace.steps.push(format!(
            "盘点第 {} 批 · 本批送读 {} 字",
            r.batch, r.characters
        ));
        let mut reply = out.text;
        if crate::answer_validation::measurement_question(&q) {
            let refs = hits
                .iter()
                .enumerate()
                .map(|(i, h)| (i + 1, h.text.as_str()))
                .collect::<Vec<_>>();
            crate::answer_validation::guard_measurements(
                &q,
                &mut reply,
                &refs,
                &candidate_reading::FacetCoverage::default(),
            );
        }
        if !crate::answer_validation::cited_numbers(&reply)
            .iter()
            .any(|n| (1..=hits.len()).contains(n))
        {
            warning.push("本批未给出可定位的引文，结论待核对。".to_owned());
        }
        if aggregate {
            format!(
                "**跨批汇总 · {} 批**　{}\n\n{reply}",
                r.batch - 1,
                r.summary()
            )
        } else if partial || r.batch > 1 {
            let label = if partial {
                "部分结果"
            } else {
                "清单已遍历，以下仅为最后一批"
            };
            format!("**{label} · 第 {} 批**\n\n{reply}", r.batch)
        } else {
            reply
        }
    };
    if aggregate {
        trace.steps.push(format!(
            "跨批核对 {} 批，已重新验证每篇来源版本。",
            r.batch - 1
        ));
    } else {
        trace.inventory = Some(r);
    }
    let mut result = response(
        &finish,
        text,
        &model,
        vec![],
        trace,
        warning,
        memory,
        "keyword",
        "not-requested",
    );
    if !matches!(kind, Task::Locate(_)) && !hits.is_empty() {
        result.citation_checks =
            crate::answer_validation::audit_citations(&result.text, &finish, &hits);
        let audit = crate::answer_validation::audit_charts(&result.text, &hits);
        result.chart_warnings = audit.warnings;
        result.rejected_charts = audit.rejected;
    }
    attach_local_sources(&mut result, req.branch, req.owner, hits)?;
    Ok(Some(result))
}

fn attach_local_sources(
    result: &mut ChatResponse,
    branch: Option<&assistant::Started>,
    owner: &str,
    hits: Vec<SearchResult>,
) -> Result<(), String> {
    if branch.is_some_and(|b| b.sources.is_some()) {
        let project = owner.strip_prefix("managed:").ok_or(CURSOR_ERROR)?;
        for (i, h) in hits.into_iter().enumerate() {
            let mut source = super::local_item(
                "document",
                h.document_id.as_deref().ok_or(CHANGED)?,
                h.title.as_deref().ok_or(CHANGED)?,
                Some(project),
                "",
                (h.text, h.start_line, h.end_line),
            )
            .metadata;
            source.content_hash = Some(h.hash);
            source.citation = i + 1;
            result.external_sources.push(source);
        }
    } else {
        result.sources = hits;
    }
    Ok(())
}

#[cfg(test)]
mod inventory_scan_tests {
    use super::*;
    use crate::{documents, evaluation_v086, space_rules::Rules};

    #[test]
    fn property_commands_stay_local_even_with_empty_fields() {
        for q in [
            "查属性 活动编号",
            "请查属性：活动编号",
            "/PROPERTY: 活动编号",
            "/property\t活动编号",
        ] {
            assert_eq!(property_query(q), Some("活动编号"));
            assert!(local_command(q));
        }
        for q in ["查属性", "/property", "/property:"] {
            assert_eq!(property_query(q), Some(""));
            assert!(local_command(q));
        }
        for q in ["介绍查属性功能", "查属性表是什么", "/propertyList"] {
            assert!(!local_command(q));
        }
    }

    #[test]
    fn ordinary_questions_and_named_scopes_are_not_inventory() {
        for q in [
            "我以前都在哪儿提过灯塔",
            "只根据《票据》列出这个空间所有已变更时间",
            "总结这篇文档",
            "比较一下这些文件",
            "列出这个空间所有已变更时间，不读取公告",
        ] {
            assert!(task(q).is_none(), "{}", q);
        }
        assert!(matches!(
            task("列出这个空间所有已变更时间"),
            Some(Task::Review)
        ));
        assert!(matches!(
            task("编号 A-017 出现在哪儿"),
            Some(Task::Locate(_))
        ));
    }

    #[test]
    fn scan_beyond_recall_cap_resumes_changed_document_without_replaying_neighbors() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path();
        let s =
            evaluation_v086::isolated_state(dir, Default::default(), Default::default()).unwrap();
        let ws = documents::library_workspace(dir, "inbox").unwrap();
        let mut conn = db::open(&ws.db).unwrap();
        let mut docs = Catalog::new();
        let mut write = |path: &str, text: &str| {
            std::fs::write(ws.root.join(path), text).unwrap();
            db::index_text(
                &mut conn,
                path,
                &files::hash(text),
                &db::local_chunks(text, path, 1400),
            )
            .unwrap();
        };
        for n in 0..64 {
            let path = format!("note{n}.md");
            write(
                &path,
                if n == 63 {
                    "更新至十一点"
                } else {
                    "原定九点"
                },
            );
            docs.push((path.clone(), (n.to_string(), path)));
        }
        docs.push(("unindexed.md".into(), ("64".into(), "未索引".into())));
        std::fs::write(ws.root.join("note58.md"), "尚未更新文字索引").unwrap();
        let rules = Rules::default();
        let digest = files::hash("catalog");
        let review = |previous: Option<&Previous>| {
            scan(
                &s,
                &ws,
                &docs,
                &digest,
                &Task::Review,
                previous,
                8000,
                &rules,
            )
            .unwrap()
        };
        let preview = review(None);
        assert!(preview.preview && preview.sources.is_empty());
        assert_eq!(
            (
                preview.receipt.remaining,
                preview.receipt.skipped,
                preview.receipt.failed
            ),
            (63, 1, 1)
        );
        let mut prev = Previous {
            last: preview.receipt,
            ..Default::default()
        };
        let mut reads = vec![];
        for i in 0..10 {
            if i == 1 {
                write("note1.md", "已更正为十点");
            }
            let batch = review(Some(&prev));
            assert!(batch.receipt.valid());
            for (n, h, to) in &batch.receipt.ranges {
                reads.push(*n);
                prev.offsets.insert(*n, (h.clone(), *to));
            }
            if i == 1 {
                assert_eq!(batch.sources[0].text, "已更正为十点");
            }
            prev.last = batch.receipt;
            if prev.last.remaining == 0 {
                assert_eq!(batch.sources.last().unwrap().text, "更新至十一点");
                break;
            }
        }
        assert_eq!(reads.iter().filter(|&&n| n == 1).count(), 2);
        assert_eq!(reads.len(), 64);
        assert_eq!(prev.last.read, 63);
        assert!(prev.last.summary().contains("部分结果"));
    }
}

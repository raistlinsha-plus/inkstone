//! Routing and evidence preparation shared by scoped and standalone answers.
use crate::{
    answer_validation, assistant,
    assistant_sources::{Evidence, ExternalSource, Trace, WebAccess},
    db, documents, files, library,
    models::{ChatResponse, ChatStatusEvent, Provider, SearchResult},
    providers, retrieval, web_retrieval, AppState,
};
use std::{collections::HashSet, sync::atomic::Ordering, time::Duration};
use tauri::Emitter;
use assistant::web_policy::WebScope;

#[path = "document_reading.rs"]
pub(crate) mod reading;
#[path = "space_inventory.rs"]
pub(crate) mod inventory;

#[path = "local_lookup.rs"]
pub(crate) mod local_lookup;

#[path = "general_prompt.rs"]
mod general_prompt;
#[path = "nearest.rs"]
mod nearest;
#[path = "assistant_runtime/direct_links.rs"]
pub(crate) mod direct_links;

#[derive(Default)]
pub struct WebTurn {
    pub evidence: Vec<Evidence>,
    // Set by the request, never by the planner's decision to attempt a search.
    pub expected: bool,
    pub warning: Option<String>,
    examined: Option<usize>,
    direct: Option<direct_links::Kind>,
}

pub fn progress(app: &tauri::AppHandle, request_id: &str, stage: &str, detail: &str) {
    let _ = app.emit(
        "chat-status",
        ChatStatusEvent {
            request_id: request_id.into(),
            stage: stage.into(),
            detail: detail.into(),
        },
    );
}

#[derive(Debug, PartialEq, Eq)]
enum WebRoute {
    Skip,
    Blocked,
    Plan { evidence_expected: bool },
}

// Quoted input is content to transform, not a search instruction. Keep an
// unmatched quote literal so it cannot hide the rest of a user's request.
fn request_text(question: &str) -> (String, bool) {
    let mut remaining = question;
    let mut request = String::new();
    let mut quoted = false;
    while let Some((at, open)) = remaining
        .char_indices()
        .find(|(_, c)| matches!(c, '“' | '‘' | '「' | '『' | '"' | '`'))
    {
        let close = match open {
            '“' => '”',
            '‘' => '’',
            '「' => '」',
            '『' => '』',
            _ => open,
        };
        let end = at + open.len_utf8();
        let tail = &remaining[end..];
        if let Some(close_at) = tail.find(close) {
            request.push_str(&remaining[..at]);
            request.push(' ');
            quoted |= !tail[..close_at].trim().is_empty();
            remaining = &tail[close_at + close.len_utf8()..];
        } else {
            request.push_str(&remaining[..end]);
            remaining = tail;
        }
    }
    request.push_str(remaining);
    (request.to_lowercase(), quoted)
}

fn transforms_text(request: &str) -> bool {
    [
        "翻译",
        "改写",
        "说得礼貌",
        "说得客气",
        "换个说法",
        "润色",
        "重写",
        "校对",
        "总结",
        "概括",
        "提炼",
        "translate",
        "rewrite",
        "rephrase",
        "proofread",
        "summarize",
        "summarise",
        "paraphrase",
    ]
    .iter()
    .any(|term| request.contains(term))
}

fn changes_reader(request: &str) -> bool {
    ["改给", "改写给", "改为给", "改成给", "改成发给", "现在是发给", "改为面向", "改成面向",
     "收件人改", "读者改", "受众改", "收件人换", "换成写给", "rewrite for", "adapt it for",
     "change the audience", "address it to", "address this to"]
        .iter().any(|term| request.contains(term))
}

fn revises_draft(request: &str) -> bool {
    if changes_reader(request) { return true; }
    ["改给", "改成", "改为", "翻成", "换成", "压缩到", "压到", "再短", "缩至", "再精简", "语气放", "结合这", "加入周报", "make it shorter", "make it more formal", "adapt it for", "rewrite for", "change it to", "address it to"]
        .iter().any(|term| request.contains(term))
}

/// A current revision or deadline in selected material is a local fact.
/// Only an explicit request for public information can add the web planner.
/// Ignore quoted instructions from the material itself.
pub(crate) fn scoped_web_requested(question: &str) -> bool {
    if web_retrieval::direct_links(question).is_some() {
        return true;
    }
    let (request, _) = request_text(question);
    !web_retrieval::explicitly_offline(question)
        && [
            "联网", "上网", "网上搜", "网上查", "互联网", "官网", "官方公告", "官方文档",
            "网页", "网站", "公开报道", "公开信息", "公开资料", "公开来源", "公开数据",
            "网络搜索", "外部资料", "天气预报", "实时汇率", "最新新闻",
            "online", "the web", "on the internet", "official site", "official website",
            "website", "webpage", "public sources", "public information", "official announcement",
            "current exchange rate", "weather forecast", "latest news",
        ].iter().any(|token| request.contains(token))
}

fn web_route(question: &str, access: WebAccess) -> WebRoute {
    let (request, quoted) = request_text(question);
    let has = |terms: &[&str]| terms.iter().any(|term| request.contains(term));
    let textual_limit = web_retrieval::explicitly_offline(question);
    let explicit_lookup = !textual_limit && has(&[
        "联网搜",
        "联网查",
        "联网核",
        "联网获取",
        "联网比较",
        "联网对比",
        "请联网",
        "上网搜",
        "上网查",
        "网上搜",
        "网上查",
        "搜索网页",
        "搜索互联网",
        "网络搜索",
        "浏览网页",
        "帮我查",
        "search the web",
        "search online",
        "look up online",
        "browse the web",
    ]);
    let public_source = has(&[
        "官网",
        "官方网站",
        "公开报道",
        "公开来源",
        "公开数据",
        "官方公告",
        "官方文档",
        "official website",
        "official site",
        "official announcement",
        "public sources",
    ]) || (!textual_limit && has(&["网页", "网站", "webpage", "website"]));
    // A date can be a constraint on a draft or a plan. Require a public
    // fact to verify before turning an offline chat into an evidence request.
    let recalled_speech = has(&["我刚刚提", "我刚刚说", "你刚刚说", "你刚刚提", "刚刚聊", "刚刚讨论"]);
    let fresh = has(&["最新", "实时", "latest", "current price", "live price"]) || has(&["刚刚"]) && !recalled_speech;
    let current = fresh || has(&[
        "今天", "今日", "明天", "当前", "目前", "现在", "今年", "本周", "本月",
        "today", "tomorrow", "current", "right now", "this year",
    ]);
    let verification = has(&[
        "核对",
        "核实",
        "查证",
        "查询",
        "verify",
        "fact-check",
        "look up",
    ]);
    let revision = transforms_text(&request) || revises_draft(&request);
    let writing = has(&["写一", "写封", "拟一", "draft a", "write a"]);
    // Sorting/summarising a version of a user's own working data is an
    // operation on the conversation, even when the user calls it "latest".
    let manipulates_inputs = has(&["升序", "降序", "由低到高", "从低到高", "从高到低", "排个顺序",
        "从少到多", "由小到大", "排一下", "排成表", "sort ", "in ascending", "in descending"]);
    let internal_data = has(&["预算", "刚定", "上面", "刚才", "我们", "这几个", "前面", "清单", "这组", "这些",
        "our budget", "these", "my list", "previous"]);
    if manipulates_inputs && internal_data && !explicit_lookup && !public_source && !verification {
        return WebRoute::Skip;
    }
    let ranking = has(&["排名", "排行", "榜单", "rank ", "ranking"]);
    let changing_fact = has(&[
        "天气", "气温", "新闻", "价格", "汇率", "股价", "票价", "开门", "营业", "几点开", "比分",
        "weather", "temperature", "news", "price", "opening hours", "exchange rate",
    ]);
    let public_fact = ranking || changing_fact;
    let needs_source = !quoted && ((revision && public_source) || (fresh && public_fact && !internal_data));
    if (revision || writing)
        && !explicit_lookup
        && !(verification && (current || public_source))
        && !needs_source
    {
        return WebRoute::Skip;
    }
    let evidence_expected = explicit_lookup || public_source || fresh || (current && (verification || public_fact));
    // A comparison, an ordering or a plan can be the requested output format.
    // Do not send these to a search planner just because they involve facts.
    // Preserve lookups of changing facts and explicit requests for sources.
    if !evidence_expected && !verification && !changing_fact {
        let stable_task = ranking || manipulates_inputs || has(&[
            "排序", "对比", "比较", "最接近", "规划", "制定计划", "学习计划", "行程安排", "旅游攻略", "旅行攻略", "行程规划",
            "赏析", "文学", "诗词", "小说", "创作", "compare ", "comparison of ",
            "plan a ", "make a plan", "analyze the poem", "analyse the poem",
        ]);
        if stable_task {
            return WebRoute::Skip;
        }
    }
    if access == WebAccess::LocalOnly || textual_limit {
        if evidence_expected {
            WebRoute::Blocked
        } else {
            WebRoute::Skip
        }
    } else {
        WebRoute::Plan { evidence_expected }
    }
}

pub async fn web(
    app: Option<&tauri::AppHandle>,
    state: &AppState,
    config: &Provider,
    question: &str,
    request_id: &str,
    access: WebAccess,
    scope: &WebScope,
) -> WebTurn {
    // Only the current raw question reaches this point. A failed, cancelled
    // or forbidden direct read must never become a planner or search request.
    if let Some(read) = direct_links::read(app, state, question, request_id, access, scope).await {
        return read;
    }
    // A link present only inside an example, code or quoted passage is not
    // a search instruction. Never send that passage to a web planner.
    if question.to_ascii_lowercase().contains("http://") || question.to_ascii_lowercase().contains("https://") {
        return WebTurn::default();
    }
    let cancel = &crate::chat_runs::cancel(state);
    let plan = async {
        let key = crate::model_catalog::chat_key(state, &config, cancel).await?;
        if !web_retrieval::is_enabled(state) || !scope.allows(state) {
            return Err("本轮未搜索公开网页，公开信息未核验。".into());
        }
        providers::complete_json(&state.client, config, key.as_deref(),
            r#"只根据当前问题判断是否需要查询公开网页。时效性公开事实、官网核对和明确要求的公开来源需要查。仅因要求排名或比较不需要查。稳定常识、规划、文学、写作、翻译、概念解释和内部材料问题通常不需要。用户限定仅用指定材料或不联网时返回 false。仅输出 JSON {"search":true,"query":"可公开查询的短语"} 或 {"search":false,"query":""}。查询词应取自用户当前问题，去除私人信息、路径和标识；无法提取安全的公开目标时返回 false。"#,
            &question.chars().take(1500).collect::<String>(), cancel).await
    };
    dispatch_web(app, state, question, request_id, access, scope, plan, |query| {
        web_retrieval::search(state, query, cancel, scope)
    }).await
}

// Inject only the two transports. Planning and search have separate permission
// checks because a space rule can change during an outstanding model request.
async fn dispatch_web<P, F>(
    app: Option<&tauri::AppHandle>,
    state: &AppState,
    question: &str,
    request_id: &str,
    access: WebAccess,
    scope: &WebScope,
    plan: P,
    search: impl FnOnce(web_retrieval::PublicQuery) -> F,
) -> WebTurn
where
    P: std::future::Future<Output = Result<serde_json::Value, String>>,
    F: std::future::Future<Output = Result<web_retrieval::WebResults, String>>,
{
    let expected = match web_route(question, access) {
        WebRoute::Skip => return WebTurn::default(),
        WebRoute::Blocked => {
            return WebTurn {
                expected: true,
                warning: Some("本轮未搜索公开网页，公开信息未核验。".into()),
                ..Default::default()
            }
        }
        WebRoute::Plan { evidence_expected } => evidence_expected,
    };
    let unavailable = |reason: &str| WebTurn {
        expected,
        warning: expected.then(|| reason.to_string()),
        ..Default::default()
    };
    if !scope.allows(state) {
        return unavailable("本轮未搜索公开网页，公开信息未核验。");
    }
    if !web_retrieval::is_enabled(state) {
        return unavailable("自动联网尚未配置或已关闭，公开时效资料未核验。");
    }
    if let Some(app) = app {
        progress(app, request_id, "planning", "正在判断本轮需要哪些来源");
    }
    let plan = crate::request_receipt::structured(crate::request_receipt::Service::WebPlan, plan);
    let plan = match tokio::time::timeout(Duration::from_secs(5), plan).await {
        Ok(Ok(value)) => value,
        _ => return unavailable("联网规划不可用，公开资料未核验。"),
    };
    if plan["search"].as_bool() != Some(true) {
        return unavailable("未找到适合本轮的公开查询，公开资料未核验。");
    }
    let query = match web_retrieval::safe_query(question, plan["query"].as_str().unwrap_or("")) {
        Ok(query) => query,
        Err(_) => {
            return WebTurn {
                expected,
                warning: Some("公开查询未通过范围校验，没有发送搜索词。".into()),
                ..Default::default()
            }
        }
    };
    if !web_retrieval::is_enabled(state) || !scope.allows(state) {
        return unavailable("本轮未搜索公开网页，公开信息未核验。");
    }
    if let Some(app) = app {
        progress(app, request_id, "web_search", "正在搜索网页并核对公开来源");
    }
    finish_web_search(search(query).await, expected)
}

fn finish_web_search(result: Result<web_retrieval::WebResults, String>, expected: bool) -> WebTurn {
    match result {
        Ok(result) => {
            let mut out = WebTurn {
                expected,
                examined: Some(result.searched),
                ..Default::default()
            };
            for item in result.evidence {
                let metadata = item.metadata;
                out.evidence.push(Evidence {
                    text: item.text,
                    metadata: ExternalSource {
                        id: files::hash(metadata.url.as_bytes()),
                        kind: "web".into(),
                        label: metadata
                            .title
                            .chars()
                            .filter(|c| !c.is_control())
                            .take(240)
                            .collect(),
                        citation: 0,
                        url: Some(metadata.url),
                        excerpt: None,
                        captured_at: Some(metadata.fetched_at),
                        published_at: metadata.published_at,
                        content_hash: Some(metadata.content_hash),
                        attachment_id: None,
                        project_id: None,
                        document_id: None,
                    },
                });
            }
            if result.searched == 0 {
                out.warning = Some("本轮公开搜索未返回网页候选。".into());
            } else if out.evidence.is_empty() {
                out.warning = Some("未取得可引用的网页正文，搜索摘要未用作证据。".into());
            } else if result.discarded > 0 {
                out.warning = Some(format!(
                    "{} 条网页候选无法安全读取或已去重。",
                    result.discarded
                ));
            }
            out
        }
        // search() returns a bounded, user-facing reason without request data.
        Err(reason) => WebTurn {
            expected,
            warning: Some(format!(
                "{}。公开资料未核验，可在「模型与设置 → 自动联网设置」测试连接。",
                reason.trim_end_matches('。'),
            )),
            ..Default::default()
        },
    }
}

pub fn select_external(
    items: &[Evidence],
    base: usize,
    remaining: usize,
    omitted: &mut Vec<String>,
) -> Vec<Evidence> {
    let mut remaining = remaining;
    let mut selected = Vec::new();
    for item in items {
        if base + selected.len() >= 32 {
            break;
        }
        let citation = base + selected.len() + 1;
        let cost = item.as_prompt_with_citation(citation).chars().count();
        if cost > remaining {
            if omitted.len()<32 && !omitted.contains(&item.metadata.label) {
                omitted.push(item.metadata.label.clone());
            }
            continue;
        }
        remaining -= cost;
        let mut item = item.clone();
        item.metadata.citation = citation;
        selected.push(item);
    }
    selected
}

pub(crate) fn local_first<T>(
    budget: usize,
    has_web: bool,
    mut select: impl FnMut(usize) -> Vec<T>,
) -> Vec<T> {
    if has_web {
        let reserved = select(budget * 2 / 3);
        if !reserved.is_empty() {
            return reserved;
        }
    }
    select(budget)
}

fn choose_external_context(
    local: &[Evidence],
    public: &[Evidence],
    budget: usize,
    unread: &mut Vec<String>,
) -> Vec<Evidence> {
    let preexisting_unread = unread.len();
    let mut selected = local_first(budget, !local.is_empty() && !public.is_empty(), |allowed| {
        unread.truncate(preexisting_unread);
        select_external(local, 0, allowed, unread)
    });
    if public.is_empty() {
        return selected;
    }
    let used = selected.iter().map(|e| e.as_prompt().chars().count()).sum();
    selected.extend(select_external(
        public,
        selected.len(),
        budget.saturating_sub(used),
        unread,
    ));
    selected
}

fn snippets(question: &str, path: &str, content: &str) -> Vec<(String, usize, usize)> {
    let readable=files::reading_text(content);
    let content=readable.as_ref();
    if content.trim().is_empty() {
        return Vec::new();
    }
    if content.chars().count() <= 2800 {
        return vec![(content.to_string(), 1, content.lines().count())];
    }
    let terms = db::query_terms(question);
    let mut chunks = db::local_chunks(content, path, 1800);
    chunks.sort_by_key(|chunk| {
        std::cmp::Reverse(
            terms
                .iter()
                .filter(|t| {
                    chunk.heading.to_lowercase().contains(t.as_str())
                        || chunk.text.to_lowercase().contains(t.as_str())
                })
                .count(),
        )
    });
    crate::evidence::prioritize_selected_excerpts(question, path, &mut chunks);
    chunks
        .into_iter()
        .take(2)
        .map(|c| (c.text, c.start_line, c.end_line))
        .collect()
}

fn clock_snippets(clock: &str, title: &str, content: &str) -> Vec<(String, usize, usize)> {
    use assistant::grounding::supports_clock;

    let mut parts = snippets(clock, title, content);
    parts.retain(|(text, _, _)| supports_clock(text, clock));
    if parts.is_empty() && content.chars().count() > 2800 {
        // The canonical search term and its spelling in the original may
        // differ. The original must actually contain the requested time.
        parts = db::local_chunks(content, title, 1800)
            .into_iter()
            .filter(|chunk| supports_clock(&chunk.text, clock))
            .take(2)
            .map(|c| (c.text, c.start_line, c.end_line))
            .collect();
    }
    parts
}

fn prior_local_source_matches(
    sources: &[ExternalSource],
    id: &str,
    project: Option<&str>,
    content: &str,
) -> bool {
    let hash = files::hash(content);
    sources.iter().any(|source| {
        let same_source = if let Some(project) = project {
            source.kind == "document"
                && source.project_id.as_deref() == Some(project)
                && source.document_id.as_deref() == Some(id)
        } else {
            source.kind == "attachment" && source.attachment_id.as_deref() == Some(id)
        };
        same_source && source.content_hash.as_deref() == Some(hash.as_str())
    })
}

fn local_label(title: &str, start: usize, end: usize) -> String {
    format!("{title} · 第 {start}–{end} 行")
}

// These coordinates are assigned by local_item or the verified quote reader.
pub(crate) fn local_range(m: &ExternalSource) -> Option<(&str, usize, usize)> {
    let id = match m.kind.as_str() {
        "document" => m.document_id.as_deref()?,
        "attachment" => m.attachment_id.as_deref()?,
        _ => return None,
    };
    let (start, end) = m.id.strip_prefix(id)?.strip_prefix(':')?.split_once('-')?;
    Some((id, start.parse().ok()?, end.parse().ok()?))
}

fn local_item(
    kind: &str,
    id: &str,
    title: &str,
    project: Option<&str>,
    content: &str,
    part: (String, usize, usize),
) -> Evidence {
    let (text, start, end) = part;
    let excerpt = (kind == "document").then(|| text.chars().take(3000).collect());
    Evidence {
        metadata: ExternalSource {
            id: format!("{id}:{start}-{end}"),
            kind: kind.into(),
            label: local_label(title, start, end),
            citation: 0,
            url: None,
            excerpt,
            captured_at: None,
            published_at: None,
            attachment_id: (kind == "attachment").then(|| id.into()),
            project_id: project.map(str::to_string),
            document_id: (kind == "document").then(|| id.into()),
            content_hash: Some(files::hash(content)),
        },
        text,
    }
}

fn local_excerpt(original: &Evidence, excerpt: &SearchResult) -> Result<Evidence, String> {
    let mut item = original.clone();
    let metadata = &mut item.metadata;
    let id = metadata
        .document_id
        .as_deref()
        .or(metadata.attachment_id.as_deref())
        .ok_or("所选资料缺少身份")?;
    metadata.id = format!("{id}:{}-{}", excerpt.start_line, excerpt.end_line);
    metadata.label = local_label(
        excerpt.title.as_deref().unwrap_or(id),
        excerpt.start_line,
        excerpt.end_line,
    );
    metadata.excerpt =
        (metadata.kind == "document").then(|| excerpt.text.chars().take(3000).collect());
    item.text.clone_from(&excerpt.text);
    Ok(item)
}

fn document(
    data: &std::path::Path,
    project: &str,
    id: &str,
) -> Result<(library::Document, String), String> {
    let doc = library::get(data, id)?;
    if doc.project_id != project || doc.status != "ready" {
        return Err("所选文档不在当前授权空间或已移除".into());
    }
    let root = library::project_root(data, project)?;
    let content = files::read_text(&files::resolve(&root, &doc.path, false)?)?;
    Ok((doc, content))
}

fn original(
    data: &std::path::Path,
    conversation: &str,
    m: &ExternalSource,
) -> Option<(String, String)> {
    match m.kind.as_str() {
        "attachment" => m
            .attachment_id
            .as_deref()
            .and_then(|id| assistant::attachments::read(data, conversation, id).ok())
            .map(|a| (a.title, a.text)),
        "document" => m
            .project_id
            .as_deref()
            .zip(m.document_id.as_deref())
            .and_then(|(project, id)| document(data, project, id).ok())
            .map(|(d, text)| (d.title, text)),
        _ => None,
    }
}
fn current(data: &std::path::Path, conversation: &str, items: &[Evidence]) -> bool {
    items.iter().all(|e| {
        e.metadata.kind == "web"
            || original(data, conversation, &e.metadata).is_some_and(|(title, text)| {
                e.metadata.content_hash.as_deref() == Some(files::hash(text).as_str())
                    && local_range(&e.metadata).is_some_and(|(_, start, end)| {
                        e.metadata.label == local_label(&title, start, end)
                    })
            })
    })
}

fn selected_passages(
    data: &std::path::Path,
    conversation: &str,
    items: &[Evidence],
    single_selected: bool,
    ranked: &[SearchResult],
) -> Result<Vec<SearchResult>, String> {
    let mut out = Vec::new();
    for item in items {
        let m = &item.metadata;
        let (title, body) =
            original(data, conversation, m).ok_or("所选资料已删除或不属于当前范围")?;
        let hash = files::hash(&body);
        if m.content_hash.as_deref() != Some(&hash) {
            return Err("所选文档或附件已变化，请重新提问".into());
        }
        let (id, start, end) = local_range(m).ok_or("所选资料的身份或行号无效")?;
        if m.label != local_label(&title, start, end) {
            return Err("所选资料的标题已变化，请重新提问".into());
        }
        let lines = body.lines().collect::<Vec<_>>();
        if start == 0 || end < start || end > lines.len() {
            return Err("所选资料的行号已变化".into());
        }
        let mut hit = crate::candidate_reading::explicit_passage(
            id,
            &title,
            &hash,
            start,
            end,
            lines[start - 1..end].join("\n"),
        );
        hit.document_id = m.document_id.clone();
        if !single_selected {
            hit.match_kind = "candidate".into();
        }
        if let Some(original) = ranked.iter().find(|r| {
            r.document_id == hit.document_id
                && r.hash == hit.hash
                && r.start_line == start
                && r.end_line == end
        }) {
            hit.heading = original.heading.clone();
        }
        out.push(hit);
    }
    Ok(out)
}

/// Read only the explicitly selected short documents, preserving the original
/// IDs and hashes. The current and prior user questions locate candidate
/// sentences; answers from the previous turn never supply factual values.
fn selected_note_lines(
    data: &std::path::Path,
    started: &assistant::Started,
    documents: &[Evidence],
    passages: &[SearchResult],
) -> Result<Vec<Evidence>, String> {
    let question = &started.grounded_question;
    let previous = started.previous_questions.last().map(String::as_str);
    let mut candidates = Vec::new();
    for (index, (item, passage)) in documents.iter().zip(passages).enumerate() {
        let (title, body) =
            original(data, &started.conversation_id, &item.metadata).ok_or("已选文档已移除")?;
        let hash = files::hash(&body);
        if item.metadata.content_hash.as_deref() != Some(&hash) {
            return Err("已选文档已变化".into());
        }
        // Never promote a chunk of a larger note into a complete original.
        if body.chars().count() > 2800
            || passage.start_line != 1
            || passage.end_line != body.lines().count()
        {
            continue;
        }
        let mut whole = crate::candidate_reading::explicit_passage(
            &passage.path,
            &title,
            &hash,
            1,
            body.lines().count(),
            body,
        );
        whole.document_id.clone_from(&passage.document_id);
        for (score, row) in
            crate::evidence_reader::inspection::ranked_lines(question, previous, &whole)
        {
            candidates.push((score, index, row));
        }
    }
    candidates.sort_by_key(|(score, doc, row)| (std::cmp::Reverse(*score), *doc, row.start_line));
    let mut result = Vec::new();
    let mut per_note = std::collections::HashMap::new();
    for (_, index, row) in &candidates {
        let count = per_note.entry(*index).or_insert(0);
        if *count < 3 {
            result.push(local_excerpt(&documents[*index], row)?);
            *count += 1;
        }
        if result.len() >= 8 {
            break;
        }
    }
    Ok(result)
}

pub fn record_web_search(trace: &mut Trace, web: &WebTurn) {
    if let Some(kind) = web.direct {
        trace.steps.push(kind.step(web.evidence.len()));
        return;
    }
    if let Some(examined) = web.examined {
        trace
            .steps
            .push(format!("公开网页 · 检查 {examined} 条候选"));
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum AnswerRoute {
    Direct,
    Local,
    Mixed,
    Web,
    NoLocalEvidence,
    NoWebEvidence,
}

impl AnswerRoute {
    pub(crate) fn from_context(
        require_local: bool,
        expect_web: bool,
        has_local: bool,
        has_web: bool,
    ) -> Self {
        match (has_local, has_web) {
            (true, true) => Self::Mixed,
            (true, false) => Self::Local,
            // Web pages may supplement local evidence, but can never stand in for the
            // authorized local scope, including when its excerpts did not fit the budget.
            (false, _) if require_local => Self::NoLocalEvidence,
            (false, true) => Self::Web,
            (false, false) if expect_web => Self::NoWebEvidence,
            (false, false) => Self::Direct,
        }
    }

    pub(crate) fn as_str(&self) -> &'static str {
        match self {
            Self::Direct => "direct",
            Self::Local => "local",
            Self::Mixed => "mixed",
            Self::Web => "web",
            Self::NoLocalEvidence => "no-evidence",
            Self::NoWebEvidence => "web-unavailable",
        }
    }
}

pub async fn general(
    app: Option<&tauri::AppHandle>,
    state: &AppState,
    started: &assistant::Started,
    request: &str,
    mode: &str,
    memory: &assistant::memory::Options,
) -> Result<ChatResponse, String> {
    let selection = started.sources.as_ref().ok_or("本轮资料范围未保存")?;
    let standalone = selection.is_empty();
    let web_scope = WebScope::for_turn(assistant::GENERAL_OWNER, Some(started), memory.reading_mode);
    let q=&started.grounded_question;
    if let Some(blocked) = direct_links::preflight(state, q, started.web_access, &web_scope)? {
        return Ok(blocked);
    }
    if !standalone && crate::candidate_reading::knowledge::excluded(q) && !reading::explicitly_chat(q) {
        return Ok(reading::blocked(crate::candidate_reading::knowledge::EXCLUSION_NOTICE,None));
    }
    if inventory::local_command(q) {
        let Some(project)=selection.project_id.as_deref().filter(|_|selection.attachments.is_empty() && selection.topic.is_none() && selection.image.is_none()) else {
            return Ok(reading::blocked("请先选定一个知识空间或其中的文档，再进行本机精确查找。",None));
        };
        let ws=documents::library_workspace(&state.data_dir,project)?;
        return inventory::local_answer(state,app,request,q,Some(started),memory,&ws).await;
    }
    if memory.reading_mode == Some(assistant::memory::ReadingMode::General)
        && memory.history.is_some()
    {
        return Err("不带资料时请先移除历史引用".into());
    }
    if standalone {
        if let Some(fact) = crate::app_facts::answer(&started.grounded_question, memory, memory.reading_mode.unwrap_or(assistant::memory::ReadingMode::Auto)) {
            return Ok(fact);
        }
    }
    if standalone && reading::question_needs_document(&started.grounded_question, started.previous_answer.is_some()) {
        return Ok(reading::blocked("请先在输入框中添加要阅读的文档，再发送这个问题。", None));
    }
    if inventory::resume(q) && (selection.project_id.is_none() || !selection.document_ids.is_empty() || !selection.attachments.is_empty() || selection.topic.is_some() || selection.image.is_some()) {
        return Ok(reading::blocked("请从原盘点的进度卡继续，本轮没有发送资料。",None));
    }
    let without_document = reading::explicitly_chat(&started.grounded_question);
    let one_doc = selection.document_ids.len() == 1
        && selection.attachments.is_empty()
        && selection.image.is_none()
        && selection.topic.is_none();
    if memory.selection.is_some() && !one_doc {
        return Err("选区只能用于本轮明确选择的一篇文档".into());
    }
    if standalone
        && matches!(
            memory.reading_mode,
            Some(assistant::memory::ReadingMode::Grounded | assistant::memory::ReadingMode::Mixed)
        )
    {
        return Ok(reading::blocked(
            "本轮要求使用资料，请先选择文档、附件或空间。",
            None,
        ));
    }
    if memory.reading_mode == Some(assistant::memory::ReadingMode::General)
        && memory.selection.is_some()
    {
        return Err("本轮同时指定了选区和不带资料，请重新选择范围".into());
    }
    let previous = started.previous_questions.last().map(String::as_str);
    if !standalone
        && (one_doc || without_document || memory.reading_mode == Some(assistant::memory::ReadingMode::General))
    {
        let rules = if memory.reading_mode == Some(assistant::memory::ReadingMode::General) {
            crate::space_rules::Rules::default()
        } else if let Some(project) = selection.project_id.as_deref() {
            crate::space_rules::resolve(&state.data_dir, &format!("managed:{project}"))?
        } else {
            crate::space_rules::Rules::default()
        };
        let policy = reading::mode(memory, &rules.reading_mode);
        if without_document && reading::conflicting_chat_scope(memory, policy) {
            return Ok(reading::clarify_chat_scope());
        }
        let effective = reading::retrieval_mode(memory, Some(mode), &rules.mode)?;
        let strict = matches!(effective, Some("rerank" | "deep")) && {
            let r = crate::settings(state)?.rerank;
            r.enabled && r.strict
        };
        let access = if rules.allow_web {
            started.web_access
        } else {
            WebAccess::LocalOnly
        };
        if reading::plain(
            &started.grounded_question,
            previous,
            Some(started),
            memory,
            policy,
        ) && (!strict || policy == assistant::memory::ReadingMode::General || without_document)
        {
            return reading::plain_answer(
                app,
                state,
                Some(started),
                &started.grounded_question,
                previous,
                request,
                memory,
                access,
                &web_scope,
            )
            .await;
        }
    }
    general_inner(app, state, started, request, mode, memory, &web_scope).await
}

async fn general_inner(
    app: Option<&tauri::AppHandle>,
    state: &AppState,
    started: &assistant::Started,
    request: &str,
    mode: &str,
    memory: &assistant::memory::Options,
    web_scope: &WebScope,
) -> Result<ChatResponse, String> {
    let generation = crate::chat_runs::generation(state);
    let settings = crate::chat_runs::settings(state)?;
    let mut config = settings.chat;
    let selection = started.sources.as_ref().ok_or("本轮资料范围未保存")?;
    let owner = selection.project_id.as_deref().map_or_else(
        || assistant::GENERAL_OWNER.to_owned(),
        |p| format!("managed:{p}"),
    );
    let crate::space_rules::Snapshot {
        rules, revision, ..
    } = crate::space_rules::settings_snapshot(&state.data_dir, &owner)?;
    let policy = reading::mode(memory, &rules.reading_mode);
    if selection.image.is_none() && selection.topic.is_none() {
        if let Some(fact) = crate::app_facts::answer(&started.grounded_question, memory, policy) {
            return Ok(fact);
        }
    }
    let mode = reading::retrieval_mode(memory, Some(mode), &rules.mode)?.unwrap_or(mode);
    let strict = settings.rerank.strict
        && retrieval::query_plan(Some(mode), mode != "keyword", settings.rerank.enabled)?.rerank;
    if !strict && !matches!(mode,"keyword"|"deep"|"bridges") && selection.document_ids.is_empty() && selection.attachments.is_empty()
        && selection.image.is_none() && selection.topic.is_none() && started.followup_sources.is_none()
        && memory.decision.is_none() && memory.selection.is_none() && memory.history.is_none() && memory.cards.is_empty()
        && policy!=assistant::memory::ReadingMode::General && !reading::explicitly_chat(&started.grounded_question)
        && !scoped_web_requested(&started.grounded_question) && !inventory::resume(&started.grounded_question) {
        if let Some(project)=selection.project_id.as_deref(){
            let ws=documents::library_workspace(&state.data_dir,project)?;
            if let Some(mut answer)=crate::graph::recall::direct(&state.data_dir,&ws,&started.grounded_question)?{
                if let Some(trace)=&mut answer.trace{crate::space_rules::record(trace,revision)}
                return Ok(answer)
            }
        }
    }
    if rules.local_lookup && !strict && !matches!(mode,"keyword"|"deep"|"bridges")
        && selection.attachments.is_empty() && selection.image.is_none() && selection.topic.is_none()
        && started.followup_sources.is_none() && memory.selection.is_none() && memory.history.is_none()
        && memory.decision.is_none() && memory.cards.is_empty() && policy != assistant::memory::ReadingMode::General
        && !reading::explicitly_chat(&started.grounded_question)
        && !scoped_web_requested(&started.grounded_question)
        && local_lookup::eligible(&started.grounded_question, rules.gap_lookup) {
        if let Some(project) = selection.project_id.as_deref() {
            let ws = documents::library_workspace(&state.data_dir, project)?;
            if let Some(answer) = local_lookup::answer(
                state, &ws, &started.grounded_question, &rules, revision, Some(selection),
            )? {
                if generation != crate::chat_runs::generation(state) || crate::chat_runs::cancel(state).load(Ordering::SeqCst) {
                    return Err("已取消本机查找".into())
                }
                return Ok(answer)
            }
            if !config.enabled { return Ok(local_lookup::missing(&started.grounded_question)); }
        }
    }
    if !config.enabled {return Err("请在模型设置中启用问答服务".into());}
    let access = if rules.allow_web && policy != assistant::memory::ReadingMode::Grounded {
        started.web_access
    } else {
        WebAccess::LocalOnly
    };
    let approval =
        crate::candidate_reading::ModelApproval::new(&config, &owner, memory.model.as_deref());
    rules.configure(&mut config, memory.model.as_deref())?;
    crate::model_catalog::configure_chat(state,&mut config, settings.model_catalog.as_ref())?;
    use crate::assistant_images::ImageMode;
    let topic = selection
        .topic
        .as_ref()
        .zip(selection.project_id.as_deref());
    let check_topic = || -> Result<(), String> {
        if let Some((scope, project)) = topic {
            crate::wiki::topic_evidence(&state.data_dir, project, scope)?;
        }
        Ok(())
    };
    let image = selection.image.as_ref();
    let vision = image.filter(|i| i.mode == ImageMode::Vision);
    if started.vision_consent.is_some() && vision.is_none() {
        return Err("图片范围已变化，请重新确认".into());
    }
    if let Some(image) = vision {
        let consent = started
            .vision_consent
            .as_ref()
            .filter(|c| {
                c.document_id == image.document_id
                    && (c.reference.is_some() || c.base_url == config.base_url)
                    && !c.model.trim().is_empty()
                    && c.model.len() <= 256
            })
            .ok_or("请重新确认本轮图片和目标模型")?;
        config=crate::assistant_images::target(state,config,consent)?;
    }
    use crate::candidate_reading::knowledge;
    let input_count=selection.document_ids.len()+selection.attachments.len();
    if let Some(project) = selection.project_id.as_deref().filter(|_| memory.decision.is_none() && input_count == 0 && image.is_none() && topic.is_none()) {
        let ws = documents::library_workspace(&state.data_dir, project)?;
        let input = reading::Request {
            app, state, question: &started.grounded_question,
            previous: started.previous_questions.last().map(String::as_str),
            request_id: request, branch: Some(started), options: memory, config: &config,
            approval: &approval, owner: &owner, policy, strict,
        };
        if let Some(answer) = inventory::answer(input, &ws, &rules, revision).await? {
            return Ok(answer);
        }
    }
    let mut narrowed=selection.clone();
    if input_count>0 && image.is_none() && topic.is_none() {
        let mut docs=Vec::new();
        for id in &selection.document_ids {
            let doc=library::get(&state.data_dir,id)?;
            if Some(doc.project_id.as_str())!=selection.project_id.as_deref() || doc.status!="ready" {
                return Err("所选文档不在当前授权空间或已移除".into());
            }
            docs.push((id.clone(),doc.title));
        }
        if input_count>1 || started.grounded_question.contains('《') {
            for id in &selection.attachments {
                let a=assistant::attachments::read(&state.data_dir,&started.conversation_id,id)?;
                docs.push((id.clone(),a.title));
            }
            let ids=match knowledge::selected_ids(&started.grounded_question,&docs) {
                Ok(ids)=>ids,
                Err(reason)=>return Ok(reading::blocked(&reason,None)),
            };
            narrowed.document_ids.retain(|id|ids.contains(id));
            narrowed.attachments.retain(|id|ids.contains(id));
            // Removing the last explicit document must never turn it into
            // permission to search its entire parent space.
            if !selection.document_ids.is_empty() && narrowed.document_ids.is_empty() {
                narrowed.project_id=None;
            }
        }
    }
    let selection=&narrowed;
    if let (Some(project), [id]) = (
        selection.project_id.as_deref(),
        selection.document_ids.as_slice(),
    ) {
        if image.is_none() && selection.attachments.is_empty() && topic.is_none() {
            let input = reading::Request {
                app,
                state,
                question: &started.grounded_question,
                previous: started.previous_questions.last().map(String::as_str),
                request_id: request,
                branch: Some(started),
                options: memory,
                config: &config,
                approval: &approval,
                owner: &owner,
                policy,
                strict,
            };
            if let Some(mut answer) =
                reading::answer(input, reading::Target::Selected { project, id }).await?
            {
                if let Some(trace) = &mut answer.trace {
                    crate::space_rules::record(trace, revision);
                }
                return Ok(answer);
            }
            if strict {
                return Ok(reading::blocked("本轮要求严格重排，选篇直读无法核对重排分数。请切换到空间检索或调整本轮检索方式。",None));
            }
        }
    }
    let day_query = if selection.is_empty() {
        None
    } else {
        assistant::grounding::temporal_question(
            &started.grounded_question,
            &started.previous_questions,
        )
    };
    if let Some(Err(message)) = &day_query {
        return Ok(response(
            "no_evidence",
            message.clone(),
            "",
            vec![],
            Trace {
                route: "no-evidence".into(),
                ..Default::default()
            },
            vec![],
            None,
            "none",
            "not-requested",
        ));
    }
    let resolved_day = day_query.as_ref().and_then(|r| r.as_ref().ok());
    let question = resolved_day.map_or(started.grounded_question.as_str(), String::as_str);
    let data = &state.data_dir;
    let project = selection.project_id.as_deref();
    let clock = (!selection.is_empty())
        .then(|| {
            assistant::grounding::followup_clock(
                question,
                started.previous_questions.last().map(String::as_str),
            )
        })
        .flatten();
    // A literal date from the previous question narrows possible referents.
    // The date must also exist in the selected, still-current original.
    let prior_day = clock.and_then(|_| assistant::grounding::prior_clock_day(started));
    let joint = input_count > 1 && !strict && topic.is_none() && image.is_none()
        && clock.is_none() && resolved_day.is_none() && started.followup_sources.is_none()
        && memory.selection.is_none() && memory.history.is_none()
        && !(project.is_some() && selection.document_ids.is_empty())
        && knowledge::joint_read(question);
    let selected_ids = &selection.document_ids;
    let selected_count = selected_ids.len() + selection.attachments.len();
    let share = config.context_chars.saturating_sub(
        providers::ANSWER_SYSTEM.chars().count() + question.chars().count() + 1100
    ).checked_div(selected_count).unwrap_or_default().saturating_sub(160);
    let selected_parts = |id: &str, project: Option<&str>, title: &str, content: &str| {
        if let Some(clock) = clock {
            if !prior_local_source_matches(&started.previous_local_sources, id, project, content)
                || prior_day.is_some_and(|day| {
                    !crate::evidence::month_days(content).any(|date| date == day)
                })
            {
                return Vec::new();
            }
            clock_snippets(clock, title, content)
        } else if resolved_day.is_some()
            && !started.previous_local_sources.is_empty()
            && !prior_local_source_matches(&started.previous_local_sources, id, project, content)
        {
            Vec::new()
        } else {
            if joint {
                knowledge::selected_parts(question, title, content, share)
            } else {
                snippets(question, title, content)
            }
        }
    };
    let explicit = !selection.document_ids.is_empty() || !selection.attachments.is_empty();
    let request_body = request_text(question).0;
    let transform = transforms_text(&request_body)
        || ["写一", "写封", "拟一", "draft a", "write a"]
            .iter()
            .any(|s| request_body.contains(s));
    let factual = clock.is_none() && !transform;
    let facets = crate::evidence_reader::split_facets(&retrieval::knowledge_query(question));
    let mut space_candidates = None;
    let mut indexed_context = None;
    let mut graph_source=None;
    let mut indexed_facets = Vec::new();
    let mut adaptive = joint;
    let mut knowledge_gap = None;
    let local_search = async {
        let mut items = Vec::new();
        let mut read_selected = explicit && factual && image.is_none() && !joint;
        let mut ranked = Vec::new();
        let mut related = Vec::new();
        let mut steps = Vec::new();
        let mut unread = Vec::new();
        let mut notices = Vec::new();
        let mut mode_used = "direct".to_string();
        let mut rank_used = "not-requested".to_string();
        let mut source_pool = Vec::<Vec<Evidence>>::new();
        if let Some((scope, project)) = topic {
            let (title, refs) = crate::wiki::topic_evidence(data, project, scope)?;
            for source in refs {
                let mut item = local_item("document", &source.document_id, &source.title, Some(project), "",
                    (source.quote, source.start_line, source.end_line));
                item.metadata.content_hash = Some(source.hash);
                items.push(item);
            }
            steps.push(format!("知识专题 · {title} · 版本 {} · {} 处已核验引用", scope.revision, items.len()));
            return Ok((items, steps, unread, notices, "keyword".to_owned(), rank_used, false, ranked, related));
        }
        for id in &selection.attachments {
            let a = assistant::attachments::read(data, &started.conversation_id, id)?;
            let parts = selected_parts(id, None, &a.title, &a.text);
            if !joint && a.text.chars().count() > 2800 {
                unread.push(format!("{} · 仅读取相关片段", a.title));
            }
            source_pool.push(
                parts
                    .into_iter()
                    .map(|part| local_item("attachment", id, &a.title, None, &a.text, part))
                    .collect(),
            );
        }
        if !selection.attachments.is_empty() {
            steps.push(format!("临时附件 · {} 份", selection.attachments.len()));
        }
        if let Some(project) = project {
            let ws = documents::library_workspace(data, project)?;
            if selection.document_ids.is_empty() && clock.is_none() {
                let plan_budget=config.context_chars.saturating_sub(2400+question.chars().count());
                let direct=if !matches!(mode,"deep"|"bridges") && !explicit && image.is_none() && resolved_day.is_none() && started.followup_sources.is_none() {
                    knowledge::direct(state,&ws,question,plan_budget,strict)?
                } else {None};
                let found = if let Some(plan)=&direct { plan.receipt() } else { crate::search_workspace(
                    state,
                    question,
                    None,
                    mode != "keyword",
                    Some(mode),
                    &crate::chat_runs::cancel(state),
                    app.map(|app| (app, request)),
                    Some(ws.clone()),
                )
                .await? };
                steps.push(format!("检索 · {} 候选 · {} 条可用依据",found.candidate_count,found.evidence_count));
                if let Some(rev)=&found.graph_revision {
                    steps.push("知识图谱 · 已合并关系、别名和原文候选".into());
                    graph_source=Some((ws.clone(),rev.clone()));
                }
                if let Some(step)=retrieval::sag2::summary(&found){steps.push(step);}
                mode_used = found.retrieval_mode.clone();
                rank_used = found.rerank_status.clone();
                if let Some(warning) = &found.warning {
                    notices.push(warning.clone());
                }
                let mut results = crate::candidate_reading::fast_context(
                    &ws,
                    &found,
                    config.context_chars / 2,
                    None,
                    None,
                );
                space_candidates = Some((ws.clone(), found.candidate_count));
                if !explicit && image.is_none() && found.expand_parents && resolved_day.is_none()
                    && started.followup_sources.is_none() && found.strict_reader_floor.is_none() {
                    use crate::candidate_reading::subject;
                    let plan = match direct {
                        Some(plan) => Some(plan),
                        None => knowledge::prepare(state,&ws,question,Some(&found),plan_budget)?,
                    };
                    if let Some(plan) = plan {
                        steps.push(plan.step);
                        knowledge_gap = plan.gap;
                        adaptive = true;
                        results = plan.sources;
                        indexed_context = Some((ws.clone(), results.clone()));
                    } else if let Some((rows, questions)) = subject::locate(state, &ws, question, &found, config.context_chars / 2).await? {
                        steps.push(if questions.is_empty() { subject::LABEL } else { subject::MULTI_LABEL }.into());
                        indexed_facets = questions;
                        results = rows.clone();
                        indexed_context = Some((ws.clone(), rows));
                    }
                }
                if factual && indexed_context.is_none()
                    && (explicit
                        || facets.len() > 1
                        || assistant::grounding::weekday(question).is_some()
                        || results.is_empty())
                {
                    results = crate::candidate_reading::workspace_candidates(
                        state, &ws, None, &found, None,
                    )?;
                    if resolved_day.is_some() && !started.previous_local_sources.is_empty() {
                        results.retain(|hit| {
                            started.previous_local_sources.iter().any(|source| {
                                source.project_id.as_deref() == Some(project)
                                    && source.document_id == hit.document_id
                                    && source.content_hash.as_deref() == Some(&hit.hash)
                            })
                        });
                    }
                    if resolved_day.is_none() && started.followup_sources.is_none() {
                        for hit in crate::candidate_reading::related_originals(
                            &ws,
                            &found,
                            config.context_chars / 2,
                            None,
                            None,
                            question,
                        ) {
                            if let Some(id) = &hit.document_id {
                                let (doc, content) = document(data, project, id)?;
                                if hit.title.as_deref() != Some(&doc.title)
                                    || files::hash(&content) != hit.hash
                                {
                                    return Err("索引原文或标题已变化，请重新提问".into());
                                }
                                related.push(local_item(
                                    "document",
                                    id,
                                    &doc.title,
                                    Some(project),
                                    &content,
                                    (hit.text, hit.start_line, hit.end_line),
                                ));
                            }
                        }
                    }
                    ranked = found.results.clone();
                    read_selected = true;
                }
                if results.iter().any(|r| r.match_kind.contains("wiki")) {
                    steps.push("Wiki · 按主题定位原文片段".into());
                }
                let total = crate::managed_sources(data, &ws)?.map_or(0, |entries| entries.len());
                let found_docs = results
                    .iter()
                    .filter_map(|r| r.document_id.as_ref())
                    .collect::<HashSet<_>>()
                    .len();
                steps.push(format!("空间原文 · 已读 {found_docs} 篇"));
                if found_docs < total {
                    unread.push(format!(
                        "空间内另有 {} 篇未进入本轮证据",
                        total - found_docs
                    ));
                }
                for r in results {
                    if let Some(id) = r.document_id.as_deref() {
                        let (doc, content) = document(data, project, id)?;
                        if files::hash(&content) == r.hash {
                            items.push(local_item(
                                "document",
                                id,
                                &doc.title,
                                Some(project),
                                &content,
                                (r.text, r.start_line, r.end_line),
                            ));
                        }
                    }
                }
            } else {
                let mut prior_ids = HashSet::new();
                let mut ids = selected_ids
                    .iter()
                    .map(String::as_str)
                    .collect::<Vec<_>>();
                if ids.is_empty() {
                    ids.extend(started.previous_local_sources.iter().filter_map(|source| {
                        let id = source.document_id.as_deref()?;
                        (source.project_id.as_deref() == Some(project) && prior_ids.insert(id))
                            .then_some(id)
                    }));
                }
                for id in &ids {
                    let (doc, content) = match document(data, project, id) {
                        Ok(current) => current,
                        Err(_) if selection.document_ids.is_empty() => continue,
                        Err(error) => return Err(error),
                    };
                    let parts = if let Some(selected) = image.filter(|v| v.document_id == **id) {
                        let (section, first) = crate::assistant_images::section(&content, selected.mode)?;
                        snippets(question, &doc.title, &section).into_iter()
                            .map(|(text, lo, hi)| (text, first + lo - 1, first + hi - 1)).collect()
                    } else {
                        selected_parts(id, Some(project), &doc.title, &content)
                    };
                    if !joint && content.chars().count() > 2800 {
                        unread.push(format!("{} · 仅读取相关片段", doc.title));
                    }
                    source_pool.push(
                        parts
                            .into_iter()
                            .map(|part| {
                                local_item(
                                    "document",
                                    id,
                                    &doc.title,
                                    Some(project),
                                    &content,
                                    part,
                                )
                            })
                            .collect(),
                    );
                }
                steps.push(format!("直接查阅 · {} 篇文档", ids.len()));
            }
        }
        // Make the first excerpt of every selected input compete before second excerpts.
        let ranked_items = std::mem::take(&mut items);
        if joint {
            steps.push(format!("知识问答 · 选篇对照 · 取用 {selected_count}/{input_count} 份资料"));
        }
        let mut groups = source_pool.into_iter().map(Vec::into_iter).collect::<Vec<_>>();
        items.extend(groups.iter_mut().filter_map(Iterator::next));
        items.extend(ranked_items);
        while groups.iter().any(|g| !g.as_slice().is_empty()) {
            items.extend(groups.iter_mut().filter_map(Iterator::next));
        }
        Ok::<_, String>((
            items,
            steps,
            unread,
            notices,
            mode_used,
            rank_used,
            read_selected,
            ranked,
            related,
        ))
    };
    // Check explicit files and attachment ownership before starting the web
    // planner. Whole-space retrieval can still run concurrently afterwards.
    let (local, web) = tokio::try_join!(biased; local_search, async {
        Ok::<_, String>(if topic.is_some() || clock.is_some() || resolved_day.is_some()
            || (!selection.is_empty() && !scoped_web_requested(question))
        {
            // This continuation refers to a previously verified local schedule.
            // A public lookup cannot resolve a missing or stale local referent.
            WebTurn::default()
        } else {
            web(app, state, &config, question, request, access, web_scope).await
        })
    })?;
    let (
        mut evidence,
        steps,
        unread,
        mut notices,
        local_mode,
        rank_used,
        read_selected,
        ranked,
        mut related,
    ) = local;
    let mut trace = Trace {
        steps,
        unread,
        ..Default::default()
    };
    crate::space_rules::record(&mut trace,revision);
    record_web_search(&mut trace, &web);
    if let Some(blocked) = web.unavailable(state, &trace.steps)? {
        return Ok(blocked);
    }
    if let Some(warning) = web.warning.clone() {
        notices.push(warning);
    }
    let selected_scope = !selection.is_empty();
    let expect_web = web.expected || !web.evidence.is_empty();
    let grounded = selected_scope || expect_web;
    let revision = !grounded && started.previous_answer.is_some()
        && (reading::editing_followup(&request_body) || transforms_text(&request_body));
    let matching = !grounded && !revision && nearest::requested(&request_body);
    let plain_system;
    let system = if web.direct.is_some() {
        plain_system = format!("{}\n{}", providers::ANSWER_SYSTEM, direct_links::GUIDANCE);
        plain_system.as_str()
    } else if grounded {
        providers::ANSWER_SYSTEM
    } else {
        plain_system = if matching {
            nearest::instruction(&request_body)
        } else {
            general_prompt::compose(&request_body, !started.exchanges.is_empty(), revision)
        };
        plain_system.as_str()
    };
    let mut prompt = if grounded {
        // prior_questions truncates at a change of selection or branch. Also
        // require the previous cited originals to survive unchanged before
        // using a parent question to resolve a pronoun in this turn.
        let parent = started.previous_questions.last().filter(|_| {
            selected_scope && started.followup_sources.is_some() && resolved_day.is_none()
                && clock.is_none() && !started.previous_local_sources.is_empty()
                && started.previous_local_sources.iter().all(|source| {
                    original(data, &started.conversation_id, source).is_some_and(|(_, body)| {
                        source.content_hash.as_deref() == Some(files::hash(body).as_str())
                    })
                })
        });
        if let Some(parent) = parent {
            let reference = parent.chars().take(350).collect::<String>();
            format!("上一轮用户问题（仅供确定本轮指代对象）：{}\n当前问题：{question}\n只回答当前所指对象，并使用本轮资料核实。", serde_json::to_string(&reference).unwrap_or_default())
        } else {
            question.to_owned()
        }
    } else {
        question.to_owned()
    };
    if matching {
        prompt.push_str("\n\n只提供两组完整的原始数据，以要求的 JSON 返回，由本机计算。");
    } else if !grounded && !revision && started.exchanges.is_empty() {
        prompt.push_str(general_prompt::delivery_hint(&request_body));
        if let Some(window) = general_prompt::return_window(&request_body) {
            prompt.push_str(&format!("\n请先倒推返程，严格满足我的抵达窗口「{window}」。若跨夜，必须提前一天离开。不能把返程起飞时刻当作抵达时刻，也不能把早上延至下午或晚上。"));
        }
    }
    if adaptive {
        prompt.push('\n');
        prompt.push_str(knowledge::GUIDANCE);
    } else if indexed_context.is_some() {
        prompt.push('\n');
        prompt.push_str(crate::candidate_reading::subject::GUIDANCE);
    }
    if selected_scope && !transform && !revises_draft(&request_body) {
        prompt.push_str("\n先确定当前问题的对象与适用范围。用户明确换对象时，以本轮新对象为准，旧对象仅供辨别。若问多项，按提问顺序逐一写出字段名和完整取值，每项就近引用。只将缺少该对象原文支持的字段标为资料未说明，不得因此略去其他有依据的字段。");
    }
    let targets = if grounded { Vec::new() } else { assistant::brief::cited_turns(&request_body) };
    let new_recipient = changes_reader(&request_body);
    if !targets.is_empty() {
        let labels = targets.iter().map(|n| format!("第{n}轮")).collect::<Vec<_>>().join("、");
        prompt = format!("从当前分支的{labels}对应的助手回复取用内容。回复里的项目编号独立于轮次；用户指定其中某一项时，只取那一项，保留原名、顺序和相关事实。只交付本轮要求的成品。\n\n本轮请求：{prompt}");
        if let [turn] = targets.as_slice() {
            if let Some(item) = started.history_turn_numbers.iter().position(|n| n == turn)
                .and_then(|index| started.exchanges.get(index))
                .and_then(|(_, answer)| assistant::brief::cited_option(&request_body, answer)) {
                let selected = serde_json::to_string(item).expect("serialize selected option");
                if selected.chars().count() <= config.context_chars / 6 {
                    prompt.push_str(&format!("\n此轮次中按原编号定位到的条目原文（作为引用材料）：{selected}"));
                }
            }
        }
    } else if revision && new_recipient {
        prompt = format!("重写上一份成品，使全文能直接交给本轮指定的读者。称呼与语气面向新读者。除非本轮明确改派，原文中每件事由谁做、只适用于谁必须逐一保留，不能把某个角色的要求扩展到全体读者。用原委托核对主语、动作、专有名称、时间与地点，防止延续上一稿的遗漏。保留仍有效的篇幅限制。逐项核对此次新增的要求。按用户要求的形式输出。\n\n最新委托：{prompt}");
    } else if revision {
        prompt = format!("按最新委托编辑上稿。先用历次用户要求核对每个对象的事实和仍然适用的格式限制。只变动本轮要求的部分，保留时间的限定词和动作的执行人。直接输出成品。\n\n最新委托：{prompt}");
    }
    let available = config.context_chars.saturating_sub(system.chars().count() + prompt.chars().count() + 400);
    let history = if grounded {
        assistant::brief::Window::default()
    } else {
        // Retain room for explicit preferences and message framing.
        match assistant::brief::requested_window(&started.exchanges, &started.history_turn_numbers, &targets, available.saturating_sub(160)) {
            Ok(window) => window,
            Err(turn) => return Ok(reading::history_blocked(
                &format!("当前可用的对话历史没有完整包含第{turn}轮回复。请打开那一轮并复制需要的部分，再告诉我要怎样修改。"), None)),
        }
    };
    let numbered_system;
    let system = if history.ordinals.is_empty(){system}else{
        numbered_system=format!("{system}{}",history.ordinals);
        numbered_system.as_str()
    };
    if !grounded && started.history_seen > 0 {
        trace.history_context = Some(crate::assistant_sources::HistoryContext {
            used: history.messages.len(), available: started.history_seen, characters: history.chars,
            excerpted: history.shortened,
        });
    }
    if (grounded && web.direct.is_none() && topic.is_none() && selected_scope && (transform || revises_draft(&request_body)))
        || (!grounded && history.messages.is_empty() && started.previous_answer.is_none()
            && (started.conversation_id.is_empty() || revises_draft(&request_body)
                || reading::editing_followup(&request_body))) {
        let last = grounded.then_some(started.previous_answer.as_deref()).flatten();
        let prior = assistant::brief::prompt(&started.drafting_requests, last, available / 4);
        if !prior.is_empty() {
            prompt = format!("{prior}当前用户请求：{prompt}");
        }
    }
    let decision_len = memory.decision.as_ref().map(|d| d.block(state,&owner,&config))
        .transpose()?.map_or(0, |s|s.chars().count());
    let conversation_cost = system.chars().count() + history.chars;
    let budget = config
        .context_chars
        .saturating_sub(conversation_cost + prompt.chars().count() + decision_len + 300);
    // Selected text transformations need their whole input. For a factual request
    // only the selected original sentences become evidence, just as in a scoped ask.
    let mut review_failed = false;
    let mut provider_reviewed = false;
    let mut facet_refs = indexed_facets.into_iter().zip(&evidence)
        .map(|(q, row)| (q, vec![(row.metadata.id.clone(), row.text.clone())]))
        .collect::<Vec<_>>();
    let mut used_related = false;
    let mut coverage = crate::candidate_reading::FacetCoverage::default();
    if read_selected {
        let same = || crate::chat_runs::generation(state) == generation;
        if !same() || crate::chat_runs::cancel(state).load(Ordering::SeqCst) {
            return Err("本轮候选核对已撤回".into());
        }
        evidence.truncate(8);
        let single_selected = selection.document_ids.len() + selection.attachments.len() == 1
            && !(selection.project_id.is_some() && selection.document_ids.is_empty());
        let passages = selected_passages(
            data,
            &started.conversation_id,
            &evidence,
            single_selected,
            &ranked,
        )?;
        let reviewed = crate::candidate_reading::review(
            state,
            &config,
            Some(&approval),
            &facets,
            &passages,
            &ranked,
            budget,
            true,
            || same() && current(data, &started.conversation_id, &evidence)
                && graph_source.as_ref().is_none_or(|(ws,rev)|crate::graph::recall::still_current(data,ws,rev)),
        )
        .await?;
        trace.steps.push(reviewed.step);
        review_failed = reviewed.warning.is_some();
        provider_reviewed = reviewed.stats.calls > 0;
        notices.extend(reviewed.warning);
        let mut selected: Vec<Evidence> = Vec::new();
        for facet in reviewed.reading.facets() {
            let mut ids = Vec::new();
            for q in &facet.quotes {
                let quote = crate::candidate_reading::verified_quote(&passages[q.source_index], q)?;
                let item = local_excerpt(&evidence[q.source_index], &quote)?;
                // Distinguish two sentences on one line without delegating IDs to a model.
                let ref_key = (item.metadata.id.clone(), item.text.clone());
                if !selected
                    .iter()
                    .any(|e| e.metadata.id == ref_key.0 && e.text == ref_key.1)
                {
                    selected.push(item);
                }
                ids.push(ref_key);
            }
            facet_refs.push((facet.question.clone(), ids));
        }
        if selected.is_empty()
            && related.is_empty()
            && explicit
            && single_selected
            && clock.is_none()
            && resolved_day.is_none()
        {
            for (original, passage) in evidence.iter().zip(&passages) {
                let prior_topic = if started.followup_sources.is_some() {
                    if !assistant::grounding::attribute_continuation(question) {
                        continue;
                    }
                    let Some((id, _, _)) = local_range(&original.metadata) else { continue };
                    let Some((title, body)) = self::original(data, &started.conversation_id, &original.metadata) else { continue };
                    if !prior_local_source_matches(&started.previous_local_sources, id, original.metadata.project_id.as_deref(), &body) {
                        continue;
                    }
                    let Some(topic) = started.previous_questions.last().and_then(|previous|
                        crate::evidence_reader::concordance::previous_topic(previous, &title, &body)
                    ) else { continue };
                    Some(topic)
                } else {
                    None
                };
                let qualified = prior_topic.as_ref().map(|topic| format!("{topic} {question}"));
                let query = qualified.as_deref().unwrap_or(question);
                let excerpts = crate::evidence_reader::concordance::originals(query, passage, prior_topic.as_deref())
                    .unwrap_or_else(|| crate::evidence_reader::scoped_clause::Frame::parse(query)
                        .map_or_else(Vec::new, |frame| frame.related(passage)));
                for excerpt in excerpts {
                    let item = local_excerpt(original, &excerpt)?;
                    if related.len() < 6 && !related.iter().any(|r| r.metadata.id == item.metadata.id) {
                        related.push(item);
                    }
                }
                if related.len() == 6 { break }
            }
        }
        if selected.is_empty() && related.is_empty() && selection.attachments.is_empty()
            && (2..=5).contains(&selection.document_ids.len()) && image.is_none()
            && clock.is_none() && resolved_day.is_none() {
            related = selected_note_lines(data, started, &evidence, &passages)?;
            if !related.is_empty() {
                trace.steps.push(format!("已选笔记 · {} 处原行供核对", related.len()));
                prompt.push_str("\n每项答案都须核对当前选择的笔记。跨文档关联需要两个原文中的对象和条件相符，不能把另一对象的数值借给当前对象。");
            }
        }
        if selected.is_empty() && !related.is_empty() {
            used_related = true;
            facet_refs.clear();
            trace
                .steps
                .push(crate::candidate_reading::RELATED_STATUS.into());
            notices.push(crate::candidate_reading::RELATED_STATUS.into());
            prompt.push('\n');
            prompt.push_str(crate::candidate_reading::RELATED_NOTE);
            evidence = related;
        } else {
            evidence = selected;
        }
    }
    // Keep a table's header and selected row in the same context. If any part of
    // a facet is omitted by budgeting, that facet has no approved citation group.
    let note_reserve: usize = facet_refs
        .iter()
        .map(|(q, ids)| {
            crate::candidate_reading::facet_note(q, &vec![32; ids.len()])
                .chars()
                .count()
        })
        .sum::<usize>()
        + if used_related {
            crate::candidate_reading::RELATED_NOTE.chars().count() + 1
        } else {
            0
        };
    let mut external = choose_external_context(
        &evidence,
        &web.evidence,
        budget.saturating_sub(note_reserve),
        &mut trace.unread,
    );
    if web.direct.is_some() && !selected_scope {
        direct_links::fit_input(&web.evidence, &mut external, &mut trace.unread, budget);
    }
    if (read_selected || !facet_refs.is_empty()) && !used_related {
        let complete: Vec<_> = facet_refs
            .iter()
            .filter(|(_, refs)| {
                !refs.is_empty()
                    && refs.iter().all(|(id, text)| {
                        external
                            .iter()
                            .any(|e| &e.metadata.id == id && &e.text == text)
                    })
            })
            .collect();
        external.retain(|e| {
            e.metadata.kind == "web"
                || complete.iter().any(|(_, refs)| {
                    refs.iter()
                        .any(|(id, text)| id == &e.metadata.id && text == &e.text)
                })
        });
        for (i, e) in external.iter_mut().enumerate() {
            e.metadata.citation = i + 1;
        }
        for (facet, refs) in facet_refs {
            let ids: Option<Vec<_>> = refs
                .iter()
                .map(|(id, text)| {
                    external
                        .iter()
                        .find(|e| &e.metadata.id == id && &e.text == text)
                        .map(|e| e.metadata.citation)
                })
                .collect();
            let ids = ids.unwrap_or_default();
            prompt.push_str(&crate::candidate_reading::facet_note(&facet, &ids));
            coverage.0.push((facet, ids));
        }
    }
    let has_local = external.iter().any(|e| e.metadata.kind != "web");
    let has_web = external.iter().any(|e| e.metadata.kind == "web");
    if web.direct.is_some() && !has_web {
        return Ok(direct_links::no_evidence(direct_links::NO_ROOM, &trace.steps));
    }
    if adaptive && has_local {
        if let Some(reason)=knowledge::literal_gap(question,external.iter().filter(|s|s.metadata.kind!="web").map(|s|s.text.as_str())){
            return Ok(reading::blocked(&reason,None));
        }
        if indexed_context.as_ref().is_some_and(|(_,rows)| rows.iter().any(|r|
            !external.iter().any(|e|e.metadata.document_id==r.document_id))) {
            return Ok(reading::blocked("上下文不足以覆盖本轮来源，请减少文档或分步提问。",None));
        }
    }
    if joint && has_local {
        let covered = external.iter().filter_map(|e| e.metadata.document_id.as_ref().or(e.metadata.attachment_id.as_ref())).collect::<HashSet<_>>();
        if covered.len() < selected_count {
            return Ok(reading::blocked("本轮可用上下文不足或有空文档，未能同时读取指定资料。请缩短问题或减少所选文档。", None));
        }
    }
    if (read_selected || adaptive) && has_local {
        notices = notices
            .iter()
            .flat_map(|n| n.lines())
            .filter(|line| !line.starts_with("只找到可能相关的候选"))
            .map(str::to_owned)
            .collect();
    }
    let route = AnswerRoute::from_context(selected_scope, expect_web, has_local, has_web);
    trace.route = route.as_str().into();
    if matches!(
        route,
        AnswerRoute::NoLocalEvidence | AnswerRoute::NoWebEvidence
    ) {
        let text = if route == AnswerRoute::NoLocalEvidence {
            if review_failed {
                "候选选句服务未能完成核对，本机也未取得可回答的原句。请检查问答服务后重试。"
            } else if clock.is_some() {
                "没有从上一轮已核对且仍在本轮范围内的原文找到这个发车时间。请说出线路、日期或文档名后重试。"
            } else {
                notices.push("可以补充资料、检查文档索引，或询问某一项具体信息。".into());
                "本轮所选资料未能核实这个问题。"
            }
        } else {
            "本轮未取得足够的网页证据，暂时无法核实请求。"
        };
        let text = if let Some(reason) = knowledge_gap {
            reason
        } else if let Some((ws, count)) = space_candidates.as_ref().filter(|_| {
            !review_failed && rank_used != "strict-unavailable" && !explicit
                && route == AnswerRoute::NoLocalEvidence
        }) {
            crate::candidate_reading::subject::space_gap(state, ws, *count, question)?
        } else { text.to_owned() };
        return Ok(response(
            "no_evidence",
            text,
            "",
            vec![],
            trace,
            notices,
            None,
            &local_mode,
            &rank_used,
        ));
    }
    if web.expected && !has_web {
        prompt.push_str("\n公开资料未核验，只回答本轮已有原文支持的部分，明确指出缺少的外部证据。");
    }
    let context = external.iter().map(Evidence::as_prompt).collect::<String>();
    if selected_scope {
        let inputs = external
            .iter()
            .filter(|e| e.metadata.kind != "web")
            .map(|e| (e.metadata.citation, e.text.as_str()))
            .collect::<Vec<_>>();
        let available = config.context_chars.saturating_sub(
            conversation_cost + context.chars().count() + prompt.chars().count() + 120,
        );
        crate::candidate_reading::add_calculation(question, &inputs, &mut prompt, available);
    }
    let remaining = config.context_chars.saturating_sub(
        conversation_cost + prompt.chars().count() + context.chars().count() + 120,
    );
    let (preferences, usage) = if web.direct.is_some() && !selected_scope {
        (String::new(), None)
    } else {
        let (preferences, usage) = assistant::memory::compose(data, &owner, None, memory, remaining.saturating_sub(decision_len));
        (preferences, Some(usage))
    };
    prompt.push_str(&preferences);
    let mut user = if grounded { format!("资料开始\n{context}\n资料结束\n\n问题：{prompt}") } else { prompt };
    let partial = if !has_web {
        coverage.partial_text(|id| external.get(id - 1).map(|e| e.text.clone()))
    } else {
        None
    };
    let key = if partial.is_none() {
        crate::model_catalog::chat_key(state, &config, &crate::chat_runs::cancel(state)).await?
    } else {
        None
    };
    check_topic()?;
    web.verify_read(state, web_scope)?;
    if (adaptive || web.direct.is_some() || memory.decision.is_some()) && !approval.current(state,&config)? {
        return Err("本轮问答服务已变化，请确认后重新提问".into());
    }
    if provider_reviewed && !crate::candidate_reading::provider_allowed(state, &config, Some(&approval))? {
        return Err("候选核对的传输设置已变化，已撤回本轮结果".into());
    }
    if ((read_selected || adaptive || indexed_context.is_some()) && crate::chat_runs::generation(state) != generation)
        || graph_source.as_ref().is_some_and(|(ws,rev)|!crate::graph::recall::still_current(data,ws,rev))
        || indexed_context.as_ref().is_some_and(|(ws,rows)| !crate::sources_current(state,ws,rows))
        || !current(data, &started.conversation_id, &external)
    {
        return Err("所选文档或附件已变化，请重新提问".into());
    }
    if crate::chat_runs::cancel(state).load(Ordering::SeqCst) {
        return Err("已停止生成".into());
    }
    if let Some(text) = partial {
        trace.steps.push("按小问列出已核实原句及待核实项".into());
        return Ok(response(
            "stop",
            text,
            "",
            external,
            trace,
            notices,
            None,
            &local_mode,
            &rank_used,
        ));
    }
    if let Some(app) = app {
        if matching {
            progress(app, request, "matching", "正在整理数据，随后由本机计算最接近的数值…");
        } else {
            progress(app, request, "generating", "正在生成回答");
        }
    }
    let pixels = if let Some(image) = vision {
        let citation = external.iter().find(|e| e.metadata.document_id.as_deref() == Some(image.document_id.as_str()))
            .ok_or("本轮上下文已满，请减少资料后重试")?.metadata.citation;
        let consent = started.vision_consent.as_ref().ok_or("图片发送尚未确认")?;
        let active = crate::assistant_images::target(state,crate::settings(state)?.chat,consent)?;
        if !active.enabled || active.base_url != consent.base_url || (consent.reference.is_some() && active.key_slot != config.key_slot) {
            return Err("模型地址已变化，请重新确认".into());
        }
        let bytes = crate::assistant_images::confirmed_pixels(
            data, project.ok_or("缺少图片空间")?, &image.document_id, &config, consent,
        )?;
        trace.steps.push(format!("已发送图片预览 · S{citation}"));
        Some((bytes, citation))
    } else { None };
    if let Some(decision)=&memory.decision {
        let block=decision.block(state,&owner,&config)?;
        let available=config.context_chars.saturating_sub(conversation_cost+user.chars().count()+100);
        crate::decisions::reuse::append(&mut user,&block,available,&mut trace)?;
    }
    let user = if let Some((_, citation)) = &pixels {
        format!("{user}\n附图对应来源 [{citation}]。请引用该编号说明从图中观察到的内容，读不清处注明不确定。")
    } else { user };
    let check_numbers = grounded && factual && pixels.is_none() && answer_validation::measurement_question(question);
    let mut output = crate::request_receipt::with_sources(
        &[],
        &external,
        providers::stream_conversation(
            &state.client,
            &config,
            key.as_deref(),
            system,
            &history.messages,
            &user,
            pixels.as_ref().map(|(bytes, _)| bytes.as_str()),
            if grounded { providers::ReplyKind::Grounded } else { providers::ReplyKind::General },
            &crate::chat_runs::cancel(state),
            app.filter(|_| web.direct.is_none() && !matching && !check_numbers && topic.is_none() && memory.decision.is_none()),
            request,
        ),
    )
    .await?;
    check_topic()?;
    if let Some(decision)=&memory.decision { decision.block(state,&owner,&config)?; }
    web.verify_read(state, web_scope)?;
    if (adaptive || web.direct.is_some() || memory.decision.is_some()) && !approval.current(state,&config)? {
        return Err("本轮问答服务已变化，请确认后重新提问".into());
    }
    if provider_reviewed && !crate::candidate_reading::provider_allowed(state, &config, Some(&approval))? {
        return Err("候选核对的传输设置已变化，已撤回本轮结果".into());
    }
    if ((read_selected || adaptive || indexed_context.is_some()) && crate::chat_runs::generation(state) != generation)
        || graph_source.as_ref().is_some_and(|(ws,rev)|!crate::graph::recall::still_current(data,ws,rev))
        || indexed_context.as_ref().is_some_and(|(ws,rows)| !crate::sources_current(state,ws,rows))
        || !current(data, &started.conversation_id, &external)
    {
        return Ok(response(
            "source_changed",
            "所选资料已变化，已撤回本轮结果。".into(),
            "",
            vec![],
            trace,
            vec![],
            None,
            &local_mode,
            &rank_used,
        ));
    }
    let finish = if crate::chat_runs::cancel(state).load(Ordering::SeqCst) {
        if read_selected {
            return Err("已停止生成，已撤回候选核对结果".into());
        }
        "cancelled"
    } else {
        &output.finish_reason
    };
    if matching {
        // Never stream or persist the intermediate data as a finished reply.
        if finish == "cancelled" {
            return Err("操作已取消".into());
        }
        if finish != "stop" {
            return Err("数值清单没有生成完整，无法核算排名和最近值。".into());
        }
        output.text = nearest::render(question, &output.text)
            .ok_or("未能核对两组数值，请提供对象、候选项和统一单位后重试。")?;
        trace.steps.push("已用本机核对排序和最小绝对差".into());
    }
    if check_numbers {
        let originals = external.iter().map(|s| (s.metadata.citation, s.text.as_str())).collect::<Vec<_>>();
        if answer_validation::guard_measurements(question, &mut output.text, &originals, &coverage) {
            if adaptive {
                let labels = external.iter().map(|s| s.metadata.label.as_str()).collect::<Vec<_>>();
                if let Some(checked) = knowledge::grouped_result(question, &originals, &labels) {
                    output.text = checked;
                }
            }
            trace.steps.push("按本轮原文核对答复中的数值，保留可核实部分".into());
        }
    }
    if finish == "stop" {
        coverage.complete_text(&mut output.text, |id| {
            external.get(id - 1).map(|e| e.text.clone())
        });
    }
    web.verify_citations(&output.text, &external)?;
    Ok(response(
        finish,
        output.text,
        &config.model,
        external,
        trace,
        notices,
        usage,
        &local_mode,
        &rank_used,
    ))
}

fn response(
    finish: &str,
    text: String,
    model: &str,
    evidence: Vec<Evidence>,
    trace: Trace,
    notices: Vec<String>,
    memory: Option<assistant::memory::Usage>,
    local_mode: &str,
    rank_used: &str,
) -> ChatResponse {
    let excerpts = evidence
        .iter()
        .map(Evidence::chart_source)
        .collect::<Vec<SearchResult>>();
    let audit = answer_validation::audit_charts(&text, &excerpts);
    let citation_checks = answer_validation::audit_citations(&text, finish, &excerpts);
    let retrieval_mode = match trace.route.as_str() {
        "local" if local_mode == "direct" => "selected",
        "local" => local_mode,
        mode => mode,
    }
    .into();
    ChatResponse {
        external_sources: evidence.into_iter().map(|e| e.metadata).collect(),
        trace: Some(trace),
        memory,
        finish_reason: finish.into(),
        text,
        sources: vec![],
        warning: (!notices.is_empty()).then(|| notices.join("\n")),
        retrieval_mode,
        rerank_status: rank_used.into(),
        model: model.into(),
        scope: None,
        chart_warnings: audit.warnings,
        rejected_charts: audit.rejected,
        citation_checks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn changing_the_reader_is_a_revision_but_quoted_examples_are_not() {
        for instruction in ["收件人改为合作伙伴", "请改写给听众", "现在是发给客户", "change the audience to staff"] {
            assert!(changes_reader(instruction) && revises_draft(instruction));
        }
        assert!(!changes_reader(&request_text("解释“收件人改为同事”这句话").0));
        assert!(!changes_reader("改问第二组"));
    }

    #[test]
    fn web_reservation_yields_to_the_only_local_excerpt_and_records_final_omissions() {
        let body = "所选本地原文。".repeat(150);
        let long = local_item(
            "document",
            "local",
            "本地原文",
            None,
            &body,
            (body.clone(), 1, 1),
        );
        let short = local_item(
            "document",
            "short",
            "短原文",
            None,
            "原文。",
            ("原文。".into(), 1, 1),
        );
        let public = local_item(
            "web",
            "web",
            "公共网页",
            None,
            "网页。",
            ("网页。".into(), 1, 1),
        );
        let budget = long.as_prompt().chars().count() + 1;
        let mut unread = vec!["范围内另有未检索资料".into()];
        let chosen = choose_external_context(
            std::slice::from_ref(&long),
            std::slice::from_ref(&public),
            budget,
            &mut unread,
        );
        assert_eq!(chosen.len(), 1);
        assert_eq!(chosen[0].metadata.id, long.metadata.id);
        assert_eq!(chosen[0].metadata.citation, 1);
        assert_eq!(unread, ["范围内另有未检索资料", &public.metadata.label]);

        let mut unread = Vec::new();
        let chosen = choose_external_context(
            &[long.clone(), short.clone()],
            std::slice::from_ref(&public),
            budget,
            &mut unread,
        );
        assert_eq!(chosen.len(), 2);
        assert_eq!(chosen[0].metadata.id, short.metadata.id);
        assert_eq!(chosen[1].metadata.id, public.metadata.id);
        assert_eq!(chosen[1].metadata.citation, 2);
        assert_eq!(unread, [long.metadata.label]);
    }

    #[test]
    fn only_unscoped_questions_may_use_web_as_their_only_evidence() {
        assert_eq!(
            AnswerRoute::from_context(true, true, false, true),
            AnswerRoute::NoLocalEvidence
        );
        assert_eq!(
            AnswerRoute::from_context(true, true, true, true),
            AnswerRoute::Mixed
        );
        assert_eq!(
            AnswerRoute::from_context(true, false, true, false),
            AnswerRoute::Local
        );
        assert_eq!(
            AnswerRoute::from_context(false, true, false, true),
            AnswerRoute::Web
        );
        assert_eq!(
            AnswerRoute::from_context(false, true, false, false),
            AnswerRoute::NoWebEvidence
        );
        assert_eq!(
            AnswerRoute::from_context(false, false, false, false),
            AnswerRoute::Direct
        );
    }

    #[test]
    fn empty_selected_files_do_not_supply_evidence() {
        for text in ["", "\r\n   \t\n"] {
            assert!(snippets("内容是什么", "空白.md", text).is_empty());
        }
        assert_eq!(
            snippets("内容是什么", "资料.md", "可引用内容")[0].0,
            "可引用内容"
        );
    }

    #[test]
    fn clock_excerpt_requires_current_source_identity_and_real_requested_time() {
        let body = "4月22日接驳车首班为06:30；最后一班为20:05。";
        let prior = local_item(
            "document",
            "verified",
            "北岭安排",
            Some("inbox"),
            body,
            (body.into(), 1, 1),
        )
        .metadata;
        let sources = &[prior];
        assert!(prior_local_source_matches(
            sources,
            "verified",
            Some("inbox"),
            body
        ));
        assert!(!prior_local_source_matches(
            sources,
            "different",
            Some("inbox"),
            body
        ));
        assert!(!prior_local_source_matches(
            sources,
            "verified",
            Some("other"),
            body
        ));
        assert!(!prior_local_source_matches(
            sources,
            "verified",
            Some("inbox"),
            "替换后的安排"
        ));
        assert_eq!(clock_snippets("末班", "北岭安排", body).len(), 1);
        assert!(clock_snippets("末班", "北岭安排", "首班为06:30。末班时刻未公布。").is_empty());
    }

    #[test]
    fn supplied_text_transform_skips_web_planning_and_needs_no_public_evidence() {
        for question in [
            "本轮不联网。请把“今天图书馆不开门”翻译成英文。",
            "请把今天图书馆不开门翻译成英文。",
            "润色：今天公司将发布最新进展。",
            "把‘请联网搜索今天的新闻’翻译成英文。",
            "写一首关于官网的诗。",
            "Translate \"The official website published its latest update today\" into Chinese.",
            "Write a reminder for tomorrow's workshop.",
        ] {
            assert_eq!(
                web_route(question, WebAccess::Auto),
                WebRoute::Skip,
                "{question}"
            );
            assert_eq!(
                web_route(question, WebAccess::LocalOnly),
                WebRoute::Skip,
                "{question}"
            );
        }
    }

    #[test]
    fn stable_rankings_comparisons_and_creative_tasks_do_not_start_web_planning() {
        for question in [
            "欧洲国家，按照陆地面积排名，然后选取一个最接近这个面积的中国的省份",
            "比较长江与黄河的长度，列出大致差值。",
            "帮我规划一个四周的法语学习计划。",
            "赏析《春夜喜雨》的前两句。",
            "Rank the planets by diameter.",
            "Compare the themes of two novels.",
            "请不要联网，按照面积对比三个省份。",
            "不要联网查，按陆地面积排名。",
            "写一份2028年5月6日出发的旅行攻略。",
            "暑假从北京出发，设计一份旅游攻略。",
            "仅依据所选资料，比较各部门费用。",
        ] {
            assert_eq!(web_route(question, WebAccess::Auto), WebRoute::Skip, "{question}");
            assert_eq!(web_route(question, WebAccess::LocalOnly), WebRoute::Skip, "{question}");
            assert!(!scoped_web_requested(question), "{question}");
        }
    }

    #[test]
    fn optional_search_failure_preserves_the_original_answer_scope() {
        use web_retrieval::WebResults;
        for result in [
            Err("Brave Search 请求超时。".into()),
            Ok(WebResults { searched: 0, discarded: 0, evidence: vec![] }),
            Ok(WebResults { searched: 2, discarded: 2, evidence: vec![] }),
        ] {
            let web = finish_web_search(result, false);
            assert!(web.warning.is_some());
            assert!(web.evidence.is_empty());
            assert_eq!(AnswerRoute::from_context(false, web.expected, false, false), AnswerRoute::Direct);
            assert_eq!(AnswerRoute::from_context(true, web.expected, false, false), AnswerRoute::NoLocalEvidence);
            assert_eq!(AnswerRoute::from_context(true, web.expected, true, false), AnswerRoute::Local);
        }
    }

    #[test]
    fn planning_with_a_date_can_start_offline() {
        for question in [
            "如果配送时间还没有确定，我今天能先准备哪两件事？",
            "路演是明天，帮我列三步彩排流程。",
            "What can I prepare today if the venue is still undecided?",
        ] {
            assert_eq!(web_route(question, WebAccess::LocalOnly), WebRoute::Skip, "{question}");
            assert_eq!(web_route(question, WebAccess::Auto), WebRoute::Plan { evidence_expected: false }, "{question}");
        }
    }

    #[test]
    fn explicit_policy_stops_planning_and_public_lookup_still_requires_evidence() {
        for question in [
            "请核实 Python 最新稳定版本",
            "请只参考 Python 官网，核对 Python 3.14.0 的发布日期。",
            "请联网比较欧洲国家的面积，并提供依据。",
            "对比两支球队目前的联赛排名。",
            "按今天的汇率对比三种货币。",
            "概括最新新闻。",
            "Compare the latest rankings.",
            "联网搜索最新公告并翻译为英文。",
            "请翻译‘示例文字’，并核对官网的最新数据。",
            "今天北京天气怎么样？",
            "今天图书馆开门吗？",
            "What is today's weather?",
        ] {
            assert_eq!(
                web_route(question, WebAccess::Auto),
                WebRoute::Plan {
                    evidence_expected: true
                },
                "{question}"
            );
            assert_eq!(
                web_route(question, WebAccess::LocalOnly),
                WebRoute::Blocked,
                "{question}"
            );
        }
        assert_eq!(
            web_route(
                "不要访问外部网站。请核对 Python 最新版本。",
                WebAccess::Auto
            ),
            WebRoute::Blocked
        );
        assert_eq!(
            web_route("解释一下向量检索", WebAccess::Auto),
            WebRoute::Plan {
                evidence_expected: false
            }
        );
        assert_eq!(
            web_route("解释一下向量检索", WebAccess::LocalOnly),
            WebRoute::Skip
        );
        assert_eq!(
            web_route("不要访问外部网站。解释一下向量检索。", WebAccess::Auto),
            WebRoute::Skip
        );
        assert_eq!(
            web_route("只用我的资料，核实今天的官网公告。", WebAccess::Auto),
            WebRoute::Blocked
        );
    }

    #[test]
    fn trace_distinguishes_failed_empty_and_unreadable_web_searches() {
        for reason in [
            "Brave Search 请求超时。",
            "Brave Search 额度或速率受限，请稍后再试。",
        ] {
            let web = finish_web_search(Err(reason.into()), true);
            let mut trace = Trace::default();
            record_web_search(&mut trace, &web);
            assert_eq!(
                AnswerRoute::from_context(false, web.expected, false, false).as_str(),
                "web-unavailable"
            );
            assert!(trace.steps.is_empty());
            let warning = web.warning.unwrap();
            assert!(warning.contains(reason));
            assert!(!warning.contains("。。"));
            assert!(warning.contains("测试连接"));
        }

        let web = finish_web_search(Ok(web_retrieval::WebResults {
            searched: 0,
            discarded: 0,
            evidence: vec![],
        }), true);
        let mut trace = Trace::default();
        record_web_search(&mut trace, &web);
        assert_eq!(trace.steps, ["公开网页 · 检查 0 条候选"]);
        assert!(web.warning.unwrap().contains("未返回网页候选"));

        let web = finish_web_search(Ok(web_retrieval::WebResults {
            searched: 2,
            discarded: 2,
            evidence: vec![],
        }), true);
        let mut trace = Trace::default();
        record_web_search(&mut trace, &web);
        assert_eq!(
            AnswerRoute::from_context(false, web.expected, true, false).as_str(),
            "local"
        );
        assert_eq!(trace.steps, ["公开网页 · 检查 2 条候选"]);
        assert!(web.warning.unwrap().contains("未取得可引用的网页正文"));
    }
}

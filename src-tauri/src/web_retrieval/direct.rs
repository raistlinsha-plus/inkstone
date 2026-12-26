//! Explicit links are a separate input from search queries. Only the user's
//! current request can construct a DirectLinks value, never model output,
//! conversation history, a page, a document, or the search provider.
use super::*;

#[path = "direct/github.rs"]
mod github;
#[cfg(test)]
#[path = "direct/tests.rs"]
mod tests;

const MAX_LINKS: usize = 3;
const DIRECT_TIMEOUT: Duration = Duration::from_secs(10);
const DENIED: &str = "已停止读取链接。请检查本轮联网权限。";
const UNSAFE: &str = "没有可安全读取的公开 HTTPS 链接。请检查网址，移除登录信息或敏感参数。";

pub(crate) struct DirectLinks {
    urls: Vec<Url>,
    omitted: usize,
    unsafe_url: bool,
}

impl DirectLinks {
    pub(crate) fn len(&self) -> usize {
        self.urls.len()
    }
    pub(crate) fn rejected(&self) -> bool {
        self.unsafe_url
    }
    pub(crate) fn has_repository(&self) -> bool {
        !self.rejected() && self.urls.iter().any(|url| github::resources(url).is_some())
    }
    pub(super) fn hosts(&self) -> Vec<String> {
        if self.rejected() {
            return vec![];
        }
        self.urls
            .iter()
            .filter_map(|url| url.host_str().map(str::to_string))
            .collect()
    }
}

// Allow a short chain of modifiers, but never jump across an unrelated
// clause from a negative instruction to a separate request to read a link.
fn vetoes_action(text: &str, prefixes: &[&str], modifiers: &[&str], actions: &[&str]) -> bool {
    prefixes.iter().any(|prefix| {
        text.match_indices(prefix).any(|(i, _)| {
            let mut after = &text[i + prefix.len()..];
            for _ in 0..5 {
                let Some(rest) = modifiers.iter().find_map(|word| after.strip_prefix(word)) else {
                    break;
                };
                after = rest;
            }
            actions.iter().any(|action| after.starts_with(action))
        })
    })
}

/// This is also used in ordinary search routing: a veto must not lead to
/// sending the same request to a search engine instead.
pub(super) fn forbids_opening(q: &str) -> bool {
    let compact = q.replace(' ', "");
    let link = [
        "链接", "网址", "地址", "网站", "页面", "网页", "仓库", "url", "http",
    ]
    .iter()
    .any(|s| compact.contains(s));
    if !link
        && !["link", "site", "page", "repository"]
            .iter()
            .any(|s| q.contains(s))
    {
        return false;
    }
    vetoes_action(
        &compact,
        &[
            "不要", "别", "禁止", "不允许", "勿", "无需", "不需要", "不用", "不能", "不可",
            "不必", "不得", "不准", "切忌", "不",
        ],
        &[
            "直接", "自动", "主动", "尝试", "实际", "真正", "继续", "随意", "擅自", "自行",
            "立即", "马上", "通过浏览器", "帮我", "再", "先", "去", "地",
        ],
        &[
            "访问", "打开", "读取", "请求", "点击", "抓取", "下载", "跟随", "解析网页",
            "浏览", "跳转", "点开", "爬取", "联网", "上网",
        ],
    ) || [
        "只讨论网址",
        "仅讨论网址",
        "只分析网址",
        "仅分析网址",
        "只看网址",
        "仅看网址",
        "只讨论链接",
        "仅讨论链接",
        "只分析链接文字",
        "仅分析链接文字",
        "只看链接文本",
        "仅看链接文本",
        "仅讨论url",
        "只讨论url",
        "仅作为文本",
        "当作纯文本",
        "只处理网址文本",
    ]
    .iter()
    .any(|s| compact.contains(s))
        || vetoes_action(
            q,
            &["don't ", "do not ", "never ", "must not ", "mustn't ", "without ", "no "],
            &[
                "ever ", "actually ", "directly ", "automatically ", "actively ", "manually ",
                "immediately ", "really ", "even ", "try to ", "try ", "attempt to ",
                "attempting to ", "trying to ", "attempt ", "please ",
            ],
            &[
                "visit", "open", "access", "fetch", "follow", "read", "click", "load", "request",
                "browse", "browsing", "download", "retrieve", "retrieving", "go online", "search",
            ],
        )
        || [
            "url text only",
            "as plain text",
            "only discuss the url",
            "only analyze the url string",
            "link text only",
            "only discuss the link",
        ]
        .iter()
        .any(|s| q.contains(s))
}

fn close_quote(c: char) -> Option<char> {
    match c {
        '“' => Some('”'),
        '‘' => Some('’'),
        '「' => Some('」'),
        '『' => Some('』'),
        '"' | '\'' | '`' => Some(c),
        _ => None,
    }
}

fn delimiter(c: char) -> bool {
    c.is_whitespace() || "，。！？、；：（）【】《》〈〉「」『』“”‘’<>\"'`".contains(c)
}

fn hidden_line(line: &str) -> bool {
    let line = line.to_ascii_lowercase();
    line.starts_with('>')
        || line.starts_with('＞')
        || (line.starts_with('[') && line.contains("]:"))
        || [
            "引用：",
            "引用:",
            "原文：",
            "原文:",
            "摘录：",
            "摘录:",
            "参考资料：",
            "本地资料：",
            "quote:",
            "quoted text:",
        ]
        .iter()
        .any(|prefix| line.starts_with(prefix))
}

/// Preserve URL path casing. Do not derive another URL from query parameters,
/// links in markdown, or a quoted description of a previous request.
pub(crate) fn direct_links(question: &str) -> Option<DirectLinks> {
    if !question
        .as_bytes()
        .windows(7)
        .any(|part| part.eq_ignore_ascii_case(b"https:/") || part.eq_ignore_ascii_case(b"http://"))
    {
        return None;
    }
    let mut found = DirectLinks {
        urls: vec![],
        omitted: 0,
        unsafe_url: false,
    };
    let mut seen = HashSet::new();
    let mut fenced = None;
    let mut quote = None;
    let mut marker = false;
    for line in question.lines() {
        let trimmed = line.trim_start();
        if let Some(fence) = fenced {
            if trimmed.starts_with(fence) {
                fenced = None;
            }
            continue;
        }
        if let Some(fence) = ["```", "~~~"].into_iter().find(|s| trimmed.starts_with(s)) {
            fenced = Some(fence);
            continue;
        }
        if hidden_line(trimmed) || line.starts_with("    ") || line.starts_with('\t') {
            continue;
        }
        let mut pos = 0;
        while pos < line.len() {
            let tail = &line[pos..];
            let c = tail.chars().next()?;
            let before = &line[..pos];
            pos += c.len_utf8();
            if let Some(end) = quote {
                if c == end {
                    quote = None
                }
                continue;
            }
            if let Some(end) = close_quote(c) {
                // Don't confuse contractions with quoted material.
                if c != '\'' || !before.ends_with(char::is_alphanumeric) {
                    quote = Some(end)
                }
                continue;
            }
            if c != 'h' && c != 'H' {
                continue;
            }
            let https = tail
                .get(..8)
                .is_some_and(|s| s.eq_ignore_ascii_case("https://"));
            if !https
                && !tail
                    .get(..7)
                    .is_some_and(|s| s.eq_ignore_ascii_case("http://"))
            {
                continue;
            }
            let mut len = tail.find(delimiter).unwrap_or(tail.len());
            // An ASCII comma is legal in a URL. Split adjacent prose or a
            // second URL only on unambiguous separators before a query.
            if let Some((at, _)) = tail[..len].match_indices(',').find(|(at, _)| {
                let rest = &tail[at + 1..];
                !tail[..*at].contains(['?', '#'])
                    && (rest.starts_with(|c: char| ('\u{3400}'..='\u{9fff}').contains(&c))
                        || rest
                            .get(..4)
                            .is_some_and(|s| s.eq_ignore_ascii_case("http")))
            }) {
                len = at;
            }
            // A repository name cannot contain Han characters. Only split
            // immediately after a verified GitHub owner/repo pair. Paths
            // such as /blob/main/中文.md, queries and other hosts stay intact.
            if let Some(at) = tail[..len].find(|c: char| ('\u{3400}'..='\u{9fff}').contains(&c)) {
                let prefix = &tail[..at];
                if !prefix.ends_with('/') && !prefix.contains(['?', '#'])
                    && !tail[..len].contains("](")
                    && direct_url(prefix).and_then(|url| github::resources(&url)).is_some()
                {
                    len = at;
                }
            }
            pos += len - 1;
            let raw = tail[..len].trim_end_matches([',', '.', ';', '!', ':', '?', ')', ']', '}']);
            if (before.ends_with('[') && tail[..len].contains("]("))
                || before
                    .ends_with(|ch: char| ch.is_ascii_alphanumeric() || "/@=_#%\\-".contains(ch))
                || before.trim_end().ends_with("](")
                || before.trim_end().ends_with("](<")
                || before.trim_end().ends_with('<')
            {
                continue;
            }
            marker = true;
            let Some(url) = https.then(|| direct_url(raw)).flatten() else {
                found.unsafe_url = true;
                found.omitted += 1;
                continue;
            };
            if seen.insert(url.clone()) {
                if found.len() < MAX_LINKS {
                    found.urls.push(url)
                } else {
                    found.omitted += 1
                }
            }
        }
    }
    if marker && explicitly_offline(question) {
        found.omitted += found.len();
        found.urls.clear();
    }
    marker.then_some(found)
}

fn direct_url(raw: &str) -> Option<Url> {
    if raw.contains(['\\', '@']) || raw.get(8..)?.starts_with('/') {
        return None;
    }
    let safe = safe_page_url(raw)?;
    let host = safe.host_str()?;
    if host.starts_with('[')
        || host.ends_with('.')
        || host.contains("..")
        || [
            ".corp",
            ".intranet",
            ".localdomain",
            ".localhost",
            ".private",
            ".internal",
            ".arpa",
        ]
        .iter()
        .any(|suffix| host.ends_with(suffix))
    {
        return None;
    }
    let mut decoded = raw.get(8..)?.to_string();
    for _ in 0..3 {
        let next = percent_encoding::percent_decode_str(&decoded)
            .decode_utf8()
            .ok()?
            .into_owned();
        if decoded == next {
            break;
        }
        decoded = next;
    }
    let lower = decoded.to_lowercase();
    if lower.contains(['%', '\\', '@'])
        || lower.chars().any(char::is_control)
        || lower.contains("://")
        || lower.contains("/../")
        || lower.contains("/./")
        || [
            "access_token",
            "refresh_token",
            "github_pat_",
            "ghp_",
            "gho_",
            "ghs_",
            "ghr_",
            "ghu_",
            "private_key",
            "bearer ",
            "password",
            "passwd",
            "api_key",
            "apikey",
            "sessionid",
            "signature",
            "x-amz-",
            "x-goog-",
            "client_secret",
            "secret=",
            "credential=",
            "token=",
            "oauth",
            "密钥",
            "密码",
            "令牌",
            "验证码",
        ]
        .iter()
        .any(|needle| lower.contains(needle))
        || lower.split(['/', '?', '&', '#', ';', '=']).any(|s| {
            let key = s.replace(['-', '_'], "");
            matches!(
                key.as_str(),
                "login"
                    | "signin"
                    | "signout"
                    | "logout"
                    | "account"
                    | "invite"
                    | "reset"
                    | "verify"
                    | "unsubscribe"
                    | "authorize"
                    | "accesskey"
                    | "private"
                    | "jwt"
                    | "authtoken"
                    | "token"
                    | "key"
                    | "auth"
                    | "secret"
                    | "session"
                    | "sig"
                    | "sso"
            ) || s.starts_with("sk-")
                || s.bytes().filter(u8::is_ascii_digit).count() >= 11
                    && s.bytes().all(|b| b.is_ascii_digit() || b == b'-')
                || s.starts_with("eyj") && s.len() >= 20
                || s.len() >= 20
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
                    && s.bytes().any(|b| b.is_ascii_digit())
                    && s.bytes().any(|b| b.is_ascii_alphabetic())
        })
        || lower.split(['?', '&', '#', ';']).skip(1).any(|s| {
            s.split_once('=').is_some_and(|(k, _)| {
                matches!(
                    k,
                    "code"
                        | "state"
                        | "ticket"
                        | "pass"
                        | "pwd"
                        | "email"
                        | "phone"
                        | "mobile"
                        | "sid"
                        | "uid"
                        | "user"
                        | "user_id"
                        | "nonce"
                        | "hash"
                        | "csrf"
                        | "authorization"
                )
            })
        })
        || sensitive(safe.query().unwrap_or_default())
        || !valid_source_url(safe.as_str())
    {
        return None;
    }
    Some(safe)
}

pub(super) fn opening(blocks: &[String]) -> String {
    let mut remaining = MAX_EXCERPT_CHARS;
    let mut out = String::new();
    for block in blocks {
        if remaining <= 2 {
            break;
        }
        if !out.is_empty() {
            out.push_str("\n\n");
            remaining -= 2;
        }
        for c in block.chars().take(remaining) {
            out.push(c);
            remaining -= 1;
        }
    }
    out
}

enum Target {
    Page(Url),
    Repo(github::Resource),
}

async fn collect(
    links: DirectLinks,
    allowed: &(impl Fn() -> bool + Sync),
) -> Result<WebResults, String> {
    if links.rejected() || links.len() == 0 {
        return Err(UNSAFE.into());
    }
    if !allowed() {
        return Err(DENIED.into());
    }
    let mut resources = Vec::new();
    for url in links.urls {
        match github::resources(&url) {
            Some(items) => resources.extend(items.into_iter().map(Target::Repo)),
            None => resources.push(Target::Page(url)),
        }
    }
    let client = public_page_client()?;
    let searched = resources.len() + links.omitted;
    let mut tasks = stream::iter(resources.into_iter().enumerate())
        .map(|(position, target)| {
            let client = &client;
            async move {
                let item = if !allowed() {
                    None
                } else {
                    match target {
                        Target::Page(url) => match fetch_body(client, &url, false).await {
                            Some((mime, body)) => page_evidence(url, &mime, &body, None),
                            None => None,
                        },
                        Target::Repo(resource) => resource.load(client, allowed).await,
                    }
                };
                (position, item)
            }
        })
        .buffer_unordered(MAX_PAGES);
    let mut pages = vec![];
    let deadline = tokio::time::Instant::now() + DIRECT_TIMEOUT;
    loop {
        tokio::select! {
            biased;
            _=tokio::time::sleep_until(deadline)=>break,
            event=tasks.next()=>match event{
                None=>break,
                Some((position,Some(page))) if valid_source_url(&page.metadata.url)=>pages.push((position,page)),
                _=>(),
            }
        }
    }
    if !allowed() {
        return Err(DENIED.into());
    }
    if pages.is_empty() {
        return Err("未能读取链接正文。请检查公开访问权限、网络连接和网址，或粘贴正文。".into());
    }
    pages.sort_by_key(|(i, _)| *i);
    let mut seen = HashSet::new();
    let evidence = pages
        .into_iter()
        .map(|(_, item)| item)
        .filter(|item| seen.insert(item.metadata.url.clone()))
        .collect::<Vec<_>>();
    Ok(WebResults {
        searched,
        discarded: searched - evidence.len(),
        evidence,
    })
}

/// Deliberately independent of the optional search provider and its key.
/// Authorization is rechecked at dispatch (including fallbacks) and before
/// publishing. Dropping the request future also stops pending body streams.
pub(crate) async fn read_links(
    state: &AppState,
    links: DirectLinks,
    cancel: &AtomicBool,
    scope: &crate::assistant::web_policy::WebScope,
) -> Result<WebResults, String> {
    if cfg!(feature = "desktop-e2e") {
        return Err("隔离验收环境关闭真实链接读取".into());
    }
    let allowed = || !cancel.load(Ordering::SeqCst) && scope.allows(state);
    let interrupted = async {
        while !cancel.load(Ordering::SeqCst) {
            tokio::time::sleep(Duration::from_millis(75)).await;
        }
    };
    tokio::select! {
        biased;
        _=interrupted=>Err(DENIED.into()),
        result=collect(links,&allowed)=>result,
    }
}

//! Fixed public GitHub endpoints. Never follow a download_url, submodule,
//! branch, image, or other URL found in a response.
use super::*;
use base64::Engine;
use serde_json::Value;

#[derive(Clone, Copy)]
enum Kind {
    Metadata,
    Readme,
    Directory,
    Release,
}

pub(super) struct Resource {
    name: String,
    endpoint: Url,
    kind: Kind,
}

pub(super) fn resources(url: &Url) -> Option<Vec<Resource>> {
    if !matches!(url.host_str(), Some("github.com" | "www.github.com")) || url.query().is_some() {
        return None;
    }
    let path = url.path().trim_matches('/');
    let (owner, repo) = path.split_once('/')?;
    let repo = repo.strip_suffix(".git").unwrap_or(repo);
    if owner.is_empty()
        || owner.len() > 39
        || !owner
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || repo.is_empty()
        || repo.len() > 100
        || matches!(repo, "." | "..")
        || !repo
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
        || matches!(
            owner.to_ascii_lowercase().as_str(),
            "orgs"
                | "users"
                | "topics"
                | "marketplace"
                | "collections"
                | "features"
                | "settings"
                | "sponsors"
                | "explore"
                | "search"
        )
    {
        return None;
    }
    let name = format!("{owner}/{repo}");
    [
        ("", Kind::Metadata),
        ("/readme", Kind::Readme),
        ("/contents", Kind::Directory),
        ("/releases/latest", Kind::Release),
    ]
    .into_iter()
    .map(|(suffix, kind)| {
        Some(Resource {
            name: name.clone(),
            endpoint: direct_url(&format!("https://api.github.com/repos/{name}{suffix}"))?,
            kind,
        })
    })
    .collect()
}

impl Resource {
    pub(super) async fn load(
        &self,
        client: &Client,
        allowed: &(impl Fn() -> bool + Sync),
    ) -> Option<WebEvidence> {
        if let Some((_, bytes)) = fetch_body(client, &self.endpoint, true).await {
            if let Some(item) = self.decode(&bytes) {
                return Some(item);
            }
        }
        // When public API access is unavailable, the only fallback is the
        // original public repository page. Never widen to external search.
        if !matches!(self.kind, Kind::Metadata) || !allowed() {
            return None;
        }
        let url = direct_url(&format!("https://github.com/{}", self.name))?;
        let (mime, body) = fetch_body(client, &url, false).await?;
        page_evidence(url, &mime, &body, None)
    }

    pub(super) fn decode(&self, bytes: &[u8]) -> Option<WebEvidence> {
        if bytes.len() > MAX_PAGE_BYTES {
            return None;
        }
        let payload: Value = serde_json::from_slice(bytes).ok()?;
        let (label, url, text) = match self.kind {
            Kind::Metadata => {
                let text = metadata(&payload, &self.name)?;
                (
                    "GitHub 仓库信息",
                    direct_url(&format!("https://github.com/{}", self.name))?,
                    text,
                )
            }
            Kind::Readme => {
                let (url, text) = readme(&payload, &self.name)?;
                ("README", url, text)
            }
            Kind::Release => {
                let (url, text) = release(&payload, &self.name)?;
                ("最新正式发布", url, text)
            }
            Kind::Directory => {
                let text = directory(&payload, &self.name)?;
                ("根目录", self.endpoint.clone(), text)
            }
        };
        let text = opening(&html::plain(&text).blocks);
        if text.chars().count() < 18 {
            return None;
        }
        Some(WebEvidence {
            metadata: WebSource {
                domain: url.host_str()?.into(),
                url: url.into(),
                title: format!("{} · {label}", self.name),
                fetched_at: chrono::DateTime::<Utc>::from(std::time::SystemTime::now())
                    .to_rfc3339(),
                published_at: if matches!(self.kind, Kind::Release) {
                    Some(payload["published_at"].as_str()?.into())
                } else {
                    None
                },
                content_hash: files::hash(&text),
            },
            text,
        })
    }
}

fn field(value: &Value, max: usize) -> Option<String> {
    let text = value.as_str()?.trim();
    if text.is_empty() || text.chars().any(char::is_control) {
        return None;
    }
    Some(text.chars().take(max).collect())
}

// A release is independent of the README on the default branch. Do not
// follow links in release notes or treat an unsuccessful request as proof
// that the project has never published a version.
fn release(v: &Value, name: &str) -> Option<(Url, String)> {
    if v["draft"] != false || v["prerelease"] != false {
        return None;
    }
    let tag = v["tag_name"].as_str()?;
    if tag.len() > 180
        || tag.is_empty()
        || tag.chars().any(|c| c.is_control() || c.is_whitespace())
        || tag.split('/').any(|s| matches!(s, "" | "." | ".."))
    {
        return None;
    }
    let published = v["published_at"].as_str()?;
    chrono::DateTime::parse_from_rfc3339(published).ok()?;
    let mut url = direct_url(&format!("https://github.com/{name}/releases/tag"))?;
    url.path_segments_mut().ok()?.extend(tag.split('/'));
    if !v["html_url"].as_str()?.eq_ignore_ascii_case(url.as_str()) {
        return None;
    }
    let body: String = v["body"]
        .as_str()
        .unwrap_or_default()
        .chars()
        .take(3000)
        .collect();
    Some((url, format!("GitHub 公开仓库 {name} 最新正式发布标签 {tag}，发布时间 {published}。以下为发布者说明。\n\n{body}")))
}

fn metadata(v: &Value, name: &str) -> Option<String> {
    if v["private"].as_bool() != Some(false) || !v["full_name"].as_str()?.eq_ignore_ascii_case(name)
    {
        return None;
    }
    let mut out = vec![format!("GitHub 公开仓库 {name}")];
    for (key, label) in [
        ("description", "项目说明"),
        ("language", "主要语言"),
        ("default_branch", "默认分支"),
        ("created_at", "创建时间"),
        ("pushed_at", "最近推送时间"),
    ] {
        if let Some(s) = field(&v[key], 500) {
            out.push(format!("{label}：{s}"))
        }
    }
    if let Some(s) = field(&v["license"]["name"], 120) {
        out.push(format!("许可：{s}"))
    }
    for (key, label) in [
        ("stargazers_count", "Stars"),
        ("forks_count", "Forks"),
        ("open_issues_count", "开放议题及拉取请求合计"),
    ] {
        if let Some(n) = v[key].as_u64() {
            out.push(format!("{label}：{n}"))
        }
    }
    if let Some(archived) = v["archived"].as_bool() {
        out.push(format!("已归档：{}", if archived { "是" } else { "否" }))
    }
    Some(out.join("\n\n"))
}

fn directory(v: &Value, name: &str) -> Option<String> {
    let rows = v.as_array()?;
    let mut names = vec![];
    for entry in rows.iter().take(80) {
        let Some(item) = field(&entry["name"], 160) else {
            continue;
        };
        if item.contains('/') || matches!(item.as_str(), "." | "..") {
            continue;
        }
        match entry["type"].as_str() {
            Some("dir") => names.push(format!("{item}/")),
            Some("file") => names.push(item),
            _ => (),
        }
    }
    if names.is_empty() {
        return None;
    }
    Some(format!(
        "GitHub 仓库 {name} 的根目录可见条目（仅列名称，未读取这些文件的内容）\n\n{}",
        names.join("、")
    ))
}

fn readme(v: &Value, name: &str) -> Option<(Url, String)> {
    if v["encoding"] != "base64"
        || v["type"] != "file"
        || !v["name"]
            .as_str()?
            .to_ascii_lowercase()
            .starts_with("readme")
    {
        return None;
    }
    let url = direct_url(v["html_url"].as_str()?)?;
    if url.host_str() != Some("github.com")
        || url.query().is_some()
        || !url
            .path()
            .to_ascii_lowercase()
            .starts_with(&format!("/{}/blob/", name.to_ascii_lowercase()))
    {
        return None;
    }
    let encoded = v["content"].as_str()?.replace(['\n', '\r'], "");
    let decoded = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .ok()?;
    if decoded.len() > MAX_PAGE_BYTES
        || v["size"]
            .as_u64()
            .is_some_and(|size| size != decoded.len() as u64)
    {
        return None;
    }
    let markdown = std::str::from_utf8(&decoded).ok()?;
    // Render textual content only. Drop HTML, badges and executable examples,
    // and never expose a hidden link destination as if it were README prose.
    use pulldown_cmark::{Event, Parser, Tag};
    let mut hidden = 0;
    let mut blocks = vec![];
    let mut paragraph = String::new();
    for event in Parser::new(markdown) {
        match event {
            Event::Start(Tag::CodeBlock(_) | Tag::Image { .. } | Tag::HtmlBlock) => hidden += 1,
            Event::Start(_) if hidden > 0 => hidden += 1,
            Event::End(_) if hidden > 0 => hidden -= 1,
            _ if hidden > 0 => (),
            Event::Text(text) | Event::Code(text) => paragraph.push_str(&text),
            Event::SoftBreak | Event::HardBreak => paragraph.push(' '),
            Event::End(
                pulldown_cmark::TagEnd::Heading(_)
                | pulldown_cmark::TagEnd::Paragraph
                | pulldown_cmark::TagEnd::Item,
            ) => {
                if !paragraph.trim().is_empty() {
                    blocks.push(std::mem::take(&mut paragraph))
                }
            }
            _ => (),
        }
        if blocks.len() >= 256 {
            break;
        }
    }
    if !paragraph.trim().is_empty() {
        blocks.push(paragraph)
    }
    let body = opening(&blocks);
    if body.chars().count() < 20 {
        return None;
    }
    Some((url, format!("GitHub 仓库 {name} README\n\n{body}")))
}

use super::*;

#[cfg(not(feature = "desktop-e2e"))]
#[tokio::test]
#[ignore = "Live acceptance only: public GitHub repository and example.com. No private documents, API key or model."]
async fn public_https_acceptance() {
    let links = direct_links(
        "https://github.com/raistlinsha-plus/inkstone，分析下这个项目。\nhttps://example.com/",
    )
    .unwrap();
    assert_eq!(links.len(), 2);
    let results = collect(links, &|| true).await.unwrap();
    for evidence in &results.evidence {
        assert!(valid_source_url(&evidence.metadata.url));
        println!(
            "{} | {} | {} chars | {}",
            evidence.metadata.title,
            evidence.metadata.url,
            evidence.text.chars().count(),
            evidence.metadata.content_hash
        );
    }
    assert_eq!(results.searched, 5);
    assert_eq!(results.discarded, 0);
    assert!(results.evidence[0]
        .metadata
        .title
        .ends_with("GitHub 仓库信息"));
    assert!(results.evidence[0].text.contains("默认分支"));
    assert!(results.evidence[1].metadata.title.ends_with("README"));
    assert!(results.evidence[1].text.chars().count() > 100);
    assert!(results.evidence[2].metadata.title.ends_with("根目录"));
    assert!(results.evidence[2].text.to_lowercase().contains("readme"));
    assert!(results.evidence[3].metadata.title.ends_with("最新正式发布"));
    assert_eq!(results.evidence[4].metadata.domain, "example.com");
    assert_eq!(results.evidence[4].metadata.title, "Example Domain");
    assert!(results.evidence[4]
        .text
        .to_ascii_lowercase()
        .contains("documentation"));
}

#[test]
fn bare_current_turn_links_only() {
    for q in [
        "https://github.com/raistlinsha-plus/inkstone，分析下这个项目",
        "看下（HTTPS://github.com/RAI/InkStone），分析一下",
        "https://github.com/r/i, explain this project.",
        "请分析https://github.com/r/i。",
        "https://github.com/r/i,分析该仓库",
    ] {
        assert_eq!(
            preview_links(q),
            Some((vec!["github.com".to_string()], true)),
            "{q}"
        );
    }
    assert_eq!(
        direct_links("https://github.com/r/i,分析下这个项目")
            .unwrap()
            .urls[0]
            .path(),
        "/r/i"
    );
    assert_eq!(
        direct_links("https://github.com/r/i,https://example.com/")
            .unwrap()
            .len(),
        2
    );
    let list=direct_links("https://example.com/A#part https://example.com/A https://example.com/B，https://github.com/a/b.git；https://fourth.com").unwrap();
    assert_eq!(list.hosts(), ["example.com", "example.com", "github.com"]);
    assert_eq!(list.urls[0].path(), "/A");
    assert_eq!(list.omitted, 1);
    assert!(!list.rejected());
    for q in [
        "分析这段代码`https://example.com`",
        "> https://example.com",
        "原文：https://example.com",
        "参考：[网页](https://example.com)",
        "![图片](https://example.com)",
        "“访问 https://example.com”",
        "```md\nhttps://example.com\n```",
        "[note]: https://example.com",
        "<a href=\"https://example.com\">",
    ] {
        assert!(direct_links(q).is_none(), "{q}");
    }
}

#[test]
fn adjacent_chinese_prose_cannot_extend_a_public_repository_path() {
    for (question, url) in [
        (
            "https://github.com/raistlinsha-plus/inkstone分析下这个项目",
            "https://github.com/raistlinsha-plus/inkstone",
        ),
        (
            "看下https://www.github.com/Some-Org/Case_Repo.git请帮我概括",
            "https://www.github.com/Some-Org/Case_Repo.git",
        ),
    ] {
        let links = direct_links(question).unwrap();
        assert_eq!(links.urls.len(), 1);
        assert_eq!(links.urls[0].as_str(), url);
        assert!(links.has_repository());
        let preview = crate::preview_public_links(question.into()).unwrap();
        assert!(preview.github && !preview.offline);
        assert_eq!(preview.hosts, links.hosts());
    }
    for url in [
        "https://github.com/Owner/Repo/blob/main/指南.md",
        "https://github.com/Owner/Repo/中文页面",
        "https://github.com/Owner/Repo/issues/23",
        "https://github.com/Owner/Repo?tab=readme",
        "https://github.com/topics/rust",
        "https://example.org/Owner/Repo分析报告",
    ] {
        let links = direct_links(url).unwrap();
        assert_eq!(links.urls, vec![Url::parse(url).unwrap()], "{url}");
        assert!(!links.has_repository());
        assert!(!crate::preview_public_links(url.into()).unwrap().github);
    }
    let quoted = "“https://github.com/Owner/Repo” https://example.org/news";
    assert!(!crate::preview_public_links(quoted.into()).unwrap().github);
}

#[test]
fn link_veto_understands_modifiers_without_crossing_clauses() {
    for instruction in [
        "请不要直接打开这个链接",
        "请勿尝试访问网址",
        "不要再主动去读取",
        "禁止自动联网",
        "别自动尝试打开",
        "Don't automatically open this page",
        "Do not try to visit",
        "Please never actually attempt to read",
        "Don’t directly fetch",
        "Without actively browsing",
    ] {
        let q = format!("{instruction} https://github.com/Owner/Repo");
        assert!(explicitly_offline(&q), "{q}");
        let links = direct_links(&q).unwrap();
        assert_eq!(links.len(), 0, "{q}");
        let preview = crate::preview_public_links(q).unwrap();
        assert!(preview.offline && !preview.github && preview.hosts.is_empty());
    }
    for q in [
        "不要改写，请直接打开 https://github.com/Owner/Repo",
        "Do not translate. Please open https://github.com/Owner/Repo",
    ] {
        assert!(!explicitly_offline(q), "{q}");
        assert!(direct_links(q).unwrap().has_repository());
    }
}

#[test]
fn unsafe_does_not_fall_through_to_search() {
    for q in [
        "http://example.com",
        "https://localhost",
        "https://127.0.0.1",
        "https://[::1]/",
        "https://0x7f000001",
        "https://name.local/",
        "https://dev.corp",
        "https://user:pass@example.com/path",
        "https://example.com:8443/",
        "https://example.com?token=ABC",
        "https://example.com?%2574oken=ABC",
        "https://example.com/#access_token=ABC",
        "https://example.com?redirect=https%3A%2F%2Flocalhost",
        "https://example.com/reset/abcdef",
        "https://example.com/%67hp_abc",
        "https://example.com/safe https://example.com?code=abcdef",
    ] {
        let links = direct_links(q).unwrap();
        assert!(links.rejected(), "{q}");
        assert_eq!(preview_links(q), Some((vec![], false)), "{q}");
    }
    for restriction in [
        "不要打开这个链接",
        "仅讨论网址文本",
        "不要访问",
        "仅使用所选资料",
        "don't read this URL",
        "do not open",
        "don't fetch",
        "don’t visit this page",
    ] {
        let q = format!("{restriction} https://example.com");
        assert!(explicitly_offline(&q), "{q}");
        assert_eq!(preview_links(&q), Some((vec![], false)));
    }
}

#[test]
fn synthetic_page_without_matching_search_terms_is_not_dropped() {
    let url = Url::parse("https://example.com/article").unwrap();
    let page=b"<html><head><title>Example</title></head><body><script>bad()</script><main>Public factual statement with enough words to read.</main></body></html>";
    let answer = page_evidence(url.clone(), "text/html", page, None).unwrap();
    assert_eq!(answer.metadata.title, "Example");
    assert!(answer.text.contains("Public factual"));
    assert!(!answer.text.contains("bad()"));
    assert!(page_evidence(url.clone(), "text/html", page, Some(&["unrelated".into()])).is_none());
    assert!(page_evidence(
        url,
        "text/html",
        b"<meta name='robots' content='nosnippet'><p>No excerpt should be extracted here.</p>",
        None
    )
    .is_none());
    assert_eq!(
        opening(&["字".repeat(5000)]).chars().count(),
        MAX_EXCERPT_CHARS
    );
}

#[test]
fn synthetic_github_resources_bound_to_one_public_repository() {
    use base64::Engine;
    let repo =
        github::resources(&direct_url("https://github.com/Owner/MyRepo.git").unwrap()).unwrap();
    assert_eq!(repo.len(), 4);
    let valid = serde_json::json!({"draft":false,"prerelease":false,
        "tag_name":"v2.3.4","published_at":"2026-12-13T10:00:00Z",
        "html_url":"https://github.com/Owner/MyRepo/releases/tag/v2.3.4",
        "body":"New books and settings."});
    let release = repo[3].decode(valid.to_string().as_bytes()).unwrap();
    assert!(release.text.contains("v2.3.4"));
    assert_eq!(
        release.metadata.published_at.as_deref(),
        Some("2026-12-13T10:00:00Z")
    );
    for (key, value) in [
        ("draft", serde_json::json!(true)),
        ("prerelease", serde_json::json!(true)),
        ("tag_name", serde_json::json!("other")),
        ("published_at", serde_json::json!("not a date")),
        (
            "html_url",
            serde_json::json!("https://github.com/Other/MyRepo/releases/tag/v2.3.4"),
        ),
    ] {
        let mut rejected = valid.clone();
        rejected[key] = value;
        assert!(repo[3].decode(rejected.to_string().as_bytes()).is_none());
    }
    assert!(repo[0]
        .decode(br#"{"private":true,"full_name":"Owner/MyRepo"}"#)
        .is_none());
    assert!(repo[0]
        .decode(br#"{"private":false,"full_name":"other/repo"}"#)
        .is_none());
    let details = repo[0]
        .decode(
            br#"{"private":false,"full_name":"owner/myrepo","language":"Rust","forks_count":10}"#,
        )
        .unwrap();
    assert!(details.text.contains("Rust"));
    assert!(details.text.contains("Forks：10"));
    let doc="# Sample\n\nThis documentation describes the example repository.\n\n```sh\nbad-code\n```\n\n[More](https://elsewhere.com)";
    let mut payload = serde_json::json!({"name":"README.md","html_url":"https://github.com/Owner/MyRepo/blob/main/README.md","type":"file","encoding":"base64","content":base64::engine::general_purpose::STANDARD.encode(doc)});
    let readme = repo[1]
        .decode(&serde_json::to_vec(&payload).unwrap())
        .unwrap();
    assert!(readme.text.contains("documentation"));
    assert!(!readme.text.contains("bad-code"));
    assert!(!readme.text.contains("elsewhere"));
    payload["html_url"] = "https://github.com/Other/Repository/blob/main/README.md".into();
    assert!(repo[1]
        .decode(&serde_json::to_vec(&payload).unwrap())
        .is_none());
    assert!(repo[1].decode(&vec![0; MAX_PAGE_BYTES + 1]).is_none());
    let tree=repo[2].decode(br#"[{"name":"src","type":"dir"},{"name":"README.md","type":"file"},{"name":"other","type":"symlink"}]"#).unwrap();
    assert!(tree.text.contains("src/"));
    assert!(!tree.text.contains("other"));
    for other in [
        "https://github.com/Owner/name/issues",
        "https://other.github.com/Owner/name",
        "https://github.com/Owner/name?query=1",
        "https://github.com/topics/rust",
    ] {
        assert!(github::resources(&Url::parse(other).unwrap()).is_none());
    }
}

#[tokio::test]
async fn denied_before_building_a_network_request() {
    let denied = collect(direct_links("https://example.com").unwrap(), &|| false).await;
    assert!(matches!(denied,Err(e) if e==DENIED));
    let unsafe_pair = direct_links("https://example.com https://name.local").unwrap();
    assert!(matches!(collect(unsafe_pair,&||panic!("no dispatch")).await,Err(e) if e==UNSAFE));
}

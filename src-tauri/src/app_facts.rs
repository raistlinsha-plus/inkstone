//! Facts about this running binary. The responder reads only release metadata.
use crate::{
    assistant::memory::{Options, ReadingMode},
    assistant_sources::Trace,
    models::ChatResponse,
};

#[tauri::command]
pub fn local_version_question(question: &str) -> bool {
    if question.chars().count() > 320 || crate::web_retrieval::direct_links(question).is_some() {
        return false;
    }
    if version_grammar(question) {
        return true;
    }

    // A document can be mentioned to *exclude* it or explain what is on
    // screen. Never treat a comparison, translation or a question about
    // release notes as a request for the running binary's version.
    let question = question.to_lowercase();
    let contains = |text: &str, words: &[&str]| words.iter().any(|word| text.contains(word));
    if contains(
        &question,
        &[
            "翻译",
            "译成",
            "改写",
            "润色",
            "复述",
            "写一",
            "比较",
            "对比",
            "区别是什么",
            "为什么",
            "如何",
            "怎么升级",
            "支持哪些",
            "新功能",
            "更新内容",
            "发布了",
            "官网",
            "github",
            "translate",
            "compare",
            "release notes",
            "what changed",
            "upgrade",
            "python",
            "macos",
        ],
    ) {
        return false;
    }
    let mut wanted = String::new();
    for clause in question.split(['，', '。', '？', '！', '；', ',', '?', '!', ';', '\n']) {
        let clause = clause.trim();
        let document = contains(
            clause,
            &[
                "文档",
                "资料",
                "笔记",
                "原文",
                "导航",
                "手册",
                "文中",
                "记录里",
                "说明书",
                "document",
                "notes",
            ],
        );
        if document {
            if contains(
                clause,
                &[
                    "不用",
                    "不要",
                    "忽略",
                    "不看",
                    "别看",
                    "不是问",
                    "不按",
                    "不必",
                    "先放",
                    "无关",
                    "旁边",
                    "开着",
                    "打开着",
                    "仅作",
                    "只是背景",
                    "ignore",
                    "not the",
                    "is open",
                ],
            ) {
                continue;
            }
            return false;
        }
        wanted.push_str(clause);
        wanted.push(' ');
    }
    let named = contains(
        &wanted,
        &[
            "inkstone",
            "砚台",
            "这个应用",
            "这个客户端",
            "这款软件",
            "这个软件",
            "当前客户端",
            "本客户端",
            "this app",
            "this application",
        ],
    );
    let installed = contains(
        &wanted,
        &[
            "本机",
            "本地",
            "安装",
            "我装",
            "装的",
            "运行",
            "我用",
            "在用",
            "桌面端",
            "桌面版",
            "这台",
            "客户端",
            "installed",
            "running",
            "on my",
            "locally",
        ],
    );
    let version = contains(
        &wanted,
        &[
            "版本",
            "哪一版",
            "哪个版",
            "哪版",
            "构建",
            "version",
            "build",
        ],
    );
    let asks = contains(
        &wanted,
        &[
            "多少",
            "哪个",
            "哪一",
            "哪版",
            "是什么",
            "告诉",
            "给我",
            "报出",
            "说一下",
            "查看",
            "查下",
            "查一下",
            "只要",
            "只给",
            "请给",
            "列出",
            "what",
            "which",
            "tell me",
            "show me",
        ],
    );
    named && installed && version && asks
}

fn version_grammar(question: &str) -> bool {
    // Normalize common ways of pointing at the running application. The
    // whole-question grammar below still excludes document, comparison and release queries.
    let normalized = question
        .to_lowercase()
        .replace("我正在用的", "本机")
        .replace("我在使用的", "本机")
        .replace("这款软件", "这个软件")
        .replace("这个客户端", "这个应用")
        .replace("这台 mac", "这台电脑")
        .replace("这台mac", "这台电脑")
        .replace("哪一版", "哪个版本")
        .replace("哪版", "哪个版本")
        .replace("build number", "build")
        .replace("构建编号", "构建号");
    let q: String = normalized
        .to_lowercase()
        .chars()
        .filter(|c| !c.is_whitespace() && !"!?？！，,。.、：:；;‘’“”\"'".contains(*c))
        .collect();
    if q.is_empty()
        || q.len() > 340
        || !["版本", "构建号", "version", "build"]
            .iter()
            .any(|v| q.contains(v))
    {
        return false;
    }
    let named = [
        "inkstone",
        "砚台",
        "这个应用",
        "本应用",
        "这个软件",
        "thisapp",
        "thisapplication",
    ];
    if !named.iter().any(|v| q.contains(v)) {
        return false;
    }
    let local = [
        "本机",
        "本地",
        "安装",
        "装的",
        "运行",
        "当前使用",
        "我用",
        "我在用",
        "我的",
        "我电脑",
        "这台",
        "这个应用",
        "本应用",
        "这个软件",
        "installed",
        "local",
        "running",
        "thisapp",
        "thisapplication",
        "amiusing",
    ];
    if !local.iter().any(|v| q.contains(v)) {
        return false;
    }
    // Match a whole question. A mention in a translation, document query, comparison
    // or request for release notes is insufficient to claim that an app fact answers it.
    let words = [
        "inkstone",
        "砚台",
        "这个应用",
        "本应用",
        "这个软件",
        "这台机器",
        "这台电脑",
        "电脑",
        "机器",
        "请问",
        "顺便说一下",
        "顺便告诉我",
        "顺便",
        "一起告诉我",
        "给一下",
        "也给我",
        "只给",
        "分别",
        "再",
        "带上",
        "对应",
        "客户端",
        "请告诉我",
        "告诉我",
        "帮我看一下",
        "查一下",
        "看一下",
        "想知道",
        "能否",
        "可以",
        "本地",
        "本机",
        "当前使用",
        "使用",
        "安装",
        "正在运行",
        "运行",
        "当前",
        "目前",
        "现在",
        "正在",
        "在用",
        "版本号",
        "版本",
        "构建号",
        "编号",
        "哪一个",
        "什么",
        "多少",
        "哪个",
        "哪版",
        "是",
        "的",
        "我",
        "用",
        "装",
        "在",
        "上",
        "和",
        "及",
        "与",
        "呢",
        "啊",
        "吗",
        "请",
        "为",
        "了",
        "thisapplication",
        "thisapp",
        "installed",
        "locally",
        "local",
        "currently",
        "current",
        "running",
        "version",
        "build",
        "number",
        "what",
        "which",
        "please",
        "tellme",
        "showme",
        "and",
        "of",
        "ismy",
        "amiusing",
        "doihave",
        "onthismac",
        "onthiscomputer",
        "onthisdevice",
        "onmymac",
        "onmycomputer",
        "onmydevice",
        "the",
        "is",
        "my",
    ];
    let mut rest = q.as_str();
    while !rest.is_empty() {
        let Some(word) = words
            .iter()
            .filter(|w| rest.starts_with(**w))
            .max_by_key(|w| w.len())
        else {
            return false;
        };
        rest = &rest[word.len()..];
    }
    true
}

pub(crate) fn answer(
    question: &str,
    options: &Options,
    policy: ReadingMode,
) -> Option<ChatResponse> {
    if !matches!(policy, ReadingMode::General | ReadingMode::Auto)
        || options.history.is_some()
        || options.selection.is_some()
        || !local_version_question(question)
    {
        return None;
    }
    let english = question.is_ascii();
    let version = env!("CARGO_PKG_VERSION");
    let build = env!("INKSTONE_BUNDLE_BUILD");
    Some(ChatResponse {
        text: if english {
            format!("This installation of Inkstone is **v{version}** (build **{build}**).")
        } else {
            format!("本机安装的 Inkstone 是 **v{version}**，构建号 **{build}**。")
        },
        model: String::new(),
        sources: vec![],
        external_sources: vec![],
        memory: None,
        trace: Some(Trace {
            route: "app-info".into(),
            steps: vec![if english {
                "Version metadata of the running application"
            } else {
                "读取当前运行应用的版本与构建信息"
            }
            .into()],
            ..Default::default()
        }),
        finish_reason: "stop".into(),
        retrieval_mode: "app-info".into(),
        rerank_status: "not-requested".into(),
        scope: None,
        warning: None,
        chart_warnings: vec![],
        rejected_charts: vec![],
        citation_checks: vec![],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_release_requires_an_unambiguous_question() {
        for q in [
            "Inkstone目前是哪个版本？本地的",
            "这台机器上安装的砚台是什么版本？",
            "这个应用的构建号是多少",
            "旁边开着一份历史手册。请告诉我这台电脑正在运行的 Inkstone 桌面客户端是哪一版，还有构建号。",
            "不用看文档，我想知道我装的砚台到底是什么版本？",
            "我正在用的 Inkstone 是哪一版，顺便告诉我 build？",
            "我这台 Mac 上的砚台是哪版？",
            "这个客户端对应的版本和构建编号分别是多少？",
            "What version of Inkstone is installed on this Mac?",
        ] {
            assert!(local_version_question(q), "{q}");
        }
        for q in [
            "这份文档记载的 Inkstone 本机版本是多少",
            "Inkstone GitHub 最新版？",
            "手册中写的正在运行的 Inkstone 是哪一版？",
            "告诉我这台电脑安装的 Inkstone 是哪个版本，再与导航里的版本做对比。",
            "我本机的 Python 是哪个版本",
            "Inkstone 本机版本有什么新功能？",
            "translate this app version into French",
            "本机 Inkstone 的版本和我的 macOS 版本分别是什么",
            "本机 Inkstone 版本怎么升级？",
        ] {
            assert!(!local_version_question(q), "{q}");
        }
        assert!(answer(
            "本机 Inkstone 是什么版本",
            &Default::default(),
            ReadingMode::Grounded
        )
        .is_none());
    }
}

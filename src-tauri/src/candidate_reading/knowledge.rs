//! Local evidence planning inside a previously authorized scope.
mod semantic;
use super::{providers, SearchResponse, SearchResult, Workspace};
use crate::{db, AppState};

// Count independent concepts, not repetitions of common words. This is a
// fallback for short paraphrases in keyword-only spaces, not a fact check.
const CONCEPTS: &[&[&str]] = &[
    &["寄存", "存放", "暂存", "保管", "寄放"],
    &["闭馆", "关门", "闭店", "打烊", "闭园", "闭市"],
    &["明早", "明天", "次日", "第二天", "翌日", "隔天"],
    &["凭证", "证件", "出示", "凭借", "凭", "核验码"],
    &[
        "行动不便",
        "腿脚不便",
        "腿脚不方便",
        "无法自行",
        "不便出行",
        "出行困难",
    ],
    &["回收", "收取", "来取", "取走", "收走", "收件", "收废"],
    &["废纸", "旧报纸", "旧纸", "纸箱", "纸板", "废报纸"],
    &["预约", "怎么约", "如何约", "预订", "预定", "挂号"],
    &["上门", "到家", "到户", "入户", "来家", "送到家"],
    &["押金", "保证金", "抵押款"],
    &["退还", "退回", "归还", "返还", "退给", "退款"],
    &["申请", "申领", "办理", "申办"],
    &["补交", "补充材料", "补齐", "补办", "缺什么", "还缺"],
    &["审核", "复核", "核对", "审批", "核准"],
    &["经办", "负责", "承办", "对接人", "联系人"],
    &["限期", "截止", "最迟", "最晚", "截至", "到期", "最后期限"],
    &["收费", "费用", "价格", "多少钱", "单价", "资费", "定价"],
    &["免费", "免收", "不收取", "不要钱", "免票"],
    &["预算", "经费", "拨款", "资金"],
    &["取消", "撤销", "作废", "废止", "失效"],
    &["变更", "更改", "改为", "调整", "更正", "修订"],
    &["上线", "发布", "发版", "推出", "投产"],
    &["回退", "回滚", "降级", "还原版本"],
    &["故障", "异常", "报错", "出错", "失败"],
    &["方案", "办法", "举措", "措施", "对策"],
    &["风险", "隐患", "潜在问题", "不确定性"],
    &["结论", "决议", "决定", "定论", "定稿", "敲定"],
];
fn concepts(text: &str) -> impl Iterator<Item = &'static [&'static str]> + '_ {
    CONCEPTS
        .iter()
        .copied()
        .filter(move |words| words.iter().any(|word| text.contains(word)))
}

pub(crate) fn paraphrase_score(question: &str, text: &str) -> usize {
    concepts(question)
        .filter(|words| words.iter().any(|word| text.contains(word)))
        .count()
}

use crate::space_rules::Rules;
use rusqlite::{params_from_iter, Connection};
use std::collections::{HashMap, HashSet};

pub(crate) const GUIDANCE: &str = "按用户要求先给结论，再给能核对它的原文出处。不要依据通常做法补写原文没有的限制、空间关系和因果。逐项区分对象、版本、时间和单位；多篇对照用同一组维度，保留各篇独有条件。若资料相互矛盾，按同一事项并列旧值 [出处]、新值 [出处] 和更正或生效依据 [出处]。仅在有明确取代或生效依据时采用新口径，否则保留分歧并说明待核实点。文件名、上传顺序和修改时间不证明生效先后。编号须完整一致，相似项不可替代。可从不同原句合并同一对象的信息，不能拼凑不同对象。只回答用户所问的字段，缺证只标明缺的那项。不要扩展到其他未问事项，不要重复摘录、解释流程或列通用免责声明。正文只显示 [1] 形式的引文序号，不显示内部来源 ID 或流程术语。用简短自然的语言，比较时每个维度一行，先说哪一方更高或更低再给数值。摘录不代表全文。";

pub(crate) fn synthesis(q: &str) -> bool {
    let q = q.to_lowercase();
    [
        "对比",
        "比较",
        "对照",
        "梳理",
        "汇总",
        "综述",
        "归纳",
        "总结",
        "概括",
        "概览",
        "摘要",
        "异同",
        "差异",
        "整合",
        "横向",
        "冲突",
        "分歧",
        "不一致",
        "矛盾",
        "共同点",
        "分别",
        "各自",
        "变化",
        "相差",
        "算一下",
        "计算过程",
        "compare ",
        "contrast ",
        "synthesi",
        "summari",
        "differences",
        "conflict",
        "overview",
    ]
    .iter()
    .any(|w| q.contains(w))
}

pub(crate) fn overview(q: &str) -> bool {
    [
        "概览",
        "综述",
        "总览",
        "摘要",
        "概括",
        "总结",
        "主要内容",
        "主要讲",
        "覆盖哪些",
        "有哪些主题",
        "summar",
        "overview",
    ]
    .iter()
    .any(|w| q.contains(w))
}

pub(crate) fn names(q: &str) -> Vec<&str> {
    if [
        "提到了《",
        "提到《",
        "引用《",
        "引用了《",
        "出现过《",
        "出现《",
        "包含《",
    ]
    .iter()
    .any(|w| q.contains(w))
    {
        return vec![];
    }
    let mut titles = Vec::new();
    for part in q.split('《').skip(1) {
        if let Some((t, _)) = part.split_once('》') {
            let t = t.trim();
            if !t.is_empty() && t.len() <= 360 && !t.contains(['/', '\\']) && !titles.contains(&t) {
                titles.push(t);
            }
        }
    }
    titles
}

pub(crate) const EXCLUSION_NOTICE: &str =
    "这次没有发送资料。请只选中允许使用的文档，移除问题中的排除条件后再提问。";

// Resolve negative scope before title matching, expansion, retrieval and any
// provider call. A mention following a negation is never positive consent.
// Do not infer the complement of a list: even an empty list can mean an
// entire workspace in a Selection.
pub(crate) fn excluded(q: &str) -> bool {
    let folded = q.to_ascii_lowercase().replace('’', "'");
    let joined: String = folded
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '\u{200b}'..='\u{200d}' | '\u{feff}'))
        .collect();
    // Do not let a prohibition against web search veto a positive file
    // selection. An explicitly quoted title after a negation still wins.
    let has_target = joined.contains(['《', '「', '“', '"', '\x60']) ||
        "文档 材料 旧稿 旧版 初稿 通知 附件 笔记 这篇 那篇 文件 资料 第一个 第二个 第一篇 第二篇 前者 后者 .md .txt .pdf .docx document file note attachment"
            .split_whitespace().any(|x| joined.contains(x));
    if "排除 忽略 跳过 剔除 去掉 除去 除了 不含《 除外 》以外 》之外 」以外 ”以外 》不要 》不看 》别用 》不读"
        .split_whitespace().any(|x| joined.contains(x)) {
        return true;
    }
    let english = folded
        .split(|c: char| !c.is_ascii_alphabetic() && c != '\'')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let spaced = format!(" {english} ");
    if [
        " exclude ",
        " excluding ",
        " except ",
        " ignore ",
        " skip ",
        " omit ",
        " disregard ",
        " without using ",
        " do not use ",
        " don't use ",
        " do not read ",
        " don't read ",
        " do not include ",
        " don't include ",
        " do not reference ",
        " do not cite ",
        " do not send ",
        " do not upload ",
        " do not share ",
        " do not let ",
        " don't let ",
        " don't send ",
        " don't upload ",
        " don't share ",
        " never send ",
        " never read ",
        " never upload ",
        " never use ",
    ]
    .iter()
    .any(|x| spaced.contains(x))
        && (has_target
            || !["web", "internet", "online"]
                .iter()
                .any(|x| folded.contains(x)))
    {
        return true;
    }
    for word in "不要 请勿 别再 别 禁止 无需 不许 不得 不能 不需要 切勿 勿 不".split_whitespace()
    {
        for (pos, _) in joined.match_indices(word) {
            // 分别、区别、识别 are not prohibitions.
            if word == "别" && joined[..pos].ends_with(['分','区','识','差','特']) {
                continue;
            }
            let phrase = joined[pos + word.len()..]
                .trim_start_matches(['，', '、', ',', ':', '：', '去', '再']);
            if phrase.is_empty() {
                continue;
            }
            let starts = |options: &str| options.split_whitespace().any(|x| phrase.starts_with(x));
            if starts("用展开 用列 用说明 用解释 用赘述 用分析 用详细 用重复 用给 用写 联网 上网 搜索网页 查网 用网页 使用网页 用网络 使用网络 带资料 用常识 使用常识 用外部 使用外部 用历史 使用历史") {
                continue;
            }
            // An intervening subject such as “让模型” must not turn a
            // prohibited title into a positive selection. Keep unrelated
            // instructions in a separate clause (e.g. 不要联网，只查《甲》).
            let clause = phrase.split(['。','，',',','；',';','？','?','！','!','、']).next().unwrap_or_default();
            if clause.contains(['《','「','“','"','`']) && word != "不" {
                return true;
            }
            if starts("《 「 “ 阅读 看 读取 查阅 参考 扫描 使用 调用 读 用 上传 发给 发送 转发 外发 外传 提交 分享 传输 传给 传送 交给 让模型 给模型 向模型 允许模型")
                || has_target && starts("查询 引用 依据 根据 考虑 包含 包括 检索 访问 发送 分析 采用 涉及 提供 提取 纳入 基于 碰 打开 把 将 从 选取 选中") {
                return true;
            }
        }
    }
    false
}

pub(crate) fn mentioned<'a>(q: &str, titles: impl Iterator<Item = &'a str>) -> Vec<String> {
    let mut matched = names(q).into_iter().map(str::to_string).collect::<Vec<_>>();
    if !matched.is_empty() {
        return matched;
    }
    if q.contains('《') {
        return matched;
    }
    let lower = q.to_lowercase();
    for title in titles {
        let stem = std::path::Path::new(title)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(title);
        let quoted = ["「", "“", "`"]
            .iter()
            .any(|c| q.contains(&format!("{c}{stem}")));
        if stem.chars().count()
            < if quoted {
                2
            } else if q.contains(&format!("{stem}这份")) || q.contains(&format!("{stem}这篇")) {
                3
            } else {
                5
            }
            || !lower.contains(&stem.to_lowercase())
        {
            continue;
        }
        if !matched.iter().any(|name| name.contains(stem)) {
            matched.retain(|name| !stem.contains(name.as_str()));
            matched.push(stem.to_owned());
        }
    }
    matched.sort_by_key(|t| lower.find(&t.to_lowercase()));
    matched
}

fn title_matches(title: &str, name: &str) -> bool {
    title.eq_ignore_ascii_case(name)
        || std::path::Path::new(title)
            .file_stem()
            .and_then(|s| s.to_str())
            .is_some_and(|t| t.eq_ignore_ascii_case(name))
}

fn id_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '-' | '_')
}

pub(crate) fn identifiers(q: &str) -> Vec<String> {
    let mut result = Vec::new();
    for raw in q.split(|c: char| !id_char(c)) {
        let id = raw.trim_matches(['-', '_']);
        if (4..=80).contains(&id.len())
            && id.bytes().any(|c| c.is_ascii_alphabetic())
            && id.bytes().any(|c| c.is_ascii_digit())
            && (id.contains(['-', '_']) || id.bytes().filter(u8::is_ascii_digit).count() >= 3)
        {
            let id = id.to_ascii_lowercase();
            if !result.contains(&id) {
                result.push(id);
            }
        }
    }
    result
}

fn exact(text: &str, term: &str) -> bool {
    let text = text.to_ascii_lowercase();
    text.match_indices(term)
        .any(|(i, _)| match_at(&text, term, i))
}

pub(crate) fn match_at(text: &str, term: &str, i: usize) -> bool {
    (!term.starts_with(id_char) || !text[..i].ends_with(id_char))
        && (!term.ends_with(id_char) || !text[i + term.len()..].starts_with(id_char))
}

pub(crate) fn literals(q: &str) -> Vec<String> {
    let mut needles = identifiers(q);
    if q.contains('《') && names(q).is_empty() {
        for title in q
            .split('《')
            .skip(1)
            .filter_map(|part| part.split_once('》').map(|pair| pair.0))
        {
            if (2..=100).contains(&title.chars().count()) {
                needles.push(title.to_ascii_lowercase());
            }
        }
    }
    if [
        "出现",
        "包含",
        "原句",
        "原话",
        "逐字",
        "原文查",
        "精确",
        "原样",
        "在哪些",
        "在哪几",
        "grep",
        "exact phrase",
        "verbatim",
    ]
    .iter()
    .any(|t| q.contains(t))
    {
        for (open, close) in [('“', '”'), ('「', '」'), ('"', '"'), ('`', '`')] {
            let mut rest = q;
            while let Some((value, tail)) =
                rest.split_once(open).and_then(|(_, s)| s.split_once(close))
            {
                let value = value.trim().to_ascii_lowercase();
                if (2..=100).contains(&value.chars().count()) && !needles.contains(&value) {
                    needles.push(value);
                }
                rest = tail;
            }
        }
    }
    needles
}

// Excerpts for an explicit set of documents. Keep one affordable passage per
// document before any second passage. An overview starts with a spread across
// the text, a lookup starts with its best-matching chunk even at the very end.
pub(crate) fn selected_parts(
    q: &str,
    title: &str,
    body: &str,
    share: usize,
) -> Vec<(String, usize, usize)> {
    if body.trim().is_empty() {
        return vec![];
    }
    let readable = crate::files::reading_text(body);
    let body = readable.as_ref();
    let span = share.clamp(256, 2600);
    if body.chars().count() <= span {
        return vec![(body.into(), 1, body.lines().count())];
    }
    let mut chunks = db::local_chunks(body, title, span.min(1150));
    let terms = db::query_terms(q);
    let needles = literals(q);
    let len = chunks.len();
    let mut order: Vec<_> = (0..len).collect();
    order.sort_by_cached_key(|&i| {
        let c = &chunks[i];
        let text = c.text.to_lowercase();
        std::cmp::Reverse((
            needles.iter().filter(|s| exact(&text, s)).count(),
            terms.iter().filter(|t| text.contains(t.as_str())).count()
                + paraphrase_score(q, &text) * 2,
        ))
    });
    if overview(q) && len > 2 {
        let first = order[0];
        let mut head = vec![first];
        for i in [0, len - 1, len / 2, len / 4, 3 * len / 4] {
            if !head.contains(&i) {
                head.push(i);
            }
        }
        order.retain(|i| !head.contains(i));
        head.extend(order);
        order = head;
    }
    order
        .into_iter()
        .take(8)
        .map(|i| {
            let c = &mut chunks[i];
            (std::mem::take(&mut c.text), c.start_line, c.end_line)
        })
        .collect()
}

pub(crate) struct Plan {
    pub sources: Vec<SearchResult>,
    pub step: String,
    pub gap: Option<String>,
}
impl Plan {
    fn gap(reason: String) -> Self {
        Self {
            sources: vec![],
            step: "知识问答 · 范围核对".into(),
            gap: Some(reason),
        }
    }
}

type Catalog = HashMap<String, (String, String)>;

// Only fixed SQL fragments are supplied by callers. A literal is always a
// bound value. Search the active index, never walk a directory or use a shell.
fn rows(
    conn: &Connection,
    docs: &Catalog,
    filter: &str,
    values: Vec<rusqlite::types::Value>,
    limit: usize,
    required: Option<&str>,
) -> Result<Vec<SearchResult>, String> {
    let sql = format!(
        "SELECT c.id,c.path,c.hash,c.start_line,c.end_line,c.text,c.heading
        FROM chunks c JOIN documents d ON d.path=c.path AND d.hash=c.hash
        WHERE {filter} ORDER BY c.path,c.start_line,c.id"
    );
    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut cursor = stmt
        .query(params_from_iter(values))
        .map_err(|e| e.to_string())?;
    let mut result = Vec::new();
    while let Some(row) = cursor.next().map_err(|e| e.to_string())? {
        let path: String = row.get(1).map_err(|e| e.to_string())?;
        let Some((id, title)) = docs.get(&path) else {
            continue;
        };
        let hit = (|| -> rusqlite::Result<SearchResult> {
            let hash: String = row.get(2)?;
            let mut hit =
                super::explicit_passage(&path, title, &hash, row.get(3)?, row.get(4)?, row.get(5)?);
            hit.id = row.get(0)?;
            hit.document_id = Some(id.clone());
            hit.heading = row.get(6)?;
            hit.evidence = true;
            hit.match_kind = super::named_sources::MATCH_KIND.into();
            Ok(hit)
        })()
        .map_err(|e| e.to_string())?;
        if required.is_some_and(|term| !exact(&hit.text, term)) {
            continue;
        }
        result.push(hit);
        if result.len() == limit {
            break;
        }
    }
    Ok(result)
}

fn fair(mut hits: Vec<SearchResult>, rules: &Rules, budget: usize) -> Vec<SearchResult> {
    let mut counts = HashMap::new();
    let mut seen = HashSet::new();
    hits.retain(|h| {
        !rules.deduplicate
            || seen.insert((
                h.path.clone(),
                h.text.split_whitespace().collect::<Vec<_>>().join(" "),
            ))
    });
    let mut numbered = hits
        .into_iter()
        .map(|h| {
            let count = counts.entry(h.path.clone()).or_insert(0usize);
            *count += 1;
            (*count, h)
        })
        .collect::<Vec<_>>();
    numbered.sort_by_key(|(index, _)| *index);
    let mut result = Vec::new();
    let mut remaining = budget.saturating_sub(GUIDANCE.chars().count() + 8);
    for (i, h) in numbered {
        if i > rules.per_document {
            continue;
        }
        let cost = providers::chat_source_text(std::slice::from_ref(&h))
            .chars()
            .count()
            + 8;
        if cost <= remaining {
            remaining -= cost;
            result.push(h);
            if result.len() >= rules.limit.min(rules.recall) {
                break;
            }
        }
    }
    result
}

fn score(terms: &[String], text: &str) -> usize {
    let text = text.to_lowercase();
    terms
        .iter()
        .filter(|t| t.chars().count() >= 2 && text.contains(t.as_str()))
        .count()
}

fn sort_named(hits: &mut Vec<SearchResult>, q: &str, terms: &[String], needles: &[String]) {
    if hits.is_empty() {
        return;
    }
    let last = hits.len() - 1;
    let spread = [hits[0].id, hits[last].id, hits[last / 2].id];
    hits.sort_by_cached_key(|h| {
        let literal = needles.iter().filter(|s| exact(&h.text, s)).count();
        let focus = score(terms, &h.text) + paraphrase_score(q, &h.text) * 2;
        let position = if overview(q) {
            spread
                .iter()
                .position(|id| id == &h.id)
                .map_or(0, |i| 3 - i)
        } else {
            0
        };
        let body = h
            .text
            .lines()
            .any(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'));
        std::cmp::Reverse((literal, body, focus, position))
    });
}

// Only a deliberate space request can enter this route. No expansion on
// historical ranges, strict ranking, or a space with expansion disabled.
pub(crate) fn prepare(
    state: &AppState,
    ws: &Workspace,
    q: &str,
    found: Option<&SearchResponse>,
    budget: usize,
) -> Result<Option<Plan>, String> {
    if found.is_some_and(|f| {
        f.strict_reader_floor.is_some() || !f.expand_parents || f.results.iter().any(|r| r.id < 0)
    }) {
        return Ok(None);
    }
    let explicit = !names(q).is_empty();
    let needles = literals(q);
    let compound = multi_question(q);
    let synth = synthesis(q);
    let all = overview(q)
        && [
            "整个空间",
            "空间里都",
            "这个空间",
            "本空间",
            "整个知识库",
            "所有文档",
            "全部文档",
            "whole space",
            "all documents",
        ]
        .iter()
        .any(|s| q.contains(s));
    let related = concepts(q).count() >= 3;
    let semantic = found.and_then(|f| semantic::supported(q, f));
    if found.is_some() && !synth && !related && !compound && semantic.is_none() {
        return Ok(None);
    }
    let Some(docs) = crate::managed_sources(&state.data_dir, ws)? else {
        return Ok(None);
    };
    let named = mentioned(q, docs.values().map(|(_, t)| t.as_str()));
    if excluded(q) && !named.is_empty() {
        return Ok(Some(Plan::gap(
            "问题含有排除范围。请直接选中要查的文档，以免读到不希望引用的资料。".into(),
        )));
    }
    if found.is_none() && named.is_empty() && needles.is_empty() && !all {
        return Ok(None);
    }
    let rules = crate::space_rules::resolve(
        &state.data_dir,
        &crate::assistant::workspace_id(&state.data_dir, ws),
    )?;
    if !rules.expand_parents {
        if explicit {
            return Ok(Some(Plan::gap(
                "空间已关闭原文扩展，请直接选择指定文档后提问。".into(),
            )));
        }
        return Ok(None);
    }
    let conn = db::inspect(&ws.db)?;
    let terms = db::query_terms(q);
    let mut hits = Vec::new();
    let mut required = Vec::new();
    let label;
    if !named.is_empty() || all && needles.is_empty() {
        let mut paths = Vec::new();
        if named.is_empty() {
            label = "空间概览";
            paths.extend(docs.keys().map(String::as_str));
            paths.sort_by_key(|path| (&docs[*path].1, *path));
            paths.truncate(rules.recall);
        } else {
            label = if named.len() == 1 {
                "点名单篇"
            } else {
                "点名多篇"
            };
            if named.len() > rules.limit.min(rules.recall) {
                return Ok(Some(Plan::gap(
                    "点名文档数超过当前空间的引用上限，请分批提问或调整上限。".into(),
                )));
            }
            for name in named {
                let mut matched = docs
                    .iter()
                    .filter(|(_, (_, title))| title_matches(title, &name));
                let Some((path, _)) = matched.next() else {
                    return Ok(Some(Plan::gap(format!(
                        "当前空间没有标题完全匹配的文档 {}。请核对标题，或直接选择文档。",
                        super::display_literal(&name)
                    ))));
                };
                if matched.next().is_some() {
                    return Ok(Some(Plan::gap(format!(
                        "当前空间有多篇同名文档 {}，请直接选择要使用的那一篇。",
                        super::display_literal(&name)
                    ))));
                }
                required.push(path.as_str());
                paths.push(path.as_str());
            }
        }
        for path in paths {
            let mut parts = rows(
                &conn,
                &docs,
                "c.path=?1",
                vec![path.to_string().into()],
                if required.is_empty() { 12 } else { 512 },
                None,
            )?;
            if parts.len() == 512 {
                // Read the tail and matching FTS chunks even for very large books.
                let mut seen = parts.iter().map(|p| p.id).collect::<HashSet<_>>();
                let mut extra=rows(&conn,&docs,"c.id IN (SELECT id FROM chunks WHERE path=? ORDER BY start_line DESC,id DESC LIMIT 4)",vec![path.to_string().into()],4,None)?;
                for id in db::lexical_scored(&conn, q, Some(path))?
                    .into_iter()
                    .take(12)
                {
                    extra.extend(rows(&conn, &docs, "c.id=?", vec![id.id.into()], 1, None)?);
                }
                for needle in needles.iter().take(8) {
                    extra.extend(rows(
                        &conn,
                        &docs,
                        "c.path=? AND instr(lower(c.text),?)>0",
                        vec![path.to_string().into(), needle.clone().into()],
                        12,
                        Some(needle),
                    )?);
                }
                parts.extend(extra.into_iter().filter(|p| seen.insert(p.id)));
                parts.sort_by_key(|h| h.start_line);
            }
            if required.is_empty() {
                // Overview rows are ranked again across documents below.
                // Never let a matching title displace that document's body.
                let has_body = |part: &SearchResult| {
                    part.text
                        .lines()
                        .any(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'))
                };
                if parts.iter().any(has_body) {
                    parts.retain(has_body);
                }
            }
            sort_named(&mut parts, q, &terms, &needles);
            hits.extend(parts.into_iter().take(rules.per_document));
        }
    } else if !needles.is_empty() {
        label = "原文精确查找";
        if needles.len() > 8 {
            return Ok(Some(Plan::gap(
                "精确查找一次最多核对 8 个关键词，请分批提问。".into(),
            )));
        }
        let mut seen = HashSet::new();
        for needle in &needles {
            let mut parts = rows(
                &conn,
                &docs,
                "instr(lower(c.text),?1)>0",
                vec![needle.clone().into()],
                256,
                Some(needle),
            )?;
            parts.retain(|h| seen.insert(h.id));
            parts.sort_by_cached_key(|h| std::cmp::Reverse(score(&terms, &h.text)));
            hits.extend(parts);
        }
    } else {
        // BM25 and semantic ranks remain the primary candidates. Complement
        // them with a bounded local synonym search only for strong paraphrases.
        label = if semantic.is_some() {
            "语义检索与原文交叉核对"
        } else if synth || compound {
            "跨篇对照"
        } else {
            "同义线索核对"
        };
        let Some(found) = found else { return Ok(None) };
        let mut ids = found.results.iter().map(|s| s.id).collect::<Vec<_>>();
        if compound || synth {
            // One long document may dominate the merged ranking. Give each
            // independent part of the request a bounded local retrieval pass.
            for clause in q
                .split(['？', '?', '，', ',', '；', ';'])
                .map(str::trim)
                .filter(|c| c.chars().count() >= 4)
                .take(5)
            {
                for row in db::lexical_scored(&conn, clause, None)?.into_iter().take(6) {
                    if !ids.contains(&row.id) {
                        ids.push(row.id);
                    }
                }
            }
        }
        if related {
            let expansion = concepts(q)
                .take(6)
                .flat_map(|terms| terms.iter().copied())
                .collect::<Vec<_>>()
                .join(" ");
            for h in db::lexical_scored(&conn, &expansion, None)? {
                if !ids.contains(&h.id) {
                    ids.push(h.id);
                }
            }
        }
        ids.truncate(rules.recall);
        if ids.is_empty() {
            return Ok(None);
        }
        let placeholders = vec!["?"; ids.len()].join(",");
        hits = rows(
            &conn,
            &docs,
            &format!("c.id IN ({placeholders})"),
            ids.iter().copied().map(Into::into).collect(),
            rules.recall,
            None,
        )?;
        let shared = if compound {
            shared_subject(q, &hits)
        } else {
            None
        };
        let mut ranks = HashMap::new();
        for hit in &hits {
            let similarity = if related {
                paraphrase_score(q, &hit.text)
            } else {
                0
            };
            let count = score(&terms, &hit.text);
            let approved = found
                .results
                .iter()
                .any(|s| s.id == hit.id && s.hash == hit.hash && s.evidence);
            let bound = shared
                .as_ref()
                .is_some_and(|subject| hit.text.contains(subject));
            let aligned = semantic.is_some_and(|s| {
                s.id == hit.id && s.path == hit.path && s.hash == hit.hash && s.text == hit.text
            });
            if aligned || bound || similarity >= 3 || synth && (count >= 2 || approved) {
                let position = ids
                    .iter()
                    .position(|id| *id == hit.id)
                    .unwrap_or(usize::MAX);
                ranks.insert(
                    hit.id,
                    (bound, similarity, count, std::cmp::Reverse(position)),
                );
            }
        }
        hits.retain(|h| ranks.contains_key(&h.id));
        hits.sort_by_cached_key(|h| std::cmp::Reverse(ranks[&h.id]));
        if hits.is_empty()
            || synth
                && hits.iter().all(|s| s.path == hits[0].path)
                && !related
                && semantic.is_none()
        {
            return Ok(None);
        }
    }
    if !needles.is_empty()
        && hits
            .iter()
            .all(|h| !needles.iter().any(|id| exact(&h.text, id)))
    {
        let targets = needles
            .iter()
            .map(|s| super::display_literal(s))
            .collect::<Vec<_>>()
            .join("、");
        return Ok(Some(Plan::gap(format!("在本轮范围的有效索引中未找到完整匹配「{targets}」的原文，无法核实对应记录。相似编号未采用。请核对原文或更新索引。"))));
    }
    if all && required.is_empty() {
        hits.sort_by_cached_key(|h| std::cmp::Reverse(score(&terms, &h.text)));
    }
    let sources = fair(hits, &rules, budget);
    if let Some(gap) = literal_gap(q, sources.iter().map(|h| h.text.as_str())) {
        return Ok(Some(Plan::gap(gap)));
    }
    let used = sources
        .iter()
        .map(|h| h.path.as_str())
        .collect::<HashSet<_>>();
    if sources.is_empty() || !required.iter().all(|p| used.contains(p)) {
        return Ok(Some(Plan::gap("本轮范围内的有效索引或可用上下文不足，无法覆盖指定文档。请核对索引、缩小文档范围或分批提问。".into())));
    }
    if !crate::sources_current(state, ws, &sources) {
        return Err("索引原文或文档范围已变化，请重新提问".into());
    }
    let step = format!(
        "知识问答 · {label} · 本轮取用 {}/{} 篇 · {} 处原文",
        used.len(),
        docs.len(),
        sources.len()
    );
    Ok(Some(Plan {
        sources,
        step,
        gap: None,
    }))
}

// An explicitly named subset is a narrowing instruction, never permission
// to look elsewhere. Unnamed selected items remain available for other turns.
pub(crate) fn selected_ids(q: &str, docs: &[(String, String)]) -> Result<Vec<String>, String> {
    let titles = mentioned(q, docs.iter().map(|(_, title)| title.as_str()));
    if excluded(q) {
        return Err(EXCLUSION_NOTICE.into());
    }
    if titles.is_empty() {
        return Ok(docs.iter().map(|d| d.0.clone()).collect());
    }
    let mut ids = Vec::new();
    for title in titles {
        let mut matches = docs.iter().filter(|(_, name)| title_matches(name, &title));
        let Some((id, _)) = matches.next() else {
            return Err(format!(
                "所选资料中没有与 {} 完全同名的文档，请核对标题或重新选篇。",
                super::display_literal(&title)
            ));
        };
        if matches.next().is_some() {
            return Err(format!(
                "所选资料中有多篇同名的 {}，请只选要使用的那一篇。",
                super::display_literal(&title)
            ));
        }
        if !ids.contains(id) {
            ids.push(id.clone());
        }
    }
    Ok(ids)
}

fn multi_question(q: &str) -> bool {
    q.trim_end_matches(['？', '?', '。'])
        .contains(['？', '?', '；', ';'])
        || crate::evidence_reader::split_facets(q).len() > 1
}

// A compound question can introduce a subject once, then ask for fields
// stored in separate files. Anchor on the longest specific text shared by
// the question and at least two *different* originals, not on a field name.
fn shared_subject(q: &str, hits: &[SearchResult]) -> Option<String> {
    let mut candidates = Vec::new();
    for token in q
        .split(|c: char| !c.is_alphanumeric())
        .filter(|s| s.chars().count() >= 4)
        .take(12)
    {
        let chars = token.chars().take(80).collect::<Vec<_>>();
        for width in (4..=chars.len().min(12)).rev() {
            for window in chars.windows(width) {
                let term = window.iter().collect::<String>();
                if [
                    "这个空间",
                    "根据资料",
                    "文档中的",
                    "分别说明",
                    "多少",
                    "怎么",
                    "哪些",
                    "什么",
                    "能不能",
                    "本次",
                    "资料里",
                    "请问",
                ]
                .iter()
                .any(|s| term.contains(s))
                {
                    continue;
                }
                if term.is_ascii() && term.len() < 6 {
                    continue;
                }
                let mut paths = hits
                    .iter()
                    .filter(|h| {
                        h.text.contains(&term)
                            && h.text
                                .lines()
                                .any(|line| !line.trim().starts_with('#') && line.contains(&term))
                    })
                    .map(|h| &h.path);
                if let Some(first) = paths.next() {
                    if paths.any(|path| path != first) {
                        candidates.push((width, term));
                        break;
                    }
                }
            }
            if candidates.last().is_some_and(|(n, _)| *n >= width) {
                break;
            }
        }
    }
    candidates
        .into_iter()
        .max_by_key(|(n, _)| *n)
        .map(|(_, name)| name)
}

pub(crate) fn joint_read(q: &str) -> bool {
    synthesis(q)
        || !names(q).is_empty()
        || !literals(q).is_empty()
        || q.trim_end_matches(['？', '?', '。'])
            .contains(['？', '?', '；', ';'])
        || [
            "两份",
            "两篇",
            "这几",
            "这三",
            "各篇",
            "这批",
            "几份",
            "一共",
            "结合",
            "both documents",
        ]
        .iter()
        .any(|word| q.contains(word))
}

// The single-clause numeric guard may have to remove a cell or half of an
// emphasized sentence. Never splice the remaining Markdown back together.
// For grouped evidence show the checked arithmetic and the cited source lines
// side by side. Unverified model numbers are never reintroduced here.
pub(crate) fn grouped_result(
    question: &str,
    sources: &[(usize, &str)],
    labels: &[&str],
) -> Option<String> {
    if sources.len() < 2 || sources.len() != labels.len() {
        return None;
    }
    let note = crate::evidence_reader::calculation_note(question, sources);
    let terms = db::query_terms(question);
    let mut quotes = Vec::new();
    for (&(id, text), label) in sources.iter().zip(labels) {
        let mut lines = text
            .lines()
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.starts_with('#') && s.chars().count() <= 320)
            .filter(|s| s.chars().any(|c| c.is_ascii_digit()))
            .filter(|s| score(&terms, s) > 0 || paraphrase_score(question, s) > 0)
            .take(3)
            .collect::<Vec<_>>();
        lines.dedup();
        if lines.is_empty() {
            continue;
        }
        let quote = super::display_literal(&lines.join(" "));
        quotes.push(format!(
            "- {} [{}]　{}",
            super::display_literal(label),
            id,
            quote
        ));
    }
    if quotes.len() < 2 || quotes.len() > 8 {
        return None;
    }
    let mut sections = Vec::new();
    if let Some(calc) = note.as_deref() {
        sections.push(calc.to_string());
    }
    sections.push(format!("**原文对照**\n\n{}", quotes.join("\n")));
    if note.is_none()
        && ["冲突", "不一致", "矛盾", "分歧"]
            .iter()
            .any(|word| question.contains(word))
    {
        sections.push(
            "请分别核对各篇的数值和适用条件。如有分歧，仅凭以上片段无法确定应采用哪一份。".into(),
        );
    }
    Some(sections.join("\n\n"))
}

pub(crate) fn literal_gap<'a>(q: &str, bodies: impl Iterator<Item = &'a str>) -> Option<String> {
    let mut missing = literals(q);
    if missing.is_empty() {
        return None;
    }
    for text in bodies {
        missing.retain(|s| !exact(text, s));
    }
    if missing.is_empty() {
        return None;
    }
    let focus = missing
        .iter()
        .take(8)
        .map(|v| super::display_literal(v))
        .collect::<Vec<_>>()
        .join("、");
    Some(format!("本轮可引用原文未覆盖完整匹配的「{focus}」。为避免借用相似记录，请核对编号、文档和索引，或分批提问。"))
}

impl Plan {
    // Report the evidence actually read by the local lookup. No embedding,
    // candidate review, or remote re-ranking was performed for this path.
    pub(crate) fn receipt(&self) -> SearchResponse {
        SearchResponse {
            results: vec![],
            warning: None,
            semantic: false,
            evidence_count: self.sources.len(),
            graph_revision: None,
        strict_reader_floor: None,
            expand_parents: true,
        expand_slices: true,
            candidate_count: self.sources.len(),
            retrieval_mode: "keyword".into(),
            rerank_status: "not-requested".into(),
        }
    }
    pub(crate) fn scoped(self) -> super::ScopedContext {
        super::ScopedContext {
            gap: self.gap,
            coverage: Default::default(),
            stats: None,
            sources: self.sources,
            guidance: format!("\n{GUIDANCE}"),
            step: Some(self.step),
            warning: None,
            grouped: true,
        }
    }
}
pub(crate) fn direct(
    state: &AppState,
    ws: &Workspace,
    q: &str,
    budget: usize,
    strict: bool,
) -> Result<Option<Plan>, String> {
    if strict {
        if !names(q).is_empty() {
            return Ok(Some(Plan::gap(
                "本轮启用了严格重排。请先选中点名文档并选择关键词方式，或按空间检索提问。".into(),
            )));
        }
        return Ok(None);
    }
    if q.chars().count() > 1500 {
        return Err("请输入 1～1500 字符的查询内容".into());
    }
    prepare(state, ws, q, None, budget)
}

#[cfg(test)]
mod tests;

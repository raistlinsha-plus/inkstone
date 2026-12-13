//! Recover active lines for a subject named in the question, without
//! requiring a quoted file title. Never scan additional documents or expand
//! an excluded, manually split, strict-reranked or explicit title scope.
use super::{providers, SearchResponse, SearchResult, Workspace};
use crate::db;
use rusqlite::params;
use std::collections::HashSet;

pub(crate) const GUIDANCE: &str = "下面是当前空间按问题对象与字段找到的原文。先检查对象、时间和适用范围，再逐项回答并紧跟引用。明确生效的修订优先于旧安排，区分更改前、现行、往期、计划和未定。不能凭文件名、排序或最大版本号判断现行状态。相同对象的有效记录冲突时并列出处，不代选。缺项只能说本轮未查到，禁止推断不存在。";
pub(crate) const LABEL: &str = "按问题对象和字段定位空间原句，核对修订与适用范围";
const KIND: &str = "subject-index-line";

fn contains_any(s: &str, terms: &[&str]) -> bool {
    terms.iter().any(|term| s.contains(term))
}

// Preserve the leading subject of a title or section even when segmentation
// splits a proper noun into one-character terms. Avoid matching a bare label.
fn heading_anchor<'a>(query: &str, heading: &'a str) -> Option<&'a str> {
    let heading = heading.trim_start_matches(|c: char| !c.is_alphanumeric());
    let n = heading
        .chars()
        .take_while(|c| c.is_alphanumeric())
        .take(36)
        .count();
    if n < 3 {
        return None;
    }
    let mut end = heading.chars().take(n).map(char::len_utf8).sum();
    while end > 0 {
        let part = &heading[..end];
        if part.chars().count() < 3 {
            break;
        }
        if query.contains(part)
            && ![
                "工作坊",
                "最新版",
                "当前版",
                "本次活动",
                "负责人",
                "本项目",
                "资料库",
                "知识库",
                "当前安排",
                "往期记录",
            ]
            .contains(&part)
        {
            return Some(part);
        }
        end -= part.chars().next_back()?.len_utf8();
    }
    None
}

pub(crate) const MULTI_LABEL: &str = "按独立小问分别查找空间原句，逐项绑定引用";

/// Split only independent questions. A match on the first subject must never
/// end the search for a second subject, nor lend it the first citation.
pub(crate) async fn locate(
    state: &crate::AppState,
    ws: &Workspace,
    query: &str,
    found: &SearchResponse,
    budget: usize,
) -> Result<Option<(Vec<SearchResult>, Vec<String>)>, String> {
    if !found.expand_parents
        || found.strict_reader_floor.is_some()
        || query.contains(['《', '》'])
        || query.chars().count() > 250
    {
        return Ok(None);
    }
    let facets = crate::evidence_reader::split_facets(query);
    if facets.len() < 2 {
        return Ok(originals(ws, query, found, budget)?.map(|rows| (rows, Vec::new())));
    }
    if facets.len() > 4
        || !query
            .trim_end_matches(['？', '?'])
            .contains(['？', '?', '；', ';'])
        || query.chars().any(|c| c.is_ascii_digit())
    {
        return Ok(None);
    }
    let mut rows = Vec::with_capacity(facets.len());
    let mut reserve = 0;
    for (i, facet) in facets.iter().enumerate() {
        let Some(key) = independent_key(facet) else {
            return Ok(None);
        };
        let mut candidates = independent_rows(&key, found);
        if candidates.is_empty() {
            // A long first question can consume every slot in the combined
            // ranking. Refill locally, in the exact same authorized space.
            let more = crate::search_workspace(
                state,
                facet,
                None,
                false,
                Some("keyword"),
                &crate::chat_runs::cancel(state),
                None,
                Some(ws.clone()),
            )
            .await?;
            if !more.expand_parents || more.strict_reader_floor.is_some() {
                return Ok(None);
            }
            candidates = independent_rows(&key, &more);
        }
        let [row] = candidates.as_slice() else {
            return Ok(None);
        };
        if rows
            .iter()
            .any(|r: &SearchResult| r.path == row.path && r.start_line == row.start_line)
        {
            return Ok(None);
        }
        rows.push(row.clone());
        reserve += super::facet_note(facet, &[i + 1]).chars().count();
    }
    Ok(admit(ws, rows, budget.saturating_sub(reserve))?.map(|rows| (rows, facets)))
}

// Keep the subject, action, qualifiers and units in order. A question word
// can be replaced by the value in the original. Reject speculation, partial
// subject matches, leading pronouns and multi-sentence paragraphs.
fn independent_key(facet: &str) -> Option<String> {
    if !contains_any(facet, &["多少", "几", "谁", "什么", "哪", "何时"])
        || contains_any(
            facet,
            &[
                "之前", "以后", "后来", "应该", "需要", "可能", "分别", "建议", "哪些", "举例",
            ],
        )
        || facet.chars().count() > 42
        || facet.contains(['，', ',', '、', '：', ':'])
    {
        return None;
    }
    let key = facet
        .trim_start_matches("请问")
        .replace("什么颜色", "色")
        .replace("多少", "")
        .replace("什么", "")
        .replace("哪个", "")
        .replace("何时", "")
        .replace(
            [
                '谁', '几', '哪', '需', '的', '了', '有', '由', '是', '为', '？', '?', ' ',
            ],
            "",
        );
    (key.chars().count() >= 4).then_some(key)
}

fn independent_rows(key: &str, found: &SearchResponse) -> Vec<SearchResult> {
    let hits = found
        .results
        .iter()
        .filter(|r| {
            r.document_id.is_some()
                && r.id > 0
                && r.bm25_rank.is_some()
                && !r.match_kind.contains("wiki")
        })
        .collect::<Vec<_>>();
    let anchor = key.chars().take(3).collect::<String>();
    let mut seen = std::collections::HashSet::new();
    let mut rows = matching_rows(&hits, |hit, text| {
        let body = text
            .trim()
            .trim_start_matches(['-', '*', ' '])
            .trim_end_matches('。');
        let uncertain = [
            "计划",
            "可能",
            "暂定",
            "取消",
            "已作废",
            "变更",
            "历史",
            "旧版",
            "草案",
            "示例",
            "假设",
            "如果",
            "未经",
            "预计",
            "候选",
            "尚未",
            "并非",
            "未能",
            "不再",
            "原定",
        ];
        if !body.starts_with(&anchor)
            || body.chars().count() > 90
            || body.contains(['。', '；', ';', '？', '?', '，', ',', '[', ']', '<', '>'])
            || contains_any(body, &uncertain)
            || contains_any(&hit.heading, &uncertain)
            || hit
                .title
                .as_deref()
                .is_some_and(|s| contains_any(s, &uncertain))
        {
            return false;
        }
        let mut chars = body.chars();
        key.chars().all(|c| chars.any(|actual| actual == c))
    });
    rows.retain(|r| seen.insert((r.path.clone(), r.start_line)));
    rows
}

fn originals(
    ws: &Workspace,
    query: &str,
    found: &SearchResponse,
    budget: usize,
) -> Result<Option<Vec<SearchResult>>, String> {
    if !found.expand_parents
        || found.strict_reader_floor.is_some()
        || query.contains(['《', '》'])
        || query.chars().count() > 250
        || contains_any(
            query,
            &[
                "如果", "假设", "期间", "排除", "除外", "同比", "环比", "相差", "比较", "对比",
                "总计", "合计",
            ],
        )
        || query.chars().any(|c| c.is_ascii_digit())
    {
        return Ok(None);
    }
    let hits: Vec<_> = found
        .results
        .iter()
        .filter(|hit| {
            hit.document_id.is_some()
                && hit.id > 0
                && hit.bm25_rank.is_some()
                && !hit.match_kind.contains("wiki")
        })
        .collect();
    if hits.is_empty() {
        return Ok(None);
    }
    let latest = contains_any(
        query,
        &[
            "最新",
            "当前",
            "目前",
            "现行",
            "修订",
            "更改",
            "改了",
            "改到",
            "现在",
            "更新后",
        ],
    );
    let mut subjects = HashSet::new();
    for hit in &hits {
        for title in [hit.heading.as_str(), hit.title.as_deref().unwrap_or("")] {
            if let Some(subject) = heading_anchor(query, title) {
                subjects.insert(subject);
            }
        }
    }
    let Some(anchor) = subjects.iter().max_by_key(|s| s.chars().count()).copied() else {
        // An unnamed event is resolvable when a revision is requested and its
        // heading and body agree with the requested fields.
        if !latest {
            return Ok(None);
        }
        return revised_event(ws, query, budget, &hits);
    };
    if subjects.iter().any(|s| !anchor.contains(*s)) {
        return Ok(None);
    }
    let tail = query.replace(anchor, "");
    let mut terms = db::query_terms(&tail);
    terms.retain(|w| {
        w.chars().count() >= 2
            && !matches!(
                w.as_str(),
                "目前"
                    | "现在"
                    | "当前"
                    | "现行"
                    | "最新"
                    | "分别"
                    | "一下"
                    | "安排"
                    | "刚才"
                    | "是否"
                    | "问题"
                    | "几时"
                    | "几点"
                    | "就是"
                    | "可以"
                    | "帮我"
                    | "查询"
                    | "修订"
                    | "活动"
            )
    });
    let terms: Vec<_> = terms.iter().map(String::as_str).collect();
    if terms.is_empty() {
        return Ok(None);
    }
    let rows = matching_rows(&hits, |hit, line| {
        (hit.heading.contains(anchor) || hit.title.as_deref().is_some_and(|s| s.contains(anchor)))
            && contains_any(&line.to_lowercase(), &terms)
    });
    admit(ws, rows, budget)
}

fn revised_event(
    ws: &Workspace,
    query: &str,
    budget: usize,
    hits: &[&SearchResult],
) -> Result<Option<Vec<SearchResult>>, String> {
    let fields: Vec<&str> = [
        "入场",
        "散场",
        "进场",
        "进馆",
        "地点",
        "日期",
        "时间",
        "执行人",
        "负责人",
        "集合",
        "到场",
        "来宾",
        "志愿者",
        "开放",
        "登记",
        "开始",
        "结束",
        "截止",
    ]
    .into_iter()
    .filter(|field| query.contains(field))
    .collect();
    if fields.is_empty() {
        return Ok(None);
    }
    let rows = matching_rows(hits, |hit, line| {
        let labels = [
            "修订",
            "更正",
            "变更",
            "修正",
            "更改",
            "改为",
            "改到",
            "调整为",
            "现行",
        ];
        (contains_any(&hit.heading, &labels)
            || contains_any(hit.title.as_deref().unwrap_or(""), &labels)
            || contains_any(line, &labels))
            && contains_any(line, &fields)
    });
    // Do not pick a revision from an unrelated event among several.
    let paths: HashSet<_> = rows.iter().map(|hit| &hit.path).collect();
    if paths.len() != 1
        || fields.len() < 2
        || !fields
            .iter()
            .all(|f| rows.iter().any(|s| s.text.contains(f)))
    {
        return Ok(None);
    }
    // A unique revision does not identify a different named event. Require
    // every substantive name left in the request to occur in this record.
    for token in db::segmenter().tag(query, true) {
        if (token.tag.starts_with('n') || token.tag == "eng")
            && token.word.chars().count() >= 2
            && !matches!(
                token.word,
                "安排" | "原文" | "记录" | "活动" | "资料" | "时间" | "地点" | "时候" | "文档"
            )
            && !rows.iter().any(|r| {
                r.heading.contains(token.word)
                    || r.title.as_deref().is_some_and(|s| s.contains(token.word))
                    || r.text.contains(token.word)
            })
        {
            return Ok(None);
        }
    }
    admit(ws, rows, budget)
}

fn matching_rows(
    hits: &[&SearchResult],
    matches: impl Fn(&SearchResult, &str) -> bool,
) -> Vec<SearchResult> {
    let mut rows = Vec::new();
    for &hit in hits {
        for (offset, line) in hit.text.lines().enumerate() {
            let at = hit.start_line + offset;
            let trimmed = line.trim();
            if at > hit.end_line
                || trimmed.is_empty()
                || trimmed.starts_with(['#', '>', '|', '\u{60}', '<'])
                || trimmed.ends_with(['？', '?'])
                || !matches(hit, line)
            {
                continue;
            }
            let mut row = hit.clone();
            row.start_line = at;
            row.end_line = at;
            row.text = line.into();
            row.match_kind = KIND.into();
            // A matching field supplies an original to inspect, not a verified
            // answer. Never inflate the search engine's evidence count.
            rows.push(row);
        }
    }
    rows
}

fn admit(
    ws: &Workspace,
    rows: Vec<SearchResult>,
    budget: usize,
) -> Result<Option<Vec<SearchResult>>, String> {
    if rows.is_empty()
        || rows.len() > 8
        || providers::chat_source_text(&rows).chars().count() + GUIDANCE.chars().count() + 1
            > budget
        || !still_indexed(ws, &rows)
    {
        return Ok(None);
    }
    // An index row can be a fragment of a long line. A clipped qualifier,
    // negation, or unit could change its meaning. Only admit complete lines.
    let mut bodies = std::collections::HashMap::new();
    for row in &rows {
        let body = bodies.entry(&row.path).or_insert_with(|| {
            crate::files::resolve(&ws.root, &row.path, false)
                .and_then(|path| crate::files::read_text(&path))
                .ok()
        });
        let original = body
            .as_ref()
            .and_then(|s| s.lines().nth(row.start_line.checked_sub(1)?));
        if original != Some(row.text.as_str()) {
            return Ok(None);
        }
    }
    Ok(Some(rows))
}

pub(crate) fn still_indexed(ws: &Workspace, rows: &[SearchResult]) -> bool {
    if !rows.iter().any(|row| row.match_kind == KIND) {
        return true;
    }
    let Ok(conn) = db::inspect(&ws.db) else {
        return false;
    };
    rows.iter().filter(|row| row.match_kind == KIND).all(|row| {
        conn.query_row(
            "SELECT start_line,text FROM chunks WHERE id=? AND path=? AND hash=? AND heading=?",
            params![row.id, row.path, row.hash, row.heading],
            |r| Ok((r.get::<_, usize>(0)?, r.get::<_, String>(1)?)),
        )
        .ok()
        .is_some_and(|(start, text)| {
            row.start_line
                .checked_sub(start)
                .and_then(|i| text.lines().nth(i))
                == Some(row.text.as_str())
        })
    })
}

/// Count documents with rows, not how many files the reader examined. A
/// missing field in the selected passages is never proof of global absence.
pub(crate) fn space_gap(
    state: &crate::AppState,
    ws: &Workspace,
    candidates: usize,
    question: &str,
) -> Result<String, String> {
    let conn = db::inspect(&ws.db)?;
    let mut q = conn
        .prepare("SELECT DISTINCT path FROM chunks")
        .map_err(|e| e.to_string())?;
    let indexed = q
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<HashSet<_>, _>>()
        .map_err(|e| e.to_string())?;
    let coverage = match crate::managed_sources(&state.data_dir, ws)? {
        Some(docs) => {
            let n = docs.keys().filter(|p| indexed.contains(*p)).count();
            if n == 0 {
                return Ok(
                    "当前空间暂无可检索片段。请在空间管理中检查索引状态，或直接选择一篇文档。"
                        .into(),
                );
            }
            format!("当前空间共 {} 篇文档，{n} 篇有索引片段", docs.len())
        }
        None if indexed.is_empty() => return Ok("当前目录暂无可检索片段。请先更新索引。".into()),
        None => format!("当前目录有 {} 篇文档带索引片段", indexed.len()),
    };
    let focus = gap_focus(question);
    Ok(format!("{coverage}。本轮检索得到 {candidates} 条候选，未找到足以核实{focus}的原句。该结果只反映本轮检索范围，不能据此断定所有原文都没有记载。"))
}

// Identify an explicitly requested field without reproducing arbitrary user
// Markdown, links or a previous turn in an assistant response.
fn gap_focus(question: &str) -> String {
    let q = question.trim().trim_end_matches(['？', '?', '。']);
    for marker in [
        "有没有说明",
        "有没有提到",
        "是否说明",
        "是否提到",
        "有没有写明",
    ] {
        if let Some((_, field)) = q.split_once(marker) {
            let field = field.trim();
            if (2..=32).contains(&field.chars().count())
                && field.chars().all(|c| c.is_alphanumeric() || c == ' ')
            {
                return format!("「{field}」");
            }
        }
    }
    let focus = q.rsplit(['，', '。', '；', ',']).next().unwrap_or(q).trim();
    if (3..=45).contains(&focus.chars().count())
        && focus.chars().all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '、'))
        && ["多少", "什么时候", "何时", "谁", "哪里", "哪一", "是否", "多久", "几时"]
            .iter().any(|word| focus.contains(word))
    {
        return format!("「{focus}」");
    }
    "所问信息".into()
}

#[test]
fn gap_preserves_the_requested_field_without_markdown_or_history() {
    assert_eq!(
        gap_focus("资料中有没有说明温室设备的生产厂家？"),
        "「温室设备的生产厂家」"
    );
    assert_eq!(gap_focus("资料中有没有说明[1]？"), "所问信息");
    assert_eq!(gap_focus("请问有没有提到价格？谁负责？"), "所问信息");
}

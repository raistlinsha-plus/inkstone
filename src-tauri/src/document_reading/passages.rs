//! Bounded passes over the already-authorized text. Offsets refer to this slice,
//! not to the enclosing file: a column selection may start halfway through a line.
use super::*;

impl Section {
    pub(super) fn display_label(&self) -> String {
        let kind = if self.historical {
            "【历史记录】"
        } else if self.plan {
            "【规划】"
        } else {
            ""
        };
        format!("{kind}{}", self.label)
    }
}

fn quoted(question: &str) -> Vec<&str> {
    let mut result = Vec::new();
    for (open, close) in [
        ('“', '”'),
        ('‘', '’'),
        ('「', '」'),
        ('『', '』'),
        ('《', '》'),
        ('"', '"'),
        ('`', '`'),
    ] {
        let mut rest = question;
        while let Some((_, tail)) = rest.split_once(open) {
            let Some((term, end)) = tail.split_once(close) else {
                break;
            };
            if !term.trim().is_empty() && !term.contains('\n') && term.chars().count() <= 120 {
                result.push(term);
                if result.len() == 8 {
                    return result;
                }
            }
            rest = end;
        }
    }
    result
}

fn identifiers(text: &str) -> impl Iterator<Item = &str> {
    text.split(|c: char| !c.is_ascii_alphanumeric() && !"-_.".contains(c))
        .map(|s| s.trim_matches(['-', '_', '.']))
        .filter(|s| {
            (3..=96).contains(&s.len())
                && s.contains(|c: char| c.is_ascii_alphabetic())
                && (s.contains(|c: char| c.is_ascii_digit()) || s.contains(['-', '_']))
        })
}

pub(super) fn paraphrase_request(question: &str) -> bool {
    question.chars().count() <= 400
        && crate::candidate_reading::knowledge::paraphrase_score(question, question) >= 3
        && has(
            question,
            &[
                "哪里", "哪儿", "哪天", "哪一", "哪个", "什么", "怎么", "何时", "何处", "多久",
                "多少", "谁", "when ", "where ", "what ", "how ", "who ",
            ],
        )
        && !generic(question)
        && !plain_followup(question)
        && quoted(question).is_empty()
        && identifiers(question).next().is_none()
}

/// Require three concepts in the same small unit. A blank line, heading or
/// code fence breaks adjacency. Never authorize a question by pooling clues
/// scattered through a long note, or send other paragraphs on that basis.
pub(super) fn related_lines<'a>(question: &str, text: &'a str) -> Vec<(usize, &'a str)> {
    use crate::candidate_reading::knowledge::paraphrase_score;
    let mut rows = Vec::new();
    let mut previous: Option<(usize, &str)> = None;
    let mut fence = None;
    for (i, raw) in text.lines().enumerate() {
        let line = raw.trim();
        if line.starts_with("```") || line.starts_with("~~~") {
            let kind = line.as_bytes()[0];
            if fence == Some(kind) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(kind);
            }
            previous = None;
            continue;
        }
        if fence.is_some()
            || line.is_empty()
            || line.starts_with(['#', '>', '|', '<'])
            || line.chars().take(601).count() > 600
        {
            previous = None;
            continue;
        }
        let current = (i + 1, line);
        if paraphrase_score(question, line) >= 3 {
            rows.push(current);
            previous = None;
        } else if let Some(prev) = previous
            .filter(|(_, prior)| paraphrase_score(question, &format!("{prior}\n{line}")) >= 3)
        {
            rows.extend([prev, current]);
            previous = None;
        } else {
            previous = Some(current);
        }
        if rows.len() >= 12 {
            break;
        }
    }
    rows
}

/// A correction may be recorded after the reference number in the next
/// sentence of the same row. Bind exactly one record and two unambiguous
/// whole-yuan values before computing anything. Never use a near-match ID.
pub(super) fn revision_difference<'a>(
    question: &str,
    text: &'a str,
) -> Option<(usize, &'a str, String)> {
    if !has(question, &["相差", "差值", "差额", "少了多少", "多了多少"])
        || !has(question, &["最初", "原始", "最早", "原来", "原先", "申报"])
        || !has(question, &["最终", "终审", "核定", "实际", "批准"])
        || !has(question, &["金额", "费用", "报销", "款项", "预算"])
        || has(
            question,
            &[
                "如果",
                "假设",
                "比例",
                "百分比",
                "合计",
                "仅看",
                "只看",
                "排除",
            ],
        )
    {
        return None;
    }
    let mut ids = identifiers(question);
    let id = ids.next()?;
    if ids.next().is_some() {
        return None;
    }
    let mut matches = text
        .lines()
        .enumerate()
        .filter(|(_, s)| identifiers(s).any(|key| key.eq_ignore_ascii_case(id)));
    let (i, line) = matches.next()?;
    let line = line.trim();
    if matches.next().is_some()
        || line.chars().count() > 360
        || identifiers(line).count() != 1
        || line.starts_with(['#', '>', '<', '`', '|'])
        || has(
            line,
            &[
                "如果",
                "假设",
                "或为",
                "拟定",
                "预计",
                "待确认",
                "待定",
                "尚未",
                "未获",
                "未批准",
                "未通过",
                "草案",
                "约为",
                "不含",
                "不超过",
                "美元",
                "日元",
            ],
        )
    {
        return None;
    }
    let body = line.replace(identifiers(line).next()?, "");
    let mut before = None;
    let mut after = None;
    for clause in body.split(['。', '；', ';', '，', ',']) {
        if !clause.contains(|c: char| c.is_ascii_digit()) {
            continue;
        }
        let (field, suffix) = clause.split_once('元')?;
        let field = field.trim_end();
        let label = field.trim_end_matches(|c: char| c.is_ascii_digit());
        if label.contains(|c: char| c.is_ascii_digit())
            || label.trim_end().ends_with(['-', '−', '.', ',', '约'])
            || suffix.contains(|c: char| c.is_ascii_digit())
            || suffix.contains('元')
        {
            return None;
        }
        let value = field[label.len()..].parse::<u64>().ok()?;
        match (
            has(
                label,
                &["最初", "原始", "最早", "原来", "原先", "原报", "原申报"],
            ),
            has(label, &["最终", "终审", "核定", "实际", "批准"]),
        ) {
            (true, false) if before.is_none() => before = Some(value),
            (false, true)
                if after.is_none()
                    && !has(clause, &["取消", "作废", "撤回", "撤销", "否决", "未生效"]) =>
            {
                after = Some(value)
            }
            _ => return None,
        }
    }
    let (old, new) = (before?, after?);
    let difference = old.abs_diff(new);
    let change = if old > new {
        "少"
    } else if old < new {
        "多"
    } else {
        "相差"
    };
    Some((
        i + 1,
        line,
        format!("最终金额为 {new} 元，较最初的 {old} 元{change} {difference} 元。"),
    ))
}

/// Scan the saved text locally, without relying on an index or sending all
/// surrounding records. Keep a bounded pool per target so that a frequent
/// first subject cannot crowd out a second one near the end of the document.
pub(super) fn fact_lines<'a>(
    question: &str,
    text: &'a str,
    subjects: &[(&str, Vec<usize>)],
    budget: usize,
) -> Vec<(usize, &'a str)> {
    let mut targets: Vec<_> = subjects
        .iter()
        .map(|(name, _)| name.to_lowercase())
        .collect();
    if targets.is_empty() {
        targets.extend(quoted(question).into_iter().map(str::to_lowercase));
        // Preserve punctuation in issue numbers and configuration keys. The
        // segmenter would otherwise happily match the number in unrelated rows.
        targets.extend(identifiers(question).map(str::to_lowercase));
    }
    targets.truncate(8);
    let lower = text.to_lowercase();
    let mut terms = crate::db::query_terms(question)
        .into_iter()
        .filter(|word| {
            word.chars().count() >= 2
                && ![
                    "分别", "各自", "这篇", "这份", "本篇", "本文", "原文", "文中", "当前", "所选",
                    "文件", "笔记", "一下", "所有", "什么", "哪天", "是谁", "in", "on", "to", "of",
                    "is", "this", "the", "and", "with", "for", "file", "document", "note", "who",
                    "what", "when", "where", "how", "which",
                ]
                .contains(&word.as_str())
        })
        .filter_map(|word| {
            let frequency = lower.matches(&word).take(256).count();
            (frequency > 0).then_some((word, frequency))
        })
        .collect::<Vec<_>>();
    terms.sort_by_key(|(_, count)| *count);
    if targets.is_empty() {
        targets.extend(terms.iter().take(8).map(|(word, _)| word.clone()));
    }
    if targets.is_empty() {
        return vec![];
    }

    let is_code: Vec<bool> = targets
        .iter()
        .map(|t| identifiers(t).next() == Some(t.as_str()))
        .collect();
    let mut pools = vec![Vec::new(); targets.len()];
    for (i, line) in text.lines().enumerate() {
        for sentence in facts::sentences(line) {
            if sentence.chars().take(budget + 1).count() > budget {
                continue;
            }
            let folded = sentence.to_lowercase();
            let mut score = None;
            for ((target, code), pool) in targets.iter().zip(&is_code).zip(&mut pools) {
                if !folded.contains(target)
                    || *code && !identifiers(&folded).any(|t| t == target)
                    || pool.iter().any(|&(_, _, s)| s == sentence)
                {
                    continue;
                }
                let rank = *score.get_or_insert_with(|| {
                    terms
                        .iter()
                        .filter(|(word, _)| folded.contains(word))
                        .map(|(_, count)| 1 + 128 / count)
                        .sum::<usize>()
                });
                // Prefer the last equally relevant correction, while retaining
                // distinct earlier statements for the model to check against it.
                pool.push((rank, i + 1, sentence));
                pool.sort_unstable_by(|a, b| b.cmp(a));
                pool.truncate(8);
            }
        }
    }
    let mut lines = Vec::new();
    let mut left = budget;
    for rank in 0..8 {
        for pool in &pools {
            let Some(&(_, line, sentence)) = pool.get(rank) else {
                continue;
            };
            if lines.contains(&(line, sentence)) {
                continue;
            }
            let cost = serde_json::json!([line, sentence])
                .to_string()
                .chars()
                .count()
                + 1;
            if cost <= left && lines.len() < 32 {
                left -= cost;
                lines.push((line, sentence));
            }
        }
    }
    lines.sort_by_key(|(line, _)| *line);
    lines
}

/// An exact location/count question is decidable without a model. An ordinary
/// fact question containing a quoted subject still needs the fact reader.
pub(super) fn location_request(question: &str) -> Option<&str> {
    let terms = quoted(question);
    let [term] = terms.as_slice() else {
        return None;
    };
    let request = question.replace(*term, "").to_lowercase();
    (has(
        &request,
        &[
            "第几行",
            "哪一行",
            "哪几行",
            "哪些行",
            "在哪行",
            "出现几次",
            "出现了几次",
            "出现多少次",
            "出现了多少次",
            "出现了几处",
            "出现几处",
            "出现位置",
            "出现在哪些位置",
            "which line",
            "what line",
            "line number",
            "how many times does",
        ],
    ) && !has(
        &request,
        &[
            "排除",
            "不含",
            "不算",
            "除去",
            "如果",
            "excluding",
            "except ",
        ],
    ))
    .then_some(*term)
}

pub(super) fn locate(
    doc: &Snapshot,
    text: &str,
    first: usize,
    term: &str,
    english: bool,
) -> (String, Vec<SearchResult>) {
    let mut hits = Vec::new();
    let mut count = 0;
    let mut rows = 0;
    let mut references = Vec::new();
    for (i, line) in text.lines().enumerate() {
        let mut matches = line.match_indices(term);
        let Some((at, _)) = matches.next() else {
            continue;
        };
        count += 1 + matches.count();
        rows += 1;
        if hits.len() >= 24 {
            continue;
        }
        // Keep the match visible even in a single unbroken exported paragraph.
        let start = line[..at]
            .char_indices()
            .rev()
            .nth(71)
            .map_or(0, |(p, _)| p);
        let end = at + term.len();
        let end = end
            + line[end..]
                .char_indices()
                .nth(96)
                .map_or(line.len() - end, |(p, _)| p);
        let excerpt = &line[start..end];
        let n = first + i;
        hits.push(doc.hit(n, n, String::new(), excerpt.to_owned()));
        let label = if english {
            format!("Line {n}")
        } else {
            format!("第 {n} 行")
        };
        let shown = crate::candidate_reading::display_literal(excerpt.trim());
        references.push(format!(
            "- {label} · {}{shown}{} [{}]",
            if start > 0 { "…" } else { "" },
            if end < line.len() { "…" } else { "" },
            hits.len()
        ));
    }
    if rows == 0 {
        let message = if english {
            "No exact match in the selected text."
        } else {
            "在指定原文范围内没有找到完全匹配的字样。"
        };
        return (message.to_owned(), hits);
    }
    let mut answer = if english {
        format!("Exact matches in this range: {count} across {rows} line(s).")
    } else {
        format!("指定范围内共出现 {count} 次，分布在 {rows} 行。")
    };
    if rows > hits.len() {
        answer.push_str(if english {
            " Showing the first 24 lines."
        } else {
            "以下列出前 24 行。"
        });
    }
    (format!("{answer}\n\n{}", references.join("\n")), hits)
}

/// Spend part of the budget on a contiguous prefix and the rest on disjoint
/// windows across the text. Only the prefix advances the continuation cursor.
pub(super) fn overview(
    doc: &Snapshot,
    text: &str,
    first: usize,
    tree: &[Section],
    budget: usize,
    question: &str,
) -> Option<(Vec<SearchResult>, usize)> {
    let (mut hits, cursor) = window(doc, text, first, tree, 0, budget / 3);
    if hits.is_empty() || hits.len() >= 24 || cursor >= text.len() {
        return None;
    }
    let original = hits.len();
    let mut remaining = budget.saturating_sub(providers::chat_source_text(&hits).chars().count());
    let n = (budget / 1600).clamp(1, 4) * 2;
    let headings = &tree[tree.partition_point(|s| s.offset < cursor)..];
    let mut anchors = vec![text.len()];
    // Prefer section openings, including a short final conclusion after a long
    // chapter. Without enough headings, also sample the interior of long prose.
    if headings.len() <= n {
        anchors.extend(headings.iter().map(|s| s.offset));
        for i in 1..n {
            let mut mid = i * text.len() / n;
            while !text.is_char_boundary(mid) {
                mid += 1;
            }
            if mid > cursor {
                anchors.push(mid);
            }
        }
    } else {
        // Numbered inspection logs and repeated checklists should not displace
        // the few distinct sections that discuss the subject of the question.
        let labels = headings
            .iter()
            .map(|s| {
                s.label
                    .rsplit(" › ")
                    .next()
                    .unwrap_or("")
                    .trim_matches(|c: char| {
                        c.is_ascii_digit() || c.is_whitespace() || ".-（）()".contains(c)
                    })
            })
            .collect::<Vec<_>>();
        let mut frequency = std::collections::HashMap::new();
        for label in &labels {
            *frequency.entry(*label).or_insert(0usize) += 1;
        }
        let names = quoted(question);
        let distinct = frequency.values().filter(|n| **n == 1).count();
        let mut ranked = headings
            .iter()
            .enumerate()
            .filter_map(|(i, s)| {
                let end = headings.get(i + 1).map_or(text.len(), |next| next.offset);
                let label = labels[i];
                let named = names.iter().any(|name| text[s.offset..end].contains(name));
                let requested = label.chars().count() >= 2 && question.contains(label);
                let unique = frequency[label] == 1 && distinct < n;
                // A short closing section is already covered by the tail.
                if end == text.len() && text[s.offset..].chars().count() < 120 {
                    return None;
                }
                (named || requested || unique).then_some((
                    named,
                    requested,
                    unique,
                    std::cmp::Reverse(i.abs_diff(headings.len() / 2)),
                    s.offset,
                ))
            })
            .collect::<Vec<_>>();
        ranked.sort_unstable_by(|a, b| b.cmp(a));
        anchors.extend(ranked.into_iter().take(n - 1).map(|r| r.4));
        let fill = n - anchors.len();
        anchors.extend((1..=fill).map(|i| headings[i * headings.len() / (fill + 1)].offset));
    }
    anchors.sort_unstable();
    anchors.dedup();
    if anchors.len() + original > 24 {
        anchors.truncate(23 - original);
        anchors.push(text.len());
    }
    let mut previous = cursor;
    for (i, &anchor) in anchors.iter().enumerate() {
        let index = tree
            .partition_point(|s| s.offset <= anchor)
            .saturating_sub(1);
        let node = &tree[index];
        let boundary = tree.get(index + 1).map_or(text.len(), |s| s.offset);
        let mut hit = doc.hit(node.line, node.line, node.display_label(), String::new());
        let overhead = providers::chat_source_text(std::slice::from_ref(&hit))
            .chars()
            .count()
            + 20;
        let limit = (remaining / (anchors.len() - i))
            .saturating_sub(overhead)
            .min(2600);
        if limit < 24 || anchor < previous {
            continue;
        }
        let before = if anchor == text.len() {
            limit
        } else {
            limit / 2
        };
        let lower = previous.max(node.offset);
        let from = text[lower..anchor]
            .char_indices()
            .rev()
            .nth(before - 1)
            .map_or(lower, |(at, _)| lower + at);
        let to = if anchor == text.len() {
            anchor
        } else {
            from + portion(&text[from..boundary], limit)
        };
        if from >= to || text[from..to].trim().is_empty() {
            continue;
        }
        let raw = &text[from..to];
        hit.start_line = node.line
            + text[node.offset..from]
                .bytes()
                .filter(|&b| b == b'\n')
                .count();
        hit.end_line = hit.start_line + raw.lines().count().saturating_sub(1);
        hit.text = raw.to_owned();
        remaining = remaining.saturating_sub(overhead + raw.chars().count());
        hits.push(hit);
        previous = to;
    }
    (hits.len() > original).then_some((hits, cursor))
}

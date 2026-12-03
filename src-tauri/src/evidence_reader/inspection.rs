//! The user selected one short original. A model may inspect its statements,
//! with independent line citations, without treating them as verified claims.
use crate::models::SearchResult;

pub(crate) fn lines(
    question: &str,
    previous: Option<&str>,
    source: &SearchResult,
) -> Vec<SearchResult> {
    if source.id != 0
        || source.start_line != 1
        || source.match_kind != "scoped-original"
        || super::scoped_clause::Frame::parse(question).is_some()
        || ["如果", "假如"].iter().any(|word| question.contains(word))
    {
        return vec![];
    }
    original_rows(question, previous, source)
}

/// The caller supplies already hash-checked, authorized line ranges. Unlike a
/// selected whole note, a search hit may start in the middle of a document.
pub(crate) fn ranked_lines(
    question: &str,
    previous: Option<&str>,
    source: &SearchResult,
) -> Vec<(usize, SearchResult)> {
    let words = |q: &str| -> Vec<String> {
        crate::db::query_terms(q)
            .into_iter()
            .filter(|s| s.chars().count() >= 2)
            .collect()
    };
    let current = words(question);
    let switching = ["改问", "换成", "换到", "转而", "改看"]
        .iter()
        .any(|s| question.contains(s));
    let earlier = previous
        .filter(|_| !switching)
        .map(words)
        .unwrap_or_default();
    let weight = |text: &str, terms: &[String]| {
        terms
            .iter()
            .filter(|t| text.contains(t.as_str()))
            .map(|s| s.chars().count())
            .sum::<usize>()
    };
    let period = super::semantic::Request::new(question, question);
    let rows = if let Some(frame) = super::scoped_clause::Frame::parse(question).filter(|_| {
        question
            .split_once('在')
            .is_some_and(|(owner, _)| source.text.contains(owner))
    }) {
        frame.related(source)
    } else {
        original_rows(question, previous, source)
    };
    rows.into_iter()
        .filter_map(|row| {
            if !period.compatible_original_conditions(&row.text, &row.heading) {
                return None;
            }
            let score = 2 * weight(&row.text, &current) + weight(&row.text, &earlier);
            (score > 0).then_some((score, row))
        })
        .collect()
}

fn original_rows(
    question: &str,
    previous: Option<&str>,
    source: &SearchResult,
) -> Vec<SearchResult> {
    if source.text.chars().count() > 2800
        || source.start_line == 0
        || super::binding::speculative(&source.heading)
        || source
            .title
            .as_deref()
            .is_some_and(super::binding::speculative)
        || ["排除", "除外", "不要使用", "只根据", "只看"]
            .iter()
            .any(|p| question.contains(p))
    {
        return vec![];
    }
    // An explicitly named but absent title cannot borrow from a similar item.
    for (left, right) in [('《', '》'), ('“', '”'), ('「', '」')] {
        for piece in question.split(left).skip(1) {
            if !piece
                .split_once(right)
                .is_some_and(|(name, _)| !name.is_empty() && source.text.contains(name))
            {
                return vec![];
            }
        }
    }
    let references_previous = ["这", "那", "他", "她", "它", "其中"]
        .iter()
        .any(|p| question.contains(p));
    let named = |s: &str| -> Option<String> {
        [('《', '》'), ('“', '”'), ('「', '」')]
            .iter()
            .find_map(|&(l, r)| {
                let (_, tail) = s.split_once(l)?;
                let (name, rest) = tail.split_once(r)?;
                (!rest.contains(l)).then(|| name.to_owned())
            })
    };
    let name = named(question).or_else(|| {
        if references_previous {
            previous.and_then(named)
        } else {
            None
        }
    });
    let monetary = [
        "价格",
        "金额",
        "价钱",
        "估价",
        "估值",
        "多少钱",
        "收费",
        "押金",
        "票价",
        "单价",
    ]
    .iter()
    .any(|s| question.contains(s));
    let only_price = monetary
        && !question
            .trim_end_matches(['？', '?', '。'])
            .contains(['？', '?', '；', ';', '、']);
    let intended = previous.unwrap_or(question);
    let owners: Vec<_> = crate::db::query_terms(intended)
        .into_iter()
        .filter(|s| s.chars().count() >= 2 && source.text.contains(s.as_str()))
        .collect();
    let conditions = super::semantic::Request::new(question, question);
    let mut out = Vec::new();
    let mut heading = source.heading.clone();
    let mut draft = None;
    let mut fence = None;
    for (index, line) in source.text.lines().enumerate() {
        let raw = line.trim();
        if let Some(marker) = ["```", "~~~"].into_iter().find(|p| raw.starts_with(p)) {
            if fence == Some(marker) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(marker);
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        let level = raw.bytes().take_while(|c| *c == b'#').count();
        if level > 0 {
            if draft.is_some_and(|depth| level <= depth) {
                draft = None;
            }
            if draft.is_none() && super::binding::speculative(raw) {
                draft = Some(level);
            }
            heading = raw.trim_start_matches('#').trim().into();
            continue;
        }
        if draft.is_some() || raw.is_empty() || raw.starts_with(['<', '>', '|']) {
            continue;
        }
        if !conditions.compatible_original_conditions(raw, &heading) {
            continue;
        }
        if let (Some(wanted), Some(other)) = (&name, named(raw)) {
            if wanted != &other {
                continue;
            }
        }
        // A price from another object on the same line is still unusable.
        // Require the monetary sentence itself to name the current owner;
        // generic location and timing words never establish ownership.
        if monetary
            && ["元", "收款", "免费", "费用"]
                .iter()
                .any(|word| raw.contains(word))
        {
            let owned = raw.split(['。', '；', ';', '，', ',']).any(|clause| {
                ["元", "免费", "费用"].iter().any(|v| clause.contains(v))
                    && (name.as_ref().is_some_and(|n| clause.contains(n))
                        || owners
                            .iter()
                            .any(|n| n.chars().count() >= 3 && clause.contains(n)))
            });
            if !owned {
                continue;
            }
        }
        let mut item = source.clone();
        item.heading = heading.clone();
        item.start_line = source.start_line + index;
        item.end_line = item.start_line;
        item.text = line.into();
        item.match_kind = "reading-original".into();
        item.evidence = false;
        out.push(item);
        if out.len() > 12 {
            return vec![];
        }
    }
    if only_price
        && !out.iter().any(|s| {
            ["元", "免费", "收费", "押金", "费用"]
                .iter()
                .any(|w| s.text.contains(w))
        })
    {
        return vec![];
    }
    out
}

/// A compound follow-up can have a documented delivery or due date even when
/// the selected original has no price for that object. Admit only exact
/// original lines tied to the prior question via a literal name or one
/// adjacent repeated description. Keep the lines unverified for generation.
pub(crate) fn compound_price_question(question: &str) -> bool {
    let parts = super::split_facets(question);
    let price = |s: &str| {
        [
            "金额",
            "多少钱",
            "收费",
            "押金",
            "单价",
            "票价",
            "价格",
            "费用",
        ]
        .iter()
        .any(|term| s.contains(term))
    };
    parts.len() > 1 && parts.iter().any(|s| price(s)) && parts.iter().any(|s| !price(s))
}

pub(crate) fn compound_rows(
    question: &str,
    previous: &str,
    hit: &SearchResult,
) -> Vec<SearchResult> {
    use super::concordance::grams;
    if !compound_price_question(question) || previous.is_empty() {
        return vec![];
    }
    let rows = lines(question, Some(previous), hit);
    let topics = grams(previous, 2, 6);
    // Prefer the distinctive name in the prior question to a generic suffix
    // shared by several rows (e.g. two different groups or editions).
    let strength = |row: &SearchResult| {
        topics
            .iter()
            .filter(|word| row.text.contains(word.as_str()))
            .map(|word| word.chars().count())
            .max()
            .unwrap_or(0)
    };
    let best = rows.iter().map(strength).max().unwrap_or(0);
    if best < 2 {
        return vec![];
    }
    let anchors: Vec<_> = rows.iter().filter(|row| strength(row) == best).collect();
    if anchors.len() > 1
        && !topics.iter().any(|word| {
            word.chars().count() == best && anchors.iter().all(|r| r.text.contains(word.as_str()))
        })
    {
        return vec![];
    }
    let conditions = super::semantic::Request::new(question, question);
    rows.iter()
        .filter(|row| {
            conditions.compatible_original_conditions(&row.text, &row.heading)
                && anchors.iter().any(|anchor| {
                    row.start_line == anchor.start_line
                        || (row.heading == anchor.heading
                            && row.start_line.abs_diff(anchor.start_line) == 1
                            && grams(&anchor.text, 3, 6)
                                .iter()
                                .any(|word| row.text.contains(word)))
                })
        })
        .cloned()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mixed_terms_keep_the_borrowed_items_deadline_and_exclude_another_deposit() {
        let doc = crate::candidate_reading::explicit_passage("a","借用单","hash",1,4,
            "# 借用单\n海湾小组借的是铜铃计时器。\n铜铃计时器需在周五闭馆前交回。\n开卷小组的灯架押金为二百元。".into());
        let found = compound_rows(
            "什么时候要交还？要交多少押金？",
            "海湾小组借的是哪件器材？",
            &doc,
        );
        assert_eq!(
            found.iter().map(|s| s.start_line).collect::<Vec<_>>(),
            [2, 3]
        );
        assert!(compound_rows("灯架押金多少钱？", "海湾小组借的是哪件器材？", &doc).is_empty());
    }

    #[test]
    fn demonstrative_edition_keeps_the_quantity_without_borrowing_another_price() {
        let doc = crate::candidate_reading::explicit_passage(
            "a",
            "领用单",
            "hash",
            1,
            4,
            "# 领用单\n这批试样用桐叶套装。\n桐叶套装预计交付十五盒。\n海水套装每盒七元。".into(),
        );
        let found = compound_rows(
            "那一版要交多少盒？有写单价吗？",
            "桐叶套装试样用的什么封袋？",
            &doc,
        );
        assert!(found.iter().any(|s| s.text.contains("预计交付十五盒")));
        assert!(found.iter().all(|s| !s.text.contains("七元")));
        assert!(compound_rows(
            "第一版要交多少盒？有写单价吗？",
            "桐叶套装试样用的什么封袋？",
            &doc
        )
        .is_empty());
    }

    #[test]
    fn funds_for_other_titles_and_old_draft_sections_cannot_migrate() {
        let text = "# 登记单\n《潮铃》的木偶放在后院。\n《桥南》的票价是四十元。\n## 征求意见\n《潮铃》准备改售五十元。";
        let mut doc =
            crate::candidate_reading::explicit_passage("a", "寄存", "hash", 1, 5, text.into());
        assert!(lines(
            "看这出节目一张票多少钱？",
            Some("《潮铃》的道具放在哪儿？"),
            &doc
        )
        .is_empty());
        let selected = lines("《潮铃》的木偶是什么样的？", None, &doc);
        assert_eq!(
            selected.iter().map(|s| s.start_line).collect::<Vec<_>>(),
            [2]
        );
        assert!(selected
            .iter()
            .all(|s| !s.evidence && s.match_kind == "reading-original"));
        doc.start_line = 2;
        assert!(lines("木偶的样式？", None, &doc).is_empty());
    }
}

//! Validate generated measurements against the excerpts actually sent for this turn.
use super::{cited_numbers, normalize, number_spans, unit, MODIFIERS};
use crate::candidate_reading::FacetCoverage;

pub(crate) fn measurement_question(question: &str) -> bool {
    let q = question.to_lowercase();
    let has = |terms: &[&str]| terms.iter().any(|term| q.contains(term));
    !has(&[
        "建议预算多少",
        "预算建议",
        "给点建议",
        "给出建议",
        "请建议",
        "建议给",
        "建议留",
        "假设",
        "估算",
        "预估一下",
        "拟定",
        "起草",
        "写一",
        "改写",
        "草拟",
        "编一",
        "帮我设计",
        "设计一个",
        "推荐",
        "合适",
        "should we",
        "recommend",
        "draft ",
        "estimate a budget",
    ]) && has(&[
        "多少",
        "几枚",
        "几件",
        "几份",
        "几台",
        "几个",
        "几人",
        "几张",
        "几元",
        "几块",
        "单价",
        "总价",
        "售价",
        "数量",
        "押金",
        "租金",
        "票价",
        "估价",
        "定价",
        "价格",
        "成本",
        "费用",
        "几折",
        "多少钱",
        "收费",
        "how many",
        "how much",
        "unit price",
        "total cost",
    ])
}

fn measure_unit(s: &str) -> Option<&'static str> {
    if s.trim_start().starts_with("块钱") {
        return Some("cny");
    }
    unit(s).or_else(|| {
        [
            "枚",
            "张",
            "辆",
            "台",
            "套",
            "瓶",
            "罐",
            "包",
            "本",
            "箱",
            "支",
            "位",
            "名",
            "只",
            "组",
            "双",
            "间",
            "层",
            "斤",
            "盏",
            "颗",
            "公里",
            "公顷",
            "平方公里",
            "盒",
            "块",
            "册",
            "盎司",
            "毫升",
            "升",
        ]
        .into_iter()
        .find(|u| s.trim_start().starts_with(u))
    })
}

fn chinese_number(raw: &str) -> Option<u64> {
    let mut total = 0u64;
    let mut section = 0u64;
    let mut digit = 0u64;
    for c in raw.chars() {
        match c {
            '十' | '百' | '千' => {
                let factor = match c {
                    '十' => 10,
                    '百' => 100,
                    _ => 1000,
                };
                section = section.checked_add(digit.max(1).checked_mul(factor)?)?;
                digit = 0;
            }
            '万' | '亿' => {
                let factor = if c == '万' { 10000 } else { 100000000 };
                total = total.checked_add(section.checked_add(digit)?.checked_mul(factor)?)?;
                section = 0;
                digit = 0;
            }
            _ => {
                let n = if c == '两' {
                    2
                } else {
                    "零一二三四五六七八九"
                        .chars()
                        .position(|x| x == c || x == '零' && c == '〇')? as u64
                };
                digit = digit.checked_mul(10)?.checked_add(n)?;
            }
        }
    }
    total.checked_add(section)?.checked_add(digit)
}

fn normalized_numbers(text: &str) -> String {
    let mut out = String::new();
    let mut chars = text.char_indices().peekable();
    while let Some((start, c)) = chars.next() {
        if c == '[' {
            if let Some((_, len)) = super::take_citation(&text[start..]) {
                while chars.next_if(|(i, _)| *i < start + len).is_some() {}
                continue;
            }
        }
        if !"零〇一二两三四五六七八九十百千万亿".contains(c) {
            out.push(c);
            continue;
        }
        while chars
            .next_if(|(_, c)| "零〇一二两三四五六七八九十百千万亿".contains(*c))
            .is_some()
        {}
        let mut end = chars.peek().map_or(text.len(), |(i, _)| *i);
        let raw = &text[start..end];
        if matches!(raw, "万" | "亿") {
            out.push_str(raw);
            continue;
        }
        if text[end..].starts_with('元') {
            if let Some((scale, head)) = ['万', '亿']
                .into_iter()
                .find_map(|c| raw.strip_suffix(c).map(|head| (c, head)))
            {
                if let Some(value) = chinese_number(head) {
                    out.push_str(&value.to_string());
                    out.push(scale);
                    continue;
                }
            }
        }
        if text[end..].starts_with('点') {
            let fraction: String = text[end + '点'.len_utf8()..]
                .chars()
                .map_while(|ch| "零一二三四五六七八九".chars().position(|d| d == ch))
                .map(|n| char::from(b'0' + n as u8))
                .collect();
            if !fraction.is_empty() {
                end += '点'.len_utf8() + fraction.len() * '一'.len_utf8();
                if measure_unit(&text[end..]).is_some() {
                    if let Some(whole) = chinese_number(raw) {
                        out.push_str(&format!("{whole}.{fraction}"));
                        while chars.next_if(|(i, _)| *i < end).is_some() {}
                        continue;
                    }
                }
            }
        }

        if let Some(number) = chinese_number(raw).filter(|_| measure_unit(&text[end..]).is_some()) {
            out.push_str(&number.to_string());
        } else {
            out.push_str(raw);
        }
    }
    out
}

#[derive(PartialEq)]
struct Measurement<'a> {
    value: String,
    unit: Option<&'static str>,
    before: &'a str,
}
fn values(text: &str) -> Vec<Measurement<'_>> {
    number_spans(text, true)
        .into_iter()
        .filter_map(|(span, value)| {
            let before = text[..span.start].trim();
            let after = text[span.end..].trim();
            let unit = if before.ends_with(['￥', '¥']) {
                Some("cny")
            } else if before.ends_with('$') {
                Some("usd")
            } else {
                measure_unit(after)
            };
            let bare = after
                .trim_matches(|c: char| !c.is_alphanumeric())
                .is_empty()
                && (before
                    .trim_matches(|c: char| !c.is_alphanumeric())
                    .is_empty()
                    || [
                        "数量", "押金", "租金", "票价", "估价", "定价", "价格", "成本", "总量",
                        "单价", "总价", "售价", "价格", "费用", "共计", "合计", "金额", "price",
                        "cost", "quantity",
                    ]
                    .iter()
                    .any(|w| before.contains(w)));
            (unit.is_some() || bare).then_some(Measurement {
                value,
                unit,
                before,
            })
        })
        .collect()
}

fn fragments(text: &str) -> impl Iterator<Item = &str> {
    let mut start = 0;
    let mut parts = Vec::new();
    let mut chars = text.char_indices().peekable();
    while let Some((i, ch)) = chars.next() {
        let end = i + ch.len_utf8();
        if !"。；;！？!?，,\n.".contains(ch)
            || matches!(ch, ',' | '.') && text.as_bytes().get(end).is_some_and(u8::is_ascii_digit)
        {
            continue;
        }
        let mut end = end;
        // A model can put the reference immediately after the sentence terminator.
        loop {
            let tail = text[end..].trim_start_matches([' ', '\t', '”', '」', '’', '"', '*', '_']);
            let Some((_, size)) = super::take_citation(tail) else {
                break;
            };
            end = text.len() - tail.len() + size;
        }
        while chars.next_if(|(j, _)| *j < end).is_some() {}
        parts.push(&text[start..end]);
        start = end;
    }
    if start < text.len() {
        parts.push(&text[start..]);
    }
    parts.into_iter()
}
fn epistemic_only(segment: &str) -> bool {
    [
        "无法核实",
        "不能确认",
        "无法确认",
        "没有证据表明",
        "没有证据显示",
        "无法证明",
        "不能断定",
        "并未确认",
        "不确定是否",
    ]
    .iter()
    .any(|s| segment.contains(s))
        && !["但是", "不过", "然而", "但实际", "实为"]
            .iter()
            .any(|s| segment.contains(s))
}

// A floor in an address is often written after a field label in an answer,
// but follows the subject in the original. Require a cited, exact location
// for the current subject. This exception never applies to prices or counts.
fn cited_floor(question: &str, text: &str, source: &str, prefix: &str, value: &str) -> bool {
    let Some(label) = ["地点", "地址", "位置", "场地", "会场", "登记点", "领取处"]
        .iter()
        .find(|word| prefix.contains(**word))
    else {
        return false;
    };
    if !question.contains(label)
        || !["地点", "地址", "位置", "场地", "会场", "登记点", "领取处"]
            .iter()
            .any(|ending| {
                prefix
                    .trim_end_matches(['为', '是', '在'])
                    .ends_with(ending)
            })
    {
        return false;
    }
    // Measurement.value is a normalized decimal identity (for example
    // 12e0). Bind the original digits to it before checking the address.
    let Some((span, _)) = number_spans(text, true)
        .into_iter()
        .find(|(span, n)| n == value && text[span.end..].starts_with('层'))
    else {
        return false;
    };
    let token = format!("{}层", &text[span]);
    let Some((_, tail)) = text.split_once(&token) else {
        return false;
    };
    let suffix = tail
        .chars()
        .take_while(|c| c.is_alphanumeric())
        .collect::<String>();
    if suffix.chars().count() < 2 {
        return false;
    }
    let location = format!("{token}{suffix}");
    let Some((subject, _)) = source.split_once(&location) else {
        return false;
    };
    let Some(subject) = subject.strip_suffix('在') else {
        return false;
    };
    let subject = subject.chars().rev().take(2).collect::<Vec<_>>();
    if subject.len() != 2 {
        return false;
    }
    let key = subject.into_iter().rev().collect::<String>();
    question.contains(&key)
        && !["非", "不在", "取消", "待定", "暂定", "并非", "不是"]
            .iter()
            .any(|m| source.contains(m) || text.contains(m))
}

// A label such as “数量：2 只 [1]” omits its subject. Restore the cited
// sentence with its own subject and unit instead of accepting a detached count.
fn cited_count_original<'a>(
    claims: &[Measurement<'_>],
    cites: &std::collections::HashSet<usize>,
    sources: &'a [(usize, &str)],
) -> Option<(usize, &'a str)> {
    let [claim] = claims else { return None };
    let unit = claim.unit?;
    if cites.len() != 1 || unit.starts_with("cny") || unit == "usd" {
        return None;
    }
    let label = normalize(claim.before);
    let label = label.trim_matches(|c: char| c.is_ascii_punctuation());
    let label = label.strip_suffix("是多少").or_else(|| label.strip_suffix("多少")).unwrap_or(label);
    if !matches!(label, "数量" | "可借数量" | "借用数量" | "可借" | "能借" |
        "可借用" | "借用" | "库存" | "库存数量" | "领取数量" | "归还数量" | "quantity" | "count") {
        return None;
    }
    let &(id, original) = sources.iter().find(|(id, _)| cites.contains(id))?;
    let mut sentences = original.split_inclusive(['。', '！', '？', '；', ';', '\n'])
        .map(str::trim).filter(|line| {
            let normalized = normalized_numbers(line);
            let quantities = values(&normalized);
            // The excerpt must identify exactly one count with this unit.
            quantities.iter().filter(|v| v.unit == claim.unit).count() == 1
                && quantities.iter().any(|v| v.unit == claim.unit && v.value == claim.value)
        });
    let sentence = sentences.next()?;
    sentences.next().is_none().then_some((id, sentence))
}

// A model may add possessive particles, reorder "需要/至少", or omit
// a per-item qualifier. Do not validate those paraphrases. Where the question,
// claim, and a single cited sentence all identify the same subject and amount,
// substitute the complete original, including qualifiers, instead.
fn cited_measurement_original<'a>(
    question: &str,
    claims: &[Measurement<'_>],
    cites: &std::collections::HashSet<usize>,
    sources: &'a [(usize, &str)],
) -> Option<(usize, &'a str)> {
    let [claim] = claims else { return None };
    if cites.len() != 1 || claim.unit.is_none() {
        return None;
    }
    fn subject(label: &str) -> String {
        let mut key = normalize(label).replace('的', "");
        while let Some(suffix) = ["至少", "至多", "需要", "每人", "每张", "每件", "每份", "每次", "每位", "售价", "票价", "价格", "为", "是", "需"]
            .into_iter().find(|s| key.ends_with(s)) {
            key.truncate(key.len() - suffix.len());
        }
        key
    }
    let requested = normalize(question).replace('的', "");
    let generated = subject(claim.before);
    let &(id, original) = sources.iter().find(|(id, _)| cites.contains(id))?;
    let mut sentences = original.split_inclusive(['。', '！', '？', '；', ';', '\n'])
        .map(str::trim).filter(|line| {
            if line.chars().count() > 130 || line.contains(['？', '?', '|', '，', ',']) {
                return false;
            }
            let normalized = normalized_numbers(line);
            let facts = values(&normalized);
            let [fact] = facts.as_slice() else { return false };
            let key = subject(fact.before);
            claim.value == fact.value && claim.unit == fact.unit
                && key.chars().count() >= 3 && requested.contains(&key)
                && (generated.is_empty() || generated == key || generated.strip_suffix(&key)
                    .is_some_and(|s| ["原文", "原文为", "原文是", "原文记载", "原文写明", "根据资料"].contains(&s)))
        });
    let sentence = sentences.next()?;
    sentences.next().is_none().then_some((id, sentence))
}

/// On an unverified clause, keep independently supported clauses, quote only numbered
/// originals bound by the reader, and use the application's checked arithmetic if present.
pub(crate) fn guard_measurements(
    question: &str,
    text: &mut String,
    sources: &[(usize, &str)],
    coverage: &FacetCoverage,
) -> bool {
    let mut retained = String::new();
    let mut rejected = false;
    let mut restored = false;
    let mut unverified_price = false;
    let mut unverified_count = false;
    let originals: Vec<_> = sources
        .iter()
        .map(|(id, s)| (*id, normalized_numbers(s)))
        .collect();
    for chunk in fragments(text) {
        // Formatting may separate digits from the unit (e.g. "**18** 元").
        let plain = normalized_numbers(&chunk.replace("**", "").replace("__", ""));
        let claims = values(&plain);
        if claims.is_empty() || epistemic_only(&plain) {
            retained.push_str(chunk);
            continue;
        }
        let cites = cited_numbers(chunk);
        let literal = normalize(&plain);
        let matched = originals
            .iter()
            .filter(|(id, _)| cites.is_empty() || cites.contains(id))
            .flat_map(|(_, s)| fragments(s))
            .any(|s| {
                let orig = normalize(s);
                if !literal.is_empty() && orig == literal {
                    return true;
                }
                let facts = values(s);
                claims.iter().all(|claim| {
                    facts.iter().any(|fact| {
                        if claim.value != fact.value || claim.unit != fact.unit {
                            return false;
                        }
                        let prefix = normalize(claim.before);
                        let source_prefix = normalize(fact.before);
                        if MODIFIERS
                            .iter()
                            .any(|m| prefix.contains(m) != source_prefix.contains(m))
                        {
                            return false;
                        }
                        if claim.unit == Some("层")
                            && cites.len() == 1
                            && cited_floor(question, &plain, s, &prefix, &claim.value)
                        {
                            return true;
                        }
                        !prefix.is_empty() && super::aligned_quantity(&prefix, &source_prefix)
                    })
                })
            });
        if matched {
            retained.push_str(chunk);
        } else if let Some((id, original)) = cited_count_original(&claims, &cites, sources)
            .or_else(|| cited_measurement_original(question, &claims, &cites, sources))
        {
            restored = true;
            retained.push_str(&format!("{} [{}]。", crate::candidate_reading::display_literal(
                original.trim_end_matches(['。', '；', ';'])), id));
            if chunk.ends_with('\n') { retained.push('\n'); }
        } else {
            rejected = true;
            for claim in claims {
                if claim
                    .unit
                    .is_some_and(|unit| unit.starts_with("cny") || unit == "usd")
                {
                    unverified_price = true;
                } else {
                    unverified_count = true;
                }
            }
        }
    }
    if !rejected {
        if restored {
            *text = retained;
        }
        // If the caller asked for a price alongside another fact, an otherwise
        // correct answer can silently omit that part. State the precise gap in
        // the excerpts only when neither the answer nor a source discusses it.
        if !sources.is_empty()
            && !text.trim().is_empty()
            && crate::evidence_reader::inspection::compound_price_question(question)
        {
            let mentions_cost = |s: &str| {
                [
                    "价",
                    "钱",
                    "元",
                    "押金",
                    "金额",
                    "美元",
                    "费用",
                    "收费",
                    "免收",
                    "免费",
                    "无需支付",
                    "面议",
                    "无偿",
                    "付费",
                    "成本",
                    "租金",
                    "块钱",
                    "一分",
                    "¥",
                    "￥",
                    "$",
                ]
                .iter()
                .any(|term| s.contains(term))
            };
            if !mentions_cost(text) && sources.iter().all(|(_, s)| !mentions_cost(s)) {
                text.push_str("\n\n关于所问金额，本轮引文未给出可核实的数额。");
                return true;
            }
        }
        return restored;
    }
    // Dropping a claim must not leave stray quotes, emphasis marks, or a
    // citation attached to a different sentence.
    let retained = retained.lines().filter(|line| {
        line.trim().is_empty() || !normalize(&normalized_numbers(line)).is_empty()
    }).collect::<Vec<_>>().join("\n");
    let mut result = retained
        .trim()
        .trim_end_matches(['，', ',', '；', ';'])
        .to_string();
    if !result.is_empty() {
        result.push_str("\n\n");
    }
    if let Some(note) = crate::evidence_reader::calculation_note(question, sources) {
        result.push_str(&note);
    } else {
        let mut used = std::collections::HashSet::new();
        for (_, ids) in &coverage.0 {
            for id in ids {
                if !used.insert(*id) {
                    continue;
                }
                if let Some((_, original)) = sources.iter().find(|(i, _)| i == id) {
                    if !values(&normalized_numbers(original)).is_empty() {
                        result.push_str(&format!(
                            "原文记载：{} [{}]。\n",
                            crate::candidate_reading::display_literal(original.trim()),
                            id
                        ));
                    }
                }
            }
        }
        result.push_str(match (unverified_price, unverified_count) {
            (true, false) => "回答中有金额无法从对应引文核实，已省略该项。",
            (false, true) => "回答中有数值无法从对应引文核实，已省略该项。",
            _ => "回答中有数量或金额无法核实，已省略对应项。",
        });
    }
    *text = result;
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_exact_cited_original_can_replace_a_reworded_measurement() {
        for (q, original, generated) in [
            ("青山栈桥宽度是多少？", "青山栈桥宽度是17米。", "青山栈桥的宽度为 **17 米** [1]。"),
            ("储物柜设定温度是多少？", "储物柜设定温度为7摄氏度。", "储物柜的设定温度是**7**°C [1]。"),
            ("包场演出至少需要几人？", "包场演出需至少六人。", "**包场演出至少需要六人。**[1]"),
            ("按《演出介绍》，早鸟通票多少钱？", "早鸟通票每张37元。", "早鸟通票价格为**37元** [1]。"),
        ] {
            let checked = guard(q, generated, &[(1, original)]);
            assert!(checked.contains(original.trim_end_matches('。')) && checked.contains("[1]"), "{checked}");
        }
        let q = "青山栈桥宽度是多少？";
        let evidence = [(1, "青山栈桥宽度是17米。"), (2, "青山栈桥宽度是十六米。")];
        for answer in ["青山栈桥的宽度为17米 [2]。", "青山栈桥的宽度为**17**厘米 [1]。",
            "青山栈桥的宽度为19米 [1]。", "石门栈桥的宽度为17米 [1]。",
            "**青山栈桥宽度为19米。**\n\n“青山栈桥的宽度是19米。”[1]"] {
            let checked = guard(q, answer, &evidence);
            assert_eq!(checked, "回答中有数值无法从对应引文核实，已省略该项。", "{checked}");
        }
    }
    #[test]
    fn identifies_an_omitted_price_only_when_no_original_addresses_it() {
        let question = "什么时候交回？还要交多少押金？";
        assert!(
            guard(question, "应于闭馆前交回。", &[(1, "器材应于闭馆前交回。")])
                .contains("本轮引文未给出")
        );
        assert_eq!(
            guard(
                question,
                "应于闭馆前交回，免收押金。",
                &[(1, "器材应于闭馆前交回，免收押金。")]
            ),
            "应于闭馆前交回，免收押金。"
        );
    }
    fn guard(q: &str, answer: &str, evidence: &[(usize, &str)]) -> String {
        let mut text = answer.to_string();
        if measurement_question(q) {
            guard_measurements(q, &mut text, evidence, &FacetCoverage::default());
        }
        text
    }
    #[test]
    fn a_labeled_count_recovers_its_original_subject_with_its_own_citation() {
        let source = [(1, "读写室可外借三只计时器，离开前须归还；保管费尚未定。")];
        let q = "读写室能借什么、能借多少、何时还？";
        let checked = guard(q, "- **可借数量**：3 只 [1]。", &source);
        assert!(checked.contains("读写室可外借三只计时器") && checked.contains("[1]"), "{checked}");
        assert!(!checked.contains("无法") && !checked.contains("保管费"));
        for answer in ["数量：7 只 [1]。", "数量：3 只 [2]。", "押金：3 只 [1]。"] {
            assert!(!guard(q, answer, &source).contains("计时器"));
        }
    }
    #[test]
    fn a_cited_floor_is_part_of_the_address_not_an_unsupported_quantity() {
        let evidence = [
            (1, "江洲展览乙区在二层平台领资料，截止 14:25。"),
            (2, "江洲展览甲区在三层东厅领资料。"),
        ];
        let question = "改问乙区。领取地点、截止时间和入场费用分别是什么？";
        let line = "- **领取地点**：二层平台 [1]。";
        assert!(guard(question, line, &evidence).contains("二层平台"));
        for text in [
            "领取地点：二层大厅 [1]。",
            "领取地点：三层东厅 [2]。",
            "费用：二层平台 [1]。",
            "领取地点：二层平台 [2]。",
        ] {
            let checked = guard(question, text, &evidence);
            assert!(!checked.contains("层"), "{checked}");
        }
    }

    #[test]
    fn unverified_count_and_price_are_not_saved_as_facts() {
        let result = guard(
            "成品要交几套？单价是多少？",
            "外套是棉布。成品交92套，单件收88元。",
            &[(1, "外套是棉布。另一个班的材料费是88元。")],
        );
        assert!(result.contains("棉布") && result.contains("无法核实"));
        assert!(!result.contains("92") && !result.contains("88"));
    }
    #[test]
    fn preserves_a_supported_measurement_and_its_citation_without_borrowing_another_price() {
        let result = guard(
            "甲组的数量和费用是多少？",
            "甲组的数量为32件 [1]。甲组单价为16元 [2]。",
            &[(1, "甲组的数量是三十二件。"), (2, "乙组单价为16元。")],
        );
        assert!(
            result.contains("32件 [1]") && !result.contains("16元") && result.contains("核实"),
            "{result}"
        );
        let result = guard("溶液有多少升？", "溶液为5升。", &[(1, "溶液为三点五升。")]);
        assert!(!result.contains("5升"), "{result}");
    }
    #[test]
    fn computed_values_use_the_verified_calculation_and_creative_requests_remain_free() {
        let q = "甲方与乙方的库存合计多少件？";
        let evidence = [(1, "甲方的库存为15件。"), (2, "乙方的库存为9件。")];
        let result = guard(q, "库存合计99件。", &evidence);
        assert!(
            result.contains("= 24") && !result.contains("99"),
            "{result}"
        );
        for q in ["请建议首期预算多少合适？", "帮我起草报价邮件，推荐单价。"]
        {
            assert_eq!(guard(q, "不妨预算68元。", &[]), "不妨预算68元。");
        }
        assert_eq!(
            guard("押金多少钱？", "无法确认押金为50元。", &[]),
            "无法确认押金为50元。"
        );
    }
    #[test]
    fn scaled_and_decimal_currency_do_not_create_smaller_values() {
        let evidence = [(1, "蓝组的成本为3万元。")];
        assert!(!guard("成本是多少？", "蓝组的成本为30元。", &evidence).contains("30元"));
        assert_eq!(
            guard("成本是多少？", "蓝组的成本为三万元 [1]。", &evidence),
            "蓝组的成本为三万元 [1]。"
        );
        assert!(measurement_question("设计组的成本是多少？"));
    }
    #[test]
    fn uses_the_claims_own_reference_and_last_condition() {
        let result = guard(
            "蓝组收取的费用是多少？",
            "蓝组费用为48元。 [2]",
            &[(1, "蓝组费用为48元。"), (2, "蓝组费用为77元。")],
        );
        assert!(!result.contains("48元"));
    }
}

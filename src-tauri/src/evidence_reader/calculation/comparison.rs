//! A named pair of records may give a dimension in a clause alongside other,
//! unrelated quantities. Bind the dimension and subject before reading a value.
use super::{decimal, fixed, Operand};
use crate::evidence_reader::binding::{has, speculative};

const LENGTHS: &[&str] = &["毫米", "厘米", "分米", "千米", "公里", "米"];
const WEIGHTS: &[&str] = &["毫克", "千克", "公斤", "克", "吨"];

fn pair(question: &str) -> Option<([&str; 2], &str)> {
    let q = ["请对比", "请比较", "对比", "比较"]
        .iter()
        .find_map(|prefix| question.strip_prefix(prefix))
        .unwrap_or(question)
        .trim();
    let (left, right) = q.split_once(['和', '与'])?;
    let (right, request) = if let Some(title) = right.trim().strip_prefix('《') {
        title.split_once('》')?
    } else {
        right.split_once(['的', '，', ','])?
    };
    let clean =
        |s: &str| s.chars().all(char::is_alphanumeric) && (2..=32).contains(&s.chars().count());
    let a = left
        .trim()
        .trim_matches(['《', '》'])
        .trim_end_matches(".md");
    let b = right.trim().trim_end_matches(".md");
    if !clean(a) || !clean(b) || a.contains(b) || b.contains(a) || request.contains('《') {
        return None;
    }
    Some(([a, b], request))
}

// A title can have a descriptive suffix. With no heading in a quoted line,
// only use a disjoint subject prefix literally present in the body.
fn matches_record(text: &str, title: &str, other: &str) -> bool {
    let heading = text
        .lines()
        .next()
        .unwrap_or("")
        .trim_start_matches('#')
        .trim();
    if heading.trim_end_matches(".md") == title {
        return true;
    }
    let shared = title
        .chars()
        .zip(other.chars())
        .take_while(|(a, b)| a == b)
        .count();
    let prefix: String = title.chars().take((shared + 1).max(2)).collect();
    let leading = text.trim_start().trim_start_matches('#').trim_start();
    leading.starts_with(title)
        || text.lines().flat_map(|s| s.split(['。', '；'])).any(|s| {
            let s = s.trim();
            s.starts_with(&prefix)
                && prefix.ends_with([
                    '段', '区', '站', '线', '组', '队', '馆', '楼', '桥', '厂', '库', '场', '厅',
                    '仓',
                ])
        })
}

fn measurement<'a>(
    text: &'a str,
    citation: usize,
    word: &str,
    noun: &str,
    units: &[&'static str],
) -> Option<Operand<'a>> {
    if speculative(text)
        || has(
            text,
            &[
                "不含",
                "暂估",
                "待定",
                "计划",
                "仅供",
                "约为",
                "估算",
                "尚未",
                "原为",
                "作废",
                "变更",
                "修订",
                "上限",
                "下限",
                "旧版",
                "上周",
                "上月",
                "去年",
                "截至",
                "期间",
                "假日",
                "周末",
                "工作日",
                "除外",
                "以此为准",
            ],
        )
    {
        return None;
    }
    let mut result = None;
    for clause in text.split(['。', '；', '，', ',', ';', '\n']) {
        let Some((head, suffix)) = clause.trim().rsplit_once(word) else {
            continue;
        };
        if suffix.is_empty() || !suffix.chars().any(|c| c.is_ascii_digit()) {
            continue;
        }
        if result.is_some()
            || head.contains(word)
            || !head.ends_with(noun)
            || has(
                head,
                &["最", "约", "净", "至少", "不", "若", "拟", "限", "可达"],
            )
        {
            return None;
        }
        let raw = suffix
            .trim_start()
            .trim_start_matches(if word == "重" { '量' } else { '度' })
            .trim_start();
        let raw = raw
            .strip_prefix(['为', '是', '：', ':', '='])
            .unwrap_or(raw)
            .trim()
            .trim_end_matches('.');
        let unit = units.iter().copied().find(|u| raw.ends_with(u))?;
        let value = raw.strip_suffix(unit)?.trim();
        result = Some(Operand {
            milli: fixed(value)?,
            unit,
            value,
            citation,
        });
    }
    result
}

// A second comparison must use the very same two records. Only admit one
// explicit duration per record and require the activity to match on both sides.
fn duration<'a>(text: &'a str, title: &str, citation: usize) -> Option<(&'a str, Operand<'a>)> {
    let mut found = None;
    for clause in text.split(['。', '；', '，', ',', ';', '\n']) {
        let clause = clause.trim().trim_end_matches('.');
        let Some(unit) = ["分钟", "小时", "天", "秒", "周"]
            .into_iter()
            .find(|u| clause.ends_with(u))
        else {
            continue;
        };
        let raw = clause.strip_suffix(unit)?.trim_end();
        let field = raw.trim_end_matches(|c: char| c.is_ascii_digit() || c == '.');
        let value = raw.strip_prefix(field)?;
        if found.is_some() || value.is_empty() {
            return None;
        }
        let field = field
            .trim()
            .trim_end_matches(['为', '是', '：', ':', '='])
            .trim_end();
        let label = ["共", "工期", "用时", "耗时", "时长", "时间"]
            .into_iter()
            .find(|k| field.ends_with(k))?;
        let mut activity = field.strip_suffix(label)?.trim();
        // Match a leading record name, never drop a different party or job.
        if let Some(rest) = activity.strip_prefix(title) {
            activity = rest;
        } else if let Some((i, c)) = title
            .char_indices()
            .find(|(_, c)| "区段站组队场馆厂".contains(*c))
        {
            activity = activity
                .strip_prefix(&title[..i + c.len_utf8()])
                .unwrap_or(activity);
        }
        activity = activity.trim_end_matches('的').trim_end_matches("作业");
        if !activity.chars().all(char::is_alphabetic)
            || has(
                activity,
                &[
                    "约", "最", "不", "拟", "暂", "仅", "至少", "预计", "上限", "下限",
                ],
            )
        {
            return None;
        }
        found = Some((
            activity,
            Operand {
                milli: fixed(value)?,
                unit,
                value,
                citation,
            },
        ));
    }
    found
}

fn time_comparison(tail: &str, titles: [&str; 2], sources: [(&str, usize); 2]) -> Option<String> {
    let mut questions = tail.split(['，', ',', '？', '?', '。', '；']).filter(|q| {
        has(q, &["时间", "时长", "工期", "用时", "耗时"])
            && has(q, &["更短", "更长", "较短", "较长"])
    });
    let q = questions.next()?;
    if questions.next().is_some() {
        return None;
    }
    let ((activity, a), (other, b)) = (
        duration(sources[0].0, titles[0], sources[0].1)?,
        duration(sources[1].0, titles[1], sources[1].1)?,
    );
    if activity != other || a.unit != b.unit || !activity.is_empty() && !q.contains(activity) {
        return None;
    }
    let field = ["工期", "用时", "耗时", "时长", "时间"]
        .into_iter()
        .find(|w| q.contains(w))?;
    let wording = q.split_once(field)?.0.trim_end_matches('的');
    if activity.is_empty()
        && !matches!(
            wording,
            "" | "哪边"
                | "哪一边"
                | "哪一段"
                | "哪段"
                | "哪组"
                | "哪一组"
                | "哪个"
                | "哪一个"
                | "谁"
        )
    {
        return None;
    }
    let direction = if a.milli == b.milli {
        "两者持平".to_owned()
    } else {
        let shorter = has(q, &["更短", "较短"]);
        let index = usize::from((a.milli > b.milli) == shorter);
        format!("{}{}", titles[index], if shorter { "更短" } else { "更长" })
    };
    Some(format!(
        "{activity}{field}：{} {} {} [{}]，{} {} {} [{}]，{direction}。",
        titles[0], a.value, a.unit, a.citation, titles[1], b.value, b.unit, b.citation
    ))
}

pub(super) fn note(question: &str, sources: &[(usize, &str)]) -> Option<String> {
    if speculative(question)
        || crate::evidence::month_days(question).next().is_some()
        || has(
            question,
            &[
                "上周", "上月", "仅", "除了", "不含", "排除", "截至", "今年", "去年", "旧版",
                "期间", "假如", "比例", "百分", "倍", "合计", "总共", "换算",
            ],
        )
    {
        return None;
    }
    let (titles, tail) = pair(question.trim())?;
    let (before, after) = tail.split_once("多少")?;
    if !has(before, &["相差", "差", "更", "较"]) {
        return None;
    }
    let mut metrics = [
        ("宽", LENGTHS),
        ("高", LENGTHS),
        ("长", LENGTHS),
        ("深", LENGTHS),
        ("重", WEIGHTS),
    ]
    .into_iter()
    .filter(|(k, _)| before.contains(k));
    let (word, units) = metrics.next()?;
    if metrics.next().is_some() {
        return None;
    }
    let end = before.rsplit_once(word)?.1;
    if !matches!(
        end,
        "" | "度差"
            | "度相差"
            | "度的差值是"
            | "度差值为"
            | "度差值"
            | "量相差"
            | "相差"
            | "了"
            | "度差了"
    ) {
        return None;
    }
    let expected = after
        .split(['，', ',', '？', '?', '。', '；'])
        .next()?
        .trim();
    let prefix = before
        .split_once(word)?
        .0
        .trim_end_matches(['更', '较', '多']);
    let noun = prefix.rsplit_once('的').map(|(_, s)| s).unwrap_or("");
    if !noun.chars().all(char::is_alphanumeric) || noun.chars().count() > 12 {
        return None;
    }
    let mut found = [None, None];
    for &(citation, text) in sources {
        if !text.contains(word) {
            continue;
        }
        let a = matches_record(text, titles[0], titles[1]);
        let b = matches_record(text, titles[1], titles[0]);
        if !a && !b {
            continue;
        }
        let index = usize::from(b);
        if a && b || found[index].is_some() {
            return None;
        }
        found[index] = Some((measurement(text, citation, word, noun, units)?, text));
    }
    let [Some((a, left)), Some((b, right))] = found else {
        return None;
    };
    if a.unit != b.unit || !expected.is_empty() && expected != a.unit {
        return None;
    }
    let result = decimal((a.milli - b.milli).abs());
    let label = if word == "重" {
        "重量".to_owned()
    } else {
        format!("{word}度")
    };
    let direction = if a.milli == b.milli {
        format!("两者{label}持平。")
    } else {
        format!("{}更{word}。", titles[usize::from(b.milli > a.milli)])
    };
    let mut answer=format!("原文可复算的{label}：{} {} {} [{}]，{} {} {} [{}]。绝对差值（{}）为 |{} − {}| = {result}。{direction}",
        titles[0],a.value,a.unit,a.citation,titles[1],b.value,b.unit,b.citation,a.unit,a.value,b.value);
    if let Some(time) = time_comparison(tail, titles, [(left, a.citation), (right, b.citation)]) {
        answer.push_str(&time);
    }
    Some(answer)
}

#[cfg(test)]
mod tests {
    use super::super::calculation_note;

    const Q: &str = "对比《甲区改造单》和《乙区改造单》，哪一区的车道更宽？宽多少？哪边工期更短？";
    const A: &str = "# 甲区改造单\n编号 A-01。甲区临时车道宽 1.85 米，工期 8 天。";
    const B: &str = "乙区临时车道宽 2.4 米，工期 5 天。";

    #[test]
    fn decimal_difference_follows_named_subjects_not_context_order() {
        let answer = calculation_note(Q, &[(7, B), (2, A), (8, "丙区临时车道宽 5 米。")]).unwrap();
        assert!(answer.contains("甲区改造单 1.85 米 [2]"));
        assert!(answer.contains("乙区改造单 2.4 米 [7]"));
        assert!(answer.contains("|1.85 − 2.4| = 0.55"));
        let weights = [
            (3, "# 蜂鸟\n重量为 0.190 千克。"),
            (5, "# 海燕\n重量为 0.215 千克。"),
        ];
        let note = calculation_note("《蜂鸟》和《海燕》的重量相差多少千克？", &weights).unwrap();
        assert!(note.contains("= 0.025"));
    }

    #[test]
    fn refuses_uncertain_units_subjects_and_context() {
        for wrong in [
            "乙区临时车道宽 24 厘米。",
            "乙区临时车道宽约 1.2 米。",
            "乙区临时车道宽 2.3 米，尚未确认。",
            "乙区临时车道宽 1.0001 米。",
            "乙区临时车道宽 1.9 米，车道宽 2.1 米。",
            "乙区围墙宽 1.9 米。",
            "乙区临时车道宽 1.9 米或 2.0 米。",
            "乙区临时车道宽 -1.9 米。",
            "甲区临时车道宽 1.9 米。",
            "乙区临时车道宽 9223372036854775808 米。",
        ] {
            assert!(
                calculation_note(Q, &[(1, A), (2, wrong)]).is_none(),
                "{wrong}"
            );
        }
        assert!(calculation_note(Q, &[(1, A), (1, B)]).is_none());
        assert!(calculation_note(Q, &[(1, A), (2, B), (3, B)]).is_none());
    }
    #[test]
    fn compare_durations_only_if_requested_and_unambiguous() {
        let answer = calculation_note(Q, &[(2, A), (1, B)]).unwrap();
        assert!(answer.contains("乙区改造单更宽。"));
        assert!(answer.contains("工期：甲区改造单 8 天 [2]，乙区改造单 5 天 [1]，乙区改造单更短。"));
        assert!(!answer.contains("3 天"));
        let tie = B.replace("2.4", "1.850").replace("5 天", "8 天");
        let result = calculation_note(Q, &[(1, A), (2, &tie)]).unwrap();
        assert!(result.contains("宽度持平") && result.ends_with("两者持平。"));
        for other in [
            B.replace("5 天", "5 小时"),
            B.replace("工期", "维护用时"),
            format!("{B}用时 2 天。"),
        ] {
            let answer = calculation_note(Q, &[(1, A), (2, &other)]).unwrap();
            assert!(answer.contains("乙区改造单更宽。") && !answer.contains("工期："));
        }
        let simple = Q.split_once("哪边").unwrap().0;
        assert!(!calculation_note(simple, &[(1, A), (2, B)])
            .unwrap()
            .contains("工期："));
    }
}

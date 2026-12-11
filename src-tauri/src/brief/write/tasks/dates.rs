//! Only unambiguous dates on a deadline or follow-up clause are actionable.
//! A date on a neighbouring event is never inherited by a task.
use chrono::{Datelike, NaiveDate};

fn number(s: &str) -> Option<(u32, &str)> {
    let n = s.bytes().take_while(u8::is_ascii_digit).count();
    if n == 0 || n > 4 {
        return None;
    }
    Some((s[..n].parse().ok()?, &s[n..]))
}

fn date_at(s: &str, old: NaiveDate) -> Option<(NaiveDate, &str)> {
    let (first, rest) = number(s)?;
    let (year, month, day, tail) = if let Some(rest) = rest.strip_prefix('月') {
        let (day, rest) = number(rest)?;
        // A transition across a year boundary needs an explicit year.
        if old.month().abs_diff(first) > 6 {
            return None;
        }
        (old.year(), first, day, rest.strip_prefix(['日', '号'])?)
    } else {
        if !(1000..=9999).contains(&first) {
            return None;
        }
        let sep = rest.chars().next()?;
        if !matches!(sep, '-' | '/' | '年') {
            return None;
        }
        let (month, rest) = number(rest.strip_prefix(sep)?)?;
        let (day, rest) = number(rest.strip_prefix(if sep == '年' { '月' } else { sep })?)?;
        let tail = if sep == '年' {
            rest.strip_prefix(['日', '号'])?
        } else {
            rest
        };
        (first as i32, month, day, tail)
    };
    Some((NaiveDate::from_ymd_opt(year, month, day)?, tail))
}

fn one_date(clause: &str, old: &str) -> Option<String> {
    let old = NaiveDate::parse_from_str(old, "%Y-%m-%d").ok()?;
    let mut rest = clause;
    let mut date = None;
    while let Some(pos) = rest.find(|c: char| c.is_ascii_digit()) {
        rest = &rest[pos..];
        if let Some((found, tail)) = date_at(rest, old) {
            if date.replace(found).is_some() {
                return None;
            }
            rest = tail;
        } else {
            // Do not reinterpret a malformed full date as a short date.
            rest = rest.trim_start_matches(|c: char| c.is_ascii_digit());
            if rest.starts_with(['年', '月', '日', '号', '-', '/']) {
                return None;
            }
        }
    }
    date.map(|d| d.to_string())
}

fn contains_any(s: &str, words: &[&str]) -> bool {
    words.iter().any(|word| s.contains(word))
}

fn compact(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase()
}

// Search suggestions only. A match never establishes an association: the
// user must confirm the chosen document, task ID and field in a separate step.
fn subject(title: &str, clause: &str) -> bool {
    let name = compact(title);
    let name = name.trim_matches(|c: char| !c.is_alphanumeric());
    let stem = [
        "提交",
        "准备",
        "整理",
        "撰写",
        "跟进",
        "确认",
        "发送",
        "完成",
        "处理",
        "核对",
        "补交",
        "检查",
        "编写",
        "等回复",
        "等待",
        "收集",
        "安排",
        "制作",
        "submit",
        "prepare",
        "send",
        "followup",
        "follow-up",
    ]
    .iter()
    .find_map(|p| name.strip_prefix(p))
    .unwrap_or(name);
    let stem = stem.trim_matches(|c: char| !c.is_alphanumeric());
    if stem.chars().count() < 2 {
        return false;
    }
    clause.contains(stem) || (stem.ends_with("清单") && clause.starts_with("清单"))
}

fn relevant(accepted: &str, sentence: &str, title: &str) -> bool {
    use crate::brief::model::clauses;
    if subject(title, &compact(accepted)) {
        return true;
    }
    // A quoted line can contain multiple unrelated sentences. The deadline
    // must accompany an event the user actually accepted, not a similar word.
    let chosen = clauses(accepted);
    clauses(sentence)
        .iter()
        .any(|clause| chosen.contains(clause))
}

pub(super) fn proposed(
    quote: &str,
    accepted: &str,
    title: &str,
    field: &str,
    before: &str,
) -> Result<Option<String>, ()> {
    let mut result = None;
    for sentence in quote.split(['。', '；', '！', '？', ';', '.', '!', '?', '\n']) {
        for part in sentence.split(['，', ',']) {
            let clause = compact(part);
            let due = contains_any(
                &clause,
                &[
                    "截止",
                    "期限",
                    "到期日",
                    "最后提交日",
                    "提交日期",
                    "deadline",
                ],
            ) || (part
                .split(|c: char| !c.is_ascii_alphabetic())
                .any(|w| w.eq_ignore_ascii_case("due"))
                && !clause.contains("dueto"));
            let follow = contains_any(
                &clause,
                &[
                    "跟进日",
                    "跟进时间",
                    "跟进改",
                    "跟进延",
                    "跟进调",
                    "回访日",
                    "follow-up",
                    "followup",
                ],
            );
            if (field == "due" && !due)
                || (field == "followOn" && !follow)
                || !subject(title, &clause)
                || !relevant(accepted, sentence, title)
            {
                continue;
            }
            if due == follow
                || contains_any(
                    &clause,
                    &[
                        "待定",
                        "未定",
                        "待确认",
                        "暂定",
                        "拟",
                        "可能",
                        "预计",
                        "建议",
                        "不改",
                        "未改",
                        "不变",
                        "取消",
                        "并非",
                        "尚未",
                        "不调整",
                        "不延期",
                        "未延期",
                        "未延至",
                        "没有",
                        "是否",
                        "仍为",
                        "保持",
                        "待核实",
                        "未确认",
                        "不确定",
                        "待复核",
                        "不是",
                        "无需",
                        "不再",
                        "推测",
                        "约为",
                        "tentative",
                        "proposed",
                        "pending",
                        "cancel",
                        "not",
                        "maybe",
                        "unchanged",
                        "might",
                    ],
                )
            {
                return Err(());
            }
            let value = one_date(&clause, before).ok_or(())?;
            if result.as_ref().is_some_and(|v| v != &value) {
                return Err(());
            }
            result = Some(value);
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn field_date_stays_with_its_subject() {
        let due = |quote: &str| {
            proposed(quote, quote, "提交验收清单", "due", "2026-12-10")
                .ok()
                .flatten()
        };
        assert_eq!(due("验收改至12月11日。"), None);
        assert_eq!(
            due("验收改至12月11日，验收清单提交期限同步改为 12 月 14 日。").as_deref(),
            Some("2026-12-14")
        );
        assert_eq!(
            due("验收结论待复核，清单提交期限延至 12 月 14 日。").as_deref(),
            Some("2026-12-14")
        );
        for line in [
            "验收清单提交期限暂定12月11日。",
            "验收清单提交期限从12月10日调整到12月11日。",
            "验收清单提交期限改为2月30日。",
            "测试清单提交期限改为12月11日。",
            "验收清单跟进日改为12月11日。",
            "验收清单提交期限改为1月3日。",
        ] {
            assert_eq!(due(line), None, "{line}");
        }
        assert_eq!(
            due("验收清单截止日改至 2027-01-03。").as_deref(),
            Some("2027-01-03")
        );
        assert_eq!(
            proposed(
                "验收清单提交期限为 12 月 11 日。许澄完成了准备。",
                "许澄完成了准备。",
                "提交验收清单",
                "due",
                "2026-12-10"
            ),
            Ok(None)
        );
        assert_eq!(
            proposed(
                "报价跟进日改为 2026 年 12 月 17 日。",
                "报价已收到。",
                "跟进报价",
                "followOn",
                "2026-12-11"
            )
            .unwrap()
            .as_deref(),
            Some("2026-12-17")
        );
        assert_eq!(
            proposed(
                "The report deadline is 2026-11-18.",
                "The report is ready.",
                "Submit report",
                "due",
                "2026-11-17"
            )
            .unwrap()
            .as_deref(),
            Some("2026-11-18")
        );
    }
}

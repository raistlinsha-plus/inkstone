//! Outstanding quantities. A bare return can inherit an item only from the
//! immediately preceding transaction in the same cited original.
use crate::evidence_reader::binding::{has, speculative};

const UNITS: &[char] = &[
    '件', '台', '本', '份', '张', '支', '个', '盒', '套', '把', '根', '块', '架', '只', '副', '瓶',
    '箱', '辆', '部', '条', '袋',
];
const OUT: &[&str] = &["领用", "借出", "领取", "发放", "借走"];
const BACK: &[&str] = &["归还", "退回", "交还", "还回"];

fn requested(question: &str) -> Option<(&str, char)> {
    if speculative(question)
        || has(
            question,
            &[
                "如果",
                "截至",
                "去年",
                "上月",
                "上周",
                "期间",
                "按比例",
                "总价",
                "损坏",
                "丢失",
                "遗失",
                "报废",
                "抵扣",
            ],
        )
    {
        return None;
    }
    let mut requests = question
        .split(['，', ',', '。', '?', '？', '；'])
        .filter_map(|s| {
            let s = s.trim();
            [
                "尚未归还",
                "没有归还",
                "没归还",
                "未归还",
                "尚未退回",
                "未退回",
                "没退回",
                "未交还",
                "未还",
                "没还",
            ]
            .iter()
            .find_map(|suffix| s.strip_suffix(suffix))
        });
    let clause = requests.next()?;
    if requests.next().is_some() {
        return None;
    }
    let (prefix, tail) = clause
        .split_once("多少")
        .or_else(|| clause.split_once('几'))?;
    let unit = tail.chars().next()?;
    let item = tail.strip_prefix(unit)?.trim();
    let item = if item.is_empty() {
        ["还有", "尚有", "还剩", "剩余"]
            .iter()
            .find_map(|suffix| prefix.strip_suffix(suffix))?
    } else if matches!(prefix, "" | "还有" | "尚有" | "还剩" | "剩余" | "一共还有") {
        item
    } else {
        return None;
    };
    (UNITS.contains(&unit)
        && (2..=24).contains(&item.chars().count())
        && item.chars().all(char::is_alphanumeric))
    .then_some((item, unit))
}

fn remove_prefix<'a>(s: &'a str, choices: &[&str]) -> &'a str {
    choices.iter().find_map(|p| s.strip_prefix(p)).unwrap_or(s)
}

struct Event {
    item: String,
    unit: char,
    amount: u64,
    returned: bool,
    time: String,
}

fn event(raw: &str) -> Option<Event> {
    if raw
        .split_whitespace()
        .collect::<Vec<_>>()
        .windows(2)
        .any(|w| {
            w[0].ends_with(|c: char| c.is_ascii_digit())
                && w[1].starts_with(|c: char| c.is_ascii_digit())
        })
    {
        return None;
    }
    let text = raw.split_whitespace().collect::<String>();
    let (verb, returned) = OUT
        .iter()
        .map(|v| (*v, false))
        .chain(BACK.iter().map(|v| (*v, true)))
        .find(|(v, _)| text.contains(v))?;
    let (before, after) = text.split_once(verb)?;
    let normalized = before.replace("星期", "周");
    let mut prefix = normalized.as_str();
    let mut time = String::new();
    for marker in [
        "本周",
        "本次",
        "当天",
        "当日",
        "次日",
        "今天",
        "昨天",
        "周一",
        "周二",
        "周三",
        "周四",
        "周五",
        "周六",
        "周日",
        "第一次",
        "第二次",
        "第三次",
    ] {
        if let Some(rest) = normalized.strip_prefix(marker) {
            prefix = rest;
            time = marker.to_owned();
            break;
        }
    }
    let leading = remove_prefix(prefix, &["另外", "又", "再", "另", "已", "共"]);
    let leading = leading.strip_suffix('已').unwrap_or(leading);
    let tail = remove_prefix(after, &["数量为", "数为", "量为", "了", "：", ":"]);
    let tail = remove_prefix(tail, &["同一批", "同批", "本批"]);
    let first = tail.find(|c: char| c.is_ascii_digit())?;
    let (middle, digits) = tail.split_at(first);
    let end = digits.find(|c: char| !c.is_ascii_digit())?;
    let amount = digits[..end].parse::<u64>().ok()?;
    let unit = digits[end..].chars().next()?;
    let last = digits[end..].strip_prefix(unit)?;
    let mut items = [leading, middle, last]
        .into_iter()
        .filter(|s| !s.is_empty());
    let item = items.next().unwrap_or("").replace('的', "");
    if items.next().is_some() || !item.chars().all(char::is_alphanumeric) || !UNITS.contains(&unit)
    {
        return None;
    }
    Some(Event {
        item,
        unit,
        amount,
        returned,
        time,
    })
}

pub(super) fn note(question: &str, sources: &[(usize, &str)]) -> Option<String> {
    let (item, unit) = requested(question)?;
    let item = item.replace('的', "");
    if item.chars().count() < 2 || question.contains(&format!("{item}除外")) {
        return None;
    }
    let mut issued = None;
    let mut receipts: Vec<(usize, Event)> = Vec::new();
    for &(citation, text) in sources {
        if speculative(text)
            || has(
                text,
                &[
                    "累计",
                    "合计",
                    "总计",
                    "共计",
                    "共归还",
                    "共退回",
                    "总共",
                    "一共",
                    "共还",
                    "小计",
                    "计划",
                    "预计",
                    "不含",
                    "上一批",
                    "另批",
                    "上周",
                    "上月",
                    "其中",
                    "重复",
                    "冲销",
                    "更正",
                    "撤销",
                    "取消",
                    "未归还",
                    "未退回",
                    "待退回",
                    "不再",
                    "约为",
                    "丢失",
                    "报废",
                    "暂未",
                    "拟归还",
                    "拟退回",
                    "未交还",
                    "暂定",
                    "可能",
                    "推测",
                    "预计",
                    "超过",
                    "大约",
                    "已含",
                ],
            )
        {
            return None;
        }
        let mut same_item = false;
        for line in text
            .split(['。', '，', ',', '；', ';', '\n'])
            .map(str::trim)
            .filter(|x| !x.is_empty())
        {
            if line.starts_with('#') || !has(line, OUT) && !has(line, BACK) {
                same_item = false;
                continue;
            }
            if !line.chars().any(|c| c.is_ascii_digit()) && has(line, &["地点", "地址", "联系人"])
            {
                same_item = false;
                continue;
            }
            let e = event(line)?;
            if e.item.is_empty() {
                if !same_item || !e.returned {
                    return None;
                }
            } else {
                same_item = e.item == item;
                if !same_item {
                    // Similar names or a qualified version of the target are ambiguous.
                    if e.item.contains(&item) || item.contains(&e.item) {
                        return None;
                    }
                    continue;
                }
            }
            if e.unit != unit {
                return None;
            }
            if e.returned {
                if receipts.iter().any(|(_, other)| {
                    other.time == e.time && (!e.time.is_empty() || other.amount == e.amount)
                }) {
                    return None;
                }
                receipts.push((citation, e));
            } else if issued.replace((citation, e.amount)).is_some() {
                return None;
            }
        }
    }
    let (id, count) = issued?;
    if receipts.is_empty() || receipts.iter().all(|(i, _)| *i == id) {
        return None;
    }
    let mut balance = count;
    let mut note = format!("原文可复算的{item}数量：领用 {count} {unit} [{id}]");
    let mut expr = count.to_string();
    for (source, e) in receipts {
        balance = balance.checked_sub(e.amount)?;
        note.push_str(&format!("，归还 {} {unit} [{source}]", e.amount));
        expr.push_str(&format!(" − {}", e.amount));
    }
    Some(format!("{note}。尚未归还（{unit}）为 {expr} = {balance}。"))
}

#[cfg(test)]
mod tests {
    use super::super::calculation_note;
    const Q: &str = "请结合材料计算，还有几台投影机没归还？列出过程，遥控器除外。";
    const FIRST: &str =
        "# 交接\n本周投影机领用数为 36 台。周一退回了 12 台。\n下次领用地点改至二楼。";
    const NEXT: &str = "周三又归还同一批投影机 14 台。另退回遥控器 4 只，音箱归还 6 台。";

    #[test]
    fn multiple_returns_bind_to_one_item_and_every_operand_has_a_citation() {
        let note = calculation_note(Q, &[(4, FIRST), (2, NEXT)]).unwrap();
        assert!(note.contains("36 − 12 − 14 = 10"));
        assert!(note.contains("36 台 [4]"));
        assert!(note.contains("12 台 [4]"));
        assert!(note.contains("14 台 [2]"));
        let all = [(2, "借出 12 支画笔。"), (3, "归还画笔 12 支。")];
        assert!(calculation_note("画笔还有多少支未归还？", &all)
            .unwrap()
            .contains("= 0。"));
    }

    #[test]
    fn no_inheritance_between_sources_or_double_counting() {
        for next in [
            "又退回 6 台。",
            "又退回投影机 25 台。",
            "投影机归还 2.5 台。",
            "退回投影机 12 件。",
            "周三累计归还投影机 14 台。",
            "周三预计归还投影机 14 台。",
            "周三归还上一批投影机 14 台。",
            "周一归还投影机 12 台。",
            "领用投影机 3 台。",
            "周三归还投影机 18446744073709551616 台。",
            "周三归还投影机 8 台，另退回音响 3 台，又归还 2 台。",
            "周三退回投影机 4 台，周四退回小型投影机 3 台。",
        ] {
            assert!(
                calculation_note(Q, &[(4, FIRST), (6, next)]).is_none(),
                "{next}"
            );
        }
        assert!(calculation_note(Q, &[(1, FIRST), (2, NEXT), (3, NEXT)]).is_none());
    }
}

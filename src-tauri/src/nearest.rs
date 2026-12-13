//! A direct-answer calculation. The model supplies estimates, never the
//! matches. Only validated labels and locally computed values reach Markdown.
use serde::Deserialize;
use serde_json::value::RawValue;
use std::{collections::HashSet, fmt::Write};

pub(super) fn requested(request: &str) -> bool {
    let q = request.to_lowercase();
    let has = |terms: &[&str]| terms.iter().any(|s| q.contains(s));
    has(&[
        "排名",
        "排行",
        "排序",
        "从大到小",
        "由大到小",
        "从高到低",
        "降序",
    ]) && has(&[
        "最接近",
        "最相近",
        "最靠近",
        "差值最小",
        "相差最小",
        "差距最小",
        "数值最近",
    ]) && has(&[
        "面积", "长度", "距离", "高度", "海拔", "宽度", "体积", "重量", "质量", "人口", "人数",
        "数量", "数值", "数字", "分数", "容量", "里程", "产量", "金额", "收入", "价格", "速度",
        "时长",
    ]) && !has(&[
        "翻译",
        "译成",
        "译为",
        "写一",
        "写作",
        "帮我写",
        "编写",
        "改写",
        "重写",
        "润色",
        "改成",
        "总结",
        "概括",
        "代码",
        "算法",
        "公式",
        "怎么做",
        "如何实现",
        "解释一下",
        "示例",
        "举例",
        "演示",
        "英文",
        "英语",
        "json",
        "csv",
        "xml",
        "yaml",
        "html",
        "excel",
        "python",
        "sql",
        "不要",
        "不必",
        "不用",
        "无需",
        "禁止",
        "别按",
        "不按",
        "不需要",
        "不取",
        "不找",
        "不选",
        "不排名",
        "不排序",
        "不是",
        "排除",
        "逆序",
        "反向",
        "倒序",
        "升序",
        "从小到大",
        "由小到大",
        "从低到高",
        "由低到高",
        "从少到多",
        "由少到多",
        "最远",
        "最不接近",
        "第二接近",
        "两个最",
        "三个最",
        "2个最",
        "3个最",
        "百分比",
        "相对差",
        "不重复",
        "一一对应",
        "只给",
        "仅输出",
        "不要表格",
        "联网",
        "官网",
        "最新",
        "实时",
    ])
}

pub(super) fn instruction(request: &str) -> String {
    let mut text = r#"为本机程序提供两份完整的原始数值清单。仅返回一个合法 JSON 对象，不输出推理、代码、计算、排名、配对、表格或解释性段落。
格式 {"scope":"两组各自的范围、统计口径和时间","unit":"共同单位","missing":"两组已知缺项或无法核实之处","targets":[["名称",数字]],"candidates":[["名称",数字]]}。
targets 是用户要求排名的全部对象。candidates 是可选来匹配的全部对象，必须列出所有可选项，包括你认为不会入选的对象。两组都逐项列全，不限于示例、前几名、典型项或可能的匹配项。每个对象仅出现一次。程序会自行排序并计算所有绝对差。
优先使用用户给出的数字，其余依据一般知识给出合理估计，勿虚构精度、出处或联网记录。说明统计边界和例外，保持两组口径及单位一致。使用统一基本单位，尽量保留原始精度，数字用普通十进制，不加千分位、单位、约号或范围。没有可靠估计时在 missing 中列明缺项，不能用零占位。无已知缺项写“无已知缺项”。所有标签用简洁中文纯文本，不含链接或 Markdown。"#.to_owned();
    if request.contains("面积") {
        text.push_str("\n地理清单按区域逐个盘点，包含小型国家和小型行政区，不要因面积小或差值大略去。区分国家全境、本土、跨洲部分以及省和省级行政区，注明取舍。同一国家只取一种口径，禁止将本土与全境列成两个国家。陆地面积应排除内陆水域，无法区分时必须在 missing 声明近似口径。");
    }
    text
}

const SCALE: i128 = 1_000_000_000;
const LIMIT: usize = 256;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Data {
    #[serde(alias = "口径")]
    scope: String,
    #[serde(alias = "单位")]
    unit: String,
    #[serde(default, alias = "缺项")]
    missing: Option<Missing>,
    #[serde(alias = "目标", alias = "目标组")]
    targets: Vec<Row>,
    #[serde(alias = "候选", alias = "候选组")]
    candidates: Vec<Row>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Missing {
    Text(String),
    List(Vec<String>),
}

// serde_json accepts a two-element sequence or a named struct. Retain the
// original decimal spelling: conversion through f64 can change the winner.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Row {
    #[serde(alias = "名称", alias = "label")]
    name: String,
    #[serde(alias = "数值", alias = "number")]
    value: Box<RawValue>,
}

fn safe(text: &str, max: usize) -> bool {
    !text.trim().is_empty()
        && text.chars().count() <= max
        && text.chars().any(char::is_alphanumeric)
        && text.chars().all(|c| {
            c.is_alphanumeric() || " ·.,，、。:：;；-/()（）%％²³º°+~～—–‘’“”㎡㎞㎏".contains(c)
        })
        && !text.contains("://")
        && !text.to_ascii_lowercase().contains("www.")
}

fn unit_fits(request: &str, unit: &str) -> bool {
    if !matches!(unit, "㎡" | "㎞" | "㎏")
        && (!safe(unit, 18) || !unit.chars().any(char::is_alphabetic))
    {
        return false;
    }
    // Reject obvious dimension mismatches. The shared unit cannot establish
    // whether a model actually converted every input correctly.
    let u = unit.to_lowercase().replace(' ', "");
    if request.contains("面积") {
        return [
            "平方", "公顷", "亩", "²", "㎡", "m2", "sqmi", "sqkm", "acre", "公畝",
        ]
        .iter()
        .any(|part| u.contains(part))
            || u == "ha";
    }
    if request.contains("人口") || request.contains("人数") {
        return u.contains('人') || matches!(u.as_str(), "万" | "亿" | "people" | "persons");
    }
    true
}

fn amount(text: &str) -> Option<i128> {
    let text = text.trim();
    let negative = text.starts_with('-');
    let text = text.strip_prefix(['-', '+']).unwrap_or(text);
    let (integer, fraction) = match text.split_once('.') {
        Some((i, f)) if !f.is_empty() && f.len() <= 9 && f.bytes().all(|b| b.is_ascii_digit()) => {
            (i, f)
        }
        Some(_) => return None,
        None => (text, ""),
    };
    if integer.contains(',') {
        let mut groups = integer.split(',');
        if !(1..=3).contains(&groups.next()?.len()) || groups.any(|g| g.len() != 3) {
            return None;
        }
    }
    let i = integer.replace(',', "");
    // 24 + 9 decimal digits leave ample headroom for signed subtraction.
    if i.is_empty() || i.len() > 24 || !i.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let value = i.parse::<i128>().ok()? * SCALE
        + if fraction.is_empty() {
            0
        } else {
            fraction.parse::<i128>().ok()? * 10_i128.pow(9 - fraction.len() as u32)
        };
    Some(if negative { -value } else { value })
}

fn decimal(value: i128) -> String {
    let sign = if value < 0 { "-" } else { "" };
    let n = value.abs();
    let mut s = format!("{sign}{}", n / SCALE);
    if n % SCALE != 0 {
        let fraction = format!("{:09}", n % SCALE);
        s.push('.');
        s.push_str(fraction.trim_end_matches('0'));
    }
    s
}

fn points(rows: Vec<Row>, signed: bool) -> Option<Vec<(String, i128)>> {
    if !(2..=LIMIT).contains(&rows.len()) {
        return None;
    }
    let mut seen = HashSet::new();
    rows.into_iter()
        .map(|row| {
            let name = row.name.trim();
            if !safe(name, 64) || !seen.insert(name.replace(' ', "").to_lowercase()) {
                return None;
            }
            let raw = row.value.get();
            let n = if raw.starts_with('"') {
                amount(&serde_json::from_str::<String>(raw).ok()?)?
            } else {
                amount(raw)?
            };
            (signed || n >= 0).then(|| (name.to_string(), n))
        })
        .collect()
}

// An offline reference for country land area, not for surface area or
// user-supplied measurements. Do not infer identities from partial names.
fn reference_areas(request: &str, unit: &str, rows: &mut [(String, i128)]) -> usize {
    if !request.contains("国家")
        || !request.contains("陆地面积")
        || request.chars().any(char::is_numeric)
        || [
            "给定",
            "自定义",
            "假设",
            "以下",
            "上述",
            "前面",
            "这组",
            "虚构",
            "本土",
            "部分",
            "境内",
            "国土总面积",
        ]
        .iter()
        .any(|word| request.contains(word))
    {
        return 0;
    }
    let divisor = match unit.to_lowercase().replace(' ', "").as_str() {
        "平方公里" | "平方千米" | "km²" | "km2" => 1,
        "万平方公里" | "万平方千米" => 10_000,
        _ => return 0,
    };
    let mut matched = 0;
    for (label, value) in rows {
        let name = match label.as_str() {
            "俄罗斯" => "俄罗斯联邦",
            "安道尔" => "安道尔共和国",
            "韩国" => "大韩民国",
            "捷克" => "捷克共和国",
            "斯洛伐克" => "斯洛伐克共和国",
            "波黑" => "波斯尼亚和黑塞哥维那",
            "阿联酋" => "阿拉伯联合酋长国",
            "埃及" => "阿拉伯埃及共和国",
            other => other,
        };
        let found = include_str!("../data/land-area-2023.tsv")
            .lines()
            .filter(|line| !line.starts_with('#'))
            .filter_map(|line| line.split_once('\t')?.1.split_once('\t'))
            .find(|(key, _)| *key == name)
            .and_then(|(_, n)| amount(n));
        if let Some(n) = found {
            *value = n / divisor;
            label.push('†');
            matched += 1;
        }
    }
    matched
}

pub(super) fn render(request: &str, raw: &str) -> Option<String> {
    if !requested(request) || raw.len() > 100_000 {
        return None;
    }
    let raw = raw.trim();
    let data: Data = if raw.starts_with('{') || raw.starts_with("```") {
        let json = if raw.starts_with("```") {
            let (header, rest) = raw.split_once('\n')?;
            if !matches!(header.trim().to_lowercase().as_str(), "```json" | "```") {
                return None;
            }
            rest.strip_suffix("```")?.trim()
        } else {
            raw
        };
        if !json.starts_with('{') {
            return None;
        }
        serde_json::from_str(json).ok()?
    } else {
        tables(raw)?
    };
    let normalized = data.unit.replace("^2", "²").replace("^3", "³");
    let unit = normalized.trim();
    if !unit_fits(request, unit) || !safe(&data.scope, 300) {
        return None;
    }
    let missing = match data.missing {
        Some(Missing::Text(s)) => s,
        Some(Missing::List(v)) => v.join("、"),
        None => String::new(),
    };
    let missing = if matches!(missing.trim(), "" | "无" | "无已知缺项" | "无已知缺项。")
    {
        "模型未列出具体缺项，清单可能不全"
    } else {
        missing.trim()
    };
    if !safe(missing, 350) {
        return None;
    }
    let signed = ["数值", "数字", "海拔", "分数", "金额", "收入"]
        .iter()
        .any(|s| request.contains(s));
    let mut targets = points(data.targets, signed)?;
    let mut candidates = points(data.candidates, signed)?;
    // Keep one row per country if an estimate contains both the country and
    // a mainland subset. Preserve the excluded value in a visible note.
    let mut exclusions = Vec::new();
    if request.contains("国家") && request.contains("面积") && !request.contains("本土") {
        let names: HashSet<_> = targets.iter().map(|(name, _)| name.clone()).collect();
        targets.retain(|(name, value)| {
            let subset = ["本土", "（本土）", "(本土)"].iter().any(|suffix| {
                name.strip_suffix(*suffix)
                    .is_some_and(|base| names.contains(base.trim()))
            });
            if subset {
                exclusions.push(format!("{name} {}", decimal(*value)));
            }
            !subset
        });
        if targets.len() < 2 {
            return None;
        }
    }
    let verified = reference_areas(request, unit, &mut targets)
        + reference_areas(request, unit, &mut candidates);
    targets.sort_by(|a, b| b.1.cmp(&a.1));
    let mut out = if verified == 0 {
        format!(
            "**统计口径**　{}。统一单位为{}。\n\n",
            data.scope.trim().trim_end_matches('。'),
            unit
        )
    } else {
        format!("**陆地面积（{unit}）**　标有 † 的 {verified} 项采用本机收录的[世界银行 2023 年数据](https://data.worldbank.org/indicator/AG.LND.TOTL.K2)（FAOSTAT，CC BY 4.0），按该数据集的国家或地区范围计算。未标记的项目为估值，统计口径可能不同。\n\n")
    };
    write!(
        out,
        "按 {} 个目标从大到小排列，每项在 {} 个候选中取绝对差最小者。\n\n",
        targets.len(),
        candidates.len()
    )
    .ok()?;
    out.push_str("| 排名 | 目标 | 目标值 | 最接近的候选 | 候选值 | 绝对差 |\n| ---: | :--- | ---: | :--- | ---: | ---: |\n");
    let mut rank = 0;
    let mut tied = false;
    for (i, (name, value)) in targets.iter().enumerate() {
        if i == 0 || targets[i - 1].1 != *value {
            rank = i + 1;
        }
        let diff = candidates.iter().map(|(_, v)| (*v - *value).abs()).min()?;
        let choices: Vec<_> = candidates
            .iter()
            .filter(|(_, v)| (*v - *value).abs() == diff)
            .collect();
        tied |= choices.len() > 1;
        let names = choices
            .iter()
            .map(|(label, _)| label.as_str())
            .collect::<Vec<_>>()
            .join("、");
        let values = choices
            .iter()
            .map(|(_, n)| decimal(*n))
            .collect::<Vec<_>>()
            .join("、");
        writeln!(
            out,
            "| {rank} | {name} | {} | {names} | {values} | {} |",
            decimal(*value),
            decimal(diff)
        )
        .ok()?;
        if out.len() > 95_000 {
            return None;
        }
    }
    if !exclusions.is_empty() {
        writeln!(
            out,
            "\n以下本土范围与已列国家重叠，不单独排名。{}",
            exclusions.join("、")
        )
        .ok()?;
    }
    if tied {
        out.push_str("\n绝对差相同的候选并列展示。\n");
    }
    if verified == 0 {
        writeln!(
            out,
            "\n**缺项说明**　{}。\n",
            missing.trim_end_matches('。')
        )
        .ok()?;
    }
    out.push_str("\n排序和差值由本机计算，未实时联网核验。对象清单由模型整理，可能不全。未标明数据来源的数值来自输入或模型估计，遗漏或估值误差可能改变匹配结果。");
    Some(out)
}

// Accept only two complete two-column tables in the requested order. Never
// strip a value's suffix, invent a unit or silently skip a malformed row.
fn tables(raw: &str) -> Option<Data> {
    fn columns(line: &str) -> Option<(&str, &str)> {
        let line = line.strip_prefix('|').unwrap_or(line);
        let line = line.strip_suffix('|').unwrap_or(line);
        let (a, b) = line.split_once('|')?;
        (!b.contains('|')).then(|| (a.trim(), b.trim()))
    }
    let mut tables = Vec::new();
    let mut unit: Option<String> = None;
    let mut shared_unit = false;
    let mut scope = "按目标表和候选表的统一单位比较，具体统计边界待确认".to_string();
    let mut missing = None;
    let mut lines = raw.lines().map(str::trim).peekable();
    while let Some(line) = lines.next() {
        if !line.contains('|') {
            let label = line.trim_start_matches('#').trim();
            if let Some(s) = label.strip_prefix("单位：") {
                if unit.as_ref().is_some_and(|u| u != s.trim()) {
                    return None;
                }
                unit = Some(s.trim().to_string());
                shared_unit = true;
            } else if let Some(s) = label.strip_prefix("口径：") {
                scope = s.trim().to_string();
            } else if let Some(s) = label.strip_prefix("缺项：") {
                missing = Some(Missing::Text(s.trim().to_string()));
            } else if !label.is_empty()
                && (!safe(label, 100) || (tables.is_empty() && label.starts_with("候选")))
            {
                return None;
            }
            continue;
        }
        if tables.len() == 2 {
            return None;
        }
        let (a, b) = columns(line)?;
        if !safe(a, 50) || !safe(b, 50) || (tables.is_empty() && a.contains("候选")) {
            return None;
        }
        let normalized = b.replace('（', "(").replace('）', ")");
        if let Some((_, suffix)) = normalized.split_once('(') {
            let u = suffix.strip_suffix(')')?.trim();
            if unit.as_ref().is_some_and(|old| old != u) {
                return None;
            }
            unit = Some(u.to_owned());
        } else if !shared_unit
            || !matches!(
                b,
                "数值" | "值" | "数量" | "面积" | "长度" | "人口" | "重量" | "质量" | "高度"
            )
        {
            return None;
        }
        let (l, r) = columns(lines.next()?)?;
        if ![l, r].iter().all(|s| {
            let dashes = s.trim_matches(':');
            dashes.len() >= 3 && dashes.bytes().all(|c| c == b'-')
        }) {
            return None;
        }
        let mut rows = Vec::new();
        while lines.peek().is_some_and(|l| l.contains('|')) {
            let (name, value) = columns(lines.next()?)?;
            rows.push(Row {
                name: name.to_owned(),
                value: serde_json::value::to_raw_value(value).ok()?,
            });
        }
        tables.push(rows);
    }
    let candidates = tables.pop()?;
    let targets = tables.pop()?;
    Some(Data {
        unit: unit?,
        scope,
        missing,
        targets,
        candidates,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    const Q: &str = "把甲组按长度排名，再给每项找一个长度最接近的乙组物品";
    const INPUT: &str = r#"{"scope":"甲组与乙组长度","unit":"厘米","missing":"乙组丁待确认","targets":[["短",0.2],["长",12.1],["同长",12.1]],"candidates":[["甲",0.1],["乙",0.3],["丙",12.1]]}"#;

    #[test]
    fn routes_only_numeric_ranking_and_nearest_requests() {
        for q in [
            Q,
            "两组城市按人口从大到小排序，分别选出人口最相近的城市",
            "按面积排名然后匹配最接近的园区",
            "按重量排行，挑差值最小的物品",
        ] {
            assert!(requested(q), "{q}");
            assert!(!instruction(q).contains(q));
        }
        for q in [
            "比较诗中最接近的意象",
            "按重量排名",
            "面积最接近的湖",
            "按长度升序排名找最接近的项",
            "按面积排名但不要选最接近的城市",
            "翻译：按数值排名并匹配最接近的项",
            "按人口排名匹配最接近的城市，使用 JSON 输出",
        ] {
            assert!(!requested(q), "{q}");
        }
    }

    #[test]
    fn land_area_reference_requires_matching_scope_and_units() {
        let q = "各国家按陆地面积排名，找面积最接近的地区";
        let rows = vec![("俄罗斯".into(), SCALE), ("法国本土".into(), SCALE)];
        for (req, unit) in [
            (q, "亩"),
            ("各国家按陆地面积排名，采用以下数据", "平方公里"),
            ("各国家按陆地面积排名，用2015年数据", "平方千米"),
        ] {
            assert_eq!(reference_areas(req, unit, &mut rows.clone()), 0);
        }
        let mut rows = rows;
        assert_eq!(reference_areas(q, "平方公里", &mut rows), 1);
        assert_eq!(rows[0], ("俄罗斯†".into(), 16_376_870 * SCALE));
        assert_eq!(rows[1], ("法国本土".into(), SCALE));
        let mut names = HashSet::new();
        for line in include_str!("../data/land-area-2023.tsv")
            .lines()
            .filter(|l| !l.starts_with('#'))
        {
            let (name, n) = line.split_once('\t').unwrap().1.split_once('\t').unwrap();
            assert!(names.insert(name));
            assert!(amount(n).is_some_and(|v| v > 0));
        }
        assert_eq!(names.len(), 215);
    }

    #[test]
    fn a_country_and_its_mainland_do_not_take_two_places() {
        let input = INPUT
            .replace("厘米", "平方公里")
            .replace("同长", "长（本土）");
        let output = render("各国家按面积排名，匹配面积最接近的地区", &input).unwrap();
        assert!(output.contains("按 2 个目标"));
        assert!(output.contains("不单独排名。长（本土）"));
        assert!(!output.contains("| 长（本土） |"));
    }

    #[test]
    fn exact_sort_ties_and_last_candidate() {
        let table = render(Q, INPUT).unwrap();
        assert!(table.contains("| 1 | 长 | 12.1 | 丙 | 12.1 | 0 |"));
        assert!(table.contains("| 1 | 同长 | 12.1 | 丙 | 12.1 | 0 |"));
        assert!(table.contains("| 3 | 短 | 0.2 | 甲、乙 | 0.1、0.3 | 0.1 |"));
        assert!(table.contains("乙组丁待确认") && table.contains("3 个候选"));
        assert!(table.find("长 |").unwrap() < table.find("短 |").unwrap());
    }

    #[test]
    fn fenced_object_rows_preserve_large_exact_numbers() {
        let input = r#"```json
{"scope":"大数","unit":"个","missing":[],"targets":[{"name":"a","value":9007199254740993},{"name":"b","value":"2,001"}],"candidates":[["x",9007199254740992],["y","9007199254740993.000000001"],["z",2000]]}
```"#;
        let result = render("数值排名并选最接近的一项", input).unwrap();
        assert!(
            result.contains("a | 9007199254740993 | y | 9007199254740993.000000001 | 0.000000001")
        );
        assert!(result.contains("b | 2001 | z | 2000 | 1"));
    }

    #[test]
    fn malformed_data_never_becomes_a_partial_ranking() {
        for value in [
            "null",
            "false",
            "-2",
            r#""12,34""#,
            r#""10厘米""#,
            "1e5",
            "0.00000000001",
            "[]",
        ] {
            assert!(render(Q, &INPUT.replace("0.3", value)).is_none(), "{value}");
        }
        for name in [
            "甲",
            "甲|乙",
            "[链接](url)",
            "<img>",
            "a\\nb",
            "https://example.org",
        ] {
            assert!(
                render(Q, &INPUT.replace(r#""乙""#, &format!(r#""{name}""#))).is_none(),
                "{name}"
            );
        }
        assert!(render(Q, &INPUT.replace("0.3]", "0.3,5]")).is_none());
        assert!(render(Q, &INPUT.replace("0.3]", "0.3")).is_none());
        assert!(render(Q, &format!("{INPUT}多余文字")).is_none());
        assert!(render("按长度排序", INPUT).is_none());
        assert!(render("按面积排名，选最接近的区域", INPUT).is_none());
        assert!(render(
            "按面积排名，选最接近的区域",
            &INPUT.replace("厘米", "平方公里")
        )
        .is_some());
    }

    #[test]
    fn markdown_fallback_requires_two_unambiguous_tables_with_matching_units() {
        let raw = "目标\n|名称|长度（厘米）|\n|---|---:|\n|一|12|\n|二|5|\n\n候选\n|名称|长度(厘米)|\n|---|---:|\n|甲|0|\n|乙|10|";
        let result = render(Q, raw).unwrap();
        assert!(result.contains("| 1 | 一 | 12 | 乙 | 10 | 2 |"));
        assert!(render(Q, &raw.replace("(厘米)", "(米)")).is_none());
        assert!(render(Q, &raw.replace("|甲|0|", "|甲|未知|")).is_none());
        assert!(render(Q, &raw.replace("候选", "候选|差值")).is_none());
    }
}

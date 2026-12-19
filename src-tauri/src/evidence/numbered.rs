//! Bind a quantity or revision to an exact record number. Do not let
//! overlapping identifier tokens or a title alone supply the requested value.
use super::{predicate::clock_index, provisional, statements, years};
use crate::{candidate_reading::knowledge::identifiers, models::SearchResult};

fn usable(hit: &SearchResult) -> bool {
    hit.bm25_rank.is_some() && !hit.match_kind.starts_with("wiki")
}

fn set(hit: &mut SearchResult, supported: bool) {
    hit.evidence = supported;
    hit.match_kind = if supported { "keyword" } else { "candidate" }.into();
}

// Identify the record in its label or assertion. Other metadata (for
// example a staff code) cannot establish ownership of this measurement.
fn record_codes(text: &str, field: &str) -> Vec<String> {
    let lines = text
        .lines()
        .map(str::trim)
        .filter(|line| {
            line.contains("编号")
                || line.contains(field)
                || line.starts_with(|c: char| c.is_ascii_alphanumeric())
        })
        .collect::<Vec<_>>();
    identifiers(&lines.join("\n"))
}

fn digits(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit())
}

fn metric_unit(field: &str) -> Option<&'static str> {
    [
        ("人数", "人"),
        ("名额", "人"),
        ("件数", "件"),
        ("场次", "场"),
        ("票数", "票"),
        ("费用", "元"),
        ("金额", "元"),
        ("预算", "元"),
        ("金额合计", "元"),
    ]
    .into_iter()
    .find_map(|(name, unit)| field.ends_with(name).then_some(unit))
}

fn field_name(name: &str) -> bool {
    (2..=20).contains(&name.chars().count())
        && name.chars().all(|c| ('一'..='龥').contains(&c))
        && !provisional(name)
}

fn unconfirmed(text: &str) -> bool {
    provisional(text)
        || [
            "初稿",
            "拟定",
            "未定",
            "暂定",
            "待定",
            "预计",
            "尚未",
            "原定",
            "取消",
            "并场",
            "已失效",
            "已撤销",
        ]
        .iter()
        .any(|word| text.contains(word))
}

struct Comparison<'a> {
    field: &'a str,
    unit: &'static str,
    year: Option<&'a str>,
}

impl<'a> Comparison<'a> {
    fn parse(query: &'a str, ids: &[String]) -> Option<Self> {
        let query = query.trim_start_matches('请').trim();
        let query = query
            .strip_prefix("比较")
            .or_else(|| query.strip_prefix("对比"))
            .unwrap_or(query)
            .trim();
        let (prefix, mut tail) = query.split_once(ids.first()?.as_str())?;
        let year = if prefix.trim().is_empty() {
            None
        } else {
            let y = prefix.trim().strip_suffix('年')?;
            if !digits(y) || y.len() != 4 {
                return None;
            }
            Some(y)
        };
        for id in &ids[1..] {
            let (join, rest) = tail.split_once(id.as_str())?;
            if !matches!(join.trim(), "和" | "与" | "、" | "及") {
                return None;
            }
            tail = rest;
        }
        let (main, extra) = tail
            .trim()
            .split_once(['，', ','])
            .unwrap_or((tail.trim(), ""));
        let main = [
            "哪一场",
            "哪一个",
            "哪一项",
            "哪个",
            "哪场",
            "哪项",
            "谁的",
            "的",
        ]
        .iter()
        .find_map(|p| main.strip_prefix(p))
        .unwrap_or(main)
        .trim();
        let field = [
            "更多",
            "更少",
            "更高",
            "更低",
            "最多",
            "最少",
            "分别是多少",
            "各是多少",
        ]
        .iter()
        .find_map(|suffix| main.strip_suffix(suffix))?
        .trim();
        if !field_name(field) {
            return None;
        }
        let unit = metric_unit(field)?;
        let extra = extra.trim().strip_prefix('相').unwrap_or(extra.trim());
        if !matches!(extra, "" | "差多少")
            && !["差几", "差多少"]
                .iter()
                .any(|p| extra.strip_prefix(p) == Some(unit))
        {
            return None;
        }
        Some(Self { field, unit, year })
    }

    fn supports(&self, hit: &SearchResult, ids: &[String]) -> bool {
        let text = hit.text.to_ascii_lowercase();
        let codes = record_codes(&text, self.field);
        let [id] = codes.as_slice() else {
            return false;
        };
        if !ids.contains(id) || unconfirmed(&text) || unconfirmed(&hit.heading) {
            return false;
        }
        if let Some(year) = self.year {
            let body = format!("{}\n{text}", hit.heading);
            if !years(&hit.heading).any(|y| y == year) || years(&body).any(|y| y != year) {
                return false;
            }
        }
        // A standalone number label may introduce the very next statement.
        // Never inherit over another sentence, record or section boundary.
        let mut labeled = false;
        for line in text.lines().map(str::trim) {
            let previous = labeled;
            labeled = line
                .trim_end_matches('。')
                .strip_suffix(id.as_str())
                .is_some_and(|label| label.trim_end_matches([' ', ':', '：']).ends_with("编号"));
            if line.starts_with('#') || line.is_empty() {
                labeled = false;
                continue;
            }
            for (index, statement) in statements(line).enumerate() {
                let Some((before, value)) = statement.rsplit_once(self.field) else {
                    continue;
                };
                if !(previous
                    && index == 0
                    && (before.trim().is_empty() || before.trim().ends_with(['，', ',']))
                    || before
                        .trim()
                        .strip_prefix(id.as_str())
                        .is_some_and(|s| matches!(s.trim(), "" | "的" | "，" | ",")))
                {
                    continue;
                }
                let value = value
                    .trim()
                    .trim_start_matches(['为', '是', ':', '：'])
                    .trim();
                if value
                    .strip_suffix(self.unit)
                    .is_some_and(|v| digits(v.trim()))
                {
                    return true;
                }
            }
        }
        false
    }
}

const SUPERSEDED: [&str; 4] = ["，初稿作废", "，原稿作废", "，旧版作废", "，原记录作废"];

fn revised_value(field: &str, value: &str) -> bool {
    let value = SUPERSEDED
        .iter()
        .find_map(|suffix| value.strip_suffix(suffix))
        .unwrap_or(value)
        .trim();
    if field.ends_with("时间") || field.ends_with("时刻") {
        clock_index(value) == Some(0)
            && value
                .split_once([':', '：'])
                .is_some_and(|(_, m)| m.len() == 2)
    } else if field.ends_with('号') || field.ends_with("号码") {
        digits(value)
    } else {
        metric_unit(field)
            .and_then(|unit| value.strip_suffix(unit))
            .is_some_and(|v| digits(v.trim()))
    }
}

fn revision(query: &str, id: &str, hits: &mut [SearchResult]) {
    let Some((scope, tail)) = query.split_once(id) else {
        return;
    };
    let scope = scope.trim();
    if !scope.is_empty() && !field_name(scope) {
        return;
    }
    let Some(tail) = tail.trim().strip_prefix('的') else {
        return;
    };
    let Some((field, ask)) = tail.split_once("更正") else {
        return;
    };
    let field = field.trim_end_matches("最终").trim();
    if !field_name(field)
        || !(field.ends_with('号')
            || field.ends_with("号码")
            || field.ends_with("时间")
            || field.ends_with("时刻")
            || metric_unit(field).is_some())
        || !matches!(
            ask,
            "成什么" | "为多少" | "成多少" | "后是什么" | "后是多少"
        )
    {
        return;
    }
    // A revision may be hundreds of lines from the identifying heading.
    // Only reuse a lexical anchor already accepted for the same file version.
    let anchors: Vec<_> = hits
        .iter()
        .filter(|h| {
            if !h.evidence
                || !usable(h)
                || h.hash.is_empty()
                || !h.text.contains(field)
                || record_codes(&h.text, field) != [id]
            {
                return false;
            }
            let title = &h.heading;
            if unconfirmed(title) {
                return false;
            }
            title.contains(scope)
                || ["春季", "夏季", "秋季", "冬季"]
                    .iter()
                    .any(|s| title.replace(s, "").contains(scope))
        })
        .map(|h| (h.path.clone(), h.hash.clone()))
        .collect();
    for hit in hits.iter_mut().filter(|h| usable(h)) {
        let text = hit.text.to_ascii_lowercase();
        let supported = (scope.is_empty()
            || anchors
                .iter()
                .any(|(path, hash)| path == &hit.path && hash == &hit.hash))
            && record_codes(&text, field) == [id]
            && !unconfirmed(&hit.heading)
            // A withdrawal elsewhere in this excerpt can invalidate an otherwise
            // well-formed correction. Only the explicit old-version notice is safe.
            && !unconfirmed(&SUPERSEDED.iter().fold(text.clone(), |s,old|s.replace(old,"")))
            && statements(&text).any(|line| {
                let Some(tail) = line
                    .strip_prefix(id)
                    .and_then(|s| s.trim().strip_prefix('的'))
                    .and_then(|s| s.trim().strip_prefix(field))
                else {
                    return false;
                };
                ["最终更正为", "更正为", "最终更正成", "更正成"]
                    .iter()
                    .find_map(|prefix| tail.trim().strip_prefix(prefix))
                    .is_some_and(|value| revised_value(field, value))
            });
        set(hit, supported);
    }
}

pub(super) fn refine(query: &str, hits: &mut [SearchResult]) {
    if !query.bytes().any(|b| b.is_ascii_digit()) {
        return;
    }
    let query = query.trim().trim_end_matches(['。', '？', '?']);
    let ids = identifiers(query);
    match ids.as_slice() {
        [id] if query.contains("更正") => revision(query, id, hits),
        [_, _, ..] if ids.len() <= 4 => {
            if let Some(request) = Comparison::parse(query, &ids) {
                for hit in hits.iter_mut().filter(|h| usable(h)) {
                    let supported = request.supports(hit, &ids);
                    set(hit, supported);
                }
            }
        }
        _ => (),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::evidence::mark;

    fn hit(path: &str, title: &str, body: &str) -> SearchResult {
        serde_json::from_value(serde_json::json!({
            "id":1,"path":path,"title":path,"heading":title,"text":body,
            "startLine":1,"endLine":4,"hash":"v1","score":1.0,"bm25Rank":1,
            "evidence":false,"matchKind":"candidate"
        }))
        .unwrap()
    }

    #[test]
    fn numbered_comparison_binds_exact_records_year_field_and_unit() {
        let row = |text: &str| hit("entry.md", "2029年夏令营", text);
        let mut hits = vec![
            row("活动编号 AB-71。\n营地确认，签到人数为18人。\n辅导员代号为QA471。"),
            row("AB-72 的签到人数19人。"),
            row("AB-710 的签到人数21人。"),
            row("AB-71B 的签到人数25人。"),
            row("AB-71 的登记人数22人。"),
            row("AB-71 的签到人数22件。"),
            row("AB-71 的签到人数22人？"),
            row("草案。AB-71 的签到人数22人。"),
            hit("past.md", "2028年夏令营", "AB-71 的签到人数22人。"),
            row("活动编号 AB-71。\n活动编号 AB-72。\n签到人数21人。"),
            row("## AB-71 的签到人数22人"),
            row("AB-72 的签到人数28人。"),
        ];
        hits.last_mut().unwrap().bm25_rank = None;
        mark(
            "2029年 AB-71 与 AB-72 哪个签到人数更多，相差几人？",
            &mut hits,
        );
        assert!(hits[0].evidence && hits[1].evidence);
        assert!(hits[2..].iter().all(|h| !h.evidence));
        let ids = identifiers("AB-71 与 AB-72");
        for q in [
            "2029年 ab-71 与 ab-72 哪个签到人数更多，差几元",
            "2029年 ab-71 与 ab-72 哪个签到人数更多，排除10人",
            "仅限三班 ab-71 与 ab-72 哪个签到人数更多",
        ] {
            assert!(Comparison::parse(q, &ids).is_none());
        }
    }

    #[test]
    fn numbered_revision_needs_exact_subject_version_and_confirmed_value() {
        let root = hit(
            "camp.md",
            "西岸春季写生营",
            "活动编号 MS-371。\n初稿记载开营时间为08:30。",
        );
        let tail = |line: &str| hit("camp.md", "最终更正", line);
        let good = "MS-371 的开营时间最终更正为09:15，初稿作废。";
        let mut hits = vec![
            root,
            tail(good),
            tail(good),
            hit("other.md", "最终更正", good),
            tail("MS-3710 的开营时间最终更正为09:15。"),
            tail("MS-371 的开营时间最终更正为25:99。"),
            tail("MS-371 的开营时间最终更正为09:15，待确认。"),
            tail("MS-371 的闭营时间最终更正为09:15。"),
            tail("MS-371 的开营时间最终更正为09:15？"),
            tail("MS-371 的开营时间最终更正为09:15。此更正现已撤回。"),
            tail(good),
        ];
        hits[2].hash = "other-version".into();
        hits.last_mut().unwrap().bm25_rank = None;
        let q = "西岸写生营 MS-371 的开营时间最终更正成什么？";
        // A valid earlier section supplies only a scoped anchor. It must
        // never be promoted as the answer to a request for the correction.
        hits[0].evidence = true;
        refine(&q.to_ascii_lowercase(), &mut hits);
        assert!(!hits[0].evidence && hits[1].evidence);
        assert!(hits[2..].iter().all(|h| !h.evidence));
        hits[0].evidence = true;
        refine("东岸写生营 ms-371 的开营时间最终更正成什么", &mut hits);
        assert!(hits.iter().all(|h| !h.evidence));
    }
}

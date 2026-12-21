//! Conservative grammars for labelled notes, sectioned registers and rosters.
//! There is no fallback that invents a relationship from mere co-occurrence.
use super::{calendar_day, clean_atom, eligible_lines, uncertain, Draft};
use crate::graph::{Field, Schema};

#[derive(Default)]
struct Section {
    kind: String,
    name: String,
    anchor: usize,
    year: Option<i32>,
}

pub(in crate::graph) fn kind_alias(k: &str) -> &str {
    match k {
        "活动" => "Event",
        "人物" => "Person",
        "组织" => "Organization",
        "场地" => "Place",
        "项目" => "Project",
        "作品" => "Work",
        "概念" => "Concept",
        _ => k,
    }
}

pub(in crate::graph) fn aliases(id: &str) -> &'static [&'static str] {
    match id {
        "code" => &["活动编号", "Event ID", "Event code"],
        "branch" => &["分馆", "Branch"],
        "year" => &["年份", "Year"],
        "season" => &["季节", "Season"],
        "state" => &["状态", "Status"],
        "registered" => &["登记人数", "Registrations", "Registered"],
        "capacity" => &["报名名额", "Capacity"],
        "day" => &["活动日期", "日期", "Event date", "Date"],
        "venue" => &["场地", "地点", "举办地点", "Venue", "Location", "Held at"],
        "leader" => &["领读人", "Reading leader", "Reader"],
        "host" => &["主持人代号", "Host code"],
        "owner" => &["负责人", "Owner"],
        "employer" => &["任职于", "Employer", "Works for", "Employed by"],
        "author" => &["作者", "Author"],
        "duty" => &["值班人", "On duty"],
        "about" => &["讨论", "Discusses"],
        _ => &[],
    }
}

fn kind<'a>(s: &'a Schema, label: &str) -> Option<&'a str> {
    let mut items = s
        .types
        .iter()
        .filter(|t| label.eq_ignore_ascii_case(t) || label.eq_ignore_ascii_case(kind_alias(t)));
    let k = items.next()?;
    items.next().is_none().then_some(k)
}

fn field<'a>(s: &'a Schema, owner: &str, label: &str) -> Option<&'a Field> {
    let mut items = s.fields.iter().filter(|f| {
        (owner.is_empty() || owner == f.from)
            && (label.eq_ignore_ascii_case(&f.name)
                || f.aliases.iter().any(|a| label.eq_ignore_ascii_case(a))
                || aliases(&f.id)
                    .iter()
                    .any(|alias| label.eq_ignore_ascii_case(alias)))
    });
    let f = items.next()?;
    items.next().is_none().then_some(f)
}

fn tidy(s: &str) -> &str {
    s.trim()
        .trim_end_matches('。')
        .trim_matches(['*', ' '])
        .trim()
}

fn pair(text: &str) -> Option<(&str, &str)> {
    let (a, b) = text
        .split_once(['：', ':'])
        .or_else(|| text.split_once('为'))?;
    Some((tidy(a), tidy(b)))
}

fn key_value(s: &str) -> Option<(&str, &str)> {
    if let Some(x) = pair(s) {
        return Some(x);
    }
    for label in ["活动编号", "登记人数", "报名名额"] {
        if let Some(rest) = s.strip_prefix(label) {
            let rest = tidy(rest);
            if rest.starts_with(|c: char| c.is_ascii_alphanumeric()) {
                return Some((label, rest));
            }
        }
    }
    None
}

/// Effective time is attached to a single line or table row only. File
/// modification time and a previous line's date are never sufficient.
pub(in crate::graph) fn dated_line(text: &str) -> Option<(String, &str)> {
    let (date, rest) = text.split_once(['，', ','])?;
    Some((calendar_day(date, None)?, rest.trim()))
}

fn push_values(d: &mut Draft<'_>, sec: &Section, f: &Field, value: &str, evidence: (usize, &str)) {
    let date = dated_line(tidy(evidence.1.trim().trim_start_matches("- "))).map(|(day, _)| day);
    push_dated(d, sec, f, value, evidence, date.as_deref());
}
fn push_dated(
    d: &mut Draft<'_>,
    sec: &Section,
    f: &Field,
    value: &str,
    evidence: (usize, &str),
    date: Option<&str>,
) {
    let date = if f.temporal || f.id == "duty" {
        let Some(day) = date else {
            d.issue(evidence.0, &f.name, "缺少明确的生效日期");
            return;
        };
        day
    } else {
        ""
    };
    if !try_values(d, sec, f, value, evidence, date) {
        let reason = if sec.name.is_empty() {
            "缺少主体"
        } else if value.trim().is_empty() {
            "缺少原值"
        } else if uncertain(value) {
            "原文未确认"
        } else {
            match f.kind.as_str() {
                "number" => "数值或单位无法识别",
                "date" => "日期无法识别",
                "relation" => "关系无法识别",
                _ => "原值无法识别",
            }
        };
        d.issue(evidence.0, &f.name, reason);
    }
}
fn try_values(
    d: &mut Draft<'_>,
    sec: &Section,
    f: &Field,
    value: &str,
    evidence: (usize, &str),
    date: &str,
) -> bool {
    if sec.name.is_empty() || (!sec.kind.is_empty() && sec.kind != f.from) {
        return false;
    }
    if f.id == "code"
        && (!value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '.' | '/')))
    {
        return false;
    }
    if f.id == "year" && !(value.len() == 4 && value.bytes().all(|c| c.is_ascii_digit())) {
        return false;
    }
    if value.contains('或') || value.to_ascii_lowercase().contains(" or ") {
        return false;
    }
    if f.many && f.kind == "relation" {
        let mut all = true;
        for part in value.split('、') {
            all &= d.push(
                &sec.name,
                sec.anchor,
                f,
                part.trim(),
                evidence,
                sec.year,
                date,
            );
        }
        all
    } else {
        d.push(&sec.name, sec.anchor, f, value, evidence, sec.year, date)
    }
}

fn heading(d: &mut Draft<'_>, sec: &mut Section, title: &str, evidence: (usize, &str)) {
    let schema = &d.graph.schema;
    *sec = Section {
        anchor: evidence.0,
        ..Default::default()
    };
    if uncertain(title) {
        return;
    }
    if let Some((label, name)) = pair(title) {
        if let Some(k) = kind(schema, label) {
            sec.kind = k.into();
            sec.name = name.into();
            return;
        }
    }
    sec.name = title.into();
    // All three title facts must come from the same original heading.
    let Some((y, body)) = title.split_once('年') else {
        return;
    };
    let Some((branch, rest)) = body.split_once("分馆") else {
        return;
    };
    if y.len() != 4 || !y.bytes().all(|c| c.is_ascii_digit()) || branch.is_empty() {
        return;
    }
    let Some(season) = ["春季", "夏季", "秋季", "冬季"]
        .into_iter()
        .find(|st| rest.starts_with(st))
    else {
        return;
    };
    let branch = format!("{branch}分馆");
    sec.kind = "活动".into();
    sec.name = format!(
        "{} {} {}",
        y,
        branch,
        rest.strip_suffix("记录").unwrap_or(rest)
    );
    sec.year = y.parse().ok();
    for (id, val) in [("year", y), ("branch", branch.as_str()), ("season", season)] {
        if let Some(f) = schema
            .fields
            .iter()
            .find(|f| f.id == id && f.from == "活动")
        {
            push_values(d, sec, f, val, evidence);
        }
    }
}

/// Return true when this line *is* a roster, even if malformed. A malformed
/// roster must not be reinterpreted as a bare, timeless relationship.
fn roster(d: &mut Draft<'_>, evidence: (usize, &str), text: &str) -> bool {
    let Some(prefix) = text.strip_suffix("值班") else {
        return false;
    };
    let Some((before, who)) = prefix.rsplit_once('由') else {
        return false;
    };
    let Some((date, venue)) = before.split_once(['，', ',']) else {
        return true;
    };
    let Some(date) = calendar_day(date, None) else {
        return true;
    };
    if let Some(f) = d
        .graph
        .schema
        .fields
        .iter()
        .find(|f| f.id == "duty" && f.kind == "relation" && f.from == "场地" && f.to == "人物")
    {
        let venue = venue.trim();
        if !venue.contains(['，', ',', '、', '或']) {
            d.push(venue, evidence.0, f, who.trim(), evidence, None, &date);
        }
    }
    true
}

fn correction(d: &mut Draft<'_>, evidence: (usize, &str), text: &str) -> bool {
    if let Some((id, after)) = text.split_once("改至").or_else(|| text.split_once("改到")) {
        let code = id.trim();
        if code.is_empty()
            || !code
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_'))
            || !code.chars().any(|c| c.is_ascii_digit())
        {
            return true;
        }
        // Date-only field; retain the full line for the original time of day.
        let day = after
            .split_once('日')
            .map_or(after, |(date, _)| &after[..date.len() + '日'.len_utf8()])
            .trim();
        if calendar_day(day, None).is_none() || after.contains(['或', '、', '，', ',']) {
            return true;
        }
        for f in d
            .graph
            .schema
            .fields
            .iter()
            .filter(|f| f.from == "活动" && matches!(f.id.as_str(), "code" | "day"))
        {
            d.push(
                code,
                evidence.0,
                f,
                if f.id == "code" { code } else { day },
                evidence,
                None,
                "",
            );
        }
        return true;
    }
    let Some((before, after)) = text
        .split_once("更正为")
        .or_else(|| text.split_once("改为"))
    else {
        return false;
    };
    // A correction is a fresh proposal. Linking it to an older event is a review step.
    let Some((subject, old)) = before.split_once("登记人数") else {
        return true;
    };
    let Some(f) = d
        .graph
        .schema
        .fields
        .iter()
        .find(|f| f.id == "registered" && f.kind == "number" && f.from == "活动")
    else {
        return true;
    };
    let subject = subject
        .trim_end_matches(['，', ',', ' '])
        .rsplit(['，', ','])
        .next()
        .unwrap_or("")
        .trim();
    if !old.trim().is_empty() && !old.trim().ends_with('人') {
        return true;
    }
    d.push(subject, evidence.0, f, after.trim(), evidence, None, "");
    true
}

fn sentence(d: &mut Draft<'_>, evidence: (usize, &str), text: &str) -> bool {
    let dated = dated_line(text);
    let text = dated.as_ref().map_or(text, |(_, body)| *body);
    let date = dated.as_ref().map(|(date, _)| date.as_str());
    let mut found = None;
    for f in &d.graph.schema.fields {
        if f.id == "duty" {
            continue;
        }
        let Some((label, (from, to))) = std::iter::once(&f.name)
            .chain(&f.aliases)
            .filter_map(|label| text.split_once(label.as_str()).map(|parts| (label, parts)))
            .max_by_key(|(label, _)| label.len())
        else {
            continue;
        };
        let subject = from.trim().trim_end_matches('的').trim();
        let target = to.trim().trim_start_matches(['是', '为', '：', ':']).trim();
        if subject.is_empty()
            || target.is_empty()
            || subject.contains(['，', ',', '、', '或', '：', ':'])
            || target.contains(label.as_str())
            || text.contains(['。', ';', '；'])
            || (f.kind != "relation"
                && (!from.trim().ends_with('的')
                    || !to.trim().starts_with(['是', '为', '：', ':'])))
        {
            continue;
        }
        if found.is_some() {
            d.issue(evidence.0, "关系", "匹配多个字段，需明确主体类型");
            return true;
        }
        found = Some((f, subject, target));
    }
    if let Some((f, subject, target)) = found {
        let sec = Section {
            kind: f.from.clone(),
            name: subject.into(),
            anchor: evidence.0,
            year: None,
        };
        push_dated(d, &sec, f, target, evidence, date);
        return true;
    }
    // Active voice is reversed for owner/author: a project has an owner,
    // while a person owns a project. Require the project marker to avoid
    // turning every occurrence of “负责” into a project.
    if !text.contains(['，', ',', '。', ';', '；', '：', ':', '或', '、']) {
        for (verb, predicate) in [("负责", "owner"), ("撰写", "author"), ("著有", "author")] {
            if let Some((actor, target)) = text.split_once(verb) {
                let actor = actor.trim();
                let target = target.trim();
                if actor.is_empty()
                    || actor.chars().count() > 24
                    || actor.contains(['和', '与', '由'])
                    || actor.ends_with(['未', '不', '曾', '将', '拟'])
                    || target.is_empty()
                    || (predicate == "owner" && !target.ends_with("项目"))
                {
                    continue;
                }
                if let Some(f) = d
                    .graph
                    .schema
                    .fields
                    .iter()
                    .find(|f| f.id == predicate && f.kind == "relation")
                {
                    return d.push(target, evidence.0, f, actor, evidence, None, "");
                }
            }
        }
    }
    if let Some(from) = text.strip_suffix("负责") {
        if let Some((project, person)) = from.split_once('由') {
            if let Some(f) = d
                .graph
                .schema
                .fields
                .iter()
                .find(|f| f.id == "owner" && f.kind == "relation")
            {
                return d.push(
                    project.trim(),
                    evidence.0,
                    f,
                    person.trim(),
                    evidence,
                    None,
                    "",
                );
            }
        }
    }
    false
}

fn table(d: &mut Draft<'_>, headers: &mut Vec<String>, evidence: (usize, &str), line: &str) {
    let schema = &d.graph.schema;
    let cells: Vec<_> = line.trim_matches('|').split('|').map(tidy).collect();
    if cells.len() < 2 || cells.len() > 64 {
        if !headers.is_empty() || kind(schema, cells[0]).is_some() {
            d.issue(evidence.0, "表格", "列数不在 2 至 64 之间");
        }
        return;
    }
    if kind(schema, cells[0]).is_some()
        && (headers.is_empty()
            || cells[1..]
                .iter()
                .any(|h| field(schema, kind(schema, cells[0]).unwrap_or_default(), h).is_some()))
    {
        *headers = cells.iter().map(|v| v.to_string()).collect();
        return;
    }
    if headers.is_empty() || cells.iter().all(|c| c.trim_matches(['-', ':']).is_empty()) {
        return;
    }
    if cells.len() != headers.len() {
        d.issue(evidence.0, "表格", "列数与表头不一致");
        return;
    }
    let Some(t) = kind(schema, &headers[0]) else {
        return;
    };
    let sec = Section {
        kind: t.into(),
        name: cells[0].into(),
        anchor: evidence.0,
        ..Default::default()
    };
    let mut dates = headers
        .iter()
        .zip(&cells)
        .skip(1)
        .filter(|(h, _)| h.as_str() == "生效日期" || h.eq_ignore_ascii_case("effective date"));
    let date = dates
        .next()
        .and_then(|(_, v)| calendar_day(v, None))
        .filter(|_| dates.next().is_none());
    let mut recognized = false;
    for (key, v) in headers.iter().zip(cells).skip(1) {
        if let Some(f) = field(schema, t, key) {
            recognized = true;
            if !v.is_empty() || f.kind == "number" || f.identity {
                push_dated(d, &sec, f, v, evidence, date.as_deref());
            }
        }
    }
    if !recognized {
        d.issue(evidence.0, "表格", "未匹配本体字段");
    }
}

// Keep punctuation inside digit groups until numeric validation. A malformed
// token such as "12,34" must produce a gap instead of a fact worth 12.
fn clauses(text: &str) -> Vec<&str> {
    let mut result = vec![];
    let mut start = 0;
    for (i, ch) in text.match_indices(['，', ',', '；', ';']) {
        let end = i + ch.len();
        let digit = |c: char| c.is_ascii_digit();
        if matches!(ch, "," | "，") && text[..i].ends_with(digit) && text[end..].starts_with(digit)
        {
            continue;
        }
        result.push(&text[start..i]);
        start = end;
    }
    result.push(&text[start..]);
    result
}
pub(super) fn scan(d: &mut Draft<'_>) {
    let s = &d.graph.schema;
    let mut sec = Section::default();
    let mut headers = vec![];
    for (n, raw) in eligible_lines(&d.input.text) {
        let text = tidy(raw.trim().trim_start_matches("- "));
        if text.starts_with('#') {
            heading(d, &mut sec, text.trim_start_matches('#').trim(), (n, raw));
            headers.clear();
            continue;
        }
        if text.starts_with('|') {
            table(d, &mut headers, (n, raw), text);
            continue;
        }
        headers.clear();
        if uncertain(text) {
            continue;
        }
        if roster(d, (n, raw), text) || correction(d, (n, raw), text) {
            continue;
        }
        if let Some((label, value)) = key_value(text) {
            if field(s, &sec.kind, label).is_none() || sec.name.is_empty() {
                if let Some(k) = kind(s, label) {
                    sec = Section {
                        kind: k.into(),
                        name: value.into(),
                        anchor: n,
                        year: None,
                    };
                    continue;
                }
            }
        }
        if sentence(d, (n, raw), text) {
            continue;
        }
        for p in clauses(text) {
            let Some((k, v)) = key_value(tidy(p)) else {
                continue;
            };
            let Some(f) = field(s, &sec.kind, k) else {
                continue;
            };
            if f.id == "code" {
                if sec.name.is_empty()
                    || d.facts
                        .iter()
                        .rev()
                        .take_while(|item| item.line >= sec.anchor)
                        .any(|item| item.predicate == "code")
                {
                    sec = Section {
                        kind: f.from.clone(),
                        name: v.into(),
                        anchor: n,
                        ..Default::default()
                    };
                } else if !sec.name.contains(v) {
                    // Include the exact identifier in the display title; the code is
                    // independently evidenced, never inferred from the title.
                    let id = d.entity(&f.from, &sec.name, sec.anchor, "subject");
                    let name = format!("{} {v}", sec.name);
                    if clean_atom(&name) {
                        if let Some(entity) = d.entities.get_mut(&id) {
                            entity.name = name;
                        }
                    }
                }
            }
            if sec.kind.is_empty() {
                sec.kind = f.from.clone();
            }
            if f.id == "year" && v.len() == 4 {
                sec.year = v.parse().ok();
            }
            push_values(d, &sec, f, v, (n, raw));
        }
    }
}

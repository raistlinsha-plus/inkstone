//! Every non-punctuation part of a direct answer must have a known role.
//! Leave unrecognised qualifiers for the ordinary retrieval/answer path.
use super::*;

pub(super) fn consume(rest: &mut String, name: &str) -> bool {
    if let Some((a, b)) = locate(rest, name) {
        rest.replace_range(a..b, " ");
        true
    } else {
        false
    }
}

pub(super) fn strip(rest: &mut String, words: &[&str]) {
    for word in words {
        while consume(rest, word) {}
    }
}

pub(super) fn empty(rest: &str) -> bool {
    rest.chars()
        .all(|c| c.is_whitespace() || "？?。，,.;；、：:".contains(c))
}

pub(super) fn strip_metric(rest: &mut String, field: &Field) -> Option<()> {
    let (a, b) = std::iter::once(field.name.as_str())
        .chain(field.aliases.iter().map(String::as_str))
        .chain(words(field).iter().copied())
        .filter_map(|name| locate(rest, name))
        .max_by_key(|(a, b)| b - a)?;
    rest.replace_range(a..b, " ");
    Some(())
}

pub(super) fn question<'a>(db: &Index<'_>, raw: &'a str) -> Option<&'a str> {
    let Some((q, tail)) = raw.split_once("请区分") else {
        return Some(raw);
    };
    // A trailing disambiguator may name one other known event ID. It must
    // never discard an additional question or change the primary subject.
    let id = tail.trim().trim_end_matches(['。', '.', '？', '?']).trim();
    let mut source = false;
    let mut other = false;
    for e in db.g.entities.iter().filter(|e| e.kind == "活动") {
        if let Some(code) = db.one(&e.id, "code") {
            let code = code.value.trim();
            if code.eq_ignore_ascii_case(id) {
                other = true;
            } else if locate(q, code).is_some() {
                source = true;
            }
        }
    }
    (other && source && locate(q, id).is_none()).then_some(q.trim())
}

pub(super) fn identity(key: &str, raw: &str) -> String {
    let value = raw.trim();
    if key == "year" {
        value.strip_suffix('年').unwrap_or(value).trim().to_owned()
    } else {
        value.to_ascii_lowercase()
    }
}

pub(super) fn same_value(a: &Fact, b: &Fact) -> bool {
    a.value == b.value
        || matches!(a.predicate.as_str(), "year" | "code" | "branch")
            && identity(&a.predicate, &a.value) == identity(&b.predicate, &b.value)
}

pub(super) fn comparison(
    q: &str,
    field: &Field,
    a: &path::Root<'_>,
    b: &path::Root<'_>,
) -> Option<()> {
    if a.range.1 > b.range.0 {
        return None;
    }
    let mut rest = q.to_owned();
    for root in [b, a] {
        rest.replace_range(root.range.0..root.range.1, " ");
    }
    strip_metric(&mut rest, field)?;
    if field.from == "活动" {
        if let Some(y) = year(q) {
            consume(&mut rest, y);
            consume(&mut rest, "年");
        }
    }
    strip(
        &mut rest,
        &[
            "比较",
            "差几",
            "差额",
            "多几人",
            "差了多少",
            "相差",
            "差多少",
            "哪一场",
            "哪个更多",
            "更多",
            "请问",
            "谁",
            "和",
            "与",
            "的",
            "比",
            "人",
            "是",
            "多少",
            "个",
            "compare",
            "difference",
            "between",
            "higher",
            "more than",
            "what",
            "is",
            "the",
            "and",
            "in",
            "of",
            "for",
            "which",
        ],
    );
    if !empty(&rest) {
        return None;
    }
    Some(())
}

/// Resolve exact, unique categorical values in a requested type. Only text
/// fields with a single, undated value can define a cohort. A term shared
/// by two fields is ambiguous unless the question explicitly names one.
pub(super) fn attributes<'a>(
    db: &Index<'a>,
    kind: &str,
    rest: &mut String,
) -> Option<Vec<(&'a str, String)>> {
    let mut options: HashMap<(usize, usize), HashSet<&'a str>> = HashMap::new();
    for row in db
        .out
        .values()
        .flatten()
        .filter(|r| r.status == "accepted" && r.date.is_empty())
    {
        let f = db.fields[row.predicate.as_str()];
        if f.from != kind
            || f.kind != "text"
            || f.many
            || f.temporal
            || f.identity
            || matches!(
                f.id.as_str(),
                "year" | "season" | "branch" | "state" | "code" | "host"
            )
        {
            continue;
        }
        if row.value.trim().chars().count() < 2 || row.value.chars().all(|c| c.is_ascii_digit()) {
            continue;
        }
        if let Some(hit) = locate(rest, &row.value) {
            options.entry(hit).or_default().insert(f.id.as_str());
        }
    }
    let mut hits: Vec<_> = options.into_iter().collect();
    hits.sort_by_key(|((a, b), _)| (*a, std::cmp::Reverse(*b)));
    let mut end = 0;
    let mut filters = Vec::new();
    let mut used = HashSet::new();
    for ((a, b), fields) in hits {
        if b <= end {
            continue;
        }
        if a < end {
            return None;
        }
        end = b;
        let mut eligible = fields
            .iter()
            .filter(|k| fields.len() == 1 || named(rest, db.fields[**k]));
        let key = *eligible.next()?;
        if eligible.next().is_some() || !used.insert(key) {
            return None;
        }
        let token = &rest[a..b];
        if has(
            token,
            &[
                "所有", "全部", "合计", "总计", "多少", "本次", "排除", "取消", "并场",
            ],
        ) || token == kind
        {
            return None;
        }
        filters.push((key, token.to_owned()));
    }
    for (key, val) in &filters {
        consume(rest, val);
        let f = db.fields[key];
        if named(rest, f) {
            strip_metric(rest, f)?;
        }
    }
    Some(filters)
}

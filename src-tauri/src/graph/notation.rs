//! Shared parsing for lookup and graph projections. No stored aliases, IDs
//! or bindings are rewritten when reading a pre-3.7 project.
use super::{extract, Entity};

pub(crate) fn identity(s: &str) -> Option<(&str, Option<&str>)> {
    let s = s.trim();
    let (name, key) = if let Some((name, suffix)) = s.rsplit_once(['（', '(']) {
        let id = suffix.strip_suffix(['）', ')'])?;
        if !(2..=48).contains(&id.len())
            || !id.bytes().any(|n| n.is_ascii_digit())
            || !id.bytes().any(|n| n.is_ascii_alphabetic())
            || id.starts_with('-')
            || id.ends_with('-')
            || !id.bytes().all(|n| n.is_ascii_alphanumeric() || n == b'-')
        {
            return None;
        }
        (name.trim(), Some(id))
    } else {
        (s, None)
    };
    (!name.is_empty()
        && name.len() <= 160
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '-' | '·' | ' ' | '.' | '・')))
    .then_some((name, key))
}

pub(super) fn project(e: &Entity) -> Option<(&str, &str)> {
    if e.kind != "项目" {
        return None;
    }
    let (title, code) = identity(&e.name)?;
    Some((title, code?))
}

// Only explicit yuan amounts. The scale depends on the *source* unit.
// All returned values must be representable in both fen and graph micro-units.
pub(crate) fn fen(raw: &str) -> Option<i128> {
    let raw = raw.trim();
    let (literal, places) = if let Some(n) = raw.strip_suffix("万元") {
        (n, 6)
    } else if let Some(n) = raw.strip_suffix('元').or_else(|| raw.strip_prefix("CNY ")) {
        (n, 2)
    } else {
        return None;
    };
    let n = extract::decimal(literal.trim())?;
    let unsigned = n.strip_prefix('-').unwrap_or(&n);
    let (whole, fraction) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    let fraction = fraction.trim_end_matches('0');
    if fraction.len() > places {
        return None;
    }
    let part = if fraction.is_empty() {
        0
    } else {
        fraction.parse::<i128>().ok()? * 10i128.pow((places - fraction.len()) as u32)
    };
    let value = whole
        .parse::<i128>()
        .ok()?
        .checked_mul(10i128.pow(places as u32))?
        .checked_add(part)?;
    value.checked_mul(10_000)?;
    Some(if n.starts_with('-') { -value } else { value })
}

pub(super) fn yuan(fen: i128) -> String {
    let sign = if fen < 0 { "-" } else { "" };
    let abs = fen.unsigned_abs();
    format!("{sign}{}.{:02}", abs / 100, abs % 100)
        .trim_end_matches('0')
        .trim_end_matches('.')
        .into()
}

pub(super) fn explicit(raw: &str, unit: &str) -> bool {
    let text = raw.trim();
    text.ends_with(unit) || unit == "元" && text.starts_with("CNY ")
}

// Check the whole converted amount in the unmodified source. Never use an
// adjacent value or a substring of a longer number as evidence for a scale.
pub(super) fn converted_in(quote: &str, value: &str) -> bool {
    let Some(want) = fen(&format!("{value}元")) else {
        return false;
    };
    let numeric = |c: char| c.is_ascii_digit() || matches!(c, '.' | '-' | ',');
    let safe = |start: usize, end: usize| {
        let left = &quote[..start];
        let tail = quote[end..].trim_start();
        !left.ends_with(|c: char| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '+' | '−' | '.' | '_')
        }) && !left
            .strip_suffix([',', '，'])
            .is_some_and(|s| s.ends_with(|c: char| c.is_ascii_digit()))
            && !tail
                .strip_prefix(['.', ',', '，'])
                .is_some_and(|s| s.starts_with(|c: char| c.is_ascii_digit()))
            && (tail.is_empty()
                || tail.starts_with([
                    '。', '，', '、', '；', '：', '！', '？', '）', ')', ']', '】', '|', '.', ',',
                    ';', ':', '!', '?', '*', '”', '"',
                ]))
            && fen(&quote[start..end]) == Some(want)
    };
    quote.match_indices("万元").any(|(i, unit)| {
        let start = quote[..i].trim_end().trim_end_matches(numeric).len();
        safe(start, i + unit.len())
    }) || quote.match_indices("CNY ").any(|(i, marker)| {
        let raw = quote[i + marker.len()..].trim_start();
        let end = quote.len() - raw.trim_start_matches(numeric).len();
        safe(i, quote[..end].trim_end_matches(['.', ',']).len())
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn source_units_are_applied_before_precision_limits() {
        for (raw, expected) in [
            ("0.08 万元", "800"),
            ("0.075万元", "750"),
            ("1.0002万元", "10002"),
            ("0.000001万元", "0.01"),
            ("1,200.50元", "1200.5"),
            ("CNY -0.01", "-0.01"),
            ("00.00元", "0"),
        ] {
            assert_eq!(yuan(fen(raw).unwrap()), expected, "{raw}");
        }
        for raw in [
            "12.",
            "12.元",
            "1.234元",
            "1.2345678万元",
            "1,20元",
            "CNY 100元",
            "1万美元",
            "3元/天",
            "1e5元",
            "1",
            "9999999999999999999999999999999999999999万元",
        ] {
            assert_eq!(fen(raw), None, "{raw}");
        }
    }
}

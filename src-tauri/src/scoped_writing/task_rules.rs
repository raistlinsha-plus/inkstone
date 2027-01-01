//! Deterministic local assessment shared by chat extraction and study review.
//! Keep taskEvidence.ts and this evaluator aligned through the same patterns
//! and regression vectors. A successful result never authorizes a write.
use regex::{Regex, RegexBuilder};
use std::{collections::HashMap, sync::LazyLock};

type Decision = Result<(), &'static str>;
static RULES: LazyLock<HashMap<String, Regex>> = LazyLock::new(|| {
    let raw: HashMap<String, String> = serde_json::from_str(include_str!(
        "../../../src/assistant/taskEvidenceRules.json"
    ))
    .expect("bundled task expressions");
    raw.into_iter()
        .map(|(name, pattern)| {
            let regex = RegexBuilder::new(&pattern)
                .case_insensitive(true)
                .build()
                .expect("valid bundled task expression");
            (name, regex)
        })
        .collect()
});
fn normalize(text: &str) -> String {
    RULES["strip"]
        .replace_all(&text.to_lowercase(), "")
        .into_owned()
}
fn shared(a: &str, b: &str) -> bool {
    let x = normalize(a);
    let y = normalize(b);
    let mut chars = y.char_indices();
    while let Some((start, _)) = chars.next() {
        let Some((next, ch)) = chars.clone().next() else {
            break;
        };
        if x.contains(&y[start..next + ch.len_utf8()]) {
            return true;
        }
    }
    false
}
fn negative(clause: &str, task: &str) -> bool {
    let cleaned = RULES["positive"].replace_all(clause, "");
    let cleaned = RULES["cancelAction"].replace_all(&cleaned, |caps: &regex::Captures| {
        let term = &caps[0];
        if task.contains(term) {
            String::new()
        } else {
            term.to_owned()
        }
    });
    RULES["negated"].is_match(&cleaned)
}

pub(super) fn assess<'a>(
    task: &str,
    evidence: &str,
    later: impl Iterator<Item = &'a str>,
) -> Decision {
    let task = task.trim();
    let title = normalize(task);
    if title.is_empty() {
        return Err("unsupported");
    }
    let parts: Vec<_> = RULES["separator"]
        .split(evidence)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let exact: Vec<_> = parts
        .iter()
        .filter(|c| normalize(c).contains(&title))
        .copied()
        .collect();
    let relevant = if exact.is_empty() {
        parts.into_iter().filter(|s| shared(s, task)).collect()
    } else {
        exact.clone()
    };
    if relevant.is_empty() {
        return Err("unsupported");
    }
    if relevant.iter().any(|s| negative(s, task)) {
        return Err("negative");
    }
    if RULES["completed"].is_match(evidence)
        && (exact.is_empty()
            || exact.iter().any(|c| RULES["completed"].is_match(c))
            || RULES["completeMarker"].is_match(evidence))
    {
        return Err("completed");
    }
    let mut condition = RULES["conditional"].is_match(evidence);
    for (index, value) in later.enumerate() {
        let line = value.trim();
        if RULES["correction"].is_match(line)
            && (shared(line, task) || (RULES["retraction"].is_match(line) && negative(line, task)))
        {
            return Err("correction");
        }
        if index == 0 && RULES["nextCondition"].is_match(line) {
            condition = true;
        }
    }
    if condition {
        return Err("condition");
    }
    if let Some(caps) = RULES["owner"].captures(evidence) {
        if let Some(name) = caps.iter().skip(1).flatten().next() {
            if !title.contains(&normalize(name.as_str())) {
                return Err("owner");
            }
        }
    }
    let lower = evidence.to_lowercase();
    if RULES["timing"]
        .find_iter(task)
        .any(|time| !lower.contains(&time.as_str().to_lowercase()))
    {
        return Err("timing");
    }
    if !lower.contains(&task.to_lowercase()) {
        return Err("wording");
    }
    Ok(())
}

pub(super) fn conflicting(task: &str, other: &str) -> bool {
    other
        .lines()
        .any(|s| RULES["correction"].is_match(s) && shared(s, task) && negative(s, task))
}

pub(crate) fn chat(task: &str, quote: &str, source: &str) -> Decision {
    if quote.trim().is_empty() || quote.contains('\n') || source.find(quote) != source.rfind(quote)
    {
        return Err("quote");
    }
    let mut lines = source.split('\n');
    let line = lines.find(|s| s.contains(quote)).ok_or("quote")?;
    assess(task, line.trim(), lines)
}
#[test]
fn shared_evidence_examples() {
    let cases: Vec<[String; 5]> = serde_json::from_str(include_str!(
        "../../../src/assistant/taskEvidenceCases.json"
    ))
    .unwrap();
    for [name, task, quote, source, code] in cases {
        assert_eq!(
            chat(&task, &quote, &source).err().unwrap_or("ready"),
            code,
            "{name}"
        );
    }
}

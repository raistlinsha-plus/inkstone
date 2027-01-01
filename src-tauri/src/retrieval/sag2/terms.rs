//! Sentence-level activation. SQL values are bound, and individual FTS tokens
//! are always quoted. The tokenizer is shared with the existing FTS index.
use crate::db;
use std::collections::{BTreeMap, HashSet};

#[derive(Clone, Debug)]
pub(super) struct Term {
    pub display: String,
    pub key: String,
    pub fts: String,
    pub code: bool,
}

fn quote(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}

pub(super) fn parse(raw: &str) -> Option<Term> {
    let display = raw.trim_matches(|c: char| !c.is_alphanumeric());
    let len = display.chars().count();
    if !(2..=40).contains(&len) || display.chars().all(char::is_numeric) {
        return None;
    }
    let lower = display
        .to_lowercase()
        .replace(['－', '–', '—', '‑', '_'], "-");
    let code = lower.is_ascii()
        && lower.bytes().any(|x| x.is_ascii_digit())
        && lower.bytes().any(|x| x.is_ascii_alphabetic());
    let key = if code {
        lower.replace('-', "")
    } else {
        lower.clone()
    };
    if matches!(
        key.as_str(),
        "关于"
            | "这次"
            | "为什么"
            | "后来"
            | "哪些"
            | "是否"
            | "现在"
            | "怎么"
            | "还有"
            | "一个"
            | "没有"
            | "可以"
            | "什么"
            | "已经"
            | "如何"
            | "这是"
            | "这个"
            | "因为"
            | "以及"
            | "我们"
            | "通过"
            | "需要"
            | "下载"
            | "使用"
            | "信息"
            | "本次"
            | "进行"
            | "the"
            | "that"
            | "this"
            | "and"
            | "was"
            | "are"
            | "for"
            | "our"
            | "you"
            | "with"
            | "from"
            | "into"
            | "not"
            | "what"
            | "why"
            | "how"
            | "http"
            | "https"
            | "www"
            | "html"
            | "com"
            | "org"
            | "md"
    ) {
        return None;
    }
    let parts = db::tokenize(&lower);
    if parts.is_empty() {
        return None;
    }
    let mut forms = vec![quote(&parts)];
    if code {
        forms.push(quote(&key));
        if let Some(i) = key.find(|c: char| c.is_ascii_digit()) {
            if i > 0 {
                forms.push(quote(&format!("{} {}", &key[..i], &key[i..])));
            }
        }
    }
    forms.sort();
    forms.dedup();
    Some(Term {
        display: display.into(),
        key,
        fts: format!("({})", forms.join(" OR ")),
        code,
    })
}

// Preserve complete ASCII codes. Jieba's search cuts alone may break INC-047
// into unrelated tokens, and substring matching would accept INC-0470.
fn words(text: &str) -> Vec<String> {
    let mut v = vec![];
    let mut buf = String::new();
    let mut latin = false;
    let flush = |v: &mut Vec<String>, buf: &mut String, latin: bool| {
        if latin {
            v.push(std::mem::take(buf));
        } else if !buf.is_empty() {
            v.extend(
                db::segmenter()
                    .cut(buf, true)
                    .into_iter()
                    .filter(|w| w.chars().nth(1).is_some())
                    .map(str::to_string),
            );
            buf.clear();
        }
    };
    for ch in text.chars() {
        let next = ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '－' | '–' | '—' | '‑');
        if next != latin {
            flush(&mut v, &mut buf, latin);
            latin = next;
        }
        buf.push(ch);
    }
    flush(&mut v, &mut buf, latin);
    v
}

pub(super) fn question(text: &str) -> Vec<Term> {
    let mut seen = HashSet::new();
    let mut terms = words(text)
        .iter()
        .filter_map(|w| parse(w))
        .filter(|t| seen.insert(t.key.clone()))
        .take(32)
        .collect::<Vec<_>>();
    if terms.is_empty() {
        for word in db::query_terms(text) {
            if word.chars().any(char::is_alphanumeric) && seen.insert(word.clone()) {
                terms.push(Term {
                    fts: quote(&word),
                    display: word.clone(),
                    key: word,
                    code: false,
                });
            }
        }
    }
    terms
}

pub(super) fn positions<'a>(
    text: &'a str,
    t: &'a Term,
) -> impl Iterator<Item = std::ops::Range<usize>> + 'a {
    let latin = t.code || t.key.is_ascii();
    let offset = move |word: &str| word.as_ptr() as usize - text.as_ptr() as usize;
    let is_latin =
        |ch: char| ch.is_ascii_alphanumeric() || matches!(ch, '-' | '_' | '－' | '–' | '—' | '‑');
    let ascii = text
        .split(move |ch: char| !is_latin(ch))
        .filter_map(move |word| {
            let word = word.trim_matches(|c: char| !c.is_alphanumeric());
            (!word.is_empty()
                && word
                    .to_ascii_lowercase()
                    .replace(['-', '－', '–', '—', '‑', '_'], "")
                    == t.key)
                .then(|| offset(word)..offset(word) + word.len())
        });
    let unicode = text
        .match_indices(t.key.as_str())
        .map(|(n, s)| n..n + s.len());
    latin
        .then_some(ascii)
        .into_iter()
        .flatten()
        .chain((!latin).then_some(unicode).into_iter().flatten())
}

pub(super) fn contains(text: &str, t: &Term) -> bool {
    positions(text, t).next().is_some()
}

#[derive(Debug)]
pub(super) struct Candidate {
    pub term: Term,
    pub tf: usize,
    pub overlap: f64,
}
pub(super) fn extract(
    text: &str,
    q: &BTreeMap<String, f64>,
    seen: &HashSet<String>,
) -> Vec<Candidate> {
    let mut terms = BTreeMap::<String, Candidate>::new();
    for sentence in text
        .split(['。', '；', '！', '？', '\n', '.', '?', '!', ';'])
        .take(80)
    {
        let ts = words(sentence)
            .iter()
            .take(150)
            .filter_map(|w| parse(w))
            .collect::<Vec<_>>();
        let overlap = ts
            .iter()
            .map(|t| &t.key)
            .collect::<HashSet<_>>()
            .into_iter()
            .filter_map(|k| q.get(k))
            .sum::<f64>();
        for t in ts {
            if q.contains_key(&t.key) || seen.contains(&t.key) {
                continue;
            }
            let c = terms.entry(t.key.clone()).or_insert(Candidate {
                term: t,
                tf: 0,
                overlap: 0.,
            });
            c.tf += 1;
            c.overlap = c.overlap.max(overlap);
        }
    }
    let mut items = terms.into_values().collect::<Vec<_>>();
    items.sort_by(|a, b| {
        b.term
            .code
            .cmp(&a.term.code)
            .then(b.tf.cmp(&a.tf))
            .then(b.overlap.total_cmp(&a.overlap))
    });
    items.truncate(20);
    items
}

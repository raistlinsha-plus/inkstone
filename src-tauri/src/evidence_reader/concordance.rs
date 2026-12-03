//! A bounded concordance over the current, explicitly selected document.
//! Literal topic/condition matches produce related originals, never verified claims.
use super::{binding, semantic};
use crate::models::SearchResult;
use std::collections::BTreeSet;

fn normalized(s: &str) -> String {
    s.replace("第一次", "首次")
        .replace("第一个", "首个")
        .replace("星期", "周")
        .replace("礼拜", "周")
}

pub(super) fn grams(text: &str, min: usize, max: usize) -> BTreeSet<String> {
    let mut spans = BTreeSet::new();
    for token in text.split(|c: char| !c.is_alphanumeric()) {
        let chars = token.chars().collect::<Vec<_>>();
        for len in min..=max.min(chars.len()) {
            for slice in chars.windows(len) {
                let s: String = slice.iter().collect();
                if !slice
                    .iter()
                    .any(|c| "的在是为哪几由那这多少是否了它什么于和与".contains(*c))
                    && !matches!(
                        s.as_str(),
                        "请问" | "请把" | "告诉" | "分别" | "时候" | "能否"
                    )
                {
                    spans.insert(s);
                }
            }
        }
    }
    spans
}

fn eligible(line: &str) -> bool {
    !line.trim().is_empty()
        && !line.starts_with(['#', '|', '>', '<', '`', '~'])
        && !line.contains(['？', '?'])
        && !binding::speculative(line)
        && !["已退回", "已被退回", "未通过", "未获批准", "未作决定"]
            .iter()
            .any(|s| line.contains(s))
}

fn lines(hit: &SearchResult) -> Vec<(usize, &str)> {
    let mut out = Vec::new();
    let mut fence = None;
    let mut excluded = None;
    if binding::speculative(&hit.heading) || hit.title.as_deref().is_some_and(binding::speculative)
    {
        return out;
    }
    for (i, raw) in hit.text.lines().enumerate() {
        let line = raw.trim();
        if let Some(marker) = ["```", "~~~"].into_iter().find(|m| line.starts_with(m)) {
            if fence == Some(marker) {
                fence = None;
            } else if fence.is_none() {
                fence = Some(marker);
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        let level = line.bytes().take_while(|c| *c == b'#').count();
        if level > 0 {
            if excluded.is_some_and(|n| level <= n) {
                excluded = None
            }
            if excluded.is_none() && binding::speculative(line) {
                excluded = Some(level)
            }
            continue;
        }
        if excluded.is_none() && eligible(line) {
            out.push((i, raw))
        }
    }
    out
}

fn bounded_topic(text: &str, subject: &str) -> bool {
    text.match_indices(subject).any(|(at, s)| {
        let tail = &text[at + s.len()..];
        !tail.starts_with(|c: char| c.is_ascii_digit() || "一二三四五六七八九十".contains(c))
            && !["分馆", "分站", "副本", "抄件", "备件"]
                .iter()
                .any(|s| tail.starts_with(s))
    })
}

fn excerpt(hit: &SearchResult, i: usize, raw: &str, kind: &str) -> SearchResult {
    let mut next = hit.clone();
    next.start_line += i;
    next.end_line = next.start_line;
    next.text = raw.into();
    next.match_kind = kind.into();
    next.evidence = false;
    next
}

/// Identify a name only if the question asks for one, the source line matches the
/// identifying description, and a single terminal name recurs in other statements.
pub(crate) fn lookup_subject(question: &str, line: &str, document: &str) -> Option<String> {
    if question.chars().take(221).count() > 220
        || line.chars().take(241).count() > 240
        || document.chars().take(4001).count() > 4000
    {
        return None;
    }
    if ![
        "是哪",
        "叫什么",
        "名叫什么",
        "的名称",
        "的名字",
        "是什么名字",
    ]
    .iter()
    .any(|p| question.contains(p))
        || !eligible(line)
    {
        return None;
    }
    let bare = line.trim().trim_end_matches(['。', '.', '”', '》']);
    let chars = bare.chars().collect::<Vec<_>>();
    let name = (2..=12.min(chars.len()))
        .rev()
        .filter_map(|n| {
            let suffix: String = chars[chars.len() - n..].iter().collect();
            (suffix.chars().all(char::is_alphanumeric)
                && !question.contains(&suffix)
                && document.lines().any(|other| {
                    other.trim() != line.trim()
                        && eligible(other.trim())
                        && bounded_topic(other, &suffix)
                }))
            .then_some(suffix)
        })
        .next()?;
    let prefix = bare.strip_suffix(&name)?;
    let matches = grams(question, 2, 8)
        .into_iter()
        .filter(|s| prefix.contains(s))
        .collect::<Vec<_>>();
    (matches.iter().any(|s| s.chars().count() >= 3)
        || matches.iter().any(|a| {
            matches.iter().any(|b| {
                a != b
                    && !a.contains(b)
                    && !b.contains(a)
                    && prefix.replace(a, "").contains(b.as_str())
            })
        }))
    .then_some(name)
}

/// Recover the noun the user actually wrote in the parent question, using the
/// title/heading or repeated literal occurrence in the same current original.
pub(crate) fn previous_topic(previous: &str, title: &str, body: &str) -> Option<String> {
    if previous.chars().count() > 220
        || body.chars().count() > 4000
        || previous.contains(['与', '和', '、', '或', '；', ';'])
    {
        return None;
    }
    let stem = std::path::Path::new(title).file_stem()?.to_str()?;
    let mut prefix = previous.trim();
    for intro in [
        "请问",
        "请告诉我",
        "请查一下",
        "请查",
        "关于",
        "我想知道",
        "这次的",
        "本次的",
    ] {
        prefix = prefix.trim_start_matches(intro);
    }
    prefix = prefix.trim_start_matches(['「', '“', '《', ' ']);
    let end = prefix
        .find([
            '的', '在', '从', '是', '要', '几', '怎', '哪', '何', '，', '？', '?', '」', '”', '》',
        ])
        .unwrap_or(prefix.len());
    let head = &prefix[..end];
    let headings: Vec<_> = body.lines().filter(|s| s.starts_with('#')).collect();
    // Titles often contain "<object> + <record type>". Require a literal
    // object shared by title, parent question and the current original, even
    // when a request starts with "查一下…" or places the entity mid-sentence.
    let mut title_topics: Vec<_> = grams(stem, 2, 18)
        .into_iter()
        .filter(|s| {
            stem.starts_with(s)
                && previous.contains(s)
                && body.lines().any(|line| bounded_topic(line, s))
        })
        .collect();
    title_topics.sort_by_key(|s| s.chars().count());
    if let Some(topic) = title_topics.pop() {
        return Some(topic);
    }
    let candidates = grams(head, 2, 16).into_iter().filter(|candidate| {
        head.starts_with(candidate)
            && (stem.contains(candidate)
                || headings.iter().any(|h| bounded_topic(h, candidate))
                || body
                    .lines()
                    .filter(|s| bounded_topic(s, candidate))
                    .take(2)
                    .count()
                    == 2
                || (candidate.chars().count() >= 3
                    && candidate == head
                    && body.lines().any(|s| bounded_topic(s, candidate))))
    });
    if let Some(topic) = candidates.max_by_key(|s| s.chars().count()) {
        return Some(topic);
    }
    // A compact, single-section fact sheet can use its title as a document
    // referent when the parent asks about that document as a whole. A parent
    // mentioning an unknown object must not be mapped to an unrelated heading.
    let generic = [
        "本次",
        "这次",
        "这份",
        "本文",
        "当前",
        "请问在哪",
        "在哪里",
        "地点",
        "从哪里",
        "在哪",
    ];
    if (head.is_empty() || generic.iter().any(|p| prefix.starts_with(p)) || previous.contains(stem))
        && headings.len() <= 1
        && (2..=64).contains(&stem.chars().count())
    {
        return Some(stem.into());
    }
    None
}

fn heading_owns_line(hit: &SearchResult, i: usize, subject: &str) -> bool {
    let headings = || {
        hit.text
            .lines()
            .filter(|line| line.trim_start().starts_with('#'))
    };
    let heading = hit
        .text
        .lines()
        .take(i)
        .filter(|line| line.trim_start().starts_with('#'))
        .last();
    // An explicit file-wide title applies to a compact single-section file.
    let file_topic = hit
        .title
        .as_ref()
        .and_then(|title| std::path::Path::new(title).file_stem())
        .and_then(|stem| stem.to_str())
        == Some(subject)
        && headings().count() <= 1;
    if file_topic
        || heading.map_or_else(
            || {
                hit.title
                    .as_ref()
                    .is_some_and(|title| title.contains(subject))
            },
            |h| bounded_topic(h, subject),
        )
    {
        return true;
    }
    let row = hit.text.lines().nth(i).unwrap_or_default();
    let field = row.split_once(['：', ':']).is_some_and(|(label, _)| {
        let plain = label.trim_start_matches(['-', '*', ' ']);
        (1..=10).contains(&plain.chars().count()) && !plain.contains(['的', '。', '，'])
    });
    field
        && hit
            .text
            .lines()
            .take(i)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .take(4)
            .take_while(|s| !s.trim().is_empty() && !s.trim_start().starts_with('#'))
            .any(|s| bounded_topic(s, subject))
}

/// The clause introducing a question often binds all of its requested fields
/// to a particular shift, location, version or stage. Keep the literal condition
/// even if a similar document line scores higher on the requested predicate.
fn shared_context<'a>(question: &'a str, topic: &str) -> Option<&'a str> {
    let intro = question
        .split(['，', ',', '？', '?', '；', ';'])
        .next()?
        .trim();
    let (before, after) = intro.split_once(topic)?;
    if !before.is_empty()
        && before.chars().count() >= 2
        && before.ends_with(['季', '班', '期', '月', '年'])
    {
        return Some(before);
    }
    let mut clause = after.trim().trim_start_matches('的');
    // A resolved name can be prefixed to an anaphoric follow-up.
    let mut explicit_transition = false;
    for marker in ["改在", "换到", "转到", "交给", "寄给", "送到", "在", "到"] {
        if let Some((_, tail)) = clause.split_once(marker) {
            clause = tail;
            explicit_transition = true;
            break;
        }
    }
    let end = [
        "的话",
        "以后",
        "之后",
        "以前",
        "之前",
        "完成后",
        "的时候",
        "时",
        "里",
        "从",
        "要",
        "先",
        "用",
        "前",
        "后",
        "，",
    ]
    .iter()
    .filter_map(|marker| clause.find(marker))
    .min()
    .unwrap_or(clause.len());
    if let Some(tail) = after.trim_start().strip_prefix('那') {
        if !explicit_transition
            && !["期间", "以后", "之前"]
                .iter()
                .any(|marker| tail.contains(marker))
        {
            return None;
        }
    }
    let condition = clause[..end].trim_end_matches('的').trim();
    if !(2..=14).contains(&condition.chars().count())
        || condition.contains(['哪', '几', '谁', '怎', '什', '？', '?'])
    {
        return None;
    }
    Some(condition)
}

/// Requests of the form “请把 X 在 Y 的 A 和 B 告诉我” identify the
/// subject and the shared condition explicitly even without a question mark.
/// Match each field against its own original line within that exact scope.
fn coordinated_fields(
    question: &str,
    hit: &SearchResult,
    rows: &[(usize, &str)],
) -> Option<Vec<SearchResult>> {
    let request = question.trim_end_matches(['。', '？', '?', '.']);
    let request = ["请把", "请列出", "请告诉我", "请说明", "列出"]
        .into_iter()
        .find_map(|prefix| request.strip_prefix(prefix))?;
    let (subject, body) = request.split_once('在')?;
    let (condition, fields) = body.split_once('的')?;
    let fields = fields.strip_suffix("告诉我").unwrap_or(fields);
    let (first, second) = fields.split_once(['和', '与', '及'])?;
    if ![subject, condition, first, second]
        .iter()
        .all(|s| (2..=18).contains(&s.chars().count()) && s.chars().all(char::is_alphanumeric))
        || second.contains(['和', '与', '及'])
    {
        return None;
    }
    let weather = |text: &str| {
        normalized(text)
            .replace("遇雨", "雨天")
            .replace("下雨天", "雨天")
    };
    let condition = weather(condition);
    let field_terms: BTreeSet<_> = [first, second]
        .into_iter()
        .flat_map(|field| grams(field, 2, 6))
        .collect();
    let scope_phrases: Vec<_> = ["", "在", "于", "的"]
        .iter()
        .map(|join| format!("{subject}{join}{condition}"))
        .chain(
            ["", "的", "时的"]
                .iter()
                .map(|join| format!("{condition}{join}{subject}")),
        )
        .collect();
    let mut chosen = Vec::new();
    for &(line, original) in rows {
        let text = weather(original);
        let sentence = text.trim_end_matches(['。', '！', '!', '.']);
        if sentence.contains(['。', '！', '!', '.', '；', ';']) || !bounded_topic(sentence, subject)
        {
            continue;
        }
        // A different clause may name an unrelated condition on the same line.
        // Require a literal connection between the condition and its subject.
        if scope_phrases.iter().any(|scope| sentence.contains(scope))
            && field_terms.iter().any(|word| sentence.contains(word))
        {
            chosen.push(excerpt(hit, line, original, "related-original"));
        }
    }
    (chosen.len() <= 4).then_some(chosen)
}

/// A title in book brackets or the object of an explicit switch is unambiguous.
/// For location requests, recover only original lines with a matching placement
/// verb immediately after the named object or the item being placed.
fn named_location(
    question: &str,
    hit: &SearchResult,
    rows: &[(usize, &str)],
) -> Option<Vec<SearchResult>> {
    let q = question.trim().trim_end_matches(['？', '?', '。']);
    let (subject, detail, title) = if let Some(rest) = q.strip_prefix('《') {
        let (title, detail) = rest.split_once('》')?;
        if detail.contains(['《', '》']) {
            return None;
        }
        (&q[..title.len() + "《》".len()], detail, true)
    } else {
        let rest = ["换到", "改问", "我改问", "换成", "改看"]
            .iter()
            .find_map(|p| q.strip_prefix(p))?;
        let (topic, detail) = rest.split_once(['？', '?', '，', ','])?;
        let topic = topic.trim_end_matches('呢');
        if !topic.chars().all(char::is_alphanumeric) {
            return None;
        }
        (topic, detail, false)
    };
    if !(2..=24).contains(&subject.chars().count())
        || !["在哪", "放哪", "摆哪", "存哪", "挂哪", "位于何处"]
            .iter()
            .any(|p| detail.contains(p))
        || detail.contains(['，', ',', '；', ';', '？', '?', '和', '与', '、'])
    {
        return None;
    }
    let item_end = detail.find(['该', '应', '要', '放', '摆', '挂', '存', '在'])?;
    let item = detail[..item_end].trim_start_matches('的');
    if !title
        && (!(1..=12).contains(&item.chars().count()) || !item.chars().all(char::is_alphanumeric))
    {
        return None;
    }
    let locates = |tail: &str| {
        [
            "保存在",
            "存放在",
            "寄存在",
            "收纳在",
            "放在",
            "摆在",
            "挂在",
            "置于",
            "位于",
            "靠",
            "固定在",
        ]
        .iter()
        .any(|p| tail.starts_with(p))
    };
    let conditions = semantic::Request::new(q, q);
    let mut found = Vec::new();
    for &(i, row) in rows {
        let Some((_, after)) = row.split_once(subject) else {
            continue;
        };
        if !bounded_topic(row, subject)
            || !conditions.compatible_original_conditions(row, &hit.heading)
        {
            continue;
        }
        if after
            .trim_end_matches(['。', '.'])
            .contains(['。', '.', '；', ';'])
            || after.contains(['《', '》'])
        {
            continue;
        }
        let relation = if title {
            locates(after) || after.strip_prefix(item).is_some_and(locates)
        } else {
            after
                .match_indices(item)
                .any(|(at, noun)| locates(&after[at + noun.len()..]))
        };
        if relation {
            found.push(excerpt(hit, i, row, "related-original"));
        }
    }
    (!found.is_empty() && found.len() <= 3).then_some(found)
}

fn literal_request(question: &str) -> bool {
    question.chars().count() <= 220
        && ![
            "只看",
            "只根据",
            "排除",
            "除了",
            "不要使用",
            "如果",
            "假如",
            "对比",
            "相比",
            "还是",
            "或者",
        ]
        .iter()
        .any(|s| question.contains(s))
}

/// A short selected original can still contain useful reading material when
/// none of its lines proves the requested value. Select verbatim rows using
/// independent words from the question and a term distinguishing that row
/// from its neighbours. The caller labels these as related, not as claims.
pub(crate) fn short_related(question: &str, hit: &SearchResult) -> Vec<SearchResult> {
    // workspace_candidates sets id=0 for its hash-checked whole-file read.
    if hit.id != 0
        || hit.start_line != 1
        || hit.match_kind != "scoped-original"
        || hit.text.chars().count() > 2800
        || !literal_request(question)
    {
        return vec![];
    }
    let rows = lines(hit);
    let mut words = crate::db::query_terms(question);
    let mut quoted = Vec::new();
    for (left, right) in [('《', '》'), ('“', '”'), ('「', '」')] {
        if let Some((_, tail)) = question.split_once(left) {
            let Some((name, remainder)) = tail.split_once(right) else {
                return vec![];
            };
            if remainder.contains(left) {
                return vec![];
            }
            if (2..=30).contains(&name.chars().count()) {
                quoted.push(name);
            }
        }
    }
    words.extend(quoted.iter().map(|name| name.to_string()));
    words.retain(|s| s.chars().count() >= 2 && s.chars().all(char::is_alphanumeric));
    words.sort_by_key(|s| std::cmp::Reverse(s.chars().count()));
    words.dedup();
    let unique: BTreeSet<_> = words
        .iter()
        .filter(|word| {
            rows.iter()
                .filter(|(_, text)| text.contains(word.as_str()))
                .take(2)
                .count()
                == 1
        })
        .collect();
    let conditions = semantic::Request::new(question, question);
    let mut ranked = Vec::new();
    for &(i, raw) in &rows {
        if quoted.iter().any(|name| !bounded_topic(raw, name))
            || !conditions.compatible_original_conditions(raw, &hit.heading)
        {
            continue;
        }
        let mut rest = raw.to_lowercase();
        let mut matches = 0;
        let mut distinguishing = false;
        for word in &words {
            if bounded_topic(&rest, word) {
                rest = rest.replace(word, " ");
                matches += 1;
                distinguishing |= unique.contains(word);
            }
        }
        if matches >= 2 {
            ranked.push((i, raw, distinguishing));
        }
    }
    let mut selected = Vec::new();
    for &(i, raw, distinct) in &ranked {
        // Attach an adjacent, otherwise non-distinctive row only if both
        // originals start with the same explicit name in this question.
        if distinct
            || ranked.iter().any(|&(n, anchor, seed)| {
                seed && i.abs_diff(n) == 1
                    && words.iter().any(|w| {
                        w.chars().count() >= 3 && raw.starts_with(w) && anchor.starts_with(w)
                    })
            })
        {
            selected.push(excerpt(hit, i, raw, "related-original"));
        }
    }
    if selected.len() > 4 {
        vec![]
    } else {
        selected
    }
}

pub(crate) fn originals(
    question: &str,
    hit: &SearchResult,
    known: Option<&str>,
) -> Option<Vec<SearchResult>> {
    if !literal_request(question) || hit.text.chars().count() > 4000 {
        return None;
    }
    let rows = lines(hit);
    if known.is_none() {
        if let Some(excerpts) = named_location(question, hit, &rows) {
            return Some(excerpts);
        }
    }
    if let Some(excerpts) = coordinated_fields(question, hit, &rows) {
        return Some(excerpts);
    }
    let named: Vec<_> = rows
        .iter()
        .filter_map(|&(i, line)| lookup_subject(question, line, &hit.text).map(|s| (s, i, line)))
        .collect();
    if !named.is_empty() {
        if named.iter().all(|(s, _, _)| s == &named[0].0) {
            return Some(vec![excerpt(hit, named[0].1, named[0].2, "subject-anchor")]);
        }
        return None;
    }
    if known.is_none()
        && !question
            .trim_end_matches(['？', '?'])
            .contains(['，', ',', '？', '?', '、'])
    {
        return None;
    }
    let q = normalized(question);
    let texts: Vec<_> = rows.iter().map(|(_, s)| normalized(s)).collect();
    let inferred;
    let subject = if let Some(value) = known {
        value
    } else {
        let candidates: Vec<_> = grams(&q, 3, 10)
            .into_iter()
            .filter_map(|s| {
                // Count literal mentions when identifying the longest name. An
                // excluded derivative ("…抄件") still spells the complete name.
                // Counting only eligible rows here rewards a shortened prefix
                // that evades the derivative check. Admission below still
                // requires the full bound name in an eligible original.
                let freq = texts.iter().filter(|text| text.contains(&s)).count();
                (freq >= 2).then(|| (freq, s.chars().count(), s))
            })
            .collect();
        let (_, _, frequent) = candidates.iter().max()?;
        // A frequent suffix can belong to several similar devices. Restore its
        // left boundary when the question and originals repeat a longer name.
        let before = q.split_once(frequent)?.0;
        inferred = candidates
            .iter()
            .filter(|(_, _, s)| {
                s == frequent
                    || (!before.ends_with(['季', '班', '期', '月', '年']) && s.ends_with(frequent))
            })
            .max_by_key(|(_, length, _)| length)
            .map(|(_, _, s)| s.clone())?;
        let s = &inferred;
        // A repeated condition can outnumber the explicitly named owner.
        // Keep the original owner and its condition together in that case.
        if let Some(frame) = super::scoped_clause::Frame::parse(question) {
            if frame.inferred_condition(s)
                && question
                    .trim()
                    .split_once(['在', '的'])
                    .is_some_and(|(owner, _)| hit.text.contains(owner))
            {
                return Some(frame.related(hit));
            }
        }
        // A location shortened to a common suffix is ambiguous. Leave the
        // existing authorized document reader in charge of implicit references.
        if hit.title.as_ref().is_some_and(|title| {
            grams(&q, s.chars().count() + 1, 12)
                .iter()
                .any(|full| full.contains(s) && title.contains(full))
        }) {
            return None;
        }
        s
    };
    // Only an omitted subject can inherit section or field ownership. When the
    // user explicitly named an entity the row itself must still name it.
    let inherited = known.is_some()
        && q.strip_prefix(subject).is_some_and(|tail| {
            crate::assistant::grounding::attribute_continuation(tail.trim_start())
        });
    let terms = grams(&q.replace(subject, " "), 2, 10);
    let context_key = shared_context(&q, subject).map(|prefix| {
        // An ordinal starts a condition even after a verb such as “预约首次办理”.
        prefix.find("首次").map_or(prefix, |at| &prefix[at..])
    });
    // “给新装的设备校准时” carries two independent restrictions. Both
    // apply to all requested fields, including who signed or reviewed them.
    let modifier = q.split_once(subject).and_then(|(prefix, _)| {
        let prefix = prefix.strip_suffix('的')?;
        let value = prefix
            .strip_prefix(['给', '对', '把', '将'])
            .unwrap_or(prefix);
        ((2..=10).contains(&value.chars().count()) && value.chars().all(char::is_alphanumeric))
            .then_some(value)
    });
    let conditions = semantic::Request::new(&q, &q);
    let mut picks = Vec::new();
    for ((i, raw), text) in rows.iter().zip(&texts) {
        if modifier.is_some_and(|value| !text.contains(value))
            || context_key.is_some_and(|key| !text.contains(key))
            || !(bounded_topic(text, subject) || (inherited && heading_owns_line(hit, *i, subject)))
            || !conditions.compatible_original_conditions(text, &hit.heading)
        {
            continue;
        }
        let rest = text.replace(subject, " ");
        let score = terms
            .iter()
            .filter(|s| rest.contains(s.as_str()))
            .map(|s| s.chars().count() - 1)
            .sum::<usize>();
        if score > 0 {
            picks.push((score, *i, *raw))
        }
    }
    picks.sort_by_key(|(score, i, _)| (std::cmp::Reverse(*score), *i));
    Some(
        picks
            .into_iter()
            .take(4)
            .map(|(_, i, s)| excerpt(hit, i, s, "related-original"))
            .collect(),
    )
}

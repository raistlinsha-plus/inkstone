//! Versioned local splitting rules. The persisted strategy is also the portable
//! recipe, so reopening a library never silently recuts a legacy layout.
use super::*;
#[derive(Clone, Copy, PartialEq)]
enum Rule<'a> {
    Smart,
    Headings(&'a str),
    Marker {
        mode: &'a str,
        place: &'a str,
        token: &'a str,
    },
    Window(usize),
}
fn parse<'a>(id: &'a str, limit: usize) -> Option<Rule<'a>> {
    if !(128..=12000).contains(&limit) {
        return None;
    }
    let mut fields = id.splitn(4, ':');
    match fields.next()? {
        "smart2" if id == "smart2" => Some(Rule::Smart),
        "heading2" => {
            let levels = fields.next()?;
            if levels.is_empty()
                || levels.len() > 6
                || fields.next().is_some()
                || !levels.bytes().all(|c| (b'1'..=b'6').contains(&c))
            {
                return None;
            }
            Some(Rule::Headings(levels))
        }
        "marker2" => {
            let mode = fields.next()?;
            let place = fields.next()?;
            let token = fields.next()?;
            if !matches!(mode, "line" | "prefix" | "literal")
                || !matches!(place, "next" | "prev" | "skip")
                || token.trim().is_empty()
                || token.chars().count() > 80
                || token.chars().any(char::is_control)
            {
                return None;
            }
            Some(Rule::Marker { mode, place, token })
        }
        "window2" => {
            let n = fields.next()?.parse::<usize>().ok()?;
            if n > limit / 2 || fields.next().is_some() {
                return None;
            }
            Some(Rule::Window(n))
        }
        _ => None,
    }
}
pub(super) fn valid(id: &str, max: usize) -> bool {
    parse(id, max).is_some()
}
pub(super) fn upgrade(id: &str) -> &str {
    match id {
        "auto" => "smart2",
        "section" => "heading2:123456",
        _ => id,
    }
}
#[derive(Default)]
pub(super) struct Summary {
    pub marks: usize,
    pub headings: usize,
    pub overlap: usize,
    pub omitted: usize,
}
struct Build {
    parts: Vec<ChunkInput>,
    limit: usize,
    start: usize,
    heading: String,
    buf: String,
    len: usize,
    summary: Summary,
}
impl Build {
    fn flush(&mut self) {
        let text = std::mem::take(&mut self.buf);
        self.len = 0;
        if text.trim().is_empty() || self.parts.len() > 6000 {
            return;
        }
        self.parts.push(ChunkInput {
            heading: self.heading.clone(),
            start_line: self.start,
            end_line: self.start + text.lines().count().saturating_sub(1),
            text,
        });
    }
    fn push(&mut self, part: &str, line: usize) {
        if part.is_empty() {
            return;
        }
        let len = part.chars().count();
        if self.len > 0 && self.len + len > self.limit {
            self.flush()
        }
        let mut remain = part;
        let mut left = len;
        while left > self.limit && self.parts.len() <= 6000 {
            self.start = line;
            let end = remain.char_indices().nth(self.limit).unwrap().0;
            self.buf.push_str(&remain[..end]);
            self.flush();
            remain = &remain[end..];
            left -= self.limit;
        }
        if self.len == 0 {
            self.start = line
        }
        self.buf.push_str(remain);
        self.len += left;
    }
    fn windows(&mut self, mut src: &str, overlap: usize) {
        let mut line = 1;
        while !src.is_empty() && self.parts.len() <= 6000 {
            let end = src
                .char_indices()
                .nth(self.limit)
                .map(|v| v.0)
                .unwrap_or(src.len());
            let part = &src[..end];
            self.start = line;
            self.buf.push_str(part);
            self.flush();
            if end == src.len() {
                break;
            }
            let step = if overlap > 0 {
                part.char_indices().nth(self.limit - overlap).unwrap().0
            } else {
                end
            };
            self.summary.overlap += overlap;
            line += part[..step].matches('\n').count();
            src = &src[step..];
        }
    }
}
pub(super) fn generate(content: &str, id: &str, limit: usize) -> Option<(Layout, Summary)> {
    let rule = parse(id, limit)?;
    let visible = files::reading_text(content);
    let visible = crate::calendar::tasks::retrieval_text(&visible);
    let mut b = Build {
        parts: vec![],
        limit,
        start: 1,
        heading: String::new(),
        buf: String::new(),
        len: 0,
        summary: Summary::default(),
    };
    let mut parents: Vec<(usize, String)> = Vec::new();
    let mut fence = None;
    let mut has_body = false;
    if let Rule::Window(overlap) = rule {
        b.windows(&visible, overlap);
    } else {
        for (i, line) in visible.split_inclusive('\n').enumerate() {
            if b.parts.len() > 6000 {
                break;
            }
            let n = i + 1;
            let row = line.trim_end_matches(['\n', '\r']);
            let s = row.trim_start();
            if let Some(c @ ('`' | '~')) = s.chars().next() {
                let depth = s.chars().take_while(|ch| *ch == c).count();
                if depth >= 3 {
                    if let Some((open, size)) = fence {
                        if open == c && size <= depth && s[depth..].trim().is_empty() {
                            fence = None
                        }
                    } else {
                        if matches!(rule, Rule::Smart) {
                            b.flush()
                        }
                        fence = Some((c, depth));
                    }
                    b.push(line, n);
                    has_body = true;
                    continue;
                }
            }
            if fence.is_some() {
                b.push(line, n);
                continue;
            }
            let depth = s.bytes().take_while(|&ch| ch == b'#').count();
            if (1..=6).contains(&depth) && s[depth..].starts_with([' ', '\t']) {
                b.summary.headings += 1;
                let cuts = match rule {
                    Rule::Headings(levels) => levels.as_bytes().contains(&(b'0' + depth as u8)),
                    _ => true,
                };
                if cuts {
                    b.flush();
                    parents.retain(|(level, _)| *level < depth);
                    parents.push((depth, s[depth..].trim().chars().take(64).collect()));
                    let heading = parents
                        .iter()
                        .map(|(_, v)| v.as_str())
                        .collect::<Vec<_>>()
                        .join(" › ");
                    b.heading = format!("{} · {}", b.summary.headings, heading);
                    b.push(line, n);
                    has_body = false;
                    continue;
                }
            }
            if let Rule::Marker { mode, place, token } = rule {
                // Byte offsets always come from str matches on UTF-8 boundaries.
                let mut at = 0;
                for (offset, _) in row.match_indices(token) {
                    if mode == "line" && row.trim() != token
                        || mode == "prefix" && offset != row.len() - s.len()
                    {
                        continue;
                    }
                    b.summary.marks += 1;
                    let prefix = &row[at..offset];
                    b.push(prefix, n);
                    has_body |= !prefix.trim().is_empty();
                    if place == "prev" {
                        b.push(token, n)
                    }
                    if has_body {
                        b.flush();
                        has_body = false
                    }
                    if place == "next" {
                        b.push(token, n)
                    }
                    if place == "skip" {
                        b.summary.omitted += token.chars().count()
                    }
                    at = offset + token.len();
                    if mode != "literal" {
                        break;
                    }
                }
                if at > 0 {
                    if !line[at..].trim().is_empty() || b.len > 0 {
                        b.push(&line[at..], n)
                    }
                    has_body |= !line[at..].trim().is_empty();
                    continue;
                }
            }
            if rule == Rule::Smart
                && (s.starts_with("问：") || s.starts_with("Q:") || s.starts_with("Q："))
                && has_body
            {
                b.flush();
            }
            b.push(line, n);
            has_body |= !s.is_empty();
        }
        b.flush();
    }
    Some((Layout::from_chunks(id, limit, b.parts), b.summary))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct SearchHit {
    index: usize,
    start_line: usize,
    end_line: usize,
    quote: String,
}
pub(super) fn search(layout: &Layout, query: &str) -> Vec<SearchHit> {
    let query = query
        .trim()
        .trim_end_matches(['？', '?'])
        .trim()
        .to_lowercase();
    if query.is_empty() {
        return vec![];
    }
    let terms = query
        .chars()
        .collect::<Vec<_>>()
        .windows(2)
        .filter(|w| !w.iter().any(|c| c.is_whitespace()))
        .map(|s| s.iter().collect::<String>())
        .take(20)
        .collect::<Vec<_>>();
    let mut hits = vec![];
    for (i, p) in layout.parts.iter().enumerate().filter(|(_, p)| !p.excluded) {
        let mut best = (0, "", 0);
        for line in p.chunk.text.lines() {
            let lower = line.to_lowercase();
            let score = if lower.contains(&query) {
                100
            } else {
                terms.iter().filter(|s| lower.contains(s.as_str())).count()
            };
            if score > best.0 {
                let at = lower
                    .find(&query)
                    .or_else(|| terms.iter().filter_map(|s| lower.find(s.as_str())).min())
                    .unwrap_or(0);
                best = (score, line, lower[..at].chars().count().saturating_sub(40))
            }
        }
        if best.0 > 0 {
            hits.push((
                best.0,
                SearchHit {
                    index: i,
                    start_line: p.chunk.start_line,
                    end_line: p.chunk.end_line,
                    quote: best.1.chars().skip(best.2).take(180).collect(),
                },
            ))
        }
    }
    hits.sort_by(|a, b| b.0.cmp(&a.0));
    hits.into_iter().take(5).map(|(_, hit)| hit).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicate_headers_fences_and_multiple_records() {
        let s="# 场地\n【通知】甲\n【通知】乙\n```text\n【通知】示例\n```\n# 场地\n【通知】丙\n【通知】周日九点开门\n";
        let (h, _) = generate(s, "heading2:123456", 128).unwrap();
        let (m, info) = generate(s, "marker2:prefix:next:【通知】", 128).unwrap();
        assert_eq!(h.parts.len(), 2);
        assert_ne!(h.parts[0].chunk.heading, h.parts[1].chunk.heading);
        assert_eq!(m.parts.len(), 4);
        assert_eq!(info.marks, 4);
        assert_eq!(search(&m, "周日几点开门？")[0].index, 3);
        assert!(m.parts[1].chunk.text.contains("示例"));
    }
    #[test]
    fn long_line_excerpt_contains_match_and_skips_exclusions() {
        let mut item = generate(&format!("{}书架第 15 格", "甲".repeat(600)), "smart2", 1024)
            .unwrap()
            .0;
        assert!(search(&item, "书架")[0].quote.contains("第 15 格"));
        item.parts[0].excluded = true;
        assert!(search(&item, "书架").is_empty());
    }
    #[test]
    fn line_prefix_literal_and_unicode_windows() {
        let s = "甲::乙\n::丙\n::\n丁";
        for (mode, count) in [("line", 1), ("prefix", 2), ("literal", 3)] {
            let (p, d) = generate(s, &format!("marker2:{mode}:skip:::"), 128).unwrap();
            assert_eq!(d.marks, count);
            assert_eq!(p.parts.len(), count + 1);
        }
        let (l, d) = generate(&"🍀".repeat(240), "window2:16", 128).unwrap();
        assert_eq!(l.parts.len(), 2);
        assert_eq!(d.overlap, 16);
        assert_eq!(l.parts[1].chunk.text.chars().count(), 128);
        assert!(!valid("window2:65", 128));
        assert!(!valid("marker2:line:next:", 128));
    }
    #[test]
    fn automatic_is_different_from_paragraphs() {
        let text = "# 手册\n\n正文一\n\n正文二\n";
        let (smart, _) = generate(text, "smart2", 800).unwrap();
        let p = super::super::generate(text, "example.md", "paragraph", 800);
        assert_eq!(smart.parts.len(), 1);
        assert!(p.parts.len() > smart.parts.len());
    }
}

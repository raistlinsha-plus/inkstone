//! Edits use whole paragraphs. Offsets refer to the on-disk Markdown,
//! never to rendered text. Inline markup and non-paragraph blocks stay protected.
use super::Paragraph;
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use std::collections::{BTreeMap, HashMap};

const EXCERPT: usize = 3000;
const PARAGRAPH: usize = 2000;

fn scan(text: &str) -> (Vec<Paragraph>, BTreeMap<usize, String>) {
    let mut out = Vec::new();
    let mut headings = BTreeMap::new();
    let starts: Vec<_> = std::iter::once(0)
        .chain(text.match_indices('\n').map(|(i, _)| i + 1))
        .collect();
    let line = |offset: usize| starts.partition_point(|s| *s <= offset);
    let mut depth = 0;
    let mut candidate = None;
    let mut previous = HashMap::new();
    for (event, r) in Parser::new_ext(text, Options::all()).into_offset_iter() {
        match event {
            Event::Start(tag) => {
                if depth == 0 {
                    match tag {
                        Tag::Heading { .. } => {
                            let name = text[r.clone()]
                                .lines()
                                .next()
                                .unwrap_or("")
                                .trim()
                                .trim_matches('#')
                                .trim();
                            headings
                                .insert(line(r.start), name.chars().take(120).collect::<String>());
                        }
                        Tag::Paragraph => candidate = Some(r),
                        _ => (),
                    }
                } else {
                    candidate = None;
                }
                depth += 1;
            }
            Event::End(tag) => {
                depth -= 1;
                if depth != 0 || tag != TagEnd::Paragraph {
                    continue;
                }
                let Some(range) = candidate.take() else {
                    continue;
                };
                let start_line = line(range.start);
                let start = starts[start_line - 1];
                let body = text[start..range.end].trim_end_matches(['\n', '\r']);
                if body.trim().is_empty()
                    || body.chars().count() > PARAGRAPH
                    || body.contains(['|', '\0'])
                    || body.contains("[[")
                    || body.contains("<!--")
                    || body.lines().any(|s| s.starts_with([' ', '\t']))
                {
                    continue;
                }
                let end_line = start_line + body.matches('\n').count();
                let heading = headings
                    .range(..=start_line)
                    .next_back()
                    .map(|(_, s)| s.clone())
                    .unwrap_or_default();
                let matching = previous.insert((heading.clone(), body), out.len());
                if let Some(pos) = matching {
                    let duplicate: &mut Paragraph = &mut out[pos];
                    duplicate.ambiguous = true;
                }
                out.push(Paragraph {
                    id: format!("p{start_line}"),
                    heading,
                    text: body.into(),
                    start_line,
                    end_line,
                    ambiguous: matching.is_some(),
                    partial_line: false,
                    start_char: None,
                });
            }
            Event::Text(_) | Event::SoftBreak => (),
            _ => candidate = None,
        }
    }
    (out, headings)
}

pub(super) fn paragraphs(text: &str) -> Vec<Paragraph> {
    scan(text).0
}

pub(super) fn ranges(text: &str) -> (Vec<Paragraph>, Vec<Paragraph>) {
    let (paragraphs, headings) = scan(text);
    let mut excerpts = Vec::new();
    let long = text.chars().take(EXCERPT + 1).count() > EXCERPT;
    let mut section = String::new();
    let mut block = String::new();
    let mut size = 0;
    let mut start = 1;
    let flush = |excerpts: &mut Vec<Paragraph>, block: &mut String, heading: &str, start: usize| {
        let text = std::mem::take(block);
        let text = text.trim_end_matches('\n');
        if !text.trim().is_empty() {
            excerpts.push(Paragraph {
                id: format!("s{}", excerpts.len() + 1),
                heading: heading.into(),
                text: text.into(),
                start_line: start,
                end_line: start + text.matches('\n').count(),
                ..Default::default()
            });
        }
    };
    for (offset, line) in text.lines().enumerate() {
        let n = offset + 1;
        let len = line.chars().count();
        if size + len > EXCERPT || (long && headings.contains_key(&n)) {
            flush(&mut excerpts, &mut block, &section, start);
            size = 0;
            start = n;
        }
        if let Some(heading) = headings.get(&n) {
            if section.is_empty() || long {
                section = heading.clone();
            }
        }
        if len > EXCERPT {
            // Preserve complete sentences even in a chapter written on one
            // long line. A single over-budget sentence cannot be sent safely.
            let mut chunk = String::new();
            let mut count = 0;
            let mut column = 1;
            let mut emit = |chunk: &mut String, first: usize| {
                let text = std::mem::take(chunk);
                if text.trim().is_empty() {
                    return;
                }
                excerpts.push(Paragraph {
                    id: format!("s{}", excerpts.len() + 1),
                    heading: section.clone(),
                    text,
                    start_line: n,
                    end_line: n,
                    partial_line: true,
                    start_char: Some(first),
                    ..Default::default()
                });
            };
            // A period followed by whitespace can end an English sentence.
            // Never split a decimal or a dot-separated date.
            let mut offset = 0;
            for sentence in line.split_inclusive(|c: char| {
                offset += c.len_utf8();
                matches!(c, '。' | '！' | '？' | '!' | '?')
                    || (c == '.' && line[offset..].starts_with(char::is_whitespace))
            }) {
                let chars = sentence.chars().count();
                if count + chars > EXCERPT {
                    emit(&mut chunk, column);
                    column += count;
                    count = 0;
                }
                if chars <= EXCERPT {
                    chunk.push_str(sentence);
                    count += chars;
                } else {
                    column += chars;
                }
            }
            emit(&mut chunk, column);
            start = n + 1;
            continue;
        }
        block.push_str(line);
        block.push('\n');
        size += len + 1;
    }
    flush(&mut excerpts, &mut block, &section, start);
    // Keep the original s1 whole-note option for short notes and their
    // receipts. Also let users narrow a multi-heading note before sharing it.
    if !long && headings.len() > 1 {
        let lines: Vec<_> = text.lines().collect();
        let mut bounds: Vec<_> = headings.keys().copied().collect();
        bounds.push(lines.len() + 1);
        for pair in bounds.windows(2) {
            let (from, to) = (pair[0], pair[1]);
            let text = lines[from - 1..to - 1]
                .join("\n")
                .trim_end_matches('\n')
                .to_string();
            excerpts.push(Paragraph {
                id: format!("h{from}"),
                heading: headings[&from].clone(),
                start_line: from,
                end_line: from + text.matches('\n').count(),
                text,
                ..Default::default()
            });
        }
    }
    (paragraphs, excerpts)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn plain_segments_keep_line_endings_and_mark_duplicates() {
        let markdown="# 章节\r\n\r\n第一行\r\n第二行\r\n\r\n重复\r\n\r\n重复\r\n\r\n**加粗**\r\n\r\n[链接](foo)\r\n\r\n- [ ] 任务\r\n\r\n![图](bar)\r\n\r\n|表|\r\n|-|\r\n|数据|\r\n\r\n~~~\r\n代码\r\n~~~\r\n\r\n> 引用\r\n";
        let p = paragraphs(markdown);
        assert_eq!(p.len(), 3, "{p:?}");
        assert_eq!(p[0].text, "第一行\r\n第二行");
        assert_eq!((p[0].start_line, p[0].end_line), (3, 4));
        assert_eq!(p[0].heading, "章节");
        assert!(!p[0].ambiguous && p[1].ambiguous && p[2].ambiguous);
    }
    #[test]
    fn overlong_lines_only_send_complete_sentences() {
        let late = "验收尚未通过，不能宣布上线。";
        let (_, parts) = ranges(&format!("{}{}", "早期背景。".repeat(680), late));
        assert_eq!(parts.len(), 2);
        assert!(parts.iter().all(|p| p.partial_line
            && p.start_line == 1
            && p.end_line == 1
            && p.text.ends_with('。')));
        assert!(parts.last().unwrap().text.ends_with(late));
        let (_, oversized) = ranges(&"过长".repeat(1510));
        assert!(oversized.is_empty());
    }
    #[test]
    fn excerpt_ids_reach_late_sections_without_cutting_a_line() {
        let late = "验收尚未通过，不能宣布上线。";
        let markdown = format!("# 旧摘要\n{}\n\n## 最新\n{}\n", "前文\n".repeat(1100), late);
        let (_, parts) = ranges(&markdown);
        assert!(parts.len() >= 3);
        assert!(!parts[0].text.contains(late));
        let last = parts.last().unwrap();
        assert_eq!(last.heading, "最新");
        assert!(last.text.ends_with(late));
        assert_eq!(last.end_line, markdown.lines().count());
        assert!(parts.iter().all(|p| p.text.chars().count() <= EXCERPT));
    }
}

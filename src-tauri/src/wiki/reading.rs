//! Explicitly reviewed selections for manual topics. Coordinates are 1-based,
//! inclusive Unicode scalar positions. No excerpts are copied into the ledger.
use super::{error, read_source_document, store, Original};
use crate::{assistant_sources::TopicScope, files, library, models::Workspace};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, path::Path};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Span {
    start_line: usize,
    end_line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) start_char: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    end_char: Option<usize>,
}

impl Span {
    fn lines(start_line: usize, end_line: usize) -> Self {
        Self {
            start_line,
            end_line,
            start_char: None,
            end_char: None,
        }
    }

    fn part(line: usize, first: usize, last: usize) -> Self {
        Self {
            start_line: line,
            end_line: line,
            start_char: Some(first),
            end_char: Some(last),
        }
    }

    fn from_original(r: &Original) -> Self {
        match r.start_char {
            Some(start) => Self::part(r.start_line, start, start + r.quote.chars().count() - 1),
            None => Self::lines(r.start_line, r.end_line),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Choice {
    pub(super) document_id: String,
    revision: String,
    #[serde(flatten)]
    pub(super) range: Span,
}

#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
pub(crate) struct Hint {
    document_id: String,
    hash: String,
    start_line: usize,
    end_line: usize,
}

pub(super) fn answer_ranges(
    data: &Path, ws: &Workspace, space:&str, ids:&[String], hints:Vec<Hint>,
) -> Result<Vec<Choice>,String> {
    if ids.len() > super::MAX_AUTHORIZED_DOCUMENTS || hints.len() > ids.len() {
        return Err("请核对引用的资料范围".into());
    }
    let catalog=library::conn(data)?;
    let mut selected=Vec::new();
    for hint in hints {
        if !ids.contains(&hint.document_id) {
            return Err("请核对引用的资料范围".into());
        }
        let (doc,text)=read_source_document(&catalog, ws, space,&hint.document_id)?;
        if files::hash(&text)!=hint.hash {
            return Err("引用的原文已变化，请重新选择节选 / Source changed. Reset and review excerpts.".into());
        }
        selected.push(Choice{
            document_id:hint.document_id,
            revision:version(&doc,&hint.hash),
            range:Span::lines(hint.start_line,hint.end_line)
        });
    }
    Ok(selected)
}

#[derive(Serialize)]
struct Section {
    heading: String,
    range: Span,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    document_id: String,
    title: String,
    revision: String,
    line_count: usize,
    selected: Span,
    next: Option<Span>,
    outside: Vec<Span>,
    trimmed: bool,
    text: String,
    sections: Vec<Section>,
    #[serde(flatten)]
    history: History,
}

#[derive(Serialize)]
pub(crate) struct Preview {
    remaining: i64,
    documents: Vec<Source>,
}

#[cfg(test)]
impl Preview {
    pub(super) fn last_sections(&self) -> Vec<Choice> {
        self.documents
            .iter()
            .map(|doc| Choice {
                document_id: doc.document_id.clone(),
                revision: doc.revision.clone(),
                range: doc.sections.last().unwrap().range,
            })
            .collect()
    }
}

#[derive(Default, Serialize)]
struct History {
    sent: Vec<Span>,
    cited: Vec<Span>,
    unknown: Vec<Span>,
    unread: Vec<Span>,
    stale: bool,
}

fn version(doc: &library::Document, hash: &str) -> String {
    files::hash(serde_json::to_string(&(&doc.id, &doc.title, &doc.path, hash)).unwrap())
}

fn heading(line: &str) -> Option<String> {
    let line = line.trim();
    let title = line.trim_start_matches('#');
    ((1..=6).contains(&(line.len() - title.len())) && title.starts_with(char::is_whitespace))
        .then(|| title.trim().chars().take(80).collect())
}

// Prefer a whole sentence over a hard break within a date or qualification.
// The panel always previews the exact slice, including a split within one line.
fn sections(lines: &[&str], budget: usize) -> Vec<Section> {
    let limit = budget.saturating_sub(16).clamp(1, 1200);
    let mut out = Vec::<Section>::new();
    let mut name = String::new();
    let mut size = 0;
    for (idx, line) in lines.iter().enumerate() {
        let n = idx + 1;
        let count = line.chars().count();
        if let Some(label) = heading(line) {
            name = label;
            size = 0;
        }
        if line.trim().is_empty() {
            if size > 0 {
                size += count + 16;
            }
            continue;
        }
        if count > limit {
            let mut tail = *line;
            let mut from = 1;
            while !tail.is_empty() {
                let mut best = None;
                let mut end = tail.len();
                let mut len = 0;
                for (i, c) in tail.char_indices().take(limit + 1) {
                    if len == limit {
                        (end, len) = best.unwrap_or((i, len));
                        break;
                    }
                    len += 1;
                    // A decimal point or a dot inside a date is not a sentence break.
                    // Prefer the previous complete statement over a split amount.
                    if "。！？；!?;".contains(c)
                        || (c == '.' && tail[i + 1..].starts_with(char::is_whitespace))
                    {
                        best = Some((i + c.len_utf8(), len));
                    }
                }
                if !tail[..end].trim().is_empty() {
                    out.push(Section {
                        heading: name.clone(),
                        range: Span::part(n, from, from + len - 1),
                    });
                }
                from += len;
                tail = &tail[end..];
            }
            size = 0;
        } else if size == 0 || size + count + 16 > budget {
            out.push(Section {
                heading: name.clone(),
                range: Span::lines(n, n),
            });
            size = count + 16;
        } else {
            out.last_mut().unwrap().range.end_line = n;
            size += count + 16;
        }
    }
    out
}

fn extract(lines: &[&str], span: Span, budget: usize) -> Result<Vec<(usize, String)>, String> {
    let invalid = "节选超出原文范围，请重新核对 / Invalid excerpt range";
    if span.start_line == 0 || span.end_line < span.start_line || span.end_line > lines.len() {
        return Err(invalid.into());
    }
    let mut cost = 0;
    let mut result = Vec::new();
    for n in span.start_line..=span.end_line {
        let line = lines[n - 1];
        let part = match (span.start_char, span.end_char) {
            (None, None) => line.to_string(),
            (Some(a), Some(b))
                if span.start_line == span.end_line
                    && a > 0
                    && b >= a
                    && b - a < 1200
                    && b <= line.chars().count() =>
            {
                line.chars().skip(a - 1).take(b - a + 1).collect()
            }
            _ => return Err(invalid.into()),
        };
        let chars = part.chars().count();
        cost += chars + 16;
        if chars > 1200 || cost > budget {
            return Err("节选过长，请选较短的行段或单行内的字符范围 / Select a shorter passage or part of one line".into());
        }
        result.push((n, part));
    }
    if result.iter().all(|(_, line)| line.trim().is_empty()) {
        return Err("节选只有空白 / Empty excerpt".into());
    }
    Ok(result)
}

pub(super) fn checked_excerpt(
    doc: &library::Document,
    text: &str,
    hash: &str,
    choice: &Choice,
    budget: usize,
) -> Result<(Vec<(usize, String)>, bool), String> {
    if doc.id != choice.document_id || version(doc, hash) != choice.revision {
        return Err(
            "资料已更新，请重新核对节选 / Source changed. Review the excerpt again.".into(),
        );
    }
    let lines: Vec<_> = text.lines().collect();
    let result = extract(&lines, choice.range, budget)?;
    let partial = choice.range != Span::lines(1, lines.len());
    Ok((result, partial))
}

fn draft_key(title: &str) -> String {
    files::hash(store::title_key(title))
}

fn has_history(db: &Connection) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='topic_reading')",
        [],
        |r| r.get(0),
    )
    .map_err(error)
}

pub(super) fn remove(
    db: &Connection,
    space: &str,
    documents_json: &str,
    pages: &[String],
) -> Result<(), String> {
    if has_history(db)? {
        db.execute("DELETE FROM topic_reading WHERE space=? AND
              (document IN (SELECT value FROM json_each(?)) OR page IN (SELECT value FROM json_each(?)))",
             params![space,documents_json,serde_json::to_string(pages).map_err(error)?]).map_err(error)?;
    }
    Ok(())
}

// This insert and the daily call reservation share one transaction. A stop,
// lost response or process exit leaves an uncertain request, never a read.
pub(super) fn begin(
    db: &Connection,
    space: &str,
    request: &str,
    title: &str,
    target: Option<&TopicScope>,
    choices: &[Choice],
) -> Result<(), String> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS topic_reading (
            space TEXT NOT NULL, request TEXT NOT NULL, page TEXT NOT NULL, draft TEXT NOT NULL,
            document TEXT NOT NULL, version TEXT NOT NULL, span TEXT NOT NULL, sent INTEGER NOT NULL,
            cited TEXT NOT NULL, PRIMARY KEY(space,request,document));
        CREATE INDEX IF NOT EXISTS topic_reading_source ON topic_reading(space,document,page,draft);").map_err(error)?;
    let key = draft_key(title);
    for choice in choices {
        db.execute(
            "INSERT INTO topic_reading VALUES(?,?,?,?,?,?,?,0,'[]')",
            params![
                space,
                request,
                target.map_or("", |t| &t.page_id),
                key,
                choice.document_id,
                choice.revision,
                serde_json::to_string(&choice.range).map_err(error)?
            ],
        )
        .map_err(error)?;
    }
    Ok(())
}

pub(super) fn responded(db: &Connection, space: &str, request: &str) -> Result<(), String> {
    db.execute(
        "UPDATE topic_reading SET sent=1 WHERE space=? AND request=?",
        params![space, request],
    )
    .map_err(error)?;
    Ok(())
}

pub(super) fn cited(
    db: &Connection,
    space: &str,
    request: &str,
    page: &str,
    content: &super::Content,
) -> Result<(), String> {
    for source in &content.inputs {
        let spans: Vec<_> = content
            .originals()
            .filter(|r| r.document_id == source.document_id)
            .map(Span::from_original)
            .collect();
        db.execute(
            "UPDATE topic_reading SET page=?,cited=? WHERE space=? AND request=? AND document=?",
            params![
                page,
                serde_json::to_string(&spans).map_err(error)?,
                space,
                request,
                source.document_id
            ],
        )
        .map_err(error)?;
    }
    Ok(())
}

fn history(
    db: &Connection,
    space: &str,
    title: &str,
    target: Option<&TopicScope>,
    doc: &str,
    version: &str,
) -> Result<History, String> {
    let mut out = History::default();
    if !has_history(db)? {
        return Ok(out);
    }
    let mut stmt = db.prepare("SELECT version,span,sent,cited FROM topic_reading
        WHERE space=?1 AND document=?2 AND (CASE WHEN ?3='' THEN draft=?4 AND page='' ELSE page=?3 END)
        ORDER BY rowid DESC").map_err(error)?;
    let mut rows = stmt
        .query(params![
            space,
            doc,
            target.map_or("", |t| &t.page_id),
            draft_key(title)
        ])
        .map_err(error)?;
    let mut older = false;
    while let Some(r) = rows.next().map_err(error)? {
        if r.get::<_, String>(0).map_err(error)? != version {
            older = true;
            continue;
        }
        let span: Span =
            serde_json::from_str(&r.get::<_, String>(1).map_err(error)?).map_err(error)?;
        if r.get::<_, bool>(2).map_err(error)? {
            out.sent.push(span);
            let refs: Vec<Span> =
                serde_json::from_str(&r.get::<_, String>(3).map_err(error)?).map_err(error)?;
            out.cited.extend(refs);
        } else {
            out.unknown.push(span);
        }
    }
    out.stale = older && out.sent.is_empty() && out.unknown.is_empty();
    for spans in [&mut out.sent, &mut out.cited, &mut out.unknown] {
        spans.sort_unstable_by_key(|s| (s.start_line, s.start_char, s.end_line, s.end_char));
        spans.dedup();
    }
    Ok(out)
}

// Unsent excludes ambiguous requests. We never treat an unknown delivery as
// either definite success or definite failure.
fn gaps(lines: &[&str], history: &History) -> Vec<Span> {
    let mut ranges: Vec<_> = history
        .sent
        .iter()
        .chain(&history.unknown)
        .copied()
        .collect();
    ranges.sort_unstable_by_key(|s| (s.start_line, s.start_char));
    let mut out = Vec::new();
    let mut line = 1usize;
    let mut col = 1usize;
    for s in ranges {
        if s.start_line == 0
            || s.end_line < s.start_line
            || s.end_line > lines.len()
            || s.end_line < line
        {
            continue;
        }
        if s.start_line > line {
            if col > 1 {
                let end = lines[line - 1].chars().count();
                if col <= end {
                    out.push(Span::part(line, col, end));
                }
                line += 1;
            }
            if s.start_line > line {
                out.push(Span::lines(line, s.start_line - 1));
            }
            line = s.start_line;
            col = 1;
        }
        if let (Some(a), Some(b)) = (s.start_char, s.end_char) {
            if a > col {
                out.push(Span::part(line, col, a - 1));
            }
            col = col.max(b.saturating_add(1));
        } else {
            line = s.end_line + 1;
            col = 1;
        }
    }
    if line <= lines.len() && col > 1 {
        let end = lines[line - 1].chars().count();
        if col <= end {
            out.push(Span::part(line, col, end));
        }
        line += 1;
    }
    if line <= lines.len() {
        out.push(Span::lines(line, lines.len()));
    }
    out
}

// Offer a slice of the earliest remaining gap, bounded by the original
// section. Do not refill from an already-sent neighboring paragraph.
fn next_unread(lines: &[&str], segments: &[Section], gaps: &[Span], budget: usize) -> Option<Span> {
    let mut offset = 0;
    for gap in gaps {
        while offset < segments.len() && segments[offset].range.end_line < gap.start_line {
            offset += 1;
        }
        for section in &segments[offset..] {
            let choice = section.range;
            if choice.start_line > gap.end_line {
                break;
            }
            let start = choice.start_line.max(gap.start_line);
            let end = choice.end_line.min(gap.end_line);
            let range = if choice.start_char.is_some() || gap.start_char.is_some() {
                let a = choice
                    .start_char
                    .unwrap_or(1)
                    .max(gap.start_char.unwrap_or(1));
                let b = choice
                    .end_char
                    .unwrap_or(usize::MAX)
                    .min(gap.end_char.unwrap_or(usize::MAX));
                if a > b {
                    continue;
                }
                Span::part(start, a, b)
            } else {
                Span::lines(start, end)
            };
            if extract(lines, range, budget).is_ok() {
                return Some(range);
            }
        }
    }
    None
}

pub(super) fn preview(
    data: &Path,
    ws: &Workspace,
    space: &str,
    title: &str,
    ids: &[String],
    target: Option<&TopicScope>,
    requested: &[Choice],
    budget: usize,
) -> Result<Preview, String> {
    if ids.is_empty()
        || ids.len() > super::MAX_AUTHORIZED_DOCUMENTS
        || ids.iter().collect::<HashSet<_>>().len() != ids.len()
        || requested.len() > ids.len()
        || requested.iter().any(|r| !ids.contains(&r.document_id))
        || requested
            .iter()
            .map(|s| &s.document_id)
            .collect::<HashSet<_>>()
            .len()
            != requested.len()
    {
        return Err("请重新选择专题资料 / Review the selected sources".into());
    }
    if budget / ids.len() < 180 {
        return Err("模型上下文不足，请减少所选文档 / Select fewer documents".into());
    }
    let doc_budget = budget / ids.len();
    let catalog = library::conn(data)?;
    let db = store::exists(data)?
        .then(|| store::read(data))
        .transpose()?;
    let mut remaining = 6;
    let mut authorized = Vec::new();
    if let Some(db) = &db {
        remaining = store::remaining_calls(db, space)?;
        authorized = store::policy(db, space)?.document_ids;
        if let Some(t) = target {
            if store::current_revision(db, space, &t.page_id)? != t.revision {
                return Err("专题已更新，请重新核对 / Topic revision changed".into());
            }
        }
    }
    let mut documents = Vec::new();
    for id in ids {
        let (doc, text) = read_source_document(&catalog, ws, space, id)?;
        let revision = version(&doc, &files::hash(&text));
        let lines: Vec<_> = text.lines().collect();
        let line_count = lines.len();
        let mut history = History::default();
        if let Some(db) = &db {
            if authorized.contains(id) {
                history = self::history(db, space, title, target, id, &revision)?;
            }
        }
        history.unread = gaps(&lines, &history);
        let mut sections = sections(&lines, doc_budget);
        if sections.is_empty() {
            return Err("所选资料没有可整理的文本 / Empty document".into());
        }
        let next = if history.sent.is_empty() && history.unknown.is_empty() {
            None
        } else {
            next_unread(&lines, &sections, &history.unread, doc_budget)
        };
        let all = Span::lines(1, line_count);
        if sections[0].range != all && extract(&lines, all, doc_budget).is_ok() {
            sections.insert(
                0,
                Section {
                    heading: String::new(),
                    range: all,
                },
            );
        }
        // Keep IPC and the chapter popup bounded even for generated text
        // with hundreds of thousands of headings. Exact line input stays available.
        let trimmed = sections.len() > 512;
        if trimmed {
            let last = sections.pop().unwrap();
            sections.truncate(511);
            sections.push(last);
        }
        let choice = requested.iter().find(|c| &c.document_id == id);
        let selected = match choice {
            Some(c) if c.revision == revision => c.range,
            Some(_) => {
                history.stale = true;
                sections[0].range
            }
            None => sections[0].range,
        };
        let excerpt = extract(&lines, selected, doc_budget)?;
        let text = excerpt
            .into_iter()
            .map(|(_, s)| s)
            .collect::<Vec<_>>()
            .join("\n");
        documents.push(Source {
            document_id: id.clone(),
            title: doc.title,
            revision,
            line_count,
            selected,
            next,
            trimmed,
            outside: gaps(
                &lines,
                &History {
                    sent: vec![selected],
                    ..Default::default()
                },
            ),
            text,
            sections,
            history,
        });
    }
    Ok(Preview {
        remaining,
        documents,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headings_tail_line_slices_and_unicode_are_bounded() {
        let lines = [
            "# 开头",
            "非本次决定",
            "",
            "## 变更",
            "日期是 12 月 14 日。",
            "赵🪁：仍待核对。",
        ];
        let choices = sections(&lines, 4096);
        assert_eq!(choices.len(), 2);
        assert_eq!(choices[1].heading, "变更");
        assert_eq!(choices[1].range, Span::lines(4, 6));
        assert_eq!(
            extract(&lines, Span::part(6, 2, 3), 4096).unwrap()[0],
            (6, "🪁：".into())
        );
        assert_eq!(extract(&lines, Span::lines(5, 6), 4096).unwrap().len(), 2);
        for invalid in [
            Span::lines(0, 6),
            Span::lines(3, 3),
            Span::lines(3, 7),
            Span::part(6, 0, 2),
            Span::part(6, 4, 30),
            Span::part(6, 5, 4),
        ] {
            assert!(extract(&lines, invalid, 4096).is_err());
        }
        assert!(extract(&lines, Span::lines(1, 6), 50).is_err());
        let line = format!(
            "{}。{}",
            "甲".repeat(1058),
            "12 月 14 日暂定，尚待核验。".repeat(30)
        );
        let chunks = sections(&[&line], 4096);
        let first_end = chunks[0].range.end_char.unwrap();
        assert!((1059..=1200).contains(&first_end));
        assert_eq!(line.chars().nth(first_end - 1), Some('。'));
        let rebuilt = chunks
            .iter()
            .map(|s| extract(&[&line], s.range, 4096).unwrap()[0].1.clone())
            .collect::<String>();
        assert_eq!(rebuilt, line);
        for fact in [
            "本次报价为 1,208.50 元，尚未签字确认。",
            "最晚于 2026.12.14 复核，未决定上线。",
        ] {
            let text = format!("{}{fact}", "背景。".repeat(395));
            let parts = sections(&[&text], 4096);
            assert_eq!(parts.len(), 2);
            assert_eq!(extract(&[&text], parts[1].range, 4096).unwrap()[0].1, fact);
        }
    }

    #[test]
    fn continuation_skips_unknown_and_delivered_spans_even_on_a_single_line() {
        let source = "丙".repeat(1900);
        let lines = ["标题", source.as_str(), "已发送", "待定", "尾部"];
        let previous = History {
            sent: vec![
                Span::lines(1, 1),
                Span::part(2, 1, 790),
                Span::lines(3, 4),
                Span::part(2, 1550, 1900),
            ],
            unknown: vec![Span::part(2, 700, 800)],
            ..History::default()
        };
        let left = gaps(&lines, &previous);
        assert_eq!(left, [Span::part(2, 801, 1549), Span::lines(5, 5)]);
        let allowed = sections(&lines, 4096);
        assert_eq!(
            next_unread(&lines, &allowed, &left, 4096),
            Some(Span::part(2, 801, 1200))
        );
        assert!(gaps(
            &lines,
            &History {
                sent: vec![Span::lines(1, 5)],
                ..History::default()
            }
        )
        .is_empty());
    }

    #[test]
    fn answer_sources_preselect_only_the_current_cited_lines() {
        let tmp=tempfile::tempdir().unwrap();
        let data=tmp.path();
        let space=library::create_project(data,"资料").unwrap().id;
        let ws=Workspace{root:library::project_root(data,&space).unwrap(),db:data.join("index.sqlite3")};
        let text="项目资料\n预算：1500 元\n个人备注";
        let doc=library::create_document(data,&space,"计划.md",text).unwrap();
        let ids=[doc.id.clone()];
        let hints=||vec![Hint{document_id:doc.id.clone(),hash:files::hash(text),start_line:2,end_line:2}];
        let ranges=answer_ranges(data,&ws,&space,&ids,hints()).unwrap();
        let page=preview(data,&ws,&space,"预算",&ids,None,&ranges,4096).unwrap();
        assert_eq!(page.documents[0].text,"预算：1500 元");
        assert!(answer_ranges(data,&ws,&space,&["other".to_string()],hints()).is_err());
        std::fs::write(ws.root.join(&doc.path),"项目资料\n预算：1600 元").unwrap();
        assert!(answer_ranges(data,&ws,&space,&ids,hints()).is_err());
        assert!(!store::exists(data).unwrap());
    }

    #[test]
    fn preview_is_local_budget_is_transactional_and_history_is_scoped() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let space = library::create_project(data, "测试空间").unwrap().id;
        let ws = Workspace {
            root: library::project_root(data, &space).unwrap(),
            db: data.join("idx.sqlite3"),
        };
        let doc = library::create_document(
            data,
            &space,
            "样例.md",
            "# 第一节\n未选择\n# 第二节\n清单截止日尚未确认。",
        )
        .unwrap();
        let ids = [doc.id.clone()];
        let inspect = |name: &str, choices: &[Choice]| {
            preview(data, &ws, &space, name, &ids, None, choices, 4096).unwrap()
        };
        let local = inspect("试点", &[]);
        assert_eq!(local.remaining, 6);
        assert!(!store::exists(data).unwrap());
        let choices = local.last_sections();
        let mut db = store::write(data).unwrap();
        store::save_policy(
            &db,
            &space,
            &super::super::Policy {
                enabled: true,
                revision: 1,
                topic: "试点".into(),
                document_ids: ids.to_vec(),
                ..Default::default()
            },
        )
        .unwrap();
        let reserve = |db: &mut Connection, request: &str| -> Result<(), String> {
            let tx = db.transaction().map_err(error)?;
            begin(&tx, &space, request, "试点", None, &choices)?;
            store::reserve_call(&tx, &space)?;
            tx.commit().map_err(error)
        };
        reserve(&mut db, "first").unwrap();
        let preview = inspect("试点", &choices);
        assert_eq!(preview.remaining, 5);
        assert_eq!(preview.documents[0].history.unknown, [Span::lines(3, 4)]);
        assert!(preview.documents[0].history.sent.is_empty());
        assert_eq!(preview.documents[0].history.unread, [Span::lines(1, 2)]);
        assert_eq!(preview.documents[0].next, Some(Span::lines(1, 2)));
        assert_eq!(preview.documents[0].text, "# 第二节\n清单截止日尚未确认。");
        responded(&db, &space, "first").unwrap();
        let record = inspect("试点", &choices);
        assert_eq!(record.documents[0].history.sent, [Span::lines(3, 4)]);
        assert!(record.documents[0].history.cited.is_empty());
        assert!(inspect("另一场会议", &[]).documents[0]
            .history
            .sent
            .is_empty());
        for i in 0..5 {
            reserve(&mut db, &i.to_string()).unwrap();
        }
        assert!(reserve(&mut db, "seventh").is_err());
        let receipts: i64 = db
            .query_row("SELECT count(*) FROM topic_reading", [], |r| r.get(0))
            .unwrap();
        assert_eq!(receipts, 6);
        let local = inspect("试点", &[]);
        assert_eq!(local.remaining, 0);
        assert!(!local.documents[0].text.is_empty());
    }
}

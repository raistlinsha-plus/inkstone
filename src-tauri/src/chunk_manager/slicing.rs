//! The editor accepts operations, never replacement text. Edits are tied to one
//! ordered, versioned set of pieces; line numbers are always one-based.
use super::*;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Piece {
    #[serde(flatten)]
    pub chunk: ChunkInput,
    #[serde(default)]
    pub excluded: bool,
    #[serde(default)]
    pub touched: bool,
}
impl From<ChunkInput> for Piece {
    fn from(chunk: ChunkInput) -> Self {
        Self {
            chunk,
            excluded: false,
            touched: false,
        }
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Layout {
    pub strategy: String,
    pub max_chars: usize,
    pub parts: Vec<Piece>,
}
impl Layout {
    pub fn protected(&self) -> bool {
        matches!(self.strategy.as_str(), "manual" | "conflict")
            || self.parts.iter().any(|p| p.excluded)
    }
    pub fn active(&self) -> impl Iterator<Item = &ChunkInput> {
        self.parts.iter().filter(|p| !p.excluded).map(|p| &p.chunk)
    }
    pub fn from_chunks(strategy: &str, max_chars: usize, chunks: Vec<ChunkInput>) -> Self {
        Self {
            strategy: strategy.into(),
            max_chars,
            parts: chunks.into_iter().map(Into::into).collect(),
        }
    }
    pub fn validate(&self) -> Result<(), String> {
        if self.parts.len() > 6000
            || self.parts.iter().any(|p| {
                let c = &p.chunk;
                c.start_line == 0
                    || c.start_line > c.end_line
                    || c.text.trim().is_empty()
                    || c.text.chars().count() > 12000
            })
        {
            return Err("切片超出 6,000 条、12,000 字符或行号范围，请调整长度和范围。".into());
        }
        Ok(())
    }
    // Heading paths are part of the lexical and embedding input. A removed
    // heading (or part of it) must not leak through the following pieces.
    pub(super) fn drop_hidden_headings(&mut self) {
        let hidden = self.parts.iter().any(|p| p.excluded && p.chunk.text.lines().any(|row| {
            let line = row.trim();
            !line.is_empty() && (line.starts_with('#') || p.chunk.heading.contains(line))
        }));
        if hidden {
            for p in &mut self.parts { p.chunk.heading.clear(); }
        }
    }
    pub fn edit(&mut self, edits: &[Edit]) -> Result<(), String> {
        for e in edits {
            let i = e.index;
            let p = self.parts.get(i).ok_or("切片已变化，请刷新")?;
            match e.action.as_str() {
                "restore" | "exclude" => {
                    let exclude = e.action == "exclude";
                    if p.excluded == exclude {
                        return Err("切片状态已变化，请刷新".into());
                    }
                    self.parts[i].excluded = exclude;
                    self.parts[i].touched = true;
                }
                "split" if !p.excluded => {
                    let mut left = p.clone();
                    let mut right = p.clone();
                    let at = e.at.ok_or("请选择拆分位置")?;
                    let byte = p
                        .chunk
                        .text
                        .char_indices()
                        .nth(at)
                        .ok_or("拆分位置超出原文范围")?
                        .0;
                    let (a, b) = p.chunk.text.split_at(byte);
                    if a.trim().is_empty() || b.trim().is_empty() {
                        return Err("拆分后两侧都需保留有效正文".into());
                    }
                    left.chunk.text = a.to_owned();
                    right.chunk.text = b.to_owned();
                    let next = p.chunk.start_line + a.bytes().filter(|c| *c == b'\n').count();
                    left.chunk.end_line = next
                        .saturating_sub(usize::from(a.ends_with('\n')))
                        .min(p.chunk.end_line);
                    right.chunk.start_line = next.min(p.chunk.end_line);
                    left.touched = true;
                    right.touched = true;
                    self.parts.splice(i..=i, [left, right]);
                }
                "merge" if !p.excluded => {
                    let right = self.parts.get(i + 1).ok_or("没有下一片可合并")?;
                    let (a, b) = (&p.chunk, &right.chunk);
                    if right.excluded || b.start_line < a.end_line || b.end_line < a.end_line {
                        return Err("不能跨排除区或重叠区合并".into());
                    }
                    let mut joined = p.clone();
                    // Preserve a mid-line split. Between paragraphs insert only
                    // the separators represented by the original line anchors.
                    if b.start_line > a.end_line {
                        let gaps = b.start_line - a.end_line - usize::from(a.text.ends_with('\n'));
                        if gaps > 12000 {
                            return Err("两片之间间隔过长，请分别处理".into());
                        }
                        joined.chunk.text.push_str(&"\n".repeat(gaps));
                    }
                    joined.chunk.text.push_str(&b.text);
                    joined.chunk.end_line = b.end_line;
                    joined.touched = true;
                    if joined.chunk.text.chars().count() > 12000 {
                        return Err("合并后会超过 12,000 个字符".into());
                    }
                    self.parts.splice(i..=i + 1, [joined]);
                }
                _ => return Err("请先恢复已排除的切片，再选择有效的调整方式".into()),
            }
        }
        self.strategy = "manual".into();
        self.drop_hidden_headings();
        self.validate()
    }
}

pub(super) fn generate(content: &str, path: &str, strategy: &str, max: usize) -> Layout {
    if let Some((layout,_))=policy::generate(content,strategy,max){
        return layout;
    }
    let units = db::local_chunks(content, path, max);
    if matches!(strategy, "auto" | "paragraph") {
        return Layout::from_chunks(strategy, max, units);
    }
    let mut chunks: Vec<ChunkInput> = vec![];
    if strategy == "length" {
        let visible = crate::calendar::tasks::retrieval_text(content);
        let mut line = 1;
        let mut chars = visible.chars().peekable();
        while chars.peek().is_some() {
            let text = chars.by_ref().take(max).collect::<String>();
            let start_line = line;
            line += text.matches('\n').count();
            if text.trim().is_empty() {
                continue;
            }
            let end_line = start_line + text.lines().count().saturating_sub(1);
            let heading = units
                .get(
                    units
                        .partition_point(|c| c.start_line <= start_line)
                        .saturating_sub(1),
                )
                .map(|c| c.heading.clone())
                .unwrap_or_default();
            chunks.push(ChunkInput {
                text,
                heading,
                start_line,
                end_line,
            });
        }
        return Layout::from_chunks(strategy, max, chunks);
    }
    for p in units {
        if let Some(last) = chunks.last_mut() {
            let space = p.start_line.saturating_sub(last.end_line + 1);
            if last.heading == p.heading
                && p.start_line > last.end_line
                && last.text.chars().count() + space + p.text.chars().count() <= max
            {
                last.text.push_str(&"\n".repeat(space));
                last.text.push_str(&p.text);
                last.end_line = p.end_line;
                continue;
            }
        }
        chunks.push(p);
    }
    Layout::from_chunks(strategy, max, chunks)
}

// Only explicitly edited ranges are anchored. If a complete range no longer
// has exactly one occurrence, withhold the document from retrieval until the
// user chooses a new layout. Never expose old text as if it were current.
pub(super) fn remap(layout: &Layout, content: &str, path: &str) -> Layout {
    if !layout.protected() {
        return generate(content, path, &layout.strategy, layout.max_chars);
    }
    let conflict = || Layout {
        strategy: "conflict".into(),
        max_chars: layout.max_chars,
        parts: vec![],
    };
    if layout.strategy == "conflict" {
        return conflict();
    }
    let visible = crate::calendar::tasks::retrieval_text(content);
    let mut out = vec![];
    let mut cursor = 0;
    let mut line = 1;
    let mut hits = 0;
    let mut append = |start: usize, end: usize, line: usize, part: Option<&Piece>| {
        let mut pieces = if let Some(p) = part {
            vec![p.clone()]
        } else {
            generate(&visible[start..end], path, "paragraph", layout.max_chars).parts
        };
        for p in &mut pieces {
            let from = if part.is_some() {
                line
            } else {
                line + p.chunk.start_line - 1
            };
            let to = if part.is_some() {
                line + p.chunk.text.lines().count().saturating_sub(1)
            } else {
                line + p.chunk.end_line - 1
            };
            p.chunk.start_line = from;
            p.chunk.end_line = to;
        }
        out.extend(pieces);
    };
    for part in layout.parts.iter().filter(|p| p.touched || p.excluded) {
        hits += 1;
        // Bound work for adversarial layouts with thousands of tiny overrides.
        if hits > 512 || hits * visible.len() > 64 * 1024 * 1024 {
            return conflict();
        }
        let anchor = part.chunk.text.as_str();
        let Some(start) = visible.find(anchor) else {
            return conflict();
        };
        if start < cursor || visible.rfind(anchor) != Some(start) {
            return conflict();
        }
        append(cursor, start, line, None);
        line += visible[cursor..start].matches('\n').count();
        cursor = start + anchor.len();
        append(start, cursor, line, Some(part));
        line += anchor.matches('\n').count();
    }
    if hits == 0 {
        return conflict();
    }
    append(cursor, visible.len(), line, None);
    let mut next = Layout {
        strategy: "manual".into(),
        max_chars: layout.max_chars,
        parts: out,
    };
    next.drop_hidden_headings();
    next
}

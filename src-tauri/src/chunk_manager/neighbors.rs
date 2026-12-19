//! A configured document may have mid-line exclusions. Expand trusted hits by
//! layout order only, never by re-reading the lines between two database hits.
use super::*;

pub(crate) fn expand_active(c: &Connection, hit: &mut SearchResult, limit: usize) {
    if !hit.evidence || hit.text.chars().count() >= limit {
        return;
    }
    let Ok(Some(layout)) = stored(c, &hit.path) else {
        return;
    };
    if layout.strategy == "conflict" || layout.strategy.starts_with("window2:") {
        // Already overlapping windows should not double-count context.
        return;
    }
    let Ok(pos) = c.query_row(
        "SELECT (SELECT COUNT(*) FROM chunks WHERE path=?2 AND id<?1)
         FROM chunks WHERE id=?1 AND path=?2 AND hash=?3 AND start_line=?4 AND end_line=?5 AND text=?6",
        params![hit.id, hit.path, hit.hash, hit.start_line, hit.end_line, hit.text],
        |r| r.get::<_, usize>(0),
    ) else { return };
    let Some((index, seed)) = layout
        .parts
        .iter()
        .enumerate()
        .filter(|(_, p)| !p.excluded)
        .nth(pos)
    else {
        return;
    };
    if seed.chunk.text != hit.text
        || seed.chunk.start_line != hit.start_line
        || seed.chunk.end_line != hit.end_line
    {
        return;
    }
    let (mut left, mut right) = (index, index);
    // Prefer the immediate introduction, then the following clause. Only whole
    // consecutive pieces are authorized; an exclusion closes that side.
    for _ in 0..2 {
        for previous in [true, false] {
            let idx = if previous {
                let Some(idx) = left.checked_sub(1) else {
                    continue;
                };
                idx
            } else {
                right + 1
            };
            let Some(p) = layout.parts.get(idx) else {
                continue;
            };
            if p.excluded || p.chunk.heading != seed.chunk.heading {
                continue;
            }
            let (a, b) = if previous {
                (&p.chunk, &layout.parts[left].chunk)
            } else {
                (&layout.parts[right].chunk, &p.chunk)
            };
            if b.start_line < a.end_line || b.start_line - a.end_line > 4 {
                continue;
            }
            // A second, even identically named, heading is its own section.
            if b.text.trim_start().starts_with('#') {
                continue;
            }
            let gap =
                (b.start_line - a.end_line).saturating_sub(usize::from(a.text.ends_with('\n')));
            if hit.text.chars().count() + gap + p.chunk.text.chars().count() > limit {
                continue;
            }
            let sep = "\n".repeat(gap);
            if previous {
                hit.text = format!("{}{}{}", p.chunk.text, sep, hit.text);
                hit.start_line = p.chunk.start_line;
                left = idx;
            } else {
                hit.text.push_str(&sep);
                hit.text.push_str(&p.chunk.text);
                hit.end_line = p.chunk.end_line;
                right = idx;
            }
        }
    }
}

//! Exact document titles in a space question can identify short indexed material
//! even when the user's wording does not resemble the field names in it.
use super::{providers, SearchResult, Workspace};
use crate::{db, AppState};
use rusqlite::{params, Connection};

pub(super) const NOTE: &str = "以下是本空间中提问点名的文档原文。按提问顺序逐项作答，每项紧跟支持它的引文编号，日期、时刻、数量和单位沿用原句写法。资料缺少的字段写明未记载。";

pub(super) const MATCH_KIND: &str = "named-index-original";

fn titles(question: &str) -> Option<Vec<&str>> {
    let mut names = Vec::new();
    let mut rest = question;
    while let Some((_, after)) = rest.split_once('《') {
        let (name, tail) = after.split_once('》')?;
        let name = name.trim();
        if name.is_empty() || name.contains(['《', '/', '\\']) || name.chars().count() > 100 {
            return None;
        }
        if !names.contains(&name) {
            names.push(name);
        }
        if names.len() > 3 {
            return None;
        }
        rest = tail;
    }
    (!names.is_empty()).then_some(names)
}

pub(super) fn originals(
    state: &AppState,
    ws: &Workspace,
    question: &str,
    budget: usize,
    hits: &[SearchResult],
) -> Result<Option<Vec<SearchResult>>, String> {
    let Some(names) = titles(question) else {
        return Ok(None);
    };
    let Some(docs) = crate::managed_sources(&state.data_dir, ws)? else {
        return Ok(None);
    };
    let conn = db::inspect(&ws.db)?;
    let mut sources = Vec::new();
    for name in names {
        let mut matching = docs.iter().filter(|(_, (_, title))| {
            title == name
                || std::path::Path::new(title)
                    .file_stem()
                    .and_then(|s| s.to_str())
                    == Some(name)
        });
        let Some((path, (id, title))) = matching.next() else {
            return Ok(None);
        };
        if matching.next().is_some() {
            return Ok(None);
        }
        // Only paths in this turn's current search may expand. All material
        // comes from active index rows, including manually split documents.
        let Some(anchor) = hits
            .iter()
            .find(|h| h.path == *path && h.document_id.as_ref() == Some(id))
        else {
            return Ok(None);
        };
        let mut stmt = conn.prepare("SELECT id, text, heading, start_line, end_line FROM chunks WHERE path=?1 AND hash=?2 ORDER BY start_line,id LIMIT 13")
            .map_err(|err| err.to_string())?;
        let rows = stmt
            .query_map(params![path, anchor.hash], |row| {
                let mut hit = anchor.clone();
                hit.id = row.get(0)?;
                hit.text = row.get(1)?;
                hit.heading = row.get(2)?;
                hit.start_line = row.get(3)?;
                hit.end_line = row.get(4)?;
                hit.title = Some(title.clone());
                hit.match_kind = MATCH_KIND.into();
                hit.evidence = true;
                Ok(hit)
            })
            .map_err(|err| err.to_string())?;
        let before = sources.len();
        for row in rows {
            sources.push(row.map_err(|err| err.to_string())?);
            if sources.len() - before > 12
                || sources.len() > 24
                || providers::chat_source_text(&sources).chars().count()
                    + NOTE.chars().count()
                    + 1
                    > budget
            {
                return Ok(None);
            }
        }
        if sources.len() == before {
            return Ok(None);
        }
    }
    Ok(Some(sources))
}

pub(crate) fn still_indexed(ws: &Workspace, sources: &[SearchResult]) -> bool {
    let mut named = sources
        .iter()
        .filter(|s| s.match_kind == MATCH_KIND)
        .peekable();
    if named.peek().is_none() {
        return true;
    }
    let Ok(conn) = db::inspect(&ws.db) else {
        return false;
    };
    named.all(|hit| indexed_row(&conn, hit))
}

fn indexed_row(conn: &Connection, hit: &SearchResult) -> bool {
    conn.query_row("SELECT EXISTS(SELECT 1 FROM chunks WHERE path=? AND id=? AND hash=? AND text=? AND start_line=? AND end_line=?)",
        params![hit.path, hit.id, hit.hash, hit.text, hit.start_line, hit.end_line], |r| r.get(0)).unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn titles_must_be_explicit_and_bounded() {
        assert_eq!(
            titles("核对《须知》和《排班》及《须知》"),
            Some(vec!["须知", "排班"])
        );
        for q in [
            "普通问题",
            "《未结束",
            "《》",
            "《../其他空间》",
            "《1》《2》《3》《4》",
        ] {
            assert_eq!(titles(q), None);
        }
    }
    #[test]
    fn exclusion_invalidates_prepared_named_context_even_without_a_body_edit() {
        let temp = tempfile::tempdir().unwrap();
        let mut conn = db::open(&temp.path().join("index.db")).unwrap();
        let text = "馆藏室周四关闭";
        let hash = crate::files::hash(text);
        let ids = db::index_text(
            &mut conn,
            "guide.md",
            &hash,
            &db::local_chunks(text, "guide.md", 1200),
        )
        .unwrap();
        let mut hit =
            super::super::explicit_passage("guide.md", "guide.md", &hash, 1, 1, text.into());
        hit.id = ids[0];
        hit.text.push('\n');
        assert!(indexed_row(&conn, &hit));
        conn.execute("DELETE FROM chunks WHERE id=?", [hit.id])
            .unwrap();
        assert!(!indexed_row(&conn, &hit));
    }
}

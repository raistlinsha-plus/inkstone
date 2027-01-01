//! Reuse the existing FTS5 index. Restrict paths and exclude visited rows
//! before limiting each lane. A connected client can never relax the filter.
use super::{terms::Term, Result};
use crate::{db::RankedHit, models::SearchResult};
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};

pub(super) type Catalog = HashMap<String, (String, String)>;
pub(super) struct Bounds {
    pub scope: Option<String>,
    pub catalog: Option<Catalog>,
    authorized: Option<String>,
}
impl Bounds {
    pub fn new(scope: Option<&str>, catalog: Option<Catalog>) -> Result<Self> {
        let authorized = catalog
            .as_ref()
            .map(|map| serde_json::to_string(&map.keys().collect::<Vec<_>>()))
            .transpose()
            .map_err(|_| "无法检查资料范围")?;
        Ok(Self {
            scope: scope.map(str::to_string),
            catalog,
            authorized,
        })
    }
    pub fn apply(&self, h: &mut SearchResult) -> bool {
        if self.scope.as_ref().is_some_and(|s| s != &h.path) {
            return false;
        }
        if let Some(map) = &self.catalog {
            let Some((id, title)) = map.get(&h.path) else {
                return false;
            };
            h.document_id = Some(id.clone());
            h.title = Some(title.clone());
        }
        true
    }
    pub fn documents(&self, c: &Connection) -> Result<usize> {
        c.query_row("SELECT count(*) FROM chunks c WHERE (?1 IS NULL OR c.path=?1) AND (?2 IS NULL OR c.path IN (SELECT value FROM json_each(?2)))",params![self.scope,self.authorized],|r|r.get(0)).map_err(|_|"无法统计授权片段".into())
    }
    pub fn df(&self, c: &Connection, term: &Term) -> Result<usize> {
        c.prepare_cached("SELECT count(*) FROM chunk_fts JOIN chunks c ON c.id=chunk_fts.rowid WHERE chunk_fts MATCH ?1 AND (?2 IS NULL OR c.path=?2) AND (?3 IS NULL OR c.path IN (SELECT value FROM json_each(?3)))")
        .and_then(|mut s|s.query_row(params![format!("text : {}",term.fts),self.scope,self.authorized],|r|r.get(0))).map_err(|_|"无法核对词项范围".into())
    }
    pub fn lane(
        &self,
        c: &Connection,
        expr: &str,
        seen: &HashSet<i64>,
        limit: usize,
    ) -> Result<Vec<RankedHit>> {
        let skip = serde_json::to_string(seen).map_err(|_| "无法核对已读片段")?;
        c.prepare_cached("SELECT c.id,bm25(chunk_fts,5.0,3.0,2.0,1.0),c.hash FROM chunk_fts JOIN chunks c ON c.id=chunk_fts.rowid
           WHERE chunk_fts MATCH ?1 AND (?2 IS NULL OR c.path=?2) AND (?3 IS NULL OR c.path IN (SELECT value FROM json_each(?3)))
           AND c.id NOT IN (SELECT value FROM json_each(?4))
           ORDER BY bm25(chunk_fts,5.0,3.0,2.0,1.0),c.id LIMIT ?5")
         .and_then(|mut s|s.query_map(params![expr,self.scope,self.authorized,skip,limit],|r|Ok(RankedHit{id:r.get(0)?,score:r.get(1)?,hash:r.get(2)?}))?.collect())
         .map_err(|_|"深度查证的索引不可用，请更新索引".into())
    }
}

//! Knowledge routes never grant access. Keep only exact indexed originals
//! and pin the routing decisions across model waits and Work approval.
use super::{Engine, Result, SearchResult, Workspace, STALE};
use crate::{chunk_manager, db, files, graph, retrieval, space_rules, wiki};
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Knowledge {
    query: String,
    wiki: Option<String>,
    pub(crate) graph: Option<String>,
}

fn digest(hits: &[SearchResult]) -> Result<String> {
    serde_json::to_vec(hits)
        .map(files::hash)
        .map_err(|_| STALE.to_owned())
}

impl Knowledge {
    pub(crate) fn capture(
        data: &Path,
        ws: &Workspace,
        query: &str,
        wiki_enabled: bool,
        graph_enabled: bool,
    ) -> (Self, Vec<SearchResult>) {
        let mut stamp = Self::default();
        let mut hints = vec![];
        if wiki_enabled {
            if let Ok(originals) = wiki::recall(data, ws, query, None) {
                if !originals.is_empty() {
                    stamp.query = query.into();
                    stamp.wiki = digest(&originals).ok();
                    retrieval::merge_wiki(&mut hints, originals);
                }
            }
        }
        if graph_enabled {
            stamp.graph = graph::recall::enrich(data, ws, query, &mut hints)
                .ok()
                .flatten();
        }
        (stamp, hints)
    }
    pub(crate) fn relevant(&self, hits: &[SearchResult]) -> Option<Self> {
        let mut stamp = self.clone();
        if !hits.iter().any(|h| h.match_kind.starts_with("wiki")) {
            stamp.query.clear();
            stamp.wiki = None;
        }
        if !hits.iter().any(|h| h.match_kind == "graph") {
            stamp.graph = None;
        }
        (stamp.graph.is_some() || stamp.wiki.is_some()).then_some(stamp)
    }
    pub(crate) fn verify(&self, data: &Path, ws: &Workspace) -> Result<()> {
        if self.graph.is_none() && self.wiki.is_none() {
            return Ok(());
        }
        let rules = space_rules::resolve(data, &crate::assistant::workspace_id(data, ws))?;
        if let Some(rev) = &self.graph {
            if rules.mode == "keyword" || !graph::recall::still_current(data, ws, rev) {
                return Err(STALE.into());
            }
        }
        if let Some(wiki) = &self.wiki {
            if !rules.wiki
                || self.query.is_empty()
                || self.query.chars().count() > 1500
                || &digest(&wiki::recall(data, ws, &self.query, None)?)? != wiki
            {
                return Err(STALE.into());
            }
        }
        Ok(())
    }
}

pub(crate) fn backed_by_index(c: &rusqlite::Connection, h: &SearchResult) -> bool {
    if h.start_line == 0 || h.end_line < h.start_line || h.text.trim().is_empty() {
        return false;
    }
    if h.id < 0 {
        return (h.match_kind.starts_with("wiki") || h.match_kind=="graph")
            && c.query_row("SELECT EXISTS(SELECT 1 FROM chunks WHERE path=? AND hash=? AND start_line<=? AND end_line>=? AND instr(text,?)>0)",
                rusqlite::params![h.path,h.hash,h.start_line,h.end_line,h.text], |row|row.get(0)).unwrap_or(false);
    }
    chunk_manager::active_hit(c,h) && c.query_row(
        "SELECT EXISTS(SELECT 1 FROM chunks WHERE id=? AND path=? AND hash=? AND text=? AND start_line=? AND end_line=?)",
        rusqlite::params![h.id,h.path,h.hash,h.text,h.start_line,h.end_line],|row|row.get(0)).unwrap_or(false)
}

impl Engine<'_> {
    pub(super) fn route(
        &mut self,
        data: &Path,
        ws: &Workspace,
        rules: &space_rules::Rules,
    ) -> Result<Knowledge> {
        // A scoped or unmanaged query must not resolve names elsewhere.
        if self.bounds.scope.is_some() || self.bounds.catalog.is_none() {
            return Ok(Knowledge::default());
        }
        self.check()?;
        let (stamp, hints) =
            Knowledge::capture(data, ws, self.question, rules.wiki, rules.mode != "keyword");
        let c = db::inspect(&ws.db)?;
        let mut selected = vec![];
        for mut h in hints {
            self.check()?;
            if !self.bounds.apply(&mut h) || !backed_by_index(&c, &h) || self.seen.contains(&h.id) {
                continue;
            }
            if let Some(old) = self.pool.iter_mut().find(|o| {
                o.path == h.path
                    && o.hash == h.hash
                    && o.text == h.text
                    && o.start_line == h.start_line
            }) {
                old.match_kind = h.match_kind;
                continue;
            }
            h.score = 0.5 + h.score;
            selected.push(h);
        }
        if !selected.is_empty() || stamp.wiki.is_some() || stamp.graph.is_some() {
            // Interleave at the seed boundary, reserving room for ordinary
            // lexical hits even if hints cover a large set of source lines.
            let lexical = std::mem::take(&mut self.pool);
            let mut a = lexical.into_iter();
            let mut b = selected.into_iter();
            while self.pool.len() < self.width {
                let next = if self.pool.len() % 2 == 0 {
                    a.next().or_else(|| b.next())
                } else {
                    b.next().or_else(|| a.next())
                };
                let Some(h) = next else { break };
                self.pool.push(h);
            }
            retrieval::mark_lexical_evidence(self.question, &mut self.pool);
            self.initial = self.pool.iter().map(|h| (h.id, h.score)).collect();
            self.seen = self.initial.keys().copied().collect();
            self.order();
        }
        Ok(stamp.relevant(&self.pool).unwrap_or_default())
    }
}

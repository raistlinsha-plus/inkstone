//! Byte ranges in one versioned source body. Only text that the reranker
//! actually received can confirm an edge. Metadata never counts as a body.
use super::{terms, Engine, SearchResult, Term};
use std::ops::Range;

#[derive(Clone, Debug)]
pub(super) struct Window {
    pub hash: String,
    pub body: Range<usize>,
}

impl Window {
    pub(super) fn excerpt<'a>(&self, h: &'a SearchResult) -> Option<&'a str> {
        if h.hash != self.hash {
            return None;
        }
        h.text.get(self.body.clone())
    }
    fn includes(&self, h: &SearchResult, term: &Term) -> bool {
        // Match against the intact text. A cut after "C99" in C990 cannot
        // manufacture a shorter identifier at either end of a window.
        h.hash == self.hash
            && terms::positions(&h.text, term)
                .any(|span| self.body.start <= span.start && span.end <= self.body.end)
    }
}

impl Engine<'_> {
    pub(super) fn sent(&self, h: &SearchResult, term: &Term) -> bool {
        self.windows.get(&h.id).is_some_and(|w| w.includes(h, term))
    }
    pub(super) fn window(&self, h: &SearchResult, cap: usize) -> Window {
        let cap = cap.min(1200);
        let mut start = 0;
        let mut end = h.text.len();
        if h.text.chars().nth(cap).is_some() {
            // Centre on an incoming edge (or the query for a root). Where
            // possible fit an outgoing edge into the same contiguous span.
            let primary = self
                .links
                .get(&h.id)
                .and_then(|l| terms::positions(&h.text, &l.term).next())
                .or_else(|| {
                    self.query
                        .iter()
                        .filter_map(|t| terms::positions(&h.text, t).next())
                        .min_by_key(|r| r.start)
                });
            let outgoing = self
                .pool
                .iter()
                .filter_map(|item| self.links.get(&item.id))
                .filter(|link| link.parent == h.id)
                .find_map(|link| terms::positions(&h.text, &link.term).next());
            let anchor = match (primary, outgoing) {
                (Some(first), Some(next)) => {
                    let both = first.start.min(next.start)..first.end.max(next.end);
                    if h.text[both.clone()].chars().count() <= cap {
                        both
                    } else {
                        first
                    }
                }
                (Some(range), _) | (_, Some(range)) => range,
                _ => 0..0,
            };
            let before = cap.saturating_sub(h.text[anchor.clone()].chars().count()) / 2;
            start = h.text[..anchor.start]
                .char_indices()
                .rev()
                .take(before)
                .last()
                .map_or(anchor.start, |(n, _)| n);
            end = h.text[start..]
                .char_indices()
                .nth(cap)
                .map_or(h.text.len(), |(n, _)| start + n);
            if end == h.text.len() {
                start = h
                    .text
                    .char_indices()
                    .rev()
                    .take(cap)
                    .last()
                    .map_or(0, |(n, _)| n);
            }
        }
        Window {
            hash: h.hash.clone(),
            body: start..end,
        }
    }
}

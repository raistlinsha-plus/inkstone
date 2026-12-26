//! Local, bounded acquisition shared by passage previews and full retrieval.
//! One read snapshot per query, never held across a model or keychain request.
use super::*;
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const PAGE: usize = 60;
const MAX_CANDIDATES: usize = 240;
// Cooperative CPU/IO budget. An in-flight SQLite call or file read may finish
// after the deadline, but we will not start another or publish an unchecked row.
const TIME_BUDGET: Duration = Duration::from_millis(1500);
pub(crate) const LIMIT_WARNING: &str = "部分结果可能未显示，请缩小范围或更新索引。";

pub(crate) struct Query<'a> {
    pub text: &'a str,
    pub scope: Option<&'a str>,
    pub recall: usize,
    pub vector: Option<(&'a [f32], &'a str)>,
    pub catalogue: Option<&'a HashMap<String, (String, String)>>,
    pub cancel: &'a AtomicBool,
}

pub(crate) struct Batch {
    pub results: Vec<SearchResult>,
    pub limited: bool,
    pub semantic: bool,
    pub vector_warning: Option<String>,
}

impl Query<'_> {
    fn check(&self) -> Result<(), String> {
        if self.cancel.load(Ordering::Relaxed) {
            Err("操作已取消".into())
        } else {
            Ok(())
        }
    }

    pub fn collect(&self, ws: &Workspace) -> Result<Batch, String> {
        self.collect_before(ws, Instant::now() + TIME_BUDGET)
    }

    fn collect_before(&self, ws: &Workspace, deadline: Instant) -> Result<Batch, String> {
        self.check()?;
        let conn = inspect(&ws.db)?;
        let mut stmt = conn.prepare(CANDIDATE_ROW).map_err(|e| e.to_string())?;
        let mut hashes = HashMap::<String, Option<String>>::new();
        let mut accepted = HashMap::<i64, SearchResult>::new();
        let mut invalid = HashSet::new();
        let target = self.recall.clamp(1, PAGE);
        let mut limited = false;
        let mut semantic = false;
        let mut vector_warning = None;
        // A candidate can be in both lists. Count it once per list, read the
        // document once overall, and compute RRF ranks only among valid rows.
        for vector in [false, true] {
            if !vector && self.text.is_empty() {
                continue;
            }
            if vector && self.vector.is_none() {
                break;
            }
            let mut accepted_count = 0;
            let mut seen = HashSet::new();
            let mut depth = 0;
            'lane: loop {
                self.check()?;
                if depth >= MAX_CANDIDATES || Instant::now() >= deadline {
                    limited = true;
                    break;
                }
                let next = (depth * 2).max(PAGE).min(MAX_CANDIDATES);
                let (rows, window) = if vector {
                    let (embedding, profile) = self.vector.unwrap();
                    let ranked = if meta(&conn, "vector_profile").as_deref() != Some(profile)
                        || meta(&conn, "vector_dim").and_then(|n| n.parse::<usize>().ok())
                            != Some(embedding.len())
                    {
                        Err("模型与索引不一致，请更新向量索引".to_owned())
                    } else if depth == 0 {
                        nearest_scored(&conn, embedding, self.scope)
                    } else {
                        nearest_window(&conn, embedding, self.scope, next)
                    };
                    match ranked {
                        Ok(rows) => {
                            semantic = true;
                            (rows, next)
                        }
                        Err(error) => {
                            vector_warning = Some(if semantic {
                                limited = true;
                                format!("向量检索补位未完成：{error}")
                            } else {
                                format!("语义检索未完成，已回退关键词：{error}")
                            });
                            break;
                        }
                    }
                } else {
                    (
                        lexical_page(&conn, self.text, self.scope, depth, next - depth)?,
                        next - depth,
                    )
                };
                depth = next;
                let exhausted = rows.len() < window;
                for hit in rows {
                    self.check()?;
                    if !seen.insert(hit.id) {
                        continue;
                    }
                    // Vector ties may yield a different prefix at a larger k.
                    if seen.len() > MAX_CANDIDATES || Instant::now() >= deadline {
                        limited = true;
                        break 'lane;
                    }
                    if invalid.contains(&hit.id) {
                        continue;
                    }
                    let row = match accepted.entry(hit.id) {
                        std::collections::hash_map::Entry::Occupied(e) => e.into_mut(),
                        std::collections::hash_map::Entry::Vacant(e) => {
                            let Some(mut row) = candidate_row(&mut stmt, hit.id)
                                .optional()
                                .map_err(|e| e.to_string())?
                            else {
                                continue;
                            };
                            if self.scope.is_some_and(|scope| scope != row.path)
                                || hit.hash.as_ref().is_some_and(|hash| hash != &row.hash)
                            {
                                continue;
                            }
                            if let Some(notes) = self.catalogue {
                                let Some((id, title)) = notes.get(&row.path) else {
                                    invalid.insert(hit.id);
                                    continue;
                                };
                                row.document_id = Some(id.clone());
                                row.title = Some(title.clone());
                            }
                            let actual = hashes.entry(row.path.clone()).or_insert_with(|| {
                                files::resolve(&ws.root, &row.path, false)
                                    .and_then(|p| files::read_text(&p))
                                    .ok()
                                    .map(files::hash)
                            });
                            // CANDIDATE_ROW reads the exact active chunks row by id.
                            // The read transaction cannot change under us. Re-querying
                            // its id/path/hash/lines/text with active_hit here would
                            // always return true. Full search rechecks after adding
                            // Wiki and graph rows from outside this snapshot.
                            if actual.as_deref() != Some(row.hash.as_str()) {
                                invalid.insert(hit.id);
                                continue;
                            }
                            e.insert(row)
                        }
                    };
                    if hit.hash.as_ref().is_some_and(|h| h != &row.hash) {
                        continue;
                    }
                    accepted_count += 1;
                    if vector {
                        row.vector_distance = Some(hit.score);
                        row.vector_rank = Some(accepted_count);
                    } else {
                        row.bm25_score = Some(hit.score);
                        row.bm25_rank = Some(accepted_count);
                    }
                    row.score += 1.0 / (60.0 + accepted_count as f64);
                    row.evidence = row.bm25_rank.is_some();
                    row.match_kind = if row.evidence { "keyword" } else { "candidate" }.into();
                    if accepted_count >= target {
                        break 'lane;
                    }
                }
                if exhausted {
                    break;
                }
            }
        }
        self.check()?;
        let mut results = accepted.into_values().collect::<Vec<_>>();
        results.sort_by(|a, b| b.score.total_cmp(&a.score).then(a.id.cmp(&b.id)));
        Ok(Batch {
            results,
            limited,
            semantic,
            vector_warning,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vector_and_lexical_refill_share_membership_and_do_not_inflate_fusion() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace {
            root: dir.path().canonicalize().unwrap(),
            db: dir.path().join("index.sqlite"),
        };
        let mut c = open(&ws.db).unwrap();
        let body = "marigold";
        for i in 0..=PAGE {
            let path = format!("doc-{i}.md");
            std::fs::write(ws.root.join(&path), body).unwrap();
            let ids = index_text(
                &mut c,
                &path,
                &files::hash(body),
                &local_chunks(body, &path, 1000),
            )
            .unwrap();
            put_vectors(&mut c, &path, "profile", &ids, &[vec![i as f32 + 1., 0.]]).unwrap();
        }
        let cancelled = AtomicBool::new(false);
        let live = format!("doc-{PAGE}.md");
        let catalogue = HashMap::from([(live.clone(), ("id".to_owned(), "My title".to_owned()))]);
        let query = Query {
            text: body,
            scope: None,
            recall: 1,
            vector: Some((&[0., 0.], "profile")),
            catalogue: Some(&catalogue),
            cancel: &cancelled,
        };
        let batch = query.collect(&ws).unwrap();
        assert!(
            !batch.limited && batch.semantic,
            "{:?}",
            batch.vector_warning
        );
        assert_eq!(batch.results.len(), 1);
        let hit = &batch.results[0];
        assert_eq!(hit.path, live);
        assert_eq!(hit.title.as_deref(), Some("My title"));
        assert_eq!(hit.document_id.as_deref(), Some("id"));
        assert_eq!((hit.bm25_rank, hit.vector_rank), (Some(1), Some(1)));
        assert_eq!(hit.score, 2. / 61.);
        let vector_only = Query {
            text: "unrelated",
            ..query
        }
        .collect(&ws)
        .unwrap();
        assert_eq!(vector_only.results[0].vector_rank, Some(1));
        assert!(!vector_only.results[0].evidence);
        let scoped = Query {
            scope: Some("doc-2.md"),
            ..query
        }
        .collect(&ws)
        .unwrap();
        assert!(scoped.results.is_empty() && scoped.semantic);
        let mismatch = Query {
            vector: Some((&[0., 0.], "changed")),
            ..query
        }
        .collect(&ws)
        .unwrap();
        assert!(!mismatch.semantic && mismatch.vector_warning.is_some());
        assert_eq!(mismatch.results[0].bm25_rank, Some(1));
        let timed = query.collect_before(&ws, Instant::now()).unwrap();
        assert!(timed.limited && timed.results.is_empty());
        std::fs::write(ws.root.join(&live), "edited").unwrap();
        assert!(query.collect(&ws).unwrap().results.is_empty());
    }

    #[test]
    fn capped_scan_warns_and_never_exposes_disallowed_rows() {
        let dir = tempfile::tempdir().unwrap();
        let ws = Workspace {
            root: dir.path().canonicalize().unwrap(),
            db: dir.path().join("index.sqlite"),
        };
        let mut c = open(&ws.db).unwrap();
        let body = "marigold";
        let chunks = local_chunks(body, "note.md", 1000);
        for i in 0..=MAX_CANDIDATES {
            index_text(&mut c, &format!("{i}.md"), &files::hash(body), &chunks).unwrap();
        }
        let catalogue = HashMap::from([(
            format!("{MAX_CANDIDATES}.md"),
            ("id".to_owned(), "last".to_owned()),
        )]);
        std::fs::write(ws.root.join(format!("{MAX_CANDIDATES}.md")), body).unwrap();
        let cancel = AtomicBool::new(false);
        let query = Query {
            text: body,
            scope: None,
            recall: 16,
            vector: None,
            catalogue: Some(&catalogue),
            cancel: &cancel,
        };
        let batch = query.collect(&ws).unwrap();
        assert!(batch.limited && batch.results.is_empty());
        let path = format!("{MAX_CANDIDATES}.md");
        let scoped = Query {
            scope: Some(&path),
            ..query
        }
        .collect(&ws)
        .unwrap();
        assert!(!scoped.limited);
        assert_eq!(scoped.results[0].path, path);
    }
}

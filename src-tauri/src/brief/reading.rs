//! Derive coverage from retained job receipts, never a second copy of user
//! text. A failed request cannot establish delivery. A topic's permission
//! does not transfer to the same note in a separate meeting or brief.
use super::{err, Document};
use rusqlite::params;
use serde::Serialize;
use serde_json::Value;
use std::{collections::BTreeSet, path::Path};

#[derive(Clone, Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Progress {
    pub(super) sent: BTreeSet<String>,
    pub(super) cited: BTreeSet<String>,
    pub(super) unknown: BTreeSet<String>,
    pub(super) stale: bool,
}

pub(super) fn progress(
    data: &Path,
    project: &str,
    doc: &Document,
    meeting: bool,
) -> Result<Progress, String> {
    let c = crate::assistant::open(data)?;
    let table = if meeting { "office_jobs" } else { "brief_jobs" };
    let mut out = Progress::default();
    let present: bool = c
        .query_row(
            "SELECT EXISTS (SELECT 1 FROM sqlite_master WHERE type='table' AND name=?)",
            [table],
            |r| r.get(0),
        )
        .map_err(err)?;
    if !present {
        return Ok(out);
    }
    let field = if meeting { "id" } else { "documentId" };
    // Query only jobs that used this specific source under this purpose.
    let sql=format!("SELECT j.job FROM {table} j WHERE json_extract(j.job,'$.projectId')=?1
        AND json_extract(j.job,'$.topic') IS NULL
        AND coalesce(json_extract(j.job,'$.staleSources'),0)=0
        AND json_extract(j.job,'$.status') != 'ready'
        AND EXISTS(SELECT 1 FROM json_each(j.job,'$.reports') r WHERE json_extract(r.value,'$.{field}')=?2)");
    let mut statement = c.prepare(&sql).map_err(err)?;
    let rows = statement
        .query_map(params![project, doc.document_id], |r| r.get::<_, String>(0))
        .map_err(err)?;
    let mut changed = false;
    for row in rows {
        let j: Value = serde_json::from_str(&row.map_err(err)?).map_err(err)?;
        let sent = j["status"] == "review";
        if !sent && j["attempts"].as_u64().unwrap_or_default() == 0 && j["status"] != "running" {
            continue;
        }
        for (idx, report) in j["reports"].as_array().into_iter().flatten().enumerate() {
            if report[field] != doc.document_id {
                continue;
            }
            if report["hash"] != doc.hash {
                changed = true;
                continue;
            }
            let key = if meeting {
                &report["excerptId"]
            } else {
                &report["id"]
            };
            let Some(ex) = doc.excerpts.iter().find(|e| {
                key == &e.id && report["text"] == e.text && report["startLine"] == e.start_line
            }) else {
                continue;
            };
            if !sent {
                out.unknown.insert(ex.id.clone());
                continue;
            }
            out.sent.insert(ex.id.clone());
            let sources = if meeting {
                &j["material"]["sources"]
            } else {
                &j["suggestions"]
            };
            let cited = sources.as_array().into_iter().flatten().any(|item| {
                if meeting {
                    item["citation"] == idx + 1
                        && item["documentId"] == doc.document_id
                        && item["excerpt"]
                            .as_str()
                            .is_some_and(|s| !s.is_empty() && ex.text.contains(s))
                } else {
                    item["evidence"].as_array().into_iter().flatten().any(|ev| {
                        ev["documentId"] == doc.document_id
                            && ev["hash"] == doc.hash
                            && ev["startLine"].as_u64().is_some_and(|n| {
                                (ex.start_line..=ex.end_line).contains(&(n as usize))
                            })
                            && ev["quote"]
                                .as_str()
                                .is_some_and(|s| !s.is_empty() && ex.text.contains(s))
                    })
                }
            });
            if cited {
                out.cited.insert(ex.id.clone());
            }
        }
    }
    // Short Markdown notes may offer both the full note and chapters.
    // Delivery of the full note covers all its chapters. A citation only
    // applies to its verified excerpt, never every chapter in the note.
    if let Some(whole) = doc.excerpts.first().filter(|r| r.id == "s1") {
        let sent = out.sent.contains(&whole.id);
        let unknown = out.unknown.contains(&whole.id);
        for part in doc.excerpts.iter().filter(|r| r.id.starts_with('h')) {
            if sent {
                out.sent.insert(part.id.clone());
            } else if unknown {
                out.unknown.insert(part.id.clone());
            }
        }
    }
    out.unknown.retain(|id| !out.sent.contains(id));
    out.stale = changed && out.sent.is_empty() && out.unknown.is_empty();
    Ok(out)
}

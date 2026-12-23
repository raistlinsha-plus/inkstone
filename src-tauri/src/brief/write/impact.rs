//! The existing journal is the association index. Join applied note patches
//! with their accepted suggestions on demand. Neither stale AI output nor
//! identity inferred from a title is a valid input for a new update.
use super::{
    ledger, locate, paragraphs, read_note, transact, validate_edit, Entry, Job, Paragraph,
};
use crate::{
    brief::{ranges, Evidence, Report},
    documents, files, library, maintenance, organization,
    wiki::topics::impact_publication,
};
use rusqlite::params;
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Impact {
    token: String,
    #[serde(skip)]
    receipt: String,
    #[serde(skip)]
    original_id: String,
    target_id: String,
    target_title: String,
    target_folder: String,
    target_hash: String,
    paragraph: Option<Paragraph>,
    topic: Option<Topic>,
    sources: Vec<Source>,
    can_keep: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Topic {
    page_id: String,
    title: String,
    previous: i64,
    revision: i64,
    stale: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    document_id: String,
    title: String,
    folder: String,
    hash: String,
    prior_line: usize,
    line: Option<usize>,
    text: Option<String>,
    excerpt_id: Option<String>,
    // A changed line is a comparison aid only. All evidence for a fresh
    // suggestion goes through the usual prepare -> review -> confirm flow.
    state: &'static str,
}

struct Current {
    title: String,
    folder: String,
    hash: String,
    lines: Vec<String>,
    excerpts: Vec<Paragraph>,
}

fn current(data: &Path, project: &str, document: &str, topic: bool) -> Option<Current> {
    let doc = library::get(data, document).ok()?;
    if doc.project_id != project || doc.status != "ready" {
        return None;
    }
    let file = if topic {
        let ws = documents::library_workspace(data, project).ok()?;
        documents::read(&ws, data, &doc.path).ok()?
    } else {
        read_note(data, project, document).ok()?
    };
    if file.missing || file.draft.is_some() || file.content.trim().is_empty() {
        return None;
    }
    Some(Current {
        title: doc.title,
        folder: organization::document_folder(&library::conn(data).ok()?, project, document)
            .ok()?,
        hash: file.hash,
        lines: file.content.lines().map(str::to_string).collect(),
        excerpts: if topic {
            vec![]
        } else {
            ranges(&file.content).1
        },
    })
}

fn original_report<'a>(job: &'a Job, e: &Evidence) -> Option<&'a Report> {
    job.reports.iter().find(|r| {
        e.start_line > 0
            && !e.quote.trim().is_empty()
            && r.document_id == e.document_id
            && r.hash == e.hash
            && e.start_line == e.end_line
            && r.start_line <= e.start_line
            && e.end_line <= r.end_line
            && r.text.lines().nth(e.start_line - r.start_line) == Some(e.quote.as_str())
    })
}

fn compare(current: &Current, report: &Report, evidence: &Evidence) -> Source {
    let old = evidence.start_line;
    let mut same = current
        .lines
        .iter()
        .enumerate()
        .filter(|(_, l)| **l == evidence.quote);
    let exact = same.next().map(|(i, _)| i + 1);
    let (state, line) = if same.next().is_some() || report.partial_line {
        ("ambiguous", None)
    } else if let Some(n) = exact {
        (if n == old { "same" } else { "moved" }, Some(n))
    } else if current.lines.len() == report.line_count
        && current
            .lines
            .get(old - 1)
            .is_some_and(|l| !l.trim().is_empty() && l.chars().count() <= 3000)
    {
        // Never use a fuzzy match or call this line a confirmed replacement.
        ("compare", Some(old))
    } else {
        ("missing", None)
    };
    let text = line.and_then(|n| current.lines.get(n - 1).cloned());
    let excerpt_id = line.and_then(|n| {
        current
            .excerpts
            .iter()
            .find(|ex| !ex.partial_line && ex.start_line <= n && n <= ex.end_line)
            .map(|ex| ex.id.clone())
    });
    Source {
        document_id: evidence.document_id.clone(),
        title: current.title.clone(),
        folder: current.folder.clone(),
        hash: current.hash.clone(),
        prior_line: old,
        line,
        text,
        excerpt_id,
        state,
    }
}

// No schema upgrade or creation on the editor's ordinary, no-receipt path.
fn journal(data: &Path) -> Result<Option<rusqlite::Connection>, String> {
    let path = data.join("assistant.sqlite3");
    if !path.try_exists().map_err(crate::brief::err)? {
        return Ok(None);
    }
    let db = maintenance::open_snapshot_db(&path)?;
    let has_writes: bool = db
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='brief_writes')",
            [],
            |r| r.get(0),
        )
        .map_err(crate::brief::err)?;
    if !has_writes {
        return Ok(None);
    }
    Ok(Some(db))
}

/// Invert accepted brief edits for space-level change review. Retired edits,
/// stale targets and private topic history must never be resolved by title.
pub(crate) fn dependencies(
    data: &Path,
    project: &str,
    hashes: &HashMap<String, String>,
) -> Result<HashSet<(String, String, bool)>, String> {
    let mut out = HashSet::new();
    let Some(db) = journal(data)? else {
        return Ok(out);
    };
    let mut stmt = db
        .prepare(
            "SELECT w.entry, j.job FROM brief_writes w JOIN brief_jobs j ON j.id=w.job
        WHERE j.project=? AND json_extract(w.entry,'$.receipt.status')='applied'
        AND json_extract(w.entry,'$.pending') IS NULL",
        )
        .map_err(crate::brief::err)?;
    let mut rows = stmt.query([project]).map_err(crate::brief::err)?;
    let mut publications = HashMap::new();
    while let Some(row) = rows.next().map_err(crate::brief::err)? {
        let entry: Entry =
            serde_json::from_str(&row.get::<_, String>(0).map_err(crate::brief::err)?)
                .map_err(crate::brief::err)?;
        let target = &entry.receipt.document_id;
        if entry.project != project || hashes.get(target) != Some(&entry.applied_hash) {
            continue;
        }
        let task = match entry.receipt.kind.as_str() {
            "tasks" => true,
            "note" => false,
            _ => continue,
        };
        let job: Job = serde_json::from_str(&row.get::<_, String>(1).map_err(crate::brief::err)?)
            .map_err(crate::brief::err)?;
        if job.id != entry.receipt.job_id
            || job.project_id != project
            || job.target_id != entry.target
            || job.stale_sources
            || job.status != "review"
            || !hashes.contains_key(&entry.target)
            || (!task && &entry.target != target)
        {
            continue;
        }
        let originals = if let Some(t) = job.topic.as_ref() {
            let publication = publications
                .entry((t.page_id.clone(), t.revision))
                .or_insert_with(|| {
                    impact_publication(data, project, t).map(|(_, _, _, sources)| sources)
                });
            let Some(sources) = publication.as_ref() else {
                continue;
            };
            if !sources
                .iter()
                .all(|source| hashes.contains_key(&source.document_id))
            {
                continue;
            }
            Some(sources)
        } else {
            None
        };
        for patch in entry.receipt.changes {
            if let Some(s) = job
                .suggestions
                .iter()
                .find(|s| s.paragraph_id == patch.paragraph_id)
            {
                for e in &s.evidence {
                    if originals.is_some_and(|sources| {
                        !sources.iter().any(|r| {
                            r.document_id == e.document_id
                                && r.hash == e.hash
                                && r.start_line <= e.start_line
                                && e.end_line <= r.end_line
                        })
                    }) {
                        continue;
                    }
                    if original_report(&job, e).is_some()
                        && hashes.get(&e.document_id).is_some_and(|h| h != &e.hash)
                    {
                        out.insert((e.document_id.clone(), target.clone(), task));
                    }
                }
            }
        }
    }
    Ok(out)
}

fn applied(data: &Path, project: &str, target: &str) -> Result<Vec<(Entry, Job)>, String> {
    let Some(db) = journal(data)? else {
        return Ok(vec![]);
    };
    let mut q = db
        .prepare(
            "SELECT w.entry, j.job FROM brief_writes w JOIN brief_jobs j ON j.id = w.job
        WHERE w.target=?1 AND j.project=?2
        AND json_extract(w.entry,'$.receipt.kind')='note'
        AND json_extract(w.entry,'$.receipt.status')='applied'
        AND json_extract(w.entry,'$.pending') IS NULL
        ORDER BY w.rowid DESC",
        )
        .map_err(crate::brief::err)?;
    let mut rows = q
        .query(params![target, project])
        .map_err(crate::brief::err)?;
    let mut out = vec![];
    while let Some(r) = rows.next().map_err(crate::brief::err)? {
        let raw: String = r.get(0).map_err(crate::brief::err)?;
        let input: String = r.get(1).map_err(crate::brief::err)?;
        let entry: Entry = serde_json::from_str(&raw).map_err(crate::brief::err)?;
        let job: Job = serde_json::from_str(&input).map_err(crate::brief::err)?;
        if !job.stale_sources
            && job.status == "review"
            && job.project_id == project
            && job.target_id == target
            && entry.project == project
            && entry.target == target
            && entry.receipt.document_id == target
            && entry.receipt.job_id == job.id
        {
            out.push((entry, job));
        }
    }
    Ok(out)
}

fn scan(data: &Path, project: &str, target: &str) -> Result<Vec<Impact>, String> {
    let entries = applied(data, project, target)?;
    if entries.is_empty() {
        return Ok(vec![]);
    }
    let file = read_note(data, project, target)?;
    let title = library::get(data, target)?.title;
    let folder = organization::document_folder(&library::conn(data)?, project, target)?;
    let all = paragraphs(&file.content);
    let mut out = vec![];
    let mut replaced = HashSet::new();
    let mut cache = HashMap::new();
    for (entry, job) in entries {
        let publication = job
            .topic
            .as_ref()
            .and_then(|p| impact_publication(data, project, p));
        let topic = match (&job.topic, &publication) {
            (None, _) => None,
            (Some(pinned), Some((title, revision, stale, _))) => Some(Topic {
                page_id: pinned.page_id.clone(),
                title: title.clone(),
                previous: pinned.revision,
                revision: *revision,
                stale: *stale,
            }),
            (Some(_), None) => continue, // revoked, unavailable or purged
        };
        for (patch, anchor) in entry.receipt.changes.iter().zip(&entry.anchors) {
            // Follow a chain of accepted rewrites backwards, retiring the
            // previous association while a later accepted revision is active.
            let superseded = replaced.contains(&(anchor.heading.clone(), patch.after.clone()));
            replaced.insert((anchor.heading.clone(), patch.before.clone()));
            if superseded {
                continue;
            }
            let Some(suggestion) = job
                .suggestions
                .iter()
                .find(|s| s.paragraph_id == patch.paragraph_id)
                .filter(|s| !s.evidence.is_empty() && validate_edit(s, &patch.after).is_ok())
            else {
                continue;
            };
            let unchanged = file.hash == entry.applied_hash;
            let paragraph = locate(&all, &anchor.heading, &patch.after, anchor.line, unchanged)
                .filter(|p| anchor.unique && !p.ambiguous)
                .cloned();
            let mut changed = topic
                .as_ref()
                .is_some_and(|t| t.previous != t.revision || t.stale);
            let mut checked = vec![];
            let mut sources = vec![];
            for e in &suggestion.evidence {
                let Some(report) = original_report(&job, e) else {
                    break;
                };
                if let Some((_, _, _, originals)) = &publication {
                    if !originals.iter().any(|r| {
                        r.document_id == e.document_id
                            && r.hash == e.hash
                            && r.start_line <= e.start_line
                            && r.end_line >= e.end_line
                            && r.quote.lines().nth(e.start_line - r.start_line)
                                == Some(e.quote.as_str())
                    }) {
                        break;
                    }
                }
                let Some(doc) = cache
                    .entry((e.document_id.clone(), topic.is_some()))
                    .or_insert_with(|| current(data, project, &e.document_id, topic.is_some()))
                    .as_ref()
                else {
                    break;
                };
                let source = compare(doc, report, e);
                // A change elsewhere in a plain note should not flag a paragraph
                // if the original literal evidence is still in its exact place.
                changed |= doc.hash != e.hash && source.state != "same";
                checked.push((&e.document_id, source.hash.clone()));
                sources.push(source);
            }
            if !changed || sources.len() != suggestion.evidence.len() {
                continue;
            }
            let token = files::hash(
                serde_json::to_vec(&(
                    &entry.receipt.id,
                    &patch.paragraph_id,
                    &file.hash,
                    &topic,
                    checked,
                ))
                .map_err(crate::brief::err)?,
            );
            if entry.reviews.get(&patch.paragraph_id) == Some(&token) {
                continue;
            }
            let can_keep = paragraph.is_some()
                && !topic.as_ref().is_some_and(|t| t.stale)
                && sources.iter().all(|s| s.line.is_some());
            out.push(Impact {
                token,
                receipt: entry.receipt.id.clone(),
                original_id: patch.paragraph_id.clone(),
                target_id: target.to_owned(),
                target_title: title.clone(),
                target_folder: folder.clone(),
                target_hash: file.hash.clone(),
                paragraph,
                topic: topic.clone(),
                sources,
                can_keep,
            });
        }
    }
    Ok(out)
}

// Lookup in both directions. A match in the selected inputs alone is not a
// link. Only an actually cited, adopted patch can lead back to a target.
fn related(data: &Path, project: &str, open: &str) -> Result<Vec<Impact>, String> {
    let Some(db) = journal(data)? else {
        return Ok(vec![]);
    };
    let mut q = db
        .prepare(
            "SELECT DISTINCT w.target FROM brief_writes w JOIN brief_jobs j ON w.job=j.id
         WHERE j.project=?1 AND json_extract(w.entry,'$.receipt.kind')='note'
         AND json_extract(w.entry,'$.receipt.status')='applied'
         AND json_extract(w.entry,'$.pending') IS NULL
         AND (w.target=?2 OR EXISTS(
             SELECT 1 FROM json_each(j.job,'$.reports') r
             WHERE json_extract(r.value,'$.documentId')=?2))
         ORDER BY w.target",
        )
        .map_err(crate::brief::err)?;
    let targets = q
        .query_map(params![project, open], |r| r.get::<_, String>(0))
        .map_err(crate::brief::err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(crate::brief::err)?;
    drop(q);
    drop(db);
    let mut rows = vec![];
    for target in targets {
        let checks = scan(data, project, &target);
        if target == open {
            rows.extend(checks?);
        } else if let Ok(checks) = checks {
            rows.extend(
                checks
                    .into_iter()
                    .filter(|row| row.sources.iter().any(|s| s.document_id == open)),
            );
        }
    }
    Ok(rows)
}

// Acknowledgement is not authorization. It only hides this version of the
// reminder. Recheck the journal, target, permissions and sources at click time.
fn keep(data: &Path, project: &str, target: &str, token: &str) -> Result<(), String> {
    let row = scan(data, project, target)?
        .into_iter()
        .find(|row| row.token == token && row.can_keep)
        .ok_or(
            "资料或简报已变化，请重新核对。 / The brief or sources changed. Check them again.",
        )?;
    let job_id = ledger::owner(data, &row.receipt)?;
    let mut entry = ledger::history(data, &job_id)?
        .into_iter()
        .find(|e| {
            e.receipt.id == row.receipt && e.receipt.status == "applied" && e.pending.is_none()
        })
        .ok_or("请重新核对回执。 / Check the receipt again.")?;
    entry.reviews.insert(row.original_id, row.token);
    ledger::put(data, &entry)
}

#[tauri::command]
pub async fn brief_impacts(
    state: tauri::State<'_, crate::AppState>,
    project_id: String,
    target_id: String,
) -> Result<Vec<Impact>, String> {
    let _permit = maintenance::mutation(&state.data_dir)?;
    related(&state.data_dir, &project_id, &target_id)
}

#[tauri::command]
pub async fn brief_keep_impact(
    state: tauri::State<'_, crate::AppState>,
    project_id: String,
    target_id: String,
    token: String,
) -> Result<(), String> {
    transact(&state.data_dir, |data| {
        keep(data, &project_id, &target_id, &token)
    })
}

#[cfg(test)]
mod tests;

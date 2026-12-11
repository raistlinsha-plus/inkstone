//! A second, independent confirmation for existing tracked Markdown tasks.
//! Search matches stay unbound until the user explicitly chooses a document,
//! stable task ID and field. Only successful receipts inform future ranking.
use super::*;
use crate::{
    brief::{store, Evidence, Suggestion},
    calendar::{
        self,
        tasks::{rows, Slot, TaskRow},
    },
    library, organization,
};
use std::collections::HashMap;

mod dates;
#[cfg(test)]
mod tests;

#[derive(Serialize, Deserialize, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reschedule {
    paragraph_id: String,
    task_id: String,
    field: String,
    value: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskCandidate {
    document_id: String,
    document_title: String,
    folder: String,
    expected_hash: String,
    title: String,
    #[serde(flatten)]
    change: Reschedule,
    before: String,
    quote: String,
    source_title: String,
    start_line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    slot: Option<Slot>,
    linked: bool,
}

fn linked(data: &Path, job: &Job) -> Result<HashSet<(String, String)>, String> {
    let c = store(data)?;
    let mut stmt=c.prepare(
        "SELECT DISTINCT json_extract(w.entry,'$.receipt.documentId'), json_extract(p.value,'$.taskId')
         FROM brief_writes w, json_each(w.entry,'$.receipt.changes') p
         WHERE w.target=? AND json_extract(w.entry,'$.project')=?
         AND json_extract(w.entry,'$.receipt.kind')='tasks'
         AND json_extract(w.entry,'$.receipt.status')='applied'
         AND json_extract(w.entry,'$.pending') IS NULL"
    ).map_err(|e|e.to_string())?;
    let q = stmt
        .query_map(rusqlite::params![job.target_id, job.project_id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .map_err(|e| e.to_string())?;
    q.collect::<rusqlite::Result<_>>()
        .map_err(|e| e.to_string())
}

struct Accepted<'a> {
    suggestion: &'a Suggestion,
    patch: &'a BriefPatch,
}

fn accepted<'a>(data: &Path, job: &'a Job, note: &'a Entry) -> Result<Vec<Accepted<'a>>, String> {
    let file = read_note(data, &job.project_id, &job.target_id)?;
    let unchanged = note.applied_hash == file.hash;
    let all = paragraphs(&file.content);
    let mut result = vec![];
    for (patch, anchor) in note.receipt.changes.iter().zip(&note.anchors) {
        if (!unchanged && !anchor.unique)
            || locate(&all, &anchor.heading, &patch.after, anchor.line, unchanged).is_none()
        {
            continue;
        }
        if let Some(suggestion) = job
            .suggestions
            .iter()
            .find(|s| s.paragraph_id == patch.paragraph_id)
        {
            result.push(Accepted { suggestion, patch });
        }
    }
    if result.is_empty() {
        return Err("简报的对应段落已有修改，请核对原笔记后再准备改期。".into());
    }
    Ok(result)
}

fn proposal<'a>(
    job: &Job,
    accepted: &[Accepted<'a>],
    row: &TaskRow,
    field: &str,
    before: &str,
) -> Option<(Reschedule, &'a Evidence)> {
    let mut result: Option<(Reschedule, &Evidence)> = None;
    for item in accepted {
        for evidence in &item.suggestion.evidence {
            let Some(value) = dates::proposed(
                &evidence.quote,
                &item.patch.after,
                row.title(),
                field,
                before,
            )
            .ok()?
            else {
                continue;
            };
            if value == before || result.as_ref().is_some_and(|(c, _)| c.value != value) {
                return None;
            }
            if result.is_none() {
                result = Some((
                    Reschedule {
                        paragraph_id: item.patch.paragraph_id.clone(),
                        task_id: row.id().into(),
                        field: field.into(),
                        value,
                    },
                    evidence,
                ));
            }
        }
    }
    let (change, evidence) = result?;
    // Do not let a full-line citation bypass a skipped paragraph that deals
    // specifically with this deadline. Conflicting selected excerpts also veto it.
    let mentions = |text: &str| dates::proposed(text, text, row.title(), field, before);
    for s in &job.suggestions {
        if !accepted
            .iter()
            .any(|a| a.patch.paragraph_id == s.paragraph_id)
            && mentions(&s.replacement).ok()?.is_some()
        {
            return None;
        }
    }
    for report in &job.reports {
        if mentions(&report.text)
            .ok()?
            .is_some_and(|value| value != change.value)
        {
            return None;
        }
    }
    Some((change, evidence))
}

fn candidates(
    data: &Path,
    job: &Job,
    entries: &[Entry],
    selected_doc: Option<&str>,
) -> Result<Vec<TaskCandidate>, String> {
    let note = entries
        .iter()
        .find(|e| e.receipt.kind == "note" && e.receipt.status == "applied")
        .ok_or("请先采纳简报建议，再单独核对相关任务。")?;
    current_sources(data, job)?;
    let approved = accepted(data, job, note)?;
    let linked = linked(data, job)?;
    let view = calendar::refresh(data, &job.project_id)?;
    let conn = library::conn(data)?;
    let mut counts = HashMap::new();
    for row in view.documents.iter().flat_map(|d| &d.task_rows) {
        *counts
            .entry(row.id().to_ascii_lowercase())
            .or_insert(0usize) += 1;
    }
    let mut out = vec![];
    for doc in view
        .documents
        .iter()
        .filter(|d| !d.task_rows.is_empty() && selected_doc.is_none_or(|id| id == d.document_id))
    {
        let id = &doc.document_id;
        let Ok(file) = read_note(data, &job.project_id, id) else {
            continue;
        };
        if file.hash != doc.hash {
            continue;
        }
        let folder = organization::document_folder(&conn, &job.project_id, id)?;
        let starts = offsets(&file.content);
        for row in &doc.task_rows {
            if counts.get(&row.id().to_ascii_lowercase()) != Some(&1) {
                continue;
            }
            for field in ["due", "followOn"] {
                let Some(before) = row.date_field(field) else {
                    continue;
                };
                if row.date_range(&file.content, &starts, field).is_none() {
                    continue;
                }
                if entries.iter().any(|e| {
                    e.receipt.document_id == *id
                        && e.receipt.kind == "tasks"
                        && e.receipt.changes.iter().any(|p| {
                            p.task_id.as_deref() == Some(row.id())
                                && p.field.as_deref() == Some(field)
                        })
                }) {
                    continue;
                }
                let Some((change, evidence)) = proposal(job, &approved, row, field, before) else {
                    continue;
                };
                out.push(TaskCandidate {
                    document_id: id.clone(),
                    document_title: doc.title.clone(),
                    folder: folder.clone(),
                    expected_hash: file.hash.clone(),
                    title: row.title().into(),
                    change,
                    before: before.to_owned(),
                    quote: evidence.quote.clone(),
                    source_title: evidence.title.clone(),
                    start_line: evidence.start_line,
                    slot: row.slot().cloned(),
                    linked: linked.contains(&(id.clone(), row.id().into())),
                });
            }
        }
    }
    out.sort_by(|a, b| {
        b.linked
            .cmp(&a.linked)
            .then_with(|| a.folder.cmp(&b.folder))
            .then_with(|| a.document_title.cmp(&b.document_title))
    });
    Ok(out)
}

fn list(data: &Path, job_id: &str) -> Result<Vec<TaskCandidate>, String> {
    let entries = history(data, job_id)?;
    candidates(data, &get(data, job_id)?, &entries, None)
}

fn modify(file: &FileData, changes: &[BriefPatch], undo: bool) -> Result<(String, usize), String> {
    let current = rows(&file.content);
    let starts = offsets(&file.content);
    let mut edits = vec![];
    for patch in changes {
        let id = patch.task_id.as_deref().ok_or("任务标识缺失")?;
        let field = patch.field.as_deref().ok_or("日期字段缺失")?;
        let (before, after) = if undo {
            (&patch.after, &patch.before)
        } else {
            (&patch.before, &patch.after)
        };
        let range = current
            .iter()
            .find(|r| r.id() == id && r.date_field(field) == Some(before))
            .and_then(|r| r.date_range(&file.content, &starts, field));
        if let Some(range) = range {
            edits.push((range, after.as_str()));
        } else if !undo {
            return Err("任务已变化、已完成或标识重复，请重新核对。".into());
        }
    }
    if edits.is_empty() {
        return Err("原任务或日期已有变化，未覆盖现值。请打开任务核对。".into());
    }
    let skipped = changes.len() - edits.len();
    Ok((replace(&file.content, edits)?, skipped))
}

pub(super) fn reverse(
    data: &Path,
    entry: &Entry,
    file: &FileData,
) -> Result<(String, usize), String> {
    // Dates can return to an earlier value. A matching date alone does not
    // authorize undoing an older week over a more recent confirmation.
    let conn = store(data)?;
    let mut stmt = conn
        .prepare(
            "SELECT DISTINCT json_extract(p.value,'$.taskId'),json_extract(p.value,'$.field')
         FROM brief_writes w, json_each(w.entry,'$.receipt.changes') p
         WHERE w.rowid > (SELECT rowid FROM brief_writes WHERE id=?)
         AND json_extract(w.entry,'$.project')=? AND json_extract(w.entry,'$.receipt.documentId')=?
         AND json_extract(w.entry,'$.receipt.kind')='tasks'
         AND json_extract(w.entry,'$.receipt.status')!='undone'",
        )
        .map_err(|e| e.to_string())?;
    let newer = stmt
        .query_map(
            rusqlite::params![entry.receipt.id, entry.project, entry.receipt.document_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|e| e.to_string())?
        .collect::<rusqlite::Result<HashSet<(Option<String>, Option<String>)>>>()
        .map_err(|e| e.to_string())?;
    let eligible: Vec<_> = entry
        .receipt
        .changes
        .iter()
        .filter(|p| !newer.contains(&(p.task_id.clone(), p.field.clone())))
        .cloned()
        .collect();
    if eligible.is_empty() {
        return Err("同一任务有更晚的改期，请先撤销后一次改期。".into());
    }
    let (content, skipped) = modify(file, &eligible, true)?;
    Ok((
        content,
        skipped + entry.receipt.changes.len() - eligible.len(),
    ))
}

fn reschedule(
    data: &Path,
    job_id: &str,
    doc_id: &str,
    expected: &str,
    mut changes: Vec<Reschedule>,
) -> Result<WriteReceipt, String> {
    let job = get(data, job_id)?;
    changes.sort_by(|a, b| (&a.task_id, &a.field).cmp(&(&b.task_id, &b.field)));
    let key = confirmation(job_id, doc_id, expected, &changes)?;
    let entries = history(data, job_id)?;
    if let Some(e) = entries.iter().find(|e| e.key == key) {
        return Ok(e.receipt.clone());
    }
    if changes.is_empty()
        || changes
            .windows(2)
            .any(|p| p[0].task_id == p[1].task_id && p[0].field == p[1].field)
    {
        return Err("请选择要改期的任务，每个日期只能确认一次。".into());
    }
    let eligible = candidates(data, &job, &entries, Some(doc_id))?;
    let file = read_note(data, &job.project_id, doc_id)?;
    if file.hash != expected {
        return Err("CONFLICT:任务所在笔记已有新编辑，请重新核对。".into());
    }
    let mut patches = vec![];
    for c in changes {
        let item = eligible
            .iter()
            .find(|a| {
                a.expected_hash == expected
                    && a.change.task_id == c.task_id
                    && a.change.field == c.field
                    && a.change.paragraph_id == c.paragraph_id
                    && a.change.value == c.value
            })
            .ok_or("任务或依据已变化，请检查日期、完成状态和重复标识。")?;
        patches.push(BriefPatch {
            paragraph_id: c.paragraph_id,
            task_id: Some(c.task_id),
            title: Some(item.title.clone()),
            field: Some(c.field),
            before: item.before.clone(),
            after: c.value,
        });
    }
    let (content, _) = modify(&file, &patches, false)?;
    let title = library::get(data, doc_id)?.title;
    let entry = Entry::new(&job, doc_id, &title, "tasks", key, patches);
    current_sources(data, &job)?;
    record(data, entry, &file, &content, None)
}

#[tauri::command]
pub async fn brief_tasks(
    state: tauri::State<'_, AppState>,
    job_id: String,
) -> Result<Vec<TaskCandidate>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || transact(&data, |d| list(d, &job_id)))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn brief_reschedule(
    state: tauri::State<'_, AppState>,
    job_id: String,
    document_id: String,
    expected_hash: String,
    changes: Vec<Reschedule>,
) -> Result<WriteReceipt, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        transact(&data, |d| {
            reschedule(d, &job_id, &document_id, &expected_hash, changes)
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

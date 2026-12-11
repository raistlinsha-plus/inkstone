//! Confirmed brief edits. Never let the client supply a file path, the original
//! text, an arbitrary source range, or a replacement for the whole document.
use super::{
    current_sources, get, is_running, paragraphs, read_note, validate_edit, Job, Paragraph,
};
use crate::{files, models::FileData, AppState};
use ledger::{history, record, transact, Entry};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, ops::Range, path::Path};

pub(crate) mod impact;
mod ledger;
pub(super) use ledger::validate_entries;
pub(crate) mod tasks;
#[cfg(test)]
pub(super) mod tests;

#[derive(Clone, Serialize, Deserialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BriefPatch {
    paragraph_id: String,
    pub(super) before: String,
    pub(super) after: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    field: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    title: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct WriteReceipt {
    pub(super) id: String,
    job_id: String,
    document_id: String,
    document_title: String,
    kind: String,
    pub(super) status: String,
    pub(super) changes: Vec<BriefPatch>,
    #[serde(skip_serializing_if = "Option::is_none")]
    warning: Option<String>,
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Edit {
    pub(super) paragraph_id: String,
    pub(super) replacement: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BriefReview {
    target_hash: String,
    conflicts: Vec<Conflict>,
    receipts: Vec<WriteReceipt>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Conflict {
    paragraph_id: String,
    current: String,
}

#[derive(Clone, Serialize, Deserialize)]
struct Anchor {
    heading: String,
    line: usize,
    unique: bool,
}

fn locate<'a>(
    all: &'a [Paragraph],
    heading: &str,
    text: &str,
    line: usize,
    unchanged: bool,
) -> Option<&'a Paragraph> {
    let mut matches = all
        .iter()
        .filter(|p| p.heading == heading && p.text == text && (!unchanged || p.start_line == line));
    let first = matches.next()?;
    matches.next().is_none().then_some(first)
}

fn original<'a>(
    job: &Job,
    file: &FileData,
    all: &'a [Paragraph],
    p: &Paragraph,
) -> Option<&'a Paragraph> {
    let unchanged = file.hash == job.target_hash;
    if !unchanged && p.ambiguous {
        return None;
    }
    locate(all, &p.heading, &p.text, p.start_line, unchanged)
}

fn review(data: &Path, job_id: &str) -> Result<BriefReview, String> {
    let job = get(data, job_id)?;
    let receipts = receipts(data, job_id)?;
    if receipts.iter().any(|r| r.kind == "note") {
        // Undo must remain available even after a source disappears.
        return Ok(BriefReview {
            target_hash: job.target_hash,
            conflicts: vec![],
            receipts,
        });
    }
    let file = read_note(data, &job.project_id, &job.target_id)?;
    let all = paragraphs(&file.content);
    let conflicts = job
        .paragraphs
        .iter()
        .filter(|p| {
            job.suggestions.iter().any(|s| s.paragraph_id == p.id)
                && original(&job, &file, &all, p).is_none()
        })
        .map(|p| {
            let current = all
                .iter()
                .find(|q| q.start_line == p.start_line && q.heading == p.heading)
                .map(|q| q.text.clone())
                .unwrap_or_default();
            Conflict {
                paragraph_id: p.id.clone(),
                current,
            }
        })
        .collect();
    Ok(BriefReview {
        target_hash: file.hash,
        conflicts,
        receipts,
    })
}

// Keep source byte offsets. Splitting and joining Markdown could change CRLF,
// the final newline, or whitespace inside unrelated code and image blocks.
fn offsets(content: &str) -> Vec<usize> {
    std::iter::once(0)
        .chain(content.match_indices('\n').map(|(i, _)| i + 1))
        .collect()
}

fn span(content: &str, starts: &[usize], p: &Paragraph) -> Result<Range<usize>, String> {
    let start = *starts
        .get(p.start_line.saturating_sub(1))
        .ok_or("无法定位原段落")?;
    let end = start + p.text.len();
    if content.get(start..end) != Some(&p.text) {
        return Err("原段落已变化，请重新核对。".into());
    }
    Ok(start..end)
}

fn replace(content: &str, mut edits: Vec<(Range<usize>, &str)>) -> Result<String, String> {
    edits.sort_by_key(|(range, _)| range.start);
    let mut result = String::with_capacity(content.len());
    let mut pos = 0;
    for (range, text) in edits {
        result.push_str(
            content
                .get(pos..range.start)
                .ok_or("修改范围重叠，请重新核对。")?,
        );
        result.push_str(text);
        pos = range.end;
    }
    result.push_str(content.get(pos..).ok_or("修改范围超过原文。")?);
    Ok(result)
}

fn confirmation(
    job_id: &str,
    doc_id: &str,
    expected: &str,
    changes: &impl Serialize,
) -> Result<String, String> {
    serde_json::to_vec(&(job_id, doc_id, expected, changes))
        .map(files::hash)
        .map_err(|e| e.to_string())
}

pub(super) fn apply(
    data: &Path,
    job_id: &str,
    expected: &str,
    mut changes: Vec<Edit>,
) -> Result<WriteReceipt, String> {
    let job = get(data, job_id)?;
    changes.sort_by(|a, b| a.paragraph_id.cmp(&b.paragraph_id));
    let key = confirmation(job_id, &job.target_id, expected, &changes)?;
    if let Some(old) = history(data, job_id)?
        .into_iter()
        .find(|e| e.receipt.kind == "note")
    {
        return if old.key == key {
            Ok(old.receipt)
        } else {
            Err("此简报已有回执，请先查看原来的结果。".into())
        };
    }
    if job.status != "review" || changes.is_empty() || changes.len() > job.suggestions.len() {
        return Err("请先选择要应用的简报建议。".into());
    }
    current_sources(data, &job)?;
    let file = read_note(data, &job.project_id, &job.target_id)?;
    if file.hash != expected {
        return Err("CONFLICT:简报已有新编辑，请再次核对所选段落。".into());
    }
    let all = paragraphs(&file.content);
    let starts = offsets(&file.content);
    let mut seen = HashSet::new();
    let mut selected = Vec::new();
    for change in &changes {
        let id = &change.paragraph_id;
        let suggestion = job
            .suggestions
            .iter()
            .find(|s| &s.paragraph_id == id)
            .ok_or("建议不存在")?;
        let p = job
            .paragraphs
            .iter()
            .find(|p| &p.id == id)
            .ok_or("原段落不存在")?;
        if !seen.insert(id) || change.replacement == p.text {
            return Err("所选段落重复或没有变化。".into());
        }
        validate_edit(suggestion, &change.replacement)?;
        let found = original(&job, &file, &all, p)
            .ok_or("CONFLICT:所选段落有手改或无法唯一定位，请保留手稿。")?;
        let range = span(&file.content, &starts, found)?;
        selected.push((found, range, change));
    }
    selected.sort_by_key(|(_, r, _)| r.start);
    let result = replace(
        &file.content,
        selected
            .iter()
            .map(|(_, r, c)| (r.clone(), c.replacement.as_str()))
            .collect(),
    )?;
    let updated = paragraphs(&result);
    let mut line_delta = 0isize;
    let mut anchors = vec![];
    let mut patches = vec![];
    for (found, _, c) in selected {
        let line = found.start_line.saturating_add_signed(line_delta);
        if locate(&updated, &found.heading, &c.replacement, line, true).is_none() {
            return Err("请将建议改为一个普通段落，保留原来的标题与格式。".into());
        }
        line_delta += c.replacement.matches('\n').count() as isize
            - found.text.matches('\n').count() as isize;
        anchors.push(Anchor {
            heading: found.heading.clone(),
            line,
            unique: locate(&updated, &found.heading, &c.replacement, line, false).is_some(),
        });
        patches.push(BriefPatch {
            paragraph_id: c.paragraph_id.clone(),
            before: found.text.clone(),
            after: c.replacement.clone(),
            ..Default::default()
        });
    }
    let mut entry = Entry::new(
        &job,
        &job.target_id,
        &job.target_title,
        "note",
        key,
        patches,
    );
    entry.anchors = anchors;
    record(data, entry, &file, &result, None)
}

fn reverse_note(entry: &Entry, file: &FileData) -> Result<(String, usize), String> {
    let all = paragraphs(&file.content);
    let starts = offsets(&file.content);
    let unchanged = entry.applied_hash == file.hash;
    let mut edits = vec![];
    for (anchor, patch) in entry.anchors.iter().zip(&entry.receipt.changes) {
        if !unchanged && !anchor.unique {
            continue;
        }
        if let Some(found) = locate(&all, &anchor.heading, &patch.after, anchor.line, unchanged) {
            edits.push((span(&file.content, &starts, found)?, patch.before.as_str()));
        }
    }
    if edits.is_empty() {
        return Err("原位置已有修改，未撤销。请在回执中查看并复制原文。".into());
    }
    let skipped = entry.receipt.changes.len() - edits.len();
    Ok((replace(&file.content, edits)?, skipped))
}

pub(super) fn undo(
    data: &Path,
    receipt_id: &str,
    keep_task_dates: bool,
) -> Result<WriteReceipt, String> {
    let job_id = ledger::owner(data, receipt_id)?;
    let entries = history(data, &job_id)?;
    let entry = entries
        .iter()
        .find(|e| e.receipt.id == receipt_id)
        .ok_or("未找到写入回执，请先核对磁盘文件。")?;
    let receipt = &entry.receipt;
    match receipt.status.as_str() {
        "undone" => return Ok(receipt.clone()),
        "applied" => {}
        _ => return Err("写入结果不明，请先核对磁盘文件。".into()),
    }
    if receipt.kind == "note"
        && !keep_task_dates
        && entries
            .iter()
            .any(|e| e.receipt.kind == "tasks" && e.receipt.status != "undone")
    {
        return Err("请先撤销相关任务改期，或确认保留新日期。".into());
    }
    let file = read_note(data, &entry.project, &receipt.document_id)?;
    let (content, skipped) = match receipt.kind.as_str() {
        "note" => reverse_note(entry, &file)?,
        "tasks" => tasks::reverse(data, entry, &file)?,
        _ => return Err("此类型的回执无法在当前版本中撤销。".into()),
    };
    let warning = (skipped > 0).then(|| format!("保留了 {skipped} 处后续修改，其余内容已撤销。"));
    record(data, entry.clone(), &file, &content, warning)
}

pub(super) fn receipts(data: &Path, job_id: &str) -> Result<Vec<WriteReceipt>, String> {
    Ok(history(data, job_id)?
        .into_iter()
        .map(|e| e.receipt)
        .collect())
}

#[tauri::command]
pub fn brief_review(
    state: tauri::State<'_, AppState>,
    job_id: String,
) -> Result<BriefReview, String> {
    transact(&state.data_dir, |data| review(data, &job_id))
}

#[tauri::command]
pub fn brief_apply(
    state: tauri::State<'_, AppState>,
    job_id: String,
    expected_hash: String,
    changes: Vec<Edit>,
) -> Result<WriteReceipt, String> {
    transact(&state.data_dir, |data| {
        apply(data, &job_id, &expected_hash, changes)
    })
}

#[tauri::command]
pub fn brief_undo(
    state: tauri::State<'_, AppState>,
    receipt_id: String,
    keep_task_dates: Option<bool>,
) -> Result<WriteReceipt, String> {
    transact(&state.data_dir, |data| {
        undo(data, &receipt_id, keep_task_dates.unwrap_or(false))
    })
}

#[tauri::command]
pub fn brief_receipts(
    state: tauri::State<'_, AppState>,
    job_id: String,
) -> Result<Vec<WriteReceipt>, String> {
    transact(&state.data_dir, |data| receipts(data, &job_id))
}

#[tauri::command]
pub fn brief_forget(state: tauri::State<'_, AppState>, job_id: String) -> Result<(), String> {
    transact(&state.data_dir, |data| {
        let job = get(data, &job_id)?;
        if is_running(&state, &job) {
            return Err("请先停止正在生成的简报。".into());
        }
        ledger::forget(data, &job_id)
    })
}

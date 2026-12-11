//! One confirmed, source-bounded request creates an immutable set of proposals.
//! The writer separately confirms each selected change against the current file.
use crate::{
    assistant_sources::{Selection, TopicScope},
    documents, library, maintenance,
    models::{FileData, Provider},
    AppState,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::atomic::Ordering};
use tauri::State;

pub(crate) mod lifecycle;
mod model;
mod ranges;
mod reading;
#[cfg(test)]
mod tests;
pub(crate) mod write;
use model::{payload, validate_edit};
use ranges::{paragraphs, ranges};

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Paragraph {
    id: String,
    #[serde(default)]
    partial_line: bool,
    #[serde(default)]
    ambiguous: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    start_char: Option<usize>,
    heading: String,
    start_line: usize,
    end_line: usize,
    text: String,
}

#[derive(Clone, Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Document {
    document_id: String,
    title: String,
    hash: String,
    line_count: usize,
    paragraphs: Vec<Paragraph>,
    excerpts: Vec<Paragraph>,
    progress: reading::Progress,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Selected {
    document_id: String,
    hash: String,
    excerpt_id: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Input {
    project_id: String,
    target_id: String,
    target_hash: String,
    paragraph_ids: Vec<String>,
    documents: Vec<Selected>,
    topic: Option<TopicScope>,
    brief: String,
    english: bool,
}

#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    id: String,
    #[serde(default)]
    partial_line: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    start_char: Option<usize>,
    document_id: String,
    title: String,
    hash: String,
    line_count: usize,
    heading: String,
    start_line: usize,
    end_line: usize,
    text: String,
}

#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Evidence {
    document_id: String,
    title: String,
    hash: String,
    start_line: usize,
    end_line: usize,
    quote: String,
}

#[derive(Clone, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Suggestion {
    paragraph_id: String,
    replacement: String,
    evidence: Vec<Evidence>,
}

#[derive(Clone, Default, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Job {
    id: String,
    project_id: String,
    target_id: String,
    target_title: String,
    target_hash: String,
    paragraphs: Vec<Paragraph>,
    reports: Vec<Report>,
    topic: Option<TopicScope>,
    topic_title: Option<String>,
    excluded_target: bool,
    omitted_quotes: usize,
    brief: String,
    english: bool,
    model: String,
    recipient: String,
    profile: String,
    status: String,
    attempts: u32,
    request_id: Option<String>,
    suggestions: Vec<Suggestion>,
    unresolved: Vec<String>,
    stale_sources: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Summary {
    id: String,
    project_id: String,
    target_id: String,
    target_title: String,
    brief: String,
    status: String,
    note_status: Option<String>,
}

fn store(data: &Path) -> Result<Connection, String> {
    let c = crate::assistant::open(data)?;
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS brief_jobs (
        id TEXT PRIMARY KEY, project TEXT NOT NULL, job TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS brief_jobs_project ON brief_jobs(project);
    CREATE TABLE IF NOT EXISTS brief_writes(
        id TEXT PRIMARY KEY, job TEXT NOT NULL, target TEXT NOT NULL,
        confirmation TEXT NOT NULL UNIQUE, entry TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS brief_write_job ON brief_writes(job);
    CREATE INDEX IF NOT EXISTS brief_write_target ON brief_writes(target);",
    )
    .map_err(err)?;
    Ok(c)
}

fn get(data: &Path, id: &str) -> Result<Job, String> {
    let row: String = store(data)?
        .query_row("SELECT job FROM brief_jobs WHERE id=?", [id], |r| r.get(0))
        .map_err(|_| "简报记录不可用 / Brief unavailable")?;
    serde_json::from_str(&row).map_err(err)
}

fn is_running(state: &AppState, j: &Job) -> bool {
    j.status == "running"
        && j.request_id.is_some()
        && state
            .chat_request
            .lock()
            .is_ok_and(|id| *id == j.request_id)
}

fn read_note(data: &Path, project: &str, id: &str) -> Result<FileData, String> {
    Selection {
        project_id: Some(project.into()),
        document_ids: vec![id.into()],
        ..Default::default()
    }
    .validate()?;
    crate::organization::check_destination(&library::conn(data)?, project, "")?;
    let doc = library::get(data, id)?;
    if doc.project_id != project
        || doc.status != "ready"
        || !crate::assistant::tasks::is_task_note(&doc.path)
    {
        return Err(
            "请在同一空间选择就绪的 Markdown 笔记 / Select a ready Markdown note in this space"
                .into(),
        );
    }
    let file = documents::read(
        &documents::library_workspace(data, project)?,
        data,
        &doc.path,
    )?;
    if file.missing || file.content.trim().is_empty() {
        return Err("笔记缺失或为空 / Note missing or empty".into());
    }
    if file.draft.is_some() {
        return Err("笔记有未处理的恢复草稿，请先回编辑器处理 / Resolve the recovery draft in the editor first".into());
    }
    Ok(file)
}

fn document(data: &Path, project: &str, id: &str) -> Result<Document, String> {
    let file = read_note(data, project, id)?;
    let (paragraphs, excerpts) = ranges(&file.content);
    Ok(Document {
        document_id: id.into(),
        title: library::get(data, id)?.title,
        hash: file.hash,
        line_count: file.content.lines().count(),
        paragraphs,
        excerpts,
        progress: Default::default(),
    })
}

#[tauri::command]
pub(crate) fn brief_document(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
    office: Option<bool>,
) -> Result<Document, String> {
    let _permit = maintenance::mutation(&state.data_dir)?;
    let mut doc = document(&state.data_dir, &project_id, &document_id)?;
    doc.progress = reading::progress(&state.data_dir, &project_id, &doc, office.unwrap_or(false))?;
    Ok(doc)
}

// The UI submits only identifiers. Resolve the chosen range again from the
// current document instead of accepting model input supplied by the WebView.
pub(crate) struct MeetingExcerpt {
    pub title: String,
    pub hash: String,
    pub key: String,
    pub text: String,
    pub start_line: usize,
    pub end_line: usize,
    pub start_char: Option<usize>,
    pub total: usize,
}

pub(crate) fn meeting_excerpt(
    data: &Path,
    project: &str,
    id: &str,
    selection: Option<(&str, &str)>,
) -> Result<MeetingExcerpt, String> {
    let d = document(data, project, id)?;
    let range = match selection {
        Some((hash, key)) if hash == d.hash => d.excerpts.into_iter().find(|e| e.id==key),
        Some(_) => None,
        None => d.excerpts.into_iter().next(),
    }.ok_or("资料已变化或没有完整节选，请重新选材 / Source changed or no complete excerpt. Check the selection.")?;
    Ok(MeetingExcerpt {
        title: d.title,
        hash: d.hash,
        key: range.id,
        text: range.text,
        start_line: range.start_line,
        end_line: range.end_line,
        start_char: range.start_char,
        total: d.line_count,
    })
}

#[derive(Default)]
struct Sources {
    reports: Vec<Report>,
    topic_title: Option<String>,
    excluded_target: bool,
    omitted_quotes: usize,
}

fn sources(
    data: &Path,
    project: &str,
    target: &str,
    docs: &[Selected],
    topic: Option<&TopicScope>,
) -> Result<Sources, String> {
    let selection = Selection {
        project_id: Some(project.into()),
        document_ids: docs.iter().map(|d| d.document_id.clone()).collect(),
        topic: topic.cloned(),
        ..Default::default()
    };
    selection.validate()?;
    let mut out = Sources::default();
    if let Some(topic) = topic {
        let (title, refs) = crate::wiki::topic_evidence(data, project, topic)?;
        out.topic_title = Some(title);
        for (index, r) in refs.into_iter().enumerate() {
            if r.document_id == target {
                out.excluded_target = true;
                continue;
            }
            if out.reports.len() >= 5 || r.quote.chars().count() > 3000 {
                out.omitted_quotes += 1;
                continue;
            }
            // Published topics may cite read-only imports. The topic authority
            // already checked each original in the same managed space.
            let doc = library::get(data, &r.document_id)?;
            let file = documents::read(
                &documents::library_workspace(data, project)?,
                data,
                &doc.path,
            )?;
            if doc.project_id != project
                || doc.status != "ready"
                || file.missing
                || file.draft.is_some()
                || file.hash != r.hash
            {
                return Err("专题引文已变化 / Topic evidence changed".into());
            }
            out.reports.push(Report {
                id: format!("q{}", index + 1),
                partial_line: r.start_char.is_some(),
                start_char: r.start_char,
                document_id: r.document_id,
                title: r.title,
                hash: r.hash,
                line_count: file.content.lines().count(),
                heading: String::new(),
                start_line: r.start_line,
                end_line: r.end_line,
                text: r.quote,
            });
        }
    } else {
        for d in docs {
            if d.document_id == target {
                return Err(
                    "简报本身不能作为新依据 / Choose a source other than the target".into(),
                );
            }
            let note = document(data, project, &d.document_id)?;
            if note.hash != d.hash {
                return Err("资料已变化，请重新选择 / Source changed. Select it again.".into());
            }
            let e = note
                .excerpts
                .into_iter()
                .find(|x| x.id == d.excerpt_id)
                .ok_or("节选已变化，请重新选择 / Select an excerpt again")?;
            out.reports.push(Report {
                id: e.id,
                partial_line: e.partial_line,
                start_char: e.start_char,
                document_id: note.document_id,
                title: note.title,
                hash: note.hash,
                line_count: note.line_count,
                heading: e.heading,
                start_line: e.start_line,
                end_line: e.end_line,
                text: e.text,
            });
        }
    }
    if out.reports.is_empty() {
        return Err("请补选简报以外的独立依据 / Select a source independent of the target".into());
    }
    Ok(out)
}

fn current_sources(data: &Path, j: &Job) -> Result<(), String> {
    if j.stale_sources {
        return Err(
            "相关资料已删除，请重新选材 / A related note was removed. Select sources again.".into(),
        );
    }
    let docs = if j.topic.is_some() {
        Vec::new()
    } else {
        j.reports
            .iter()
            .map(|r| Selected {
                document_id: r.document_id.clone(),
                hash: r.hash.clone(),
                excerpt_id: r.id.clone(),
            })
            .collect()
    };
    let now = sources(data, &j.project_id, &j.target_id, &docs, j.topic.as_ref())?;
    // v1.8.0 receipts did not store columns for long lines. The excerpt ID,
    // document hash, text and line range must still agree byte for byte.
    let mut now = now;
    for (latest, prior) in now.reports.iter_mut().zip(&j.reports) {
        if prior.start_char.is_none() {
            latest.start_char = None;
        }
    }
    if now.reports != j.reports || now.topic_title != j.topic_title {
        return Err("资料或专题已变化，请重新选择 / Sources changed. Select them again.".into());
    }
    Ok(())
}

fn plan(data: &Path, input: Input, provider: &Provider) -> Result<Job, String> {
    let _permit = maintenance::mutation(data)?;
    if !(1..=1500).contains(&input.brief.trim().chars().count()) {
        return Err("请填写 1–1500 字的更新要求 / Enter 1–1500 characters".into());
    }
    if !(1..=20).contains(&input.paragraph_ids.len()) {
        return Err("请选择 1–20 个普通段落 / Select 1–20 plain paragraphs".into());
    }
    let target = document(data, &input.project_id, &input.target_id)?;
    let chosen: Vec<_> = target
        .paragraphs
        .into_iter()
        .filter(|p| input.paragraph_ids.contains(&p.id))
        .collect();
    if target.hash != input.target_hash || chosen.len() != input.paragraph_ids.len() {
        return Err("目标段落已变化，请重新选择 / Target changed. Select paragraphs again.".into());
    }
    let sources = sources(
        data,
        &input.project_id,
        &input.target_id,
        &input.documents,
        input.topic.as_ref(),
    )?;
    let j = Job {
        id: uuid::Uuid::new_v4().to_string(),
        project_id: input.project_id,
        target_id: target.document_id,
        target_title: target.title,
        target_hash: target.hash,
        paragraphs: chosen,
        reports: sources.reports,
        topic: input.topic,
        topic_title: sources.topic_title,
        excluded_target: sources.excluded_target,
        omitted_quotes: sources.omitted_quotes,
        brief: input.brief.trim().into(),
        english: input.english,
        model: provider.model.clone(),
        recipient: reqwest::Url::parse(&provider.base_url)
            .map(|u| u.origin().ascii_serialization())
            .unwrap_or_default(),
        profile: crate::providers::fingerprint(provider),
        status: "ready".into(),
        ..Default::default()
    };
    payload(&j, provider)?;
    store(data)?
        .execute(
            "INSERT INTO brief_jobs(id,project,job) VALUES(?,?,?)",
            params![j.id, j.project_id, serde_json::to_string(&j).map_err(err)?],
        )
        .map_err(err)?;
    Ok(j)
}

#[tauri::command]
pub(crate) fn brief_plan(state: State<'_, AppState>, input: Input) -> Result<Job, String> {
    plan(&state.data_dir, input, &crate::settings(&state)?.chat)
}

fn restored(state: &AppState, id: &str) -> Result<Job, String> {
    let data = &state.data_dir;
    let mut j = get(data, id)?;
    if j.status == "running" && !is_running(state, &j) {
        j.status = "interrupted".into();
        j.request_id = None;
    }
    if !library::get(data, &j.target_id)
        .is_ok_and(|d| d.project_id == j.project_id && d.status == "ready")
    {
        j.stale_sources = true;
        j.paragraphs.clear();
    }
    if current_sources(data, &j).is_err() {
        j.stale_sources = true;
        j.reports.clear();
        j.topic_title = None;
        j.suggestions.clear();
        j.unresolved.clear();
    }
    Ok(j)
}

#[tauri::command]
pub(crate) fn brief_job(state: State<'_, AppState>, job_id: String) -> Result<Job, String> {
    let _permit = maintenance::mutation(&state.data_dir)?;
    restored(&state, &job_id)
}

#[tauri::command]
pub(crate) fn brief_jobs(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<Summary>, String> {
    summaries(&state, &project_id)
}
fn summaries(state: &AppState, project_id: &str) -> Result<Vec<Summary>, String> {
    let _permit = maintenance::mutation(&state.data_dir)?;
    let active = state.chat_request.lock().map_err(err)?.clone();
    let c = store(&state.data_dir)?;
    let mut stmt=c.prepare("SELECT id,project,json_extract(job,'$.targetId'),json_extract(job,'$.targetTitle'),
        substr(json_extract(job,'$.brief'),1,80),json_extract(job,'$.status'),json_extract(job,'$.requestId'),
        (SELECT CASE WHEN NOT json_valid(entry) THEN 'uncertain'
                     WHEN json_type(entry,'$.pending')='object' THEN 'uncertain'
                     ELSE json_extract(entry,'$.receipt.status') END
          FROM brief_writes WHERE brief_writes.job=brief_jobs.id AND CASE WHEN json_valid(entry) THEN json_extract(entry,'$.receipt.kind')='note' ELSE 1 END
          ORDER BY rowid DESC LIMIT 1)
        FROM brief_jobs WHERE project=? AND json_valid(job) ORDER BY rowid DESC").map_err(err)?;
    let rows = stmt
        .query_map([project_id], |r| {
            let mut status: String = r.get(5)?;
            let request: Option<String> = r.get(6)?;
            if status == "running" && (request.is_none() || request != active) {
                status = "interrupted".into();
            }
            Ok(Summary {
                id: r.get(0)?,
                project_id: r.get(1)?,
                target_id: r.get(2)?,
                target_title: r.get(3)?,
                brief: r.get(4)?,
                status,
                note_status: r.get(7)?,
            })
        })
        .map_err(err)?;
    rows.collect::<rusqlite::Result<_>>().map_err(err)
}

#[tauri::command]
pub(crate) async fn brief_generate(
    state: State<'_, AppState>,
    job_id: String,
    request_id: String,
) -> Result<Job, String> {
    model::run(&state, &job_id, &request_id).await
}

#[cfg(test)]
pub(crate) fn check_topic_in_brief(
    data: &Path,
    project: &str,
    target: &str,
    topic: &TopicScope,
) -> Result<Vec<String>, String> {
    let scoped = sources(data, project, target, &[], Some(topic))?;
    Ok(scoped.reports.into_iter().map(|r| r.text).collect())
}

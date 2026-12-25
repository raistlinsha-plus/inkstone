//! Space-local, versioned Wiki. The answer pipeline only receives checked original text.
pub(crate) mod transfer;
mod claim_review;
pub(crate) mod affected;
mod compile;
#[cfg(test)]
pub(crate) use compile::live_eval::run_batch_wiki;
#[cfg(test)]
mod eval;
mod reading;
mod review_compare;
pub(crate) mod selection;
mod store;
pub(crate) mod organize;
pub(crate) mod topics;
pub(crate) use topics::topic_evidence;

use crate::{
    answer_validation::{audit_wiki_summary, SummaryIssue},
    db, files, library,
    models::{SearchResult, Workspace},
    workspace, AppState,
};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};
use tauri::State;

pub(crate) use compile::schedule;
pub(crate) use store::{purge_document, upgrade_legacy, validate_snapshot};

const MAX_AUTHORIZED_DOCUMENTS: usize = 1_000;
const MAX_SECTIONS: usize = 12;
const MAX_REFS: usize = 48;

// A different credential slot can represent another account even when both
// services use the same address and model. No secret is fetched or stored.
fn recipient_fingerprint(provider: &crate::models::Provider) -> String {
    let base = crate::providers::fingerprint(provider);
    match &provider.key_slot {
        Some(slot) => files::hash(format!("{base}|{slot}")),
        None => base,
    }
}

fn error(e: impl std::fmt::Display) -> String {
    format!("Wiki：{e}")
}

fn managed(data: &Path, ws: &Workspace) -> Result<String, String> {
    library::project_at_root(data, &ws.root).ok_or_else(|| "Wiki 仅适用于受管理的文档空间".into())
}

fn active(state: &AppState) -> Result<(Workspace, String), String> {
    let ws = workspace(state)?;
    let space = managed(&state.data_dir, &ws)?;
    Ok((ws, space))
}

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct Policy {
    revision: i64,
    enabled: bool,
    paused: bool,
    automatic: bool,
    auto_draft: bool,
    // None denotes a pre-3.6 policy. Its document list also included one-time
    // excerpts, so never treat it as consent for whole-document processing.
    maintenance_ids: Option<Vec<String>>,
    topic: String,
    document_ids: Vec<String>,
    provider_fingerprint: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PolicyInput {
    project_id: String,
    recipient: String,
    observed_recipient: String,
    model: String,
    auto_draft: bool,
    maintenance_ids: Vec<String>,
    expected_revision: i64,
    removal_token: Option<String>,
    enabled: bool,
    paused: bool,
    automatic: bool,
    topic: String,
    document_ids: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Original {
    pub(crate) document_id: String,
    pub(crate) title: String,
    path: String,
    pub(crate) start_line: usize,
    pub(crate) end_line: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) start_char: Option<usize>,
    pub(crate) quote: String,
    pub(crate) hash: String,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Section {
    heading: String,
    refs: Vec<Original>,
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
struct InputVersion {
    document_id: String,
    title: String,
    path: String,
    hash: String,
}

impl From<&Original> for InputVersion {
    fn from(source: &Original) -> Self {
        Self {
            document_id: source.document_id.clone(),
            title: source.title.clone(),
            path: source.path.clone(),
            hash: source.hash.clone(),
        }
    }
}

#[derive(Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Content {
    title: String,
    summary: String,
    aliases: Vec<String>,
    related: Vec<String>,
    sections: Vec<Section>,
    #[serde(default)]
    inputs: Vec<InputVersion>,
}

impl Content {
    fn originals(&self) -> impl Iterator<Item = &Original> {
        self.sections.iter().flat_map(|section| &section.refs)
    }

    fn summary(&self) -> String {
        if self.summary.is_empty() {
            self.originals().next().map_or_else(String::new, |source| {
                source.quote.chars().take(150).collect()
            })
        } else {
            self.summary.clone()
        }
    }

    fn summary_issues(&self) -> Vec<SummaryIssue> {
        claim_review::issues(self)
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PageSummary {
    id: String,
    title: String,
    summary: String,
    revision: i64,
    source_count: usize,
    source_ids: Vec<String>,
    stale: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    #[serde(flatten)]
    summary: PageSummary,
    body: String,
    refs: Vec<Original>,
    claim_reviews: Vec<claim_review::ClaimReview>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    historical_sources: Vec<HistoricalSource>,
    related: Vec<RelatedPage>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    summary_issues: Vec<SummaryIssue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    review_comparison: Option<review_compare::ReviewComparison>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    conclusion_changes: Vec<selection::Item>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HistoricalSource {
    document_id: String,
    title: String,
    start_line: usize,
    end_line: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    excerpt: Option<String>,
}

#[derive(Serialize)]
struct RelatedPage {
    id: String,
    title: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChangeSummary {
    id: String,
    page_id: String,
    title: String,
    status: String,
    reason: String,
    created: i64,
    source_count: usize,
    stale: bool,
    can_restore: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    restore_revision: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    restore_availability: Option<&'static str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    summary_issues: Vec<SummaryIssue>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    restore_summary_issues: Vec<SummaryIssue>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Job {
    #[serde(skip_serializing_if = "Option::is_none")]
    run_id: Option<String>,
    status: String,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Status {
    observed_recipient: String,
    remaining_calls: i64,
    policy: Policy,
    pages: Vec<PageSummary>,
    changes: Vec<ChangeSummary>,
    job: Job,
    coverage: Vec<SourceCoverage>,
    current_pending_count: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SourceCoverage {
    document_id: String,
    title: String,
    status: &'static str,
}

fn read_document(
    data: &Path,
    ws: &Workspace,
    space: &str,
    id: &str,
) -> Result<(library::Document, String), String> {
    read_source_document(&library::conn(data)?, ws, space, id)
}

fn read_source_document(
    catalog: &Connection,
    ws: &Workspace,
    space: &str,
    id: &str,
) -> Result<(library::Document, String), String> {
    let document = library::get_with_connection(catalog, id)?;
    if document.project_id != space || document.status != "ready" {
        return Err("来源已移除或不属于当前文档空间".into());
    }
    let content = files::read_text(&files::resolve(&ws.root, &document.path, false)?)?;
    Ok((document, content))
}

type SourceVersions = HashMap<String, Option<InputVersion>>;

fn current_version<'a>(
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    id: &str,
    hashes: &'a mut SourceVersions,
) -> Option<&'a InputVersion> {
    if !policy.document_ids.iter().any(|source| source == id) {
        return None;
    }
    hashes
        .entry(id.to_owned())
        .or_insert_with(|| {
            read_document(data, ws, space, id)
                .ok()
                .map(|(doc, text)| InputVersion {
                    document_id: doc.id,
                    title: doc.title,
                    path: doc.path,
                    hash: files::hash(text),
                })
        })
        .as_ref()
}

fn source_current(
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    source: &Original,
    hashes: &mut SourceVersions,
) -> bool {
    current_version(data, ws, space, policy, &source.document_id, hashes).is_some_and(|version| {
        version.title == source.title && version.path == source.path && version.hash == source.hash
    })
}

fn inputs_current(
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    content: &Content,
    hashes: &mut SourceVersions,
) -> bool {
    !content.inputs.is_empty()
        && content.inputs.iter().all(|expected| {
            current_version(data, ws, space, policy, &expected.document_id, hashes)
                == Some(expected)
        })
}

fn verified_original(
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    source: &Original,
) -> bool {
    if !policy.document_ids.contains(&source.document_id)
        || source.start_line == 0
        || source.end_line < source.start_line
        || source.end_line - source.start_line >= 12
    {
        return false;
    }
    let Ok((doc, text)) = read_document(data, ws, space, &source.document_id) else {
        return false;
    };
    if doc.path != source.path || doc.title != source.title || files::hash(&text) != source.hash {
        return false;
    }
    let length = source.end_line - source.start_line + 1;
    let lines = text
        .lines()
        .skip(source.start_line - 1)
        .take(length)
        .collect::<Vec<_>>();
    if let Some(first) = source.start_char {
        return first > 0
            && length == 1
            && lines.len() == 1
            && !source.quote.trim().is_empty()
            && lines[0]
                .chars()
                .skip(first - 1)
                .take(source.quote.chars().count())
                .eq(source.quote.chars());
    }
    lines.len() == length && lines.join("\n") == source.quote
}

fn describe(
    id: String,
    revision: i64,
    content: &Content,
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    hashes: &mut SourceVersions,
) -> PageSummary {
    let stale = !inputs_current(data, ws, space, policy, content, hashes);
    let manual_title=id.starts_with("topic-");
    PageSummary {
        id,
        title: if !manual_title && claim_review::unverified_label(&content.title, content) {
            "待核对主题".into()
        } else {
            content.title.clone()
        },
        summary: if stale {
            String::new()
        } else {
            content.summary()
        },
        revision,
        source_ids: content.inputs.iter().map(|i| i.document_id.clone()).filter(|id|policy.document_ids.contains(id)).collect::<std::collections::BTreeSet<_>>().into_iter().collect(),
        source_count: content
            .originals()
            .filter(|r| !stale || source_current(data, ws, space, policy, r, hashes))
            .map(|r| &r.document_id)
            .collect::<HashSet<_>>()
            .len(),
        stale,
    }
}

fn status(data: &Path, ws: &Workspace, space: &str) -> Result<Status, String> {
    let idle = || Job {
        run_id: None,
        status: "idle".into(),
        message: String::new(),
    };
    if !store::exists(data)? {
        return Ok(Status {
            observed_recipient: String::new(),
            remaining_calls: 6,
            policy: Policy::default(),
            pages: vec![],
            changes: vec![],
            job: idle(),
            coverage: vec![],
            current_pending_count: 0,
        });
    }
    let db = store::read(data)?;
    let policy = store::policy(&db, space)?;
    let mut hashes = HashMap::new();
    let mut coverage = Vec::with_capacity(policy.document_ids.len());
    if !policy.document_ids.is_empty() {
        let catalog = library::conn(data)?;
        for id in &policy.document_ids {
            let (title, status) = match read_source_document(&catalog, ws, space, id) {
                Ok((doc, text)) if text.trim().is_empty() => (doc.title, "empty"),
                Ok((doc, text)) => {
                    let hash = files::hash(text);
                    let fingerprint = compile::source_fingerprint(&policy, &doc.title, &hash);
                    let title = doc.title.clone();
                    hashes.insert(
                        id.clone(),
                        Some(InputVersion {
                            document_id: doc.id,
                            title: doc.title,
                            path: doc.path,
                            hash,
                        }),
                    );
                    (title, store::coverage(&db, space, id, &fingerprint)?.0)
                }
                Err(_) => {
                    hashes.insert(id.clone(), None);
                    (String::new(), "unavailable")
                }
            };
            coverage.push(SourceCoverage {
                document_id: id.clone(),
                title,
                status,
            });
        }
    }
    let pages = store::pages(&db, space)?
        .into_iter()
        .map(|(id, revision, page)| {
            let mut view = describe(id, revision, &page, data, ws, space, &policy, &mut hashes);
            if !page.summary_issues().is_empty() {
                view.summary.clear();
            }
            view
        })
        .collect();
    let changes = store::changes(&db, space)?
        .into_iter()
        .map(|change| {
            let historical = (change.base > 0 && change.result > 0)
                .then(|| store::revision(&db, space, &change.page_id, change.base).ok())
                .flatten();
            let (restore_availability, restore_summary_issues) =
                historical
                    .as_ref()
                    .map_or((None, Vec::new()), |historical| {
                        let current =
                            inputs_current(data, ws, space, &policy, historical, &mut hashes)
                                && historical.originals().all(|source| {
                                    source_current(data, ws, space, &policy, source, &mut hashes)
                                });
                        let issues = if current {
                            historical.summary_issues()
                        } else {
                            Vec::new()
                        };
                        let availability = if current && issues.is_empty() {
                            "full"
                        } else if historical.originals().any(|source| {
                            source_current(data, ws, space, &policy, source, &mut hashes)
                        }) {
                            "excerpts"
                        } else {
                            "unavailable"
                        };
                        (Some(availability), issues)
                    });
            let stale = !inputs_current(data, ws, space, &policy, &change.content, &mut hashes);
            let summary_issues = if stale {
                Vec::new()
            } else {
                change.content.summary_issues()
            };
            ChangeSummary {
                id: change.id,
                page_id: change.page_id,
                title: if claim_review::unverified_label(&change.content.title, &change.content) {
                    "待核对主题".into()
                } else {
                    change.content.title.clone()
                },
                status: change.status,
                reason: change.reason,
                created: change.created,
                stale,
                source_count: change
                    .content
                    .originals()
                    .map(|r| &r.document_id)
                    .collect::<HashSet<_>>()
                    .len(),
                can_restore: historical.is_some(),
                restore_revision: historical.map(|_| change.base),
                restore_availability,
                summary_issues,
                restore_summary_issues,
            }
        })
        .collect();
    let job = if let Some(run_id) = compile::active_run(data, space) {
        Job {
            run_id: Some(run_id),
            status: "running".into(),
            message: "正在整理已授权的资料".into(),
        }
    } else {
        db.query_row(
            "SELECT status,message FROM jobs WHERE space=?",
            [space],
            |row| {
                Ok(Job {
                    run_id: None,
                    status: row.get(0)?,
                    message: row.get(1)?,
                })
            },
        )
        .optional()
        .map_err(error)?
        .unwrap_or_else(idle)
    };
    Ok(Status {
        observed_recipient: policy.provider_fingerprint.clone(),
        remaining_calls: store::remaining_calls(&db, space)?,
        policy,
        pages,
        changes,
        job,
        coverage,
        current_pending_count: store::pending_count(&db, space)?,
    })
}

#[tauri::command]
pub(crate) async fn wiki_compile(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    retry_change_id: Option<String>,
) -> Result<Status, String> {
    if let Some(id) = retry_change_id {
        let (_, space) = active(&state)?;
        let _permit = crate::maintenance::mutation(&state.data_dir)?;
        let mut db = store::write(&state.data_dir)?;
        let tx = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(error)?;
        let policy = store::policy(&tx, &space)?;
        let change = store::change(&tx, &space, &id)?;
        if change.status != "rejected" || !policy.enabled || policy.paused {
            return Err("只能在启用 Wiki 时重新整理已拒绝的改动".into());
        }
        if !change.content.inputs.iter().all(|input| {
            policy.maintenance_ids.as_ref().is_some_and(|ids| ids.contains(&input.document_id))
        }) {
            return Err("请从选段重新整理，或先在空间设置中允许全文取材".into());
        }
        allow_change_retry(&tx, &space, &policy, &change)?;
        tx.commit().map_err(error)?;
    }
    compile::invoke(&app, &state).await
}

#[tauri::command]
pub(crate) fn wiki_active_run(state: State<'_, AppState>, project_id: String) -> Option<String> {
    compile::active_run(&state.data_dir, &project_id)
}

#[tauri::command]
pub(crate) fn wiki_cancel(
    state: State<'_, AppState>,
    project_id: String,
    run_id: String,
) -> Result<(), String> {
    let (_, space) = active(&state)?;
    if project_id != space {
        return Err("空间已切换，请重新核对".into());
    }
    compile::cancel_run(&state.data_dir, &space, &run_id)
}

#[tauri::command]
pub(crate) fn wiki_status(state: State<'_, AppState>) -> Result<Status, String> {
    let (ws, space) = active(&state)?;
    let mut view = status(&state.data_dir, &ws, &space)?;
    let chat = crate::settings(&state)?.chat;
    view.observed_recipient = recipient_fingerprint(&chat);
    let local_only = view.policy.provider_fingerprint.is_empty()
        && view.policy.maintenance_ids.as_ref().is_some_and(Vec::is_empty)
        && !view.policy.automatic && !view.policy.auto_draft;
    if view.policy.enabled
        && !local_only
        && !view.policy.paused
        && view.job.status != "running"
        && (!chat.enabled
            || view.policy.provider_fingerprint != recipient_fingerprint(&chat))
    {
        view.job = Job {
            run_id: None,
            status: "error".into(),
            message: "问答模型已变化，请重新确认 Wiki 授权".into(),
        };
    }
    Ok(view)
}

fn removed_sources<'a>(policy: &'a Policy, retained: &[String]) -> Vec<&'a str> {
    let retained: HashSet<_> = retained.iter().collect();
    policy
        .document_ids
        .iter()
        .filter(|id| !retained.contains(id))
        .map(String::as_str)
        .collect()
}

#[tauri::command]
pub(crate) fn wiki_removal_impact(
    state: State<'_, AppState>,
    project_id: String,
    expected_revision: i64,
    document_ids: Vec<String>,
) -> Result<store::RemovalImpact, String> {
    let (_, space) = active(&state)?;
    if space != project_id || document_ids.len() > MAX_AUTHORIZED_DOCUMENTS {
        return Err("资料范围已变化，请重新打开 Wiki。".into());
    }
    let mut db = store::read(&state.data_dir)?;
    let tx = db.transaction().map_err(error)?;
    let current = store::policy(&tx, &space)?;
    if current.revision != expected_revision {
        return Err("Wiki 设置已变化，请重新载入配置。".into());
    }
    store::removal_impact(&tx, &space, &removed_sources(&current, &document_ids))
}

#[tauri::command]
pub(crate) fn wiki_set_policy(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    input: PolicyInput,
) -> Result<Status, String> {
    let (ws, space) = active(&state)?;
    if input.project_id != space || crate::organization::is_archived(&state.data_dir, &space)? {
        return Err("空间已切换或只读，请重新核对".into());
    }
    let mut ids = input.document_ids;
    ids.sort();
    ids.dedup();
    let mut maintenance_ids = input.maintenance_ids;
    maintenance_ids.sort();
    maintenance_ids.dedup();
    if maintenance_ids.iter().any(|id| ids.binary_search(id).is_err())
        || (input.auto_draft && input.automatic)
    {
        return Err("请重新核对维护方式与全文授权".into());
    }
    let topic = input.topic.trim();
    if ids.len() > MAX_AUTHORIZED_DOCUMENTS
        || topic.chars().count() > 120
        || topic.chars().any(char::is_control)
        || (input.enabled && (ids.is_empty() || topic.is_empty()))
    {
        return Err(format!(
            "启用 Wiki 需填写 1–120 字主题并选择 1–{MAX_AUTHORIZED_DOCUMENTS} 篇文档"
        ));
    }
    // Removed sources can remain visible while pausing, but cannot be newly authorized.
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    let mut db = store::write(&state.data_dir)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(error)?;
    let previous = store::policy(&tx, &space)?;
    if previous.revision != input.expected_revision {
        return Err("Wiki 设置已变化，请刷新后重试".into());
    }
    let authorized: HashSet<_> = previous.document_ids.iter().collect();
    let approved = previous.maintenance_ids.as_deref().unwrap_or_default();
    let mut additions = ids.iter().filter(|id| !authorized.contains(id) ||
        (maintenance_ids.binary_search(id).is_ok() && !approved.contains(id))).peekable();
    if additions.peek().is_some() {
        let catalog = library::conn(&state.data_dir)?;
        for id in additions {
            let doc = library::get_with_connection(&catalog, id)?;
            if doc.project_id != space || doc.status != "ready" {
                return Err("只能授权本空间内可用的资料".into());
            }
        }
    }
    let chat = crate::settings(&state)?.chat;
    let fingerprint = recipient_fingerprint(&chat);
    if input.enabled && !input.paused && (chat.base_url != input.recipient || chat.model != input.model || input.observed_recipient != fingerprint) {
        return Err("模型已变化，请重新确认接收方".into());
    }
    if input.enabled && !input.paused && !chat.enabled {
        return Err("请先启用问答模型，再授权 Wiki 整理".into());
    }
    let policy = Policy {
        revision: previous
            .revision
            .checked_add(1)
            .ok_or("Wiki 授权版本号超过上限")?,
        enabled: input.enabled,
        paused: input.paused,
        automatic: input.automatic,
        auto_draft: input.auto_draft,
        maintenance_ids: Some(maintenance_ids),
        topic: topic.into(),
        document_ids: ids,
        provider_fingerprint: fingerprint,
    };
    let removed = removed_sources(&previous, &policy.document_ids);
    if !removed.is_empty() {
        let impact = store::removal_impact(&tx, &space, &removed)?;
        if input.removal_token.as_deref() != Some(&impact.token) {
            return Err("清除范围已变化，请重新查看影响后确认。".into());
        }
    }
    store::purge_derived(&tx, &space, &removed)?;
    store::save_policy(&tx, &space, &policy)?;
    tx.commit().map_err(error)?;
    drop(_permit);
    compile::cancel(&state.data_dir, &space);
    if policy.enabled && (policy.automatic || policy.auto_draft) && !policy.paused {
        schedule(app.clone());
    }
    use tauri::Emitter;
    let _ = app.emit("wiki-change", ws.root.to_string_lossy().as_ref());
    status(&state.data_dir, &ws, &space)
}

#[derive(Deserialize)]
pub(crate) struct ReviewInput {
    #[serde(default)]
    keys: Vec<String>,
    id: String,
    action: String,
}

#[tauri::command]
pub(crate) fn wiki_review(
    state: State<'_, AppState>,
    input: ReviewInput,
) -> Result<Status, String> {
    let (ws, space) = active(&state)?;
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    let mut db = store::write(&state.data_dir)?;
    let tx = db
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(error)?;
    if input.action == "publish-selected" {
        selection::apply(&tx, &state.data_dir, &ws, &space, &input.id, &input.keys)?;
    } else {
        apply_review(&tx, &state.data_dir, &ws, &space, &input.id, &input.action)?;
    }
    tx.commit().map_err(error)?;
    status(&state.data_dir, &ws, &space)
}

fn apply_review(
    db: &Connection,
    data: &Path,
    ws: &Workspace,
    space: &str,
    id: &str,
    action: &str,
) -> Result<(), String> {
    let policy = store::policy(db, space)?;
    let change = store::change(db, space, id)?;
    match action {
        "reject" if change.status == "pending" => reject_change(db, space, &policy, &change),
        "publish" if change.status == "pending" => {
            publish_checked(db, data, ws, space, &policy, &change)
        }
        "publish-excerpts" if change.status == "pending" => {
            let content =
                excerpts_only(data, ws, space, &policy, &change.page_id, &change.content)?;
            let replacement = store::Change {
                id: uuid::Uuid::new_v4().to_string(),
                policy_revision: policy.revision,
                reason: "仅发布已核验的原文摘录".into(),
                content,
                ..change
            };
            store::supersede(db, space, id)?;
            store::save_change(db, space, &replacement)?;
            publish_checked(db, data, ws, space, &policy, &replacement)
        }
        "restore" | "restore-excerpts"
            if policy.enabled && !policy.paused && change.base > 0 && change.result > 0 =>
        {
            let historical = store::revision(db, space, &change.page_id, change.base)?;
            let current = store::current_revision(db, space, &change.page_id)?;
            if current == 0 || current == change.base {
                return Err("没有可恢复的新旧版本差异".into());
            }
            let (content, reason) = if action == "restore-excerpts" {
                (
                    excerpts_only(data, ws, space, &policy, &change.page_id, &historical)?,
                    format!("仅恢复历史版本 {} 的已核验原文摘录", change.base),
                )
            } else {
                (historical, format!("恢复历史版本 {}", change.base))
            };
            let replacement = store::Change {
                id: uuid::Uuid::new_v4().to_string(),
                page_id: change.page_id,
                base: current,
                result: 0,
                policy_revision: policy.revision,
                status: "pending".into(),
                reason,
                created: store::now(),
                content,
            };
            store::save_change(db, space, &replacement)?;
            publish_checked(db, data, ws, space, &policy, &replacement)
        }
        _ => Err("当前改动状态不支持这项操作".into()),
    }
}

fn excerpts_only(
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    page_id: &str,
    content: &Content,
) -> Result<Content, String> {
    let refs = content
        .originals()
        .filter(|source| verified_original(data, ws, space, policy, source))
        .cloned()
        .collect::<Vec<_>>();
    let source = refs.first().ok_or("没有仍可核验的原文，请重新整理")?;
    let source_title = source.title.chars().take(80).collect::<String>();
    let page_key = files::hash(page_id);
    let mut seen = HashSet::new();
    let inputs = refs
        .iter()
        .map(InputVersion::from)
        .filter(|input| seen.insert(input.clone()))
        .collect();
    Ok(Content {
        title: if page_id.starts_with("topic-") {
            content.title.clone()
        } else {
            format!("原文摘录 · {source_title} · {}", &page_key[..12])
        },
        summary: String::new(),
        aliases: vec![],
        related: vec![],
        sections: vec![Section {
            heading: "已核验原文".into(),
            refs,
        }],
        inputs,
    })
}

fn reject_change(
    db: &Connection,
    space: &str,
    policy: &Policy,
    change: &store::Change,
) -> Result<(), String> {
    store::reject(db, space, &change.id)?;
    allow_change_retry(db, space, policy, change)?;
    let pending = store::pending_count(db, space)?;
    store::record_job(
        db,
        space,
        "ready",
        &format!("已拒绝这项改动，待审阅 {pending} 项。可手动重新整理。"),
    )
}

fn allow_change_retry(
    db: &Connection,
    space: &str,
    policy: &Policy,
    change: &store::Change,
) -> Result<(), String> {
    for source in change.content.originals() {
        if policy.document_ids.contains(&source.document_id) {
            let fingerprint = compile::source_fingerprint(policy, &source.title, &source.hash);
            store::allow_manual_retry(db, space, &source.document_id, &fingerprint)?;
        }
    }
    Ok(())
}

fn publish_checked(
    db: &Connection,
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    change: &store::Change,
) -> Result<(), String> {
    if !policy.enabled || policy.paused {
        return Err("Wiki 已暂停或授权发生变化".into());
    }
    if change.base != store::current_revision(db, space, &change.page_id)? {
        return Err("页面已有更新，请重新整理后再发布".into());
    }
    if !inputs_current(
        data,
        ws,
        space,
        policy,
        &change.content,
        &mut HashMap::new(),
    ) || change
        .content
        .originals()
        .any(|r| !verified_original(data, ws, space, policy, r))
    {
        return Err("原文已变化、不可用或不在 Wiki 授权范围，当前改动未发布".into());
    }
    if !change.content.summary_issues().is_empty() {
        return Err(
            "Wiki 摘要含缺少引文或与引文冲突的结论。请重新整理，或仅发布已核验的原文摘录。".into(),
        );
    }
    store::publish(db, space, change)
}

fn markdown_text(s: &str) -> String {
    let mut out = String::new();
    for c in s.chars() {
        if matches!(
            c,
            '\\' | '<' | '>' | '[' | ']' | '*' | '_' | '`' | '!' | '#' | '|'
        ) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

#[tauri::command]
pub(crate) fn wiki_read(
    state: State<'_, AppState>,
    page_id: String,
    change_id: Option<String>,
) -> Result<Page, String> {
    let (ws, space) = active(&state)?;
    read_page(&state.data_dir, &ws, &space, page_id, change_id.as_deref())
}

fn read_page(
    data: &Path,
    ws: &Workspace,
    space: &str,
    page_id: String,
    change_id: Option<&str>,
) -> Result<Page, String> {
    let db = store::read(data)?;
    let policy = store::policy(&db, space)?;
    let (revision, content, review_comparison, conclusion_changes) = if let Some(change_id) = change_id {
        let change = store::change(&db, space, change_id)?;
        if change.page_id != page_id {
            return Err("改动与页面不匹配".into());
        }
        let comparison = if change.status == "pending" {
            Some(review_compare::read(&db, space, &change, &policy)?)
        } else {
            None
        };
        let items = selection::items(&db, data, ws, space, &policy, &change)?;
        (change.result.max(change.base), change.content, comparison, items)
    } else {
        let revision = store::current_revision(&db, space, &page_id)?;
        (
            revision,
            store::revision(&db, space, &page_id, revision)?,
            None,
            vec![],
        )
    };
    let mut hashes = HashMap::new();
    let mut summary = describe(
        page_id,
        revision,
        &content,
        data,
        ws,
        space,
        &policy,
        &mut hashes,
    );
    let summary_issues = if summary.stale {
        Vec::new()
    } else {
        content.summary_issues()
    };
    let hide_summary = !summary_issues.is_empty();
    if hide_summary {
        summary.summary.clear();
    }
    let mut body = format!(
        "# {}\n\n{}\n",
        markdown_text(&summary.title),
        if summary.stale || hide_summary {
            String::new()
        } else {
            markdown_text(&content.summary)
        }
    );
    let mut refs = Vec::new();
    let mut historical_sources = Vec::new();
    for section in &content.sections {
        let mut sources = Vec::new();
        for source in &section.refs {
            if source_current(data, ws, space, &policy, source, &mut hashes) {
                sources.push(source);
            } else if policy.document_ids.contains(&source.document_id) {
                // Keep a labeled older excerpt for authorized, readable documents only.
                // Earlier coordinates never grant permission to navigate to the current file.
                let readable =
                    current_version(data, ws, space, &policy, &source.document_id, &mut hashes)
                        .is_some();
                historical_sources.push(HistoricalSource {
                    document_id: source.document_id.clone(),
                    title: source.title.clone(),
                    start_line: source.start_line,
                    end_line: source.end_line,
                    excerpt: readable.then(|| source.quote.clone()),
                });
            }
        }
        if sources.is_empty() {
            continue;
        }
        if !summary.stale {
            let heading = if claim_review::unverified_label(&section.heading, &content) {
                "来源摘录"
            } else {
                &section.heading
            };
            body.push_str(&format!("\n## {}\n", markdown_text(heading)));
        } else if refs.is_empty() {
            body.push_str("\n## 仍可核对的原文\n");
        }
        for source in sources {
            refs.push(source.clone());
            body.push_str(&format!(
                "\n**{} · {}–{} 行**\n\n",
                markdown_text(&source.title),
                source.start_line,
                source.end_line
            ));
            for line in source.quote.lines() {
                body.push_str(&format!("> {}\n", markdown_text(line)));
            }
        }
    }
    if !summary.stale && !hide_summary && !content.related.is_empty() {
        body.push_str(&format!(
            "\n## 相关主题\n\n{}\n",
            markdown_text(&content.related.join(" · "))
        ));
    }
    let mut related = Vec::new();
    if !summary.stale && !hide_summary {
        for title in &content.related {
            if let Some((id, _)) = store::find(&db, space, &store::title_key(title))? {
                if id != summary.id {
                    related.push(RelatedPage {
                        id,
                        title: title.clone(),
                    });
                }
            }
        }
    }
    let contexts = claim_review::excerpt_contexts(&refs, |r| {
        read_document(data, ws, space, &r.document_id)
            .ok()
            .map(|(_, text)| text)
    });
    Ok(Page {
        claim_reviews: claim_review::reviews(
            &refs,
            &contexts,
            if change_id.is_some() {
                &summary_issues
            } else {
                &[]
            },
            summary.stale,
        ),
        summary,
        body,
        refs,
        historical_sources,
        related,
        summary_issues,
        review_comparison,
        conclusion_changes,
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SourceRequest {
    page_id: String,
    revision: i64,
    change_id: Option<String>,
    document_id: String,
    start_line: usize,
    end_line: usize,
    hash: String,
}

fn displayed_original(
    db: &Connection,
    space: &str,
    input: &SourceRequest,
) -> Result<Original, String> {
    let page = if let Some(change_id) = &input.change_id {
        let change = store::change(db, space, change_id)?;
        if change.page_id != input.page_id || change.result.max(change.base) != input.revision {
            return Err("改动版本已变化，请重新打开后核对原文".into());
        }
        change.content
    } else {
        store::revision(db, space, &input.page_id, input.revision)?
    };
    let source = page
        .originals()
        .find(|source| {
            source.document_id == input.document_id
                && source.start_line == input.start_line
                && source.end_line == input.end_line
                && source.hash == input.hash
        })
        .cloned()
        .ok_or("该版本的原文定位不存在，请重新打开后核对")?;
    Ok(source)
}

#[tauri::command]
pub(crate) fn wiki_source(
    state: State<'_, AppState>,
    input: SourceRequest,
) -> Result<Original, String> {
    let (ws, space) = active(&state)?;
    let db = store::read(&state.data_dir)?;
    let policy = store::policy(&db, &space)?;
    let source = displayed_original(&db, &space, &input)?;
    if !verified_original(&state.data_dir, &ws, &space, &policy, &source) {
        return Err("原文已变化、已移除或不在当前 Wiki 授权范围".into());
    }
    Ok(source)
}

fn relevant(terms: &[String], field: &str) -> usize {
    let words = db::tokenize(field);
    let words = words.split_whitespace().collect::<HashSet<_>>();
    terms
        .iter()
        .filter(|term| words.contains(term.as_str()))
        .count()
}

pub(crate) fn recall(
    data: &Path,
    ws: &Workspace,
    query: &str,
    scope: Option<&str>,
) -> Result<Vec<SearchResult>, String> {
    let Some(space) = library::project_at_root(data, &ws.root) else {
        return Ok(vec![]);
    };
    if !store::exists(data)? {
        return Ok(vec![]);
    }
    let db = store::read(data)?;
    let policy = store::policy(&db, &space)?;
    if !policy.enabled {
        return Ok(vec![]);
    }
    let terms = db::query_terms(query);
    if terms.is_empty() {
        return Ok(vec![]);
    }
    let lookup = terms
        .iter()
        .take(16)
        .map(|term| format!("\"{}\"", term.replace('"', "\"\"")))
        .collect::<Vec<_>>()
        .join(" OR ");
    let mut stmt = db.prepare("SELECT page FROM page_search WHERE space=? AND page_search MATCH ? ORDER BY bm25(page_search),page LIMIT 8").map_err(error)?;
    let ids = stmt
        .query_map(params![space, lookup], |row| row.get::<_, String>(0))
        .map_err(error)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(error)?;
    let mut sections = Vec::new();
    let mut hashes = HashMap::new();
    let mut alias_pages = 0;
    for (rank, id) in ids.into_iter().enumerate() {
        let rev = store::current_revision(&db, &space, &id)?;
        let page = store::revision(&db, &space, &id, rev)?;
        if !inputs_current(data, ws, &space, &policy, &page, &mut hashes) {
            continue;
        }
        if !page.summary_issues().is_empty()
            && std::iter::once(page.title.as_str())
                .chain(page.aliases.iter().map(String::as_str))
                .chain(page.sections.iter().map(|section| section.heading.as_str()))
                .chain(page.originals().map(|source| source.quote.as_str()))
                .all(|text| relevant(&terms, text) == 0)
        {
            // Previously published summaries remain in history. Their unsupported
            // prose cannot be the only reason to retrieve the current page.
            continue;
        }
        let relation = crate::evidence::wiki_alias::requested(query, &page.aliases);
        alias_pages += usize::from(relation.is_some());
        let alias = relation.and_then(|(relation, alias)| {
            crate::evidence::wiki_alias::eligible_section(
                relation,
                page.sections
                    .iter()
                    .map(|section| section.refs.iter().map(|source| source.quote.as_str())),
            )
            .map(|index| (index, relation, alias.to_owned()))
        });
        for (index, mut section) in page.sections.into_iter().enumerate() {
            section.refs.retain(|r| {
                scope.is_none_or(|path| path == r.path)
                    && source_current(data, ws, &space, &policy, r, &mut hashes)
            });
            if section.refs.is_empty() {
                continue;
            }
            let score = 3 * relevant(&terms, &section.heading)
                + section
                    .refs
                    .iter()
                    .map(|r| relevant(&terms, &r.quote))
                    .max()
                    .unwrap_or(0);
            let relation = alias
                .as_ref()
                .filter(|(selected, _, _)| *selected == index)
                .map(|(_, relation, alias)| (*relation, alias.clone()));
            sections.push((score, rank, relation, section));
        }
    }
    sections.sort_by_key(|(score, rank, _, _)| (std::cmp::Reverse(*score), *rank));
    let mut seen = HashSet::new();
    let mut results = Vec::new();
    for (_, rank, relation, section) in sections.into_iter().take(4) {
        for r in section.refs {
            if results.len() == 12 {
                return Ok(results);
            }
            if !seen.insert((
                r.document_id.clone(),
                r.start_line,
                r.end_line,
                r.hash.clone(),
            )) || !verified_original(data, ws, &space, &policy, &r)
            {
                continue;
            }
            let digest = files::hash(format!(
                "{}:{}:{}:{}",
                r.document_id, r.start_line, r.end_line, r.hash
            ));
            let id = -(i64::from_str_radix(&digest[..14], 16).unwrap_or(1).max(1));
            let anchored = alias_pages == 1
                && relation.as_ref().is_some_and(|(relation, alias)| {
                    crate::evidence::wiki_alias::supports_alias(*relation, alias, &r.quote)
                });
            results.push(SearchResult {
                id,
                path: r.path,
                text: r.quote,
                // Generated labels route recall but must not count as original evidence.
                heading: String::new(),
                start_line: r.start_line,
                end_line: r.end_line,
                hash: r.hash,
                score: 0.5 / (61 + rank) as f64,
                title: Some(r.title),
                document_id: Some(r.document_id),
                bm25_score: None,
                vector_distance: None,
                bm25_rank: None,
                vector_rank: None,
                rerank_score: None,
                evidence: false,
                match_kind: if anchored {
                    crate::evidence::wiki_alias::ANCHORED
                } else {
                    "wiki"
                }
                .into(),
            });
        }
    }
    Ok(results)
}

#[cfg(test)]
pub(crate) mod eval37;

use super::*;
use crate::assistant_sources::TopicScope;

fn topic_workspace(data: &Path, space: &str) -> Result<Workspace, String> {
    let root = library::project_root(data, space)?;
    if crate::organization::is_archived(data, space)? {
        return Err("空间已归档，请先恢复空间".into());
    }
    Ok(Workspace {
        db: crate::workspace_index_path(data, &root),
        root,
    })
}

#[tauri::command]
pub(crate) fn wiki_topics(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Vec<PageSummary>, String> {
    let ws = topic_workspace(&state.data_dir, &project_id)?;
    if !store::exists(&state.data_dir)? {
        return Ok(vec![]);
    }
    let db = store::read(&state.data_dir)?;
    let policy = store::policy(&db, &project_id)?;
    let mut hashes = HashMap::new();
    Ok(store::pages(&db, &project_id)?
        .into_iter()
        .map(|(id, rev, content)| {
            describe(
                id,
                rev,
                &content,
                &state.data_dir,
                &ws,
                &project_id,
                &policy,
                &mut hashes,
            )
        })
        .collect())
}

/// Compare a previously adopted topic against today's publication. A stale
/// publication can lead to review, never to the evidence path. A retired or
/// de-authorized publication cannot even expose its old name or citations.
pub(crate) fn impact_publication(
    data: &Path,
    space: &str,
    pinned: &TopicScope,
) -> Option<(String, i64, bool, Vec<Original>)> {
    let ws = topic_workspace(data, space).ok()?;
    let db = store::read(data).ok()?;
    let policy = store::policy(&db, space).ok()?;
    let latest = store::current_revision(&db, space, &pinned.page_id).ok()?;
    if !policy.enabled || latest < pinned.revision || pinned.revision < 1 {
        return None;
    }
    let prior = store::revision(&db, space, &pinned.page_id, pinned.revision).ok()?;
    let now = store::revision(&db, space, &pinned.page_id, latest).ok()?;
    let mut hashes = HashMap::new();
    for page in [&prior, &now] {
        if page.inputs.is_empty()
            || page.inputs.iter().any(|i| {
                current_version(data, &ws, space, &policy, &i.document_id, &mut hashes).is_none()
            })
            || page.originals().any(|r| {
                !page.inputs.iter().any(|i| i.document_id == r.document_id && i.hash == r.hash)
            })
        {
            return None;
        }
    }
    let stale = !inputs_current(data, &ws, space, &policy, &now, &mut hashes)
        || !now.originals().all(|r| verified_original(data, &ws, space, &policy, r));
    Some((now.title, latest, stale, prior.originals().cloned().collect()))
}

/// Resolve the pinned publication on every turn. A changed input invalidates the
/// publication even when that input did not contribute a displayed citation.
pub(crate) fn topic_evidence(
    data: &Path,
    space: &str,
    scope: &TopicScope,
) -> Result<(String, Vec<Original>), String> {
    let ws = topic_workspace(data, space)?;
    let db = store::read(data)?;
    let policy = store::policy(&db, space)?;
    if !policy.enabled || store::current_revision(&db, space, &scope.page_id)? != scope.revision {
        return Err("专题已更新或移除，请重新选择已发布专题".into());
    }
    let content = store::revision(&db, space, &scope.page_id, scope.revision)?;
    if !inputs_current(data, &ws, space, &policy, &content, &mut HashMap::new()) {
        return Err("专题资料或授权已变化，请重新审阅专题".into());
    }
    let refs: Vec<_> = content
        .originals()
        .filter(|r| verified_original(data, &ws, space, &policy, r))
        .cloned()
        .collect();
    if refs.is_empty() || refs.len() != content.originals().count() {
        return Err("专题无法核验全部原句，请重新审阅".into());
    }
    Ok((content.title, refs))
}

#[tauri::command]
pub(crate) async fn wiki_create_topic(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    project_id: String,
    title: String,
    run_id: Option<String>,
    document_ids: Vec<String>,
    ranges: Vec<reading::Choice>,
    expected_revision: i64,
    target: Option<TopicScope>,
    recipient: String,
    model: String,
) -> Result<Status, String> {
    let (ws, space) = active(&state)?;
    let generation = state
        .workspace_generation
        .load(std::sync::atomic::Ordering::SeqCst);
    let title = title.trim();
    if space != project_id
        || crate::organization::is_archived(&state.data_dir, &space)?
        || title.is_empty()
        || title.chars().count() > 120
        || title.chars().any(char::is_control)
        || document_ids.is_empty()
        || ranges.len() != document_ids.len()
        || document_ids.len() > MAX_AUTHORIZED_DOCUMENTS
        || document_ids.iter().collect::<HashSet<_>>().len() != document_ids.len()
    {
        return Err("请确认当前空间、专题名称和来源文档".into());
    }
    let provider = crate::settings(&state)?.chat;
    if !provider.enabled || provider.base_url != recipient || provider.model != model {
        return Err("问答模型或服务地址已变化，请重新核对".into());
    }
    let run_id = run_id
        .map(|id| uuid::Uuid::parse_str(&id))
        .transpose()
        .map_err(error)?
        .unwrap_or_else(uuid::Uuid::new_v4);
    let reservation = compile::Job::reserve(&state.data_dir, &space, run_id)?;
    {
        let _permit = crate::maintenance::mutation(&state.data_dir)?;
        let mut db = store::write(&state.data_dir)?;
        let tx = db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            .map_err(error)?;
        let mut policy = store::policy(&tx, &space)?;
        if policy.revision != expected_revision
            || policy.paused
            || (policy.revision > 0 && !policy.enabled)
            || (policy.enabled
                && policy.provider_fingerprint != crate::providers::fingerprint(&provider))
        {
            return Err("维护已暂停或授权已变化，请先在资料范围核对设置".into());
        }
        let key = store::title_key(title);
        let existing = store::find(&tx, &space, &key)?;
        let matches_target = match (&existing, &target) {
            (None, None) => true,
            (Some((id, revision)), Some(t)) => *id == t.page_id && *revision == t.revision,
            _ => false,
        };
        if !matches_target || store::pending_title(&tx, &space, &key)?.is_some() {
            return Err("空间已有同名专题或草案，请调整名称".into());
        }
        let before = policy.document_ids.len();
        let budget = compile::topic_budget(&provider) / document_ids.len();
        for (id, range) in document_ids.iter().zip(&ranges) {
            let (doc, text) = read_document(&state.data_dir, &ws, &space, id)?;
            reading::checked_excerpt(&doc, &text, &files::hash(&text), range, budget)?;
            if text.trim().is_empty() {
                return Err("所选资料没有可整理的文本".into());
            }
            if !policy.document_ids.contains(id) {
                policy.document_ids.push(id.clone());
            }
        }
        if policy.document_ids.len() > MAX_AUTHORIZED_DOCUMENTS {
            return Err("空间授权文档数量已达上限".into());
        }
        if !policy.enabled || before != policy.document_ids.len() {
            if !policy.enabled {
                policy.topic = title.to_string();
                policy.enabled = true;
                policy.provider_fingerprint = crate::providers::fingerprint(&provider);
            }
            policy.revision = policy.revision.checked_add(1).ok_or("授权版本已达上限")?;
            store::save_policy(&tx, &space, &policy)?;
        }
        tx.commit().map_err(error)?;
    }
    compile::run(
        Some(&app),
        &state,
        &ws,
        &space,
        generation,
        false,
        Some(compile::TopicInput {
            title,
            ids: &document_ids,
            target: target.as_ref(),
            ranges: Some(&ranges),
        }),
        Some(reservation),
    )
    .await?;
    status(&state.data_dir, &ws, &space)
}

#[derive(Serialize)]
pub(crate) struct Overview {
    running: bool,
    pending: usize,
    stale: usize,
    legacy: bool,
}

#[tauri::command]
pub(crate) fn wiki_topic_overview(
    state: State<'_, AppState>,
    project_id: String,
) -> Result<Overview, String> {
    let ws = topic_workspace(&state.data_dir, &project_id)?;
    if !store::exists(&state.data_dir)? {
        return Ok(Overview {
            running: false,
            pending: 0,
            stale: 0,
            legacy: false,
        });
    }
    let db = store::read(&state.data_dir)?;
    let policy = store::policy(&db, &project_id)?;
    let pages = store::pages(&db, &project_id)?;
    let mut hashes = HashMap::new();
    let stale = pages
        .iter()
        .filter(|(_, _, c)| {
            !inputs_current(&state.data_dir, &ws, &project_id, &policy, c, &mut hashes)
        })
        .count();
    let changes = store::changes(&db, &project_id)?;
    let legacy = pages.iter().any(|(id, _, _)| !id.starts_with("topic-"))
        || changes.iter().any(|c| !c.page_id.starts_with("topic-"));
    Ok(Overview {
        running: compile::active_run(&state.data_dir, &project_id).is_some(),
        pending: store::pending_count(&db, &project_id)? as usize,
        stale,
        legacy,
    })
}


/// Local preview only. A preview does not authorize sources, reserve a call or
/// send anything. The submit path reconstructs each range against fresh text.
#[tauri::command]
pub(crate) fn wiki_topic_reading(
    state: State<'_, AppState>,
    project_id: String,
    title: String,
    document_ids: Vec<String>,
    target: Option<TopicScope>,
    ranges: Option<Vec<reading::Choice>>,
) -> Result<reading::Preview, String> {
    let (ws, space) = active(&state)?;
    if space != project_id || crate::organization::is_archived(&state.data_dir, &space)? {
        return Err("请先回到当前文档空间 / Return to the active space".into());
    }
    let provider = crate::settings(&state)?.chat;
    reading::preview(
        &state.data_dir,
        &ws,
        &space,
        title.trim(),
        &document_ids,
        target.as_ref(),
        ranges.as_deref().unwrap_or_default(),
        compile::topic_budget(&provider),
    )
}

//! Use the current, saved question's scope, never a renderer-supplied path,
//! name or text. The choice does not modify the answer or join any records.
use super::*;

pub(super) fn choose(
    state: &AppState,
    conversation_id: &str,
    candidate_id: &str,
    general: bool,
    index: usize,
) -> Result<ChatResponse, String> {
    let data = &state.data_dir;
    let generation = crate::chat_runs::generation(state);
    let owner = if general {
        assistant::GENERAL_OWNER.to_string()
    } else {
        assistant::workspace_id(data, &crate::workspace(state)?)
    };
    let chat = assistant::get(data, &owner, conversation_id)?;
    if index == 0 || chat.archived || chat.scope.is_some() {
        return Err(CHANGED.into());
    }
    let turn = chat
        .turns
        .iter()
        .find(|t| {
            chat.active_leaf_id.as_ref() == Some(&t.id)
                && t.selected_candidate_id.as_deref() == Some(candidate_id)
        })
        .ok_or(CHANGED)?;
    let old = turn
        .candidates
        .iter()
        .find(|c| c.id == candidate_id && c.status == "complete")
        .and_then(|c| c.response.as_ref())
        .ok_or(CHANGED)?;
    if old["retrievalMode"] != "local-choice"
        || old["finishReason"] != "no_evidence"
        || general != turn.sources.is_some()
    {
        return Err(CHANGED.into());
    }
    let project = if general {
        turn.sources.as_ref().and_then(|s| s.project_id.as_deref())
    } else {
        owner.strip_prefix("managed:")
    }
    .ok_or(CHANGED)?;
    let rows = old[if general {
        "externalSources"
    } else {
        "sources"
    }]
    .as_array()
    .ok_or(CHANGED)?;
    let identity = |i: usize| -> Result<_, String> {
        let row = rows.get(i).ok_or(CHANGED)?;
        if general && (row["kind"] != "document" || row["projectId"] != project) {
            return Err(CHANGED.into());
        }
        Ok((
            row["documentId"].as_str().ok_or(CHANGED)?.to_string(),
            row[if general { "contentHash" } else { "hash" }]
                .as_str()
                .ok_or(CHANGED)?
                .to_string(),
        ))
    };
    let (project_id, project_hash) = identity(0)?;
    let (member_id, member_hash) = identity(index)?;
    let choice = Choice {
        project_id,
        project_hash,
        member_id,
        member_hash,
    };
    let ws = documents::library_workspace(data, project)?;
    let snap = crate::space_rules::settings_snapshot(data, &format!("managed:{project}"))?;
    if snap.rules.mode == "keyword"
        || !matches!(request(&turn.question), Some(Request::Employer(_)))
    {
        return Err(CHANGED.into());
    }
    let answer = compute(
        state,
        &ws,
        &turn.question,
        &snap.rules,
        snap.revision,
        turn.sources.as_ref(),
        Some(&choice),
    )?
    .ok_or(CHANGED)?;
    if generation != crate::chat_runs::generation(state)
        || assistant::get(data, &owner, conversation_id)?.revision != chat.revision
    {
        return Err(CHANGED.into());
    }
    Ok(answer)
}

#[tauri::command]
pub(crate) async fn local_lookup_choose(
    state: tauri::State<'_, AppState>,
    conversation_id: String,
    candidate_id: String,
    general: bool,
    index: usize,
) -> Result<ChatResponse, String> {
    choose(&state, &conversation_id, &candidate_id, general, index)
}

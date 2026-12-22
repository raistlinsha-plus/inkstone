//! Ephemeral follow-through for a previously ambiguous local chat result.
//! The renderer supplies no project, text, graph snapshot or source paths.
//! Reopen the selected conversation turn and verify its scope on every click.
use super::*;
use crate::assistant;
use serde_json::{json, Value};

const CHANGED: &str = "问题、图谱或资料已变化，请重新提问。";

#[derive(PartialEq)]
struct Request {
    project: String,
    question: String,
    stamp: String,
}

fn request(
    state: &AppState,
    conversation_id: &str,
    candidate_id: &str,
    general: bool,
) -> Result<Request, String> {
    let data = &state.data_dir;
    let owner = if general {
        assistant::GENERAL_OWNER.to_owned()
    } else {
        assistant::workspace_id(data, &crate::workspace(state)?)
    };
    let chat = assistant::get(data, &owner, conversation_id)?;
    if chat.scope.is_some() || chat.archived {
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
    let answer = turn
        .candidates
        .iter()
        .find(|c| c.id == candidate_id && c.status == "complete")
        .and_then(|c| c.response.as_ref())
        .ok_or(CHANGED)?;
    if answer["retrievalMode"] != "graph" || answer["finishReason"] != "no_evidence" {
        return Err(CHANGED.into());
    }
    let project = if general {
        let sources = turn.sources.as_ref().ok_or(CHANGED)?;
        if !sources.document_ids.is_empty()
            || !sources.attachments.is_empty()
            || sources.topic.is_some()
            || sources.image.is_some()
        {
            return Err(CHANGED.into());
        }
        sources.project_id.clone().ok_or(CHANGED)?
    } else {
        owner.strip_prefix("managed:").ok_or(CHANGED)?.to_owned()
    };
    Ok(Request {
        project,
        question: turn.question.clone(),
        stamp: answer["trace"]["graphRevision"]
            .as_str()
            .ok_or(CHANGED)?
            .to_owned(),
    })
}

fn resolve(data: &Path, req: &Request, choice: Option<&str>) -> Result<Value, String> {
    let ws = crate::documents::library_workspace(data, &req.project)?;
    let check = || {
        service::snapshot(data, &ws, &req.project, true)?
            .filter(|s| stamp(s) == req.stamp)
            .ok_or_else(|| CHANGED.to_owned())
    };
    let snapshot = check()?;
    let g = &snapshot.graph;
    let result = if let Some(key) = choice {
        let reply = query::clarify(g, &req.question, key).ok_or(CHANGED)?;
        if reply.status != "full" || reply.ids.is_empty() {
            // A failed multi-hop query can contain resolved names and even
            // values from complete branches. The inline chat preview has no
            // citations for these fragments, so return a reason code only.
            let reason = match reply.status.as_str() {
                "partial" | "conflict" | "ambiguous" | "clarify" => reply.status.as_str(),
                _ => "missing",
            };
            json!({"unresolved": reason})
        } else {
            json!({"answer": response(&snapshot, &req.question, reply)?})
        }
    } else {
        let reply = query::ask(g, &req.question).ok_or(CHANGED)?;
        if reply.choices.is_empty() || reply.status != "ambiguous" {
            return Err(CHANGED.into());
        }
        let mut choices = Vec::new();
        for c in reply.choices {
            let entity = g
                .entities
                .iter()
                .find(|e| e.id == c.entity_id)
                .ok_or(CHANGED)?;
            let row = g.facts.iter().find(|r| r.id == c.fact_id).ok_or(CHANGED)?;
            let (_, title) = snapshot.paths.get(&row.doc).ok_or(CHANGED)?;
            choices.push(json!({
                "key": c.key, "name": entity.name, "kind": entity.kind,
                "quote": row.quote, "title": title, "line": row.line, "date": row.date,
                "relevant": c.relevant,
            }));
        }
        json!({"choices": choices})
    };
    check()?;
    Ok(result)
}

fn lookup(
    state: &AppState,
    conversation_id: &str,
    candidate_id: &str,
    general: bool,
    choice: Option<&str>,
) -> Result<Value, String> {
    let generation = crate::chat_runs::generation(state);
    let req = request(state, conversation_id, candidate_id, general)?;
    let result = resolve(&state.data_dir, &req, choice)?;
    if generation != crate::chat_runs::generation(state)
        || req != request(state, conversation_id, candidate_id, general)?
    {
        return Err(CHANGED.into());
    }
    Ok(result)
}

#[tauri::command]
pub(crate) async fn graph_resolve_chat(
    state: tauri::State<'_, AppState>,
    conversation_id: String,
    candidate_id: String,
    general: bool,
    choice: Option<String>,
) -> Result<Value, String> {
    lookup(
        &state,
        &conversation_id,
        &candidate_id,
        general,
        choice.as_deref(),
    )
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod eval35;

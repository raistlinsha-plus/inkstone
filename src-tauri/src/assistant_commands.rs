use crate::{assistant, files, library, models::*, workspace, AppState};
use assistant::memory;
use std::{path::Path, sync::atomic::Ordering};
use tauri::{Emitter, State};

fn context(state: &AppState) -> Result<(Workspace, String), String> {
    let ws = workspace(state)?;
    let id = assistant::workspace_id(&state.data_dir, &ws);
    Ok((ws, id))
}

fn check_general_available() -> Result<(), String> {
    if env!("CARGO_PKG_VERSION") == "0.7.2" {
        Err("通用问答在 v0.7.3 中开放".into())
    } else {
        Ok(())
    }
}

fn owner(state: &AppState, general: Option<bool>) -> Result<String, String> {
    if general == Some(true) {
        check_general_available()?;
        Ok(assistant::GENERAL_OWNER.into())
    } else {
        Ok(context(state)?.1)
    }
}

fn memory_context(state: &AppState, root: &str) -> Result<(Workspace, String), String> {
    let (ws, id) = context(state)?;
    if ws.root != Path::new(root) {
        return Err("资料空间已切换，请重新打开记忆设置".into());
    }
    Ok((ws, id))
}

#[tauri::command]
pub fn assistant_memory_settings(
    state: State<'_, AppState>,
    workspace_root: Option<String>,
    general: Option<bool>,
) -> Result<serde_json::Value, String> {
    if general == Some(true) {
        check_general_available()?;
        let (preferences, _) = memory::preferences(&state.data_dir, assistant::GENERAL_OWNER)?;
        return Ok(serde_json::json!({"preferences":preferences,"legacy":[]}));
    }
    let (ws, id) = memory_context(&state, workspace_root.as_deref().ok_or("缺少资料空间")?)?;
    let (preferences, handled) = memory::preferences(&state.data_dir, &id)?;
    let legacy = crate::companion::legacy_answer_preferences(&state.data_dir, &ws)?
        .into_iter()
        .filter(|p| !handled.contains(&p.id))
        .collect::<Vec<_>>();
    Ok(serde_json::json!({"preferences":preferences,"legacy":legacy}))
}

#[tauri::command]
pub fn assistant_memory_update(
    state: State<'_, AppState>,
    workspace_root: Option<String>,
    change: memory::Change,
    general: Option<bool>,
) -> Result<serde_json::Value, String> {
    if general == Some(true) {
        check_general_available()?;
        if change.legacy_id.is_some() {
            return Err("请在原资料空间处理旧偏好".into());
        }
        memory::update(&state.data_dir, assistant::GENERAL_OWNER, change)?;
        return assistant_memory_settings(state, workspace_root, general);
    }
    let (ws, id) = memory_context(&state, workspace_root.as_deref().ok_or("缺少资料空间")?)?;
    if let Some(legacy_id) = &change.legacy_id {
        if !crate::companion::legacy_answer_preferences(&state.data_dir, &ws)?
            .iter()
            .any(|p| {
                p.id == *legacy_id
                    && p.scope == change.scope
                    && memory::Key::legacy(&p.key) == Some(change.key)
            })
        {
            return Err("旧偏好不在当前范围或已失效".into());
        }
    }
    memory::update(&state.data_dir, &id, change)?;
    assistant_memory_settings(state, workspace_root, general)
}

#[tauri::command]
pub fn assistant_history_preview(
    state: State<'_, AppState>,
    workspace_root: String,
    scope: Option<String>,
    reference: memory::HistoryRef,
) -> Result<memory::HistoryPreview, String> {
    let (ws, id) = memory_context(&state, &workspace_root)?;
    scope_label(&state, &ws, scope.as_deref())?;
    memory::history(&state.data_dir, &id, scope.as_deref(), &reference)
}
fn scope_label(state: &AppState, ws: &Workspace, scope: Option<&str>) -> Result<String, String> {
    if let Some(scope) = scope {
        files::validate_relative(scope)?;
        if !files::supported(Path::new(scope)) {
            return Err("此格式不能用作问答资料范围".into());
        }
        files::resolve(&ws.root, scope, false)?;
        if library::project_at_root(&state.data_dir, &ws.root).is_some()
            && library::title_for(&state.data_dir, &ws.root, scope).is_none()
        {
            return Err("文档已移除或不属于当前空间".into());
        }
        Ok(format!(
            "当前文档 · {}",
            library::title_for(&state.data_dir, &ws.root, scope)
                .map(|x| x.1)
                .unwrap_or_else(|| Path::new(scope)
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .into_owned())
        ))
    } else {
        Ok("当前空间".into())
    }
}
#[tauri::command]
pub fn assistant_pin(
    state: State<'_, AppState>,
    conversation_id: String,
    general: Option<bool>,
    pinned: bool,
) -> Result<(), String> {
    assistant::set_pin(
        &state.data_dir,
        &owner(&state, general)?,
        &conversation_id,
        pinned,
    )
}
#[tauri::command]
pub fn assistant_list(
    state: State<'_, AppState>,
    include_archived: Option<bool>,
    query: Option<String>,
    offset: Option<u32>,
    general: Option<bool>,
) -> Result<Vec<assistant::Summary>, String> {
    let id = owner(&state, general)?;
    assistant::list_page(
        &state.data_dir,
        &id,
        include_archived.unwrap_or(false),
        query.as_deref().unwrap_or(""),
        offset.unwrap_or(0),
    )
}
#[tauri::command]
pub fn assistant_create(
    state: State<'_, AppState>,
    scope: Option<String>,
    title: Option<String>,
    general: Option<bool>,
) -> Result<assistant::Conversation, String> {
    if general == Some(true) {
        check_general_available()?;
        return assistant::create(
            &state.data_dir,
            assistant::GENERAL_OWNER,
            None,
            "通用问答".into(),
            title,
        );
    }
    let (ws, id) = context(&state)?;
    let label = scope_label(&state, &ws, scope.as_deref())?;
    assistant::create(&state.data_dir, &id, scope, label, title)
}
#[tauri::command]
pub fn assistant_get(
    state: State<'_, AppState>,
    conversation_id: String,
    general: Option<bool>,
) -> Result<assistant::Conversation, String> {
    let id = owner(&state, general)?;
    assistant::get(&state.data_dir, &id, &conversation_id)
}
#[tauri::command]
pub fn assistant_update(
    state: State<'_, AppState>,
    conversation_id: String,
    expected_revision: i64,
    title: Option<String>,
    archived: Option<bool>,
    draft: Option<String>,
    draft_context: Option<assistant::DraftContext>,
    active_leaf_id: Option<String>,
    general: Option<bool>,
) -> Result<assistant::Conversation, String> {
    let id = owner(&state, general)?;
    assistant::update(
        &state.data_dir,
        &id,
        &conversation_id,
        expected_revision,
        title,
        archived,
        draft,
        active_leaf_id,
        draft_context,
    )
}
#[tauri::command]
pub fn assistant_save_running_draft(
    state: State<'_, AppState>,
    conversation_id: String,
    request_id: String,
    draft: String,
    draft_context: Option<assistant::DraftContext>,
    general: Option<bool>,
) -> Result<bool, String> {
    let id = owner(&state, general)?;
    assistant::save_running_draft(
        &state.data_dir,
        &id,
        &conversation_id,
        &request_id,
        &draft,
        draft_context.as_ref(),
    )
}
#[tauri::command]
pub fn assistant_delete_impact(
    state: State<'_, AppState>,
    conversation_id: String,
    expected_revision: i64,
    general: Option<bool>,
) -> Result<[i64; 3], String> {
    let id = owner(&state, general)?;
    assistant::delete_impact(&state.data_dir, &id, &conversation_id, expected_revision)
}
#[tauri::command]
pub fn assistant_delete(
    impact: Option<[i64; 3]>,
    state: State<'_, AppState>,
    keep_memories: Option<bool>,
    conversation_id: String,
    expected_revision: i64,
    general: Option<bool>,
) -> Result<(), String> {
    let id = owner(&state, general)?;
    assistant::delete_with_cards(&state.data_dir, &id, &conversation_id, expected_revision,keep_memories.unwrap_or(false),impact)
}
#[tauri::command]
pub fn assistant_export(
    state: State<'_, AppState>,
    conversation_id: String,
    general: Option<bool>,
) -> Result<assistant::Export, String> {
    let id = owner(&state, general)?;
    assistant::export(&state.data_dir, &id, &conversation_id)
}
#[tauri::command]
pub fn assistant_select_candidate(
    state: State<'_, AppState>,
    conversation_id: String,
    turn_id: String,
    candidate_id: String,
    expected_revision: i64,
    general: Option<bool>,
) -> Result<assistant::Conversation, String> {
    let id = owner(&state, general)?;
    assistant::select(
        &state.data_dir,
        &id,
        &conversation_id,
        &turn_id,
        &candidate_id,
        expected_revision,
    )
}
#[cfg_attr(test, derive(serde::Deserialize))]
#[cfg_attr(test, serde(rename_all = "camelCase", deny_unknown_fields))]
struct Ask {
    conversation_id: String,
    question: String,
    parent_turn_id: Option<String>,
    regenerate_turn_id: Option<String>,
    request_id: String,
    expected_revision: i64,
    semantic: Option<bool>,
    retrieval_mode: Option<String>,
    memory_options: Option<memory::Options>,
    general: Option<bool>,
    sources: Option<crate::assistant_sources::Selection>,
    vision_consent: Option<crate::assistant_images::VisionConsent>,
    web_access: Option<crate::assistant_sources::WebAccess>,
}
#[tauri::command]
pub async fn assistant_ask(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    conversation_id: String,
    question: String,
    parent_turn_id: Option<String>,
    regenerate_turn_id: Option<String>,
    request_id: String,
    expected_revision: i64,
    semantic: Option<bool>,
    retrieval_mode: Option<String>,
    memory_options: Option<memory::Options>,
    general: Option<bool>,
    sources: Option<crate::assistant_sources::Selection>,
    vision_consent: Option<crate::assistant_images::VisionConsent>,
    web_access: Option<crate::assistant_sources::WebAccess>,
) -> Result<assistant::Conversation, String> {
    // Keep the large reader/transport state machines out of the command
    // future, especially on the smaller native worker stacks.
    Box::pin(run_ask(
        Some(&app),
        &state,
        Ask {
            conversation_id,
            question,
            parent_turn_id,
            regenerate_turn_id,
            request_id,
            expected_revision,
            semantic,
            retrieval_mode,
            memory_options,
            general,
            sources,
            vision_consent,
            web_access,
        },
    ))
    .await
}

async fn run_ask(
    app: Option<&tauri::AppHandle>,
    state: &AppState,
    input: Ask,
) -> Result<assistant::Conversation, String> {
    let Ask {
        conversation_id,
        question,
        parent_turn_id,
        regenerate_turn_id,
        request_id,
        expected_revision,
        semantic,
        retrieval_mode,
        memory_options,
        general,
        sources,
        vision_consent,
        web_access,
    } = input;
    let _writable = crate::maintenance::begin_answer(&state.data_dir)?;
    let lease = state.chat_runs.register(&request_id, &conversation_id)?;
    let report = |ahead| {
        crate::chat_transport::queued();
        let _ = app.map(|app|app.emit("chat-status", serde_json::json!({"requestId":request_id,"stage":"queued","detail": format!("排队中 · 前方 {ahead} 个会话")})));
    };
    lease
        .observe(
            state,
            crate::chat_transport::observe(app, &request_id, crate::request_receipt::observe(async {
                let mut options = memory_options.unwrap_or_default();
                let repeat = regenerate_turn_id.is_some() || options.edited_from.is_some();
                let configured = crate::settings(state)?;
                options.require_pinned_retry = configured.chat.enabled;
                options.card_budget = (configured.chat.context_chars / 20).min(840);
                // Never attach fresh private context to retries or to a constrained source request.
                if let Some(decision) = &options.decision {
                    if repeat || !configured.chat.enabled {
                        return Err("请连接模型并在新问题中选用决定。 / Choose a model and ask a new question.".into());
                    }
                    if general == Some(true) {
                        let selected=sources.as_ref().ok_or("缺少决定所属的空间")?;
                        let project=selected.project_id.as_deref().ok_or("缺少决定所属的空间")?;
                        decision.preflight(state,&format!("managed:{project}"),&options,&question,Some(selected))?;
                    } else {
                        let owner=context(state)?.1;
                        if assistant::get(&state.data_dir,&owner,&conversation_id)?.scope.is_some(){
                            return Err("请切换到整空间问答后再选用决定。 / Ask the whole space to use a decision.".into());
                        }
                        decision.preflight(state,&owner,&options,&question,None)?;
                    }
                }
                if repeat { options.cards.clear(); }
                options.allow_personal = options.history.is_none() && options.selection.is_none()
                    && !matches!(options.reading_mode,Some(memory::ReadingMode::Grounded|memory::ReadingMode::Mixed))
                    && if general==Some(true) { sources.as_ref().is_none_or(|s|s.is_empty()) }
                       else { options.reading_mode==Some(memory::ReadingMode::General) };
                if repeat {
                    // A draft's override cannot redirect an accepted turn. An explicit
                    // replacement arrives as retry_model after reviewing its destination.
                    options.model = None;
                } else if configured.chat.enabled && options.model.is_none() {
                    let catalog = crate::model_catalog::Catalog::current(&state.data_dir, &configured)?;
                    let source_owner = if general == Some(true) {
                        sources.as_ref().and_then(|s| s.project_id.as_ref()).map(|p| format!("managed:{p}"))
                    } else {
                        Some(context(state)?.1)
                    };
                    let mut selected = String::new();
                    if let Some(owner) = source_owner.filter(|_| options.reading_mode != Some(memory::ReadingMode::General)) {
                        selected = crate::space_rules::settings_snapshot(&state.data_dir, &owner)?.rules.model;
                    }
                    options.model = if selected.is_empty() {
                        catalog.defaults.get("chat").cloned()
                    } else if let Some((service,_)) = catalog.selected("chat") {
                        Some(service.models.iter().find(|m| m.id == selected && m.uses.iter().any(|u| u=="chat"))
                            .map_or(selected.clone(), |m| m.reference.clone()))
                    } else {
                        Some(selected)
                    };
                }
                if general == Some(true) {
                    check_general_available()?;
                    if options.history.is_some() {
                        return Err("通用问答暂不支持附加其他会话的历史背景".into());
                    }
                    // Legacy clients can specify lexical-only via semantic=false
                    // without sending retrievalMode. Preserve it on this path too.
                    let mode = retrieval_mode.as_deref().unwrap_or(if semantic == Some(false) {
                        "keyword"
                    } else {
                        "hybrid"
                    });
                    let mut started = assistant::begin_with_reading(
                        &state.data_dir,
                        assistant::GENERAL_OWNER,
                        &conversation_id,
                        expected_revision,
                        &question,
                        parent_turn_id.as_deref(),
                        regenerate_turn_id.as_deref(),
                        &request_id,
                        mode,
                        sources,
                        web_access,
                        &mut options,
                    )?;
                    started.vision_consent = vision_consent;
                    let _ = app.map(|app| {
                        app.emit(
                            "assistant-accepted",
                            serde_json::json!({"requestId":request_id}),
                        )
                    });
                    let result = match lease
                        .ready_for(state, &started, assistant::GENERAL_OWNER, report)
                        .await
                    {
                        Err(e) => Err(e),
                        Ok(()) => {
                            Box::pin(crate::assistant_runtime::general(
                                app,
                                state,
                                &started,
                                &request_id,
                                mode,
                                &options,
                            ))
                            .await
                        }
                    };
                    return assistant::finish(
                        &state.data_dir,
                        assistant::GENERAL_OWNER,
                        &started,
                        result.as_ref().map_err(String::as_str),
                        crate::chat_runs::cancel(state).load(Ordering::SeqCst),
                    );
                }
                let (ws, id) = context(state)?;
                if let Some(reference) = &options.history {
                    if reference.digest.is_empty() {
                        return Err("请先预览历史问题".into());
                    }
                    let c = assistant::get(&state.data_dir, &id, &conversation_id)?;
                    memory::history(&state.data_dir, &id, c.scope.as_deref(), reference)?;
                }
                let generation = crate::chat_runs::generation(state);
                let started = assistant::begin_with_reading(
                    &state.data_dir,
                    &id,
                    &conversation_id,
                    expected_revision,
                    &question,
                    parent_turn_id.as_deref(),
                    regenerate_turn_id.as_deref(),
                    &request_id,
                    retrieval_mode
                        .as_deref()
                        .unwrap_or(if semantic == Some(false) {
                            "keyword"
                        } else {
                            "hybrid"
                        }),
                    None,
                    web_access,
                    &mut options,
                )?;
                // Acknowledgement follows durable acceptance. UI retains the input on all
                // failures before begin; a dropped event falls back to the final response.
                let _ = app.map(|app| {
                    app.emit(
                        "assistant-accepted",
                        serde_json::json!({"requestId":request_id}),
                    )
                });
                options.branch = Some(Box::new(started.clone()));
                let result = match lease.ready_for(state, &started, &id, report).await {
                    Ok(()) => match scope_label(state, &ws, started.scope.as_deref()) {
                        Ok(_) => Box::pin(crate::ask_pipeline(
                            app, state, &started.grounded_question, &started.prompt_question,
                            started.scope.clone(), &request_id, semantic, retrieval_mode, None,
                            Some(memory::Run { workspace: id.clone(), options }),
                            Some(&started.grounded_question), started.web_access,
                            started.previous_questions.last().map(String::as_str),
                        )).await,
                        Err(e) => Err(e),
                    },
                    Err(e) => Err(e),
                };
                let changed = generation != crate::chat_runs::generation(state);
                let result = if changed {
                    Err("资料空间已变化，已撤回本轮生成结果".into())
                } else {
                    result
                };
                let result = assistant::finish(
                    &state.data_dir,
                    &id,
                    &started,
                    result.as_ref().map_err(String::as_str),
                    crate::chat_runs::cancel(state).load(Ordering::SeqCst),
                );
                if changed {
                    return Err("资料空间已变化，请在当前空间继续问答".into());
                }
                result
            })),
        )
        .await
}

#[cfg(test)]
#[path = "parallel_chat_tests.rs"]
mod parallel_tests;

#[cfg(test)]
#[test]
fn scoped_question_wire_keeps_source_mode_independent_of_web_permission() {
    use crate::assistant_sources::WebAccess;
    let mut args = serde_json::json!({
        "question":"概括最新新闻。", "requestId":"sample", "conversationId":"test", "expectedRevision":4,
        "parentTurnId":null, "regenerateTurnId":null, "semantic":false, "retrievalMode":"keyword",
        "memoryOptions":{"readingMode":"general","skipPreferences":false,"history":null},
        "webAccess":"local-only"
    });
    let decoded: Ask = serde_json::from_value(args.clone()).unwrap();
    assert_eq!(decoded.web_access, Some(WebAccess::LocalOnly));
    assert_eq!(decoded.memory_options.unwrap().reading_mode, Some(memory::ReadingMode::General));
    args["webAccess"] = serde_json::json!("localOnly");
    assert!(serde_json::from_value::<Ask>(args).is_err());
}

#[cfg(test)]
#[path = "release_panel_tests.rs"]
mod release_panel;

#[cfg(test)]
#[path = "space_inventory_tests.rs"]
mod space_inventory_tests;

#[tauri::command]
pub async fn assistant_recall(
    state: State<'_, AppState>,
    workspace_root: Option<String>,
    general: bool,
    input: assistant::cards::recall::Query,
) -> Result<assistant::cards::recall::Page,String> {
    let owner = if general {
        check_general_available()?;
        if input.scope.is_some() {return Err("通用问答范围无效".into());}
        assistant::GENERAL_OWNER.to_string()
    } else {
        let (ws, owner)=memory_context(&state,workspace_root.as_deref().ok_or("请先选择空间")?)?;
        scope_label(&state,&ws,input.scope.as_deref())?;
        owner
    };
    let data=state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || assistant::cards::recall::search(&data,&owner,&input))
        .await.map_err(|_|"本机搜索已中断".to_string())?
}

#[tauri::command]
pub fn assistant_memories(
    state: State<'_, AppState>,
    workspace_root: Option<String>,
    general: bool,
    project: Option<String>,
    change: Option<assistant::cards::Change>,
) -> Result<assistant::cards::Collection,String> {
    let owner = if general {
        if let Some(p) = project {
            library::project_title(&state.data_dir,&p)?;
            format!("managed:{p}")
        } else { assistant::GENERAL_OWNER.to_string() }
    } else {
        memory_context(&state,workspace_root.as_deref().ok_or("请先选择空间")?)?.1
    };
    assistant::cards::manage(&state.data_dir,&owner,if general {assistant::GENERAL_OWNER} else {&owner},change)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemporaryReply {
    text: String,
    finish_reason: String,
}

/// No SQL conversation, lookup, draft, settings write or retrieval. A temporary exchange
/// exists only in the foreground component until the dialog is dismissed.
#[tauri::command]
pub async fn assistant_temporary(
    state: State<'_, AppState>,
    request_id: String,
    question: String,
    previous: Vec<(String, String)>,
    model: String,
    address: String,
) -> Result<TemporaryReply, String> {
    temporary(&state, request_id, question, previous, model, address).await
}
pub(crate) async fn temporary(
    state: &AppState,
    request_id: String,
    question: String,
    previous: Vec<(String, String)>,
    model: String,
    address: String,
) -> Result<TemporaryReply, String> {
    standalone(state, request_id, question, previous, model, address, None).await
}

/// Independent read-only answers. Resolve the confirmed service again after queueing.
#[tauri::command]
pub async fn compare_question(
    state: State<'_, AppState>,
    request_id: String,
    question: String,
    reference: String,
    model: String,
    address: String,
) -> Result<TemporaryReply, String> {
    if !request_id.starts_with("temp-compare-")
        || !crate::model_catalog::valid_reference(&reference)
    {
        return Err("请重新选择对比模型".into());
    }
    standalone(
        &state,
        request_id,
        question,
        vec![],
        model,
        address,
        Some(reference),
    )
    .await
}
pub(crate) async fn standalone(
    state: &AppState,
    request_id: String,
    question: String,
    previous: Vec<(String, String)>,
    model: String,
    address: String,
    reference: Option<String>,
) -> Result<TemporaryReply, String> {
    if !request_id.starts_with("temp-")
        || request_id.len() > 90
        || question.trim().is_empty()
        || question.chars().count() > 1500
        || previous.len() > 8
    {
        return Err("临时问题或上下文超出限制".into());
    }
    let lease = state.chat_runs.register(
        &request_id,
        if reference.is_some() {
            &request_id
        } else {
            "private-session"
        },
    )?;
    lease.observe(&state, async {
        lease.ready(|_|{}).await?;
        let mut config=crate::settings(&state)?.chat;
        if let Some(token) = reference {
            config.model=token;
            crate::model_catalog::configure_chat(state,&mut config,None)?;
            if config.model!=model || config.base_url!=address {
                return Err("对比模型已变化，请重新选择".into())
            }
        }
        if !config.enabled || config.model!=model || config.base_url!=address {
            return Err("问答模型已变化，请重新打开临时聊天".into());
        }
        let cancel=crate::chat_runs::cancel(&state);
        let total:usize=previous.iter().map(|(q,a)|q.chars().count()+a.chars().count()+30).sum();
        if total+question.chars().count()+150>config.context_chars {
            return Err("临时上下文过长，请清空本次对话后重试".into());
        }
        let key=crate::model_catalog::chat_key(&state,&config,&cancel).await?;
        let answer=crate::providers::stream_conversation(
            &state.client,&config,key.as_deref(),
            "你是砚台的临时聊天助手。只依据本次对话和通用知识回答，没有任何资料、工具和其他对话的访问权限。",
            &previous,question.trim(),None,crate::providers::ReplyKind::General,&cancel,None,&request_id
        ).await?;
        Ok(TemporaryReply { text: answer.text, finish_reason: answer.finish_reason })
    }).await
}

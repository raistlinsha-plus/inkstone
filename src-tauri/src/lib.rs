mod dossier;
mod app_facts;
mod answer_validation;
mod answer_revision;
mod attributes;
mod organize;
mod knowledge_transfer;
mod source_impacts;
mod extraction_session;
mod graph;
mod note_image;
mod note_tools;
mod assistant;
mod assistant_commands;
mod space_rules;
mod workspace_search;
mod assistant_runtime;
mod assistant_sources;
mod assistant_images;
mod brief;
mod decisions;
mod calendar;
mod personal_tasks;
mod calendar_commands;
mod task_note;
mod meeting_followup;
mod candidate_reading;
mod companion;
mod companion_commands;
mod motuan_desktop;
mod credentials;
mod db;
mod chunk_manager;
#[cfg(feature = "desktop-e2e")]
mod desktop_test;
mod desktop_open;
mod work;
mod work_agent;
mod work_desktop;
mod work_computer;
mod documents;
mod reading_windows;
#[cfg(test)]
mod eval_trace;
#[cfg(all(test, not(feature = "desktop-e2e")))]
mod workbench_live_tests;
#[cfg(test)]
mod evaluation;
#[cfg(test)]
mod evaluation_rc3;
#[cfg(test)]
mod evaluation_v062;
#[cfg(test)]
mod evaluation_v065;
#[cfg(test)]
mod evaluation_v066;
#[cfg(test)]
mod evaluation_v07;
#[cfg(test)]
mod evaluation_v086;
#[cfg(test)]
mod evaluation_v31;
mod evidence;
mod evidence_reader;
mod export_destination;
pub mod external_access;
mod files;
mod large_reader;
mod library;
mod media;
mod studio;
mod board_ask;
mod image_generation;
mod organization;
mod library_commands;
mod index_batch;
#[cfg(all(test, feature = "desktop-e2e"))]
mod local_acceptance;
mod local_credentials;
#[cfg(test)]
mod local_provider_key_tests;
mod maintenance;
mod desks;
mod scoped_writing;
mod epub;
mod reading_notes;
mod quick_capture;
mod model_catalog;
mod models;
mod providers;
mod request_receipt;
mod chat_transport;
mod retrieval;
mod web_retrieval;
mod wiki;
mod workbench;
#[cfg(target_os = "macos")]
mod window_lifecycle;

use models::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Manager, State};

mod chat_runs;

struct AppState {
    credentials: credentials::CredentialReader,
    workspace: Mutex<Option<Workspace>>,
    workspace_generation: AtomicU64,
    settings: Mutex<Settings>,
    settings_write: Mutex<()>,
    legacy_key_origins: HashMap<String, String>,
    last_workspace: Mutex<Option<String>>,
    job: Mutex<Option<Job>>,
    import_busy: Arc<AtomicBool>,
    import_cancel: Arc<AtomicBool>,
    cancel_index: AtomicBool,
    indexing_path: Mutex<Option<(String, String)>>,
    cancel_chat: Arc<AtomicBool>,
    chat_runs: chat_runs::Runs,
    provider_test: Mutex<Option<Arc<AtomicBool>>>,
    search_request: Mutex<Option<(String, Arc<AtomicBool>)>>,
    chat_request: Mutex<Option<String>>,
    chat_busy: AtomicBool,
    allow_quit: AtomicBool,
    data_dir: PathBuf,
    config_file: PathBuf,
    client: reqwest::Client,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct SavedConfig {
    settings: Settings,
    last_workspace: Option<String>,
    legacy_key_origins: Option<HashMap<String, String>>,
}
fn decode_saved_config(bytes: &[u8]) -> Option<(SavedConfig, HashMap<String, String>)> {
    let raw: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let config: SavedConfig = serde_json::from_value(raw.clone()).ok()?;
    let origins = config.legacy_key_origins.clone().unwrap_or_else(|| {
        let mut origins = HashMap::new();
        // Only explicit addresses from a decoded saved file may bind legacy role-only keys.
        for (kind, field) in [
            ("embedding", "baseUrl"),
            ("chat", "baseUrl"),
            ("rerank", "endpoint"),
        ] {
            if let Some(address) = raw
                .get("settings")
                .and_then(|s| s.get(kind))
                .and_then(|s| s.get(field))
                .and_then(serde_json::Value::as_str)
                .filter(|s| !s.trim().is_empty())
            {
                let valid = match kind {
                    "embedding" => providers::validate(&config.settings.embedding),
                    "chat" => providers::validate(&config.settings.chat),
                    _ => providers::validate_reranker(&config.settings.rerank),
                };
                if valid.is_ok() {
                    origins.insert(kind.to_string(), providers::credential_origin(address));
                }
            }
        }
        origins
    });
    Some((config, origins))
}
fn legacy_key_allowed(state: &AppState, kind: &str, address: &str) -> bool {
    state
        .legacy_key_origins
        .get(kind)
        .is_some_and(|origin| origin == &providers::credential_origin(address))
}
fn validate_explicit_key_clear(key: Option<&str>, clear: bool, label: &str) -> Result<(), String> {
    if clear && key.is_some_and(|s| !s.trim().is_empty()) {
        return Err(format!("删除{}密钥时不能同时输入新密钥", label));
    }
    Ok(())
}
fn should_read_test_key(
    typed_key: Option<&str>,
    skip_stored: bool,
    saved: &str,
    requested: &str,
) -> bool {
    !skip_stored && !typed_key.is_some_and(|s| !s.trim().is_empty()) && saved == requested
}
fn rerank_test_reuse_source(
    stored: &Settings,
    endpoint: &str,
    typed_key: Option<&str>,
    source: Option<&str>,
    skip_stored: bool,
) -> Result<Option<(String, String)>, String> {
    if skip_stored && source.is_some_and(|s| !s.trim().is_empty()) {
        return Err("已选择不使用已保存密钥，不能同时复用来源密钥".into());
    }
    rerank_reuse_source(stored, endpoint, typed_key, source, false, false, false)
}
fn rerank_reuse_source(
    stored: &Settings,
    endpoint: &str,
    typed_key: Option<&str>,
    source: Option<&str>,
    clear_target: bool,
    clear_embedding: bool,
    clear_chat: bool,
) -> Result<Option<(String, String)>, String> {
    let typed = typed_key.is_some_and(|s| !s.trim().is_empty());
    let source = source.filter(|s| !s.trim().is_empty());
    if clear_target && (typed || source.is_some()) {
        return Err("删除重排密钥时不能同时输入或复用密钥".into());
    }
    // An explicitly entered target key takes precedence over any stale reuse selection.
    if typed {
        return Ok(None);
    }
    let Some(role) = source else {
        return Ok(None);
    };
    if (role == "embedding" && clear_embedding) || (role == "chat" && clear_chat) {
        return Err("已选择删除来源密钥，不能同时复用".into());
    }
    Ok(Some((
        role.to_string(),
        providers::key_reuse_address(stored, role, endpoint)?,
    )))
}
fn managed_sources(
    data: &std::path::Path,
    ws: &Workspace,
) -> Result<Option<HashMap<String, (String, String)>>, String> {
    let parent = library::base(data).join("projects");
    let parent = parent.canonicalize().unwrap_or(parent);
    if ws.root.parent() != Some(parent.as_path()) {
        if ws.root.starts_with(&parent) {
            return Err("请选择文档空间，不可将其内部目录作为外部资料扫描".into());
        }
        return Ok(None);
    }
    let id = ws
        .root
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("文档库项目路径无效")?;
    let view = library::list(data).map_err(|_| "文档库状态暂不可核对，请稍后重试")?;
    if !view.projects.iter().any(|p| p.id == id) {
        return Err("文档库项目已移除，未使用旧索引".into());
    }
    Ok(Some(
        view.documents
            .into_iter()
            .filter(|d| d.project_id == id && d.status == "ready")
            .map(|d| (d.path, (d.id, d.title)))
            .collect(),
    ))
}
fn sources_current(state: &AppState, ws: &Workspace, sources: &[SearchResult]) -> bool {
    let authorized = match managed_sources(&state.data_dir, ws) {
        Ok(Some(documents)) => sources.iter().all(|s| {
            documents.get(&s.path).is_some_and(|(id, title)| {
                s.document_id.as_ref() == Some(id) && s.title.as_ref().is_none_or(|t| t == title)
            })
        }),
        Ok(None) => sources.iter().all(|s| s.document_id.is_none()),
        Err(_) => false,
    };
    authorized && retrieval::source_versions_current(ws, sources)
        && candidate_reading::named_sources::still_indexed(ws, sources)
        && candidate_reading::subject::still_indexed(ws, sources)
}
#[cfg(test)]
mod config_credential_tests {
    use super::*;
    #[tokio::test]
    async fn local_service_keys_survive_restarts_and_explicit_import_runs_once() {
        let dir = tempfile::tempdir().unwrap();
        let mut settings = Settings::default();
        settings.chat.base_url = "https://synthetic.test/v1".into();
        let make_state = || {
            evaluation_v086::isolated_state(dir.path(), settings.clone(), Default::default())
                .unwrap()
        };
        let state = make_state();
        let address = settings.chat.base_url.as_str();
        let cancel = AtomicBool::new(false);
        assert_eq!(
            read_key(&state, "chat", address, &cancel).await.unwrap(),
            None
        );
        assert!(
            import_from_keychain(&state, "chat".into(), |kind, address, allow_role_only| {
                assert_eq!(kind, "chat");
                assert_eq!(address, "https://synthetic.test/v1");
                assert!(!allow_role_only);
                Ok(Some("synthetic-only".into()))
            })
            .await
            .unwrap()
        );
        for reader in [&state, &state, &make_state()] {
            assert_eq!(
                read_key(reader, "chat", address, &cancel)
                    .await
                    .unwrap()
                    .as_deref(),
                Some("synthetic-only")
            );
        }
        let never_prompt = |_: &str, _: &str, _: bool| panic!("old keychain must not be touched");
        assert!(
            import_from_keychain(&make_state(), "chat".into(), never_prompt)
                .await
                .unwrap()
        );
        assert_eq!(
            read_key(&state, "embedding", address, &cancel)
                .await
                .unwrap(),
            None
        );
        assert_eq!(
            read_key(&state, "chat", "https://other.test/v1", &cancel)
                .await
                .unwrap(),
            None
        );
        local_credentials::save(dir.path(), "chat", address, None, true).unwrap();
        assert!(
            !import_from_keychain(&make_state(), "chat".into(), never_prompt)
                .await
                .unwrap()
        );
        assert_eq!(
            read_key(&state, "chat", address, &cancel).await.unwrap(),
            None
        );
    }

    #[tokio::test]
    async fn late_import_keeps_the_users_replacement_and_checks_the_saved_endpoint() {
        for change_address in [false, true] {
            let dir = tempfile::tempdir().unwrap();
            let state =
                evaluation_v086::isolated_state(dir.path(), Default::default(), Default::default())
                    .unwrap();
            let address = saved_credential_address(&state, "chat").unwrap();
            let (started, wait) = tokio::sync::oneshot::channel();
            let (release, blocked) = std::sync::mpsc::channel();
            let importing = import_from_keychain(&state, "chat".into(), move |_, _, _| {
                started.send(()).unwrap();
                blocked
                    .recv_timeout(std::time::Duration::from_secs(10))
                    .unwrap();
                Ok(Some("old-synthetic".into()))
            });
            let edit = async {
                wait.await.unwrap();
                if change_address {
                    state.settings.lock().unwrap().chat.base_url = "https://new.test/v1".into();
                } else {
                    local_credentials::save(
                        dir.path(),
                        "chat",
                        &address,
                        Some("new-synthetic"),
                        false,
                    )
                    .unwrap();
                }
                release.send(()).unwrap();
            };
            let (result, _) = tokio::join!(importing, edit);
            let local = local_key(&state, "chat", &address).unwrap();
            if change_address {
                assert!(result.is_err());
                assert!(local.is_none());
            } else {
                assert_eq!(result, Ok(true));
                assert_eq!(local.as_deref(), Some("new-synthetic"));
            }
        }
    }
    #[test]
    fn legacy_origins_require_a_decoded_file_with_explicit_saved_addresses() {
        assert!(decode_saved_config(b"{broken").is_none());
        assert!(decode_saved_config(b"{}").unwrap().1.is_empty());
        let (_, origins) = decode_saved_config(
            br#"{"settings":{"embedding":{"baseUrl":"https://a.example/v1"}}}"#,
        )
        .unwrap();
        assert_eq!(
            origins.get("embedding"),
            Some(&providers::credential_origin("https://a.example/v1"))
        );
        assert!(!origins.contains_key("chat"));
        let (config, preserved) = decode_saved_config(br#"{"settings":{"embedding":{"baseUrl":"https://b.example/v1"}},"legacyKeyOrigins":{"embedding":"old-binding"}}"#).unwrap();
        assert_eq!(config.settings.embedding.base_url, "https://b.example/v1");
        assert_eq!(
            preserved.get("embedding").map(String::as_str),
            Some("old-binding")
        );
    }
    #[test]
    fn rerank_reuse_is_opt_in_typed_key_wins_and_delete_flags_fail_closed() {
        let mut s = Settings::default();
        s.embedding.base_url = "https://aihubmix.com/v1".into();
        s.chat.base_url = "https://aihubmix.com/chat".into();
        let target = "https://aihubmix.com/v1/rerank";
        assert!(
            rerank_reuse_source(&s, target, None, None, false, false, false)
                .unwrap()
                .is_none()
        );
        assert_eq!(
            rerank_reuse_source(&s, target, None, Some("embedding"), false, false, false).unwrap(),
            Some(("embedding".into(), s.embedding.base_url.clone()))
        );
        assert!(rerank_reuse_source(
            &s,
            target,
            Some("typed-target-key"),
            Some("invalid-stale-source"),
            false,
            true,
            true
        )
        .unwrap()
        .is_none());
        for (typed, source, target_clear, embedding_clear, chat_clear) in [
            (None, Some("embedding"), true, false, false),
            (Some("typed"), None, true, false, false),
            (None, Some("embedding"), false, true, false),
            (None, Some("chat"), false, false, true),
        ] {
            assert!(rerank_reuse_source(
                &s,
                target,
                typed,
                source,
                target_clear,
                embedding_clear,
                chat_clear
            )
            .is_err());
        }
        assert!(rerank_reuse_source(
            &s,
            "https://other.example/rerank",
            None,
            Some("embedding"),
            false,
            false,
            false
        )
        .is_err());
    }
    #[test]
    fn pending_delete_blocks_stored_test_keys_and_any_explicit_reuse() {
        let saved = "https://aihubmix.com/v1";
        assert!(should_read_test_key(None, false, saved, saved));
        assert!(!should_read_test_key(None, true, saved, saved));
        assert!(!should_read_test_key(
            Some("typed-test-key"),
            false,
            saved,
            saved
        ));
        assert!(!should_read_test_key(
            None,
            false,
            saved,
            "https://other.example/v1"
        ));
        let mut s = Settings::default();
        s.embedding.base_url = saved.into();
        assert!(rerank_test_reuse_source(
            &s,
            "https://aihubmix.com/v1/rerank",
            None,
            Some("embedding"),
            true
        )
        .is_err());
        assert!(rerank_test_reuse_source(
            &s,
            "https://aihubmix.com/v1/rerank",
            Some("typed"),
            Some("embedding"),
            true
        )
        .is_err());
        assert!(
            rerank_test_reuse_source(&s, "https://aihubmix.com/v1/rerank", None, None, true)
                .unwrap()
                .is_none()
        );
    }
    #[test]
    fn explicit_role_delete_and_typed_key_are_rejected_before_any_keychain_work() {
        for label in ["向量", "问答", "重排"] {
            assert!(validate_explicit_key_clear(Some("typed-key"), true, label).is_err());
            assert!(validate_explicit_key_clear(Some("typed-key"), false, label).is_ok());
            assert!(validate_explicit_key_clear(Some("  "), true, label).is_ok());
        }
    }
    #[test]
    fn managed_catalogue_errors_never_reclassify_project_files_as_external() {
        let data = tempfile::tempdir().unwrap();
        let doc = library::create_document(data.path(), "inbox", "资料.md", "本地资料").unwrap();
        let ws = Workspace {
            root: library::project_root(data.path(), "inbox").unwrap(),
            db: data.path().join("index"),
        };
        assert!(managed_sources(data.path(), &ws)
            .unwrap()
            .unwrap()
            .contains_key(&doc.path));
        library::trash(data.path(), &doc.id, false).unwrap();
        assert!(managed_sources(data.path(), &ws)
            .unwrap()
            .unwrap()
            .is_empty());
        let c =
            rusqlite::Connection::open(library::base(data.path()).join("catalog.sqlite3")).unwrap();
        c.pragma_update(None, "user_version", 99).unwrap();
        assert!(managed_sources(data.path(), &ws).is_err());
    }
}
fn workspace(state: &AppState) -> Result<Workspace, String> {
    if let Some(pinned) = chat_runs::workspace() {return pinned.ok_or_else(|| "请先打开一个本地目录".into());}
    state
        .workspace
        .lock()
        .map_err(|_| "内部状态不可用")?
        .clone()
        .ok_or("请先打开一个本地目录".into())
}
fn settings(state: &AppState) -> Result<Settings, String> {
    let mut config = state.settings.lock().map_err(|_| "内部状态不可用")?.clone();
    model_catalog::hydrate(&mut config);
    Ok(config)
}
fn persist(state: &AppState) -> Result<(), String> {
    let config = SavedConfig {
        settings: settings(state)?,
        legacy_key_origins: Some(state.legacy_key_origins.clone()),
        last_workspace: state
            .last_workspace
            .lock()
            .map_err(|_| "内部状态不可用")?
            .clone(),
    };
    files::write_atomic(
        &state.config_file,
        &serde_json::to_vec_pretty(&config).map_err(|e| e.to_string())?,
    )
}
fn check_idle(state: &AppState) -> Result<(), String> {
    if state.import_busy.load(Ordering::SeqCst) {
        return Err("请先完成或停止导入".into());
    }
    if state.job.lock().map_err(|_| "内部状态不可用")?.is_some()
        || state.chat_busy.load(Ordering::SeqCst)
    {
        return Err("请先停止正在进行的建库或问答".into());
    }
    Ok(())
}
fn validate_job(state: &AppState, id: &str, ws: &Workspace, profile: &str) -> Result<(), String> {
    if state.cancel_index.load(Ordering::SeqCst) {
        return Err("建库已取消".into());
    }
    let lock = state.job.lock().map_err(|_| "内部状态不可用")?;
    if lock
        .as_ref()
        .is_none_or(|j| j.id != id || j.root != ws.root || j.profile != profile)
    {
        return Err("建库任务已失效，请重新开始".into());
    }
    Ok(())
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    settings: SettingsView,
    last_workspace: Option<String>,
    data_dir: String,
    library_id: String,
}
#[tauri::command]
async fn bootstrap(state: State<'_, AppState>) -> Result<Bootstrap, String> {
    #[cfg(feature = "desktop-e2e")]
    desktop_test::record_bootstrap(&state.data_dir)?;
    Ok(Bootstrap {
        settings: get_settings(state.clone()).await?,
        last_workspace: state
            .last_workspace
            .lock()
            .map_err(|_| "内部状态不可用")?
            .clone(),
        data_dir: state.data_dir.display().to_string(),
        library_id: files::hash(state.data_dir.as_os_str().as_encoded_bytes()),
    })
}
#[tauri::command]
async fn get_settings(state: State<'_, AppState>) -> Result<SettingsView, String> {
    let s = settings(&state)?;
    let embedding = has_local_key(&state, "embedding", &s.embedding.base_url);
    let chat = has_local_key(&state, "chat", &s.chat.base_url);
    let rerank = has_local_key(&state, "rerank", &s.rerank.endpoint);
    let key_warning =
        if embedding.is_err() || chat.is_err() || (s.rerank.enabled && rerank.is_err()) {
            Some("本机凭据配置无法读取，请检查配置文件及其权限。".into())
        } else {
            None
        };
    let model_catalog = model_catalog::Catalog::current(&state.data_dir,&s)?.view(&state)?;
    Ok(SettingsView {
        model_catalog,
        candidate_reading: s.candidate_reading,
        embedding: s.embedding,
        chat: s.chat,
        rerank: s.rerank,
        has_embedding_key: embedding.unwrap_or(false),
        has_chat_key: chat.unwrap_or(false),
        has_rerank_key: rerank.unwrap_or(false),
        key_warning,
    })
}
#[tauri::command]
async fn save_settings(
    state: State<'_, AppState>,
    mut value: Settings,
    embedding_key: Option<String>,
    chat_key: Option<String>,
    clear_embedding_key: bool,
    clear_chat_key: bool,
    rerank_key: Option<String>,
    clear_rerank_key: Option<bool>,
    reuse_rerank_key_from: Option<String>,
) -> Result<SettingsView, String> {
    validate_explicit_key_clear(embedding_key.as_deref(), clear_embedding_key, "向量")?;
    validate_explicit_key_clear(chat_key.as_deref(), clear_chat_key, "问答")?;
    validate_explicit_key_clear(
        rerank_key.as_deref(),
        clear_rerank_key.unwrap_or(false),
        "重排",
    )?;
    check_idle(&state)?;
    providers::validate(&value.embedding)?;
    providers::validate(&value.chat)?;
    providers::validate_reranker(&value.rerank)?;
    let reuse = rerank_reuse_source(
        &settings(&state)?,
        &value.rerank.endpoint,
        rerank_key.as_deref(),
        reuse_rerank_key_from.as_deref(),
        clear_rerank_key.unwrap_or(false),
        clear_embedding_key,
        clear_chat_key,
    )?;
    {
        let _write = state
            .settings_write
            .lock()
            .map_err(|_| "模型设置保存状态不可用")?;
        check_idle(&state)?;
        providers::validate(&value.embedding)?;
        providers::validate(&value.chat)?;
        providers::validate_reranker(&value.rerank)?;
        let old = settings(&state)?;
        value.model_catalog = old.model_catalog.clone();
        if old.model_catalog.is_some() {
            if value.chat.base_url!=old.chat.base_url || value.chat.model!=old.chat.model || value.chat.enabled!=old.chat.enabled ||
                value.embedding.base_url!=old.embedding.base_url || value.embedding.model!=old.embedding.model || value.embedding.enabled!=old.embedding.enabled ||
                value.rerank.endpoint!=old.rerank.endpoint || value.rerank.model!=old.rerank.model || value.rerank.enabled!=old.rerank.enabled ||
                clear_chat_key || clear_embedding_key || clear_rerank_key.unwrap_or(false) || chat_key.is_some() || embedding_key.is_some() || rerank_key.is_some() || reuse.is_some(){
                return Err("请在模型服务页更改连接和默认模型".into());
            }
        }
        let reused = if let Some((role, address)) = &reuse {
            if providers::key_reuse_address(&old, role, &value.rerank.endpoint)? != *address {
                return Err("来源服务配置已变化，请重新选择复用来源".into());
            }
            Some(
                local_key(&state, role, address)?
                    .ok_or("来源服务尚未保存可用密钥，请先配置来源服务")?,
            )
        } else {
            None
        };
        // Persist legacy bindings before any credential mutation; restart must preserve their original address.
        persist(&state)?;
        if clear_embedding_key
            || clear_chat_key
            || clear_rerank_key.unwrap_or(false)
            || old.embedding.base_url != value.embedding.base_url
            || old.chat.base_url != value.chat.base_url
            || old.rerank.endpoint != value.rerank.endpoint
            || embedding_key.as_ref().is_some_and(|s| !s.trim().is_empty())
            || chat_key.as_ref().is_some_and(|s| !s.trim().is_empty())
            || rerank_key.as_ref().is_some_and(|s| !s.trim().is_empty())
            || reused.is_some()
        {
            state.credentials.invalidate();
        }
        local_credentials::save(
            &state.data_dir,
            "embedding",
            &value.embedding.base_url,
            embedding_key.as_deref(),
            clear_embedding_key || old.embedding.base_url != value.embedding.base_url,
        )?;
        local_credentials::save(
            &state.data_dir,
            "chat",
            &value.chat.base_url,
            chat_key.as_deref(),
            clear_chat_key || old.chat.base_url != value.chat.base_url,
        )?;
        local_credentials::save(
            &state.data_dir,
            "rerank",
            &value.rerank.endpoint,
            rerank_key
                .as_deref()
                .filter(|s| !s.trim().is_empty())
                .or(reused.as_deref()),
            clear_rerank_key.unwrap_or(false) || old.rerank.endpoint != value.rerank.endpoint,
        )?;
        *state.settings.lock().map_err(|_| "内部状态不可用")? = value;
        if let Err(error) = persist(&state) {
            *state.settings.lock().map_err(|_| "内部状态不可用")? = old;
            return Err(error);
        }
    }
    get_settings(state).await
}

async fn read_key(
    state: &AppState,
    kind: &str,
    address: &str,
    cancel: &AtomicBool,
) -> Result<Option<String>, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("操作已取消".into());
    }
    local_key(state, kind, address)
}

fn local_key(state: &AppState, kind: &str, address: &str) -> Result<Option<String>, String> {
    let config = settings(state)?;
    if let Some((service,_)) = config.model_catalog.as_ref().and_then(|c| c.selected(kind)) {
        if service.endpoint(kind) == address {
            return local_key_raw(state,&service.credential_slot,&service.address);
        }
    }
    local_key_raw(state, kind,address)
}
fn local_key_raw(state: &AppState, kind: &str, address: &str) -> Result<Option<String>, String> {
    let data = &state.data_dir;
    #[cfg(test)]
    let data = evaluation_v086::credential_directory(data);
    match local_credentials::lookup(data.as_path(), kind, address)? {
        local_credentials::LocalKey::Saved(key) => Ok(Some(key)),
        _ => Ok(None),
    }
}

fn has_local_key(state: &AppState, kind: &str, address: &str) -> Result<bool, String> {
    Ok(local_key(state, kind, address)?.is_some())
}

fn saved_credential_address(state: &AppState, kind: &str) -> Result<String, String> {
    let config = settings(state)?;
    match kind {
        "chat" => Ok(config.chat.base_url),
        "embedding" => Ok(config.embedding.base_url),
        "rerank" => Ok(config.rerank.endpoint),
        web_retrieval::KEY_KIND => Ok(web_retrieval::ENDPOINT.to_owned()),
        _ => Err("未知的凭据用途".into()),
    }
}

#[tauri::command]
async fn import_legacy_model_key(state: State<'_, AppState>, kind: String) -> Result<bool, String> {
    if cfg!(feature = "desktop-e2e") {
        return Err("隔离版本无法导入日常应用的钥匙串凭据。".into());
    }
    import_from_keychain(&state, kind, providers::legacy_key_for_import).await
}

async fn import_from_keychain<F>(state: &AppState, kind: String, read: F) -> Result<bool, String>
where
    F: FnOnce(&str, &str, bool) -> Result<Option<String>, String> + Send + 'static,
{
    let address = saved_credential_address(state, &kind)?;
    match local_credentials::lookup(&state.data_dir, &kind, &address)? {
        local_credentials::LocalKey::Saved(_) => return Ok(true),
        local_credentials::LocalKey::Cleared => return Ok(false),
        local_credentials::LocalKey::Missing => {}
    }
    let allow_legacy =
        kind != web_retrieval::KEY_KIND && legacy_key_allowed(state, &kind, &address);
    let identity = credentials::Identity::new(&kind, &address, allow_legacy);
    let role = kind.clone();
    let old_address = address.clone();
    let cancelled = AtomicBool::new(false);
    let result = state
        .credentials
        .read_for_import(identity, &cancelled, move || {
            read(&role, &old_address, allow_legacy)
        })
        .await?;
    let Some(secret) = result else {
        return Ok(false);
    };
    let _write = state
        .settings_write
        .lock()
        .map_err(|_| "模型设置保存状态不可用")?;
    if saved_credential_address(state, &kind)? != address {
        return Err("服务地址已变化，请重新核对后导入。".into());
    }
    let stored = local_credentials::import_if_missing(&state.data_dir, &kind, &address, &secret)?;
    Ok(matches!(stored, local_credentials::LocalKey::Saved(_)))
}
#[tauri::command]
fn cancel_provider_test(state: State<'_, AppState>) {
    if let Ok(lock) = state.provider_test.lock() {
        if let Some(token) = lock.as_ref() {
            token.store(true, Ordering::SeqCst);
        }
    }
}
#[tauri::command]
async fn test_provider(
    state: State<'_, AppState>,
    kind: String,
    provider: Provider,
    key: Option<String>,
    skip_stored_key: Option<bool>,
) -> Result<String, String> {
    providers::validate(&provider)?;
    if !matches!(kind.as_str(), "embedding" | "chat") {
        return Err("未知模型服务".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(old) = state
        .provider_test
        .lock()
        .map_err(|_| "内部状态不可用")?
        .replace(cancel.clone())
    {
        old.store(true, Ordering::SeqCst);
    }
    let stored = settings(&state)?;
    let old = if kind == "embedding" {
        stored.embedding
    } else {
        stored.chat
    };
    let key = if key.as_ref().is_some_and(|k| !k.trim().is_empty()) {
        key.map(|k| k.trim().to_string())
    } else if should_read_test_key(
        key.as_deref(),
        skip_stored_key.unwrap_or(false),
        &old.base_url,
        &provider.base_url,
    ) {
        read_key(&state, &kind, &provider.base_url, &cancel).await?
    } else {
        None
    };
    if kind == "embedding" {
        let result = providers::embed(
            &state.client,
            &provider,
            key.as_deref(),
            &["测试：本地知识库".into()],
            &cancel,
        )
        .await?;
        Ok(format!("连接成功，返回 {} 维向量", result[0].len()))
    } else {
        let source = SearchResult {
            id: 0,
            path: "连接测试.md".into(),
            text: "测试结果：服务已连接。".into(),
            heading: "测试".into(),
            start_line: 1,
            end_line: 1,
            hash: String::new(),
            score: 0.0,
            title: None,
            document_id: None,
            bm25_score: None,
            vector_distance: None,
            bm25_rank: None,
            vector_rank: None,
            rerank_score: None,
            evidence: true,
            match_kind: "keyword".into(),
        };
        providers::chat(
            &state.client,
            &provider,
            key.as_deref(),
            "请简短确认测试结果",
            &[source],
            &cancel,
            None,
            "",
        )
        .await?;
        Ok("连接成功，已收到回答文本".into())
    }
}
#[tauri::command]
async fn test_reranker(
    state: State<'_, AppState>,
    provider: RerankProvider,
    key: Option<String>,
    reuse_key_from: Option<String>,
    skip_stored_key: Option<bool>,
) -> Result<String, String> {
    let mut provider = provider;
    provider.enabled = true;
    providers::validate_reranker(&provider)?;
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some(old) = state
        .provider_test
        .lock()
        .map_err(|_| "内部状态不可用")?
        .replace(cancel.clone())
    {
        old.store(true, Ordering::SeqCst);
    }
    let stored = settings(&state)?;
    let reuse = rerank_test_reuse_source(
        &stored,
        &provider.endpoint,
        key.as_deref(),
        reuse_key_from.as_deref(),
        skip_stored_key.unwrap_or(false),
    )?;
    let operation = async {
        let key = if key.as_ref().is_some_and(|k| !k.trim().is_empty()) {
            key.map(|s| s.trim().to_string())
        } else if let Some((role, address)) = reuse {
            Some(
                read_key(&state, &role, &address, &cancel)
                    .await?
                    .ok_or("来源服务尚未保存可用密钥")?,
            )
        } else if should_read_test_key(
            key.as_deref(),
            skip_stored_key.unwrap_or(false),
            &stored.rerank.endpoint,
            &provider.endpoint,
        ) {
            read_key(&state, "rerank", &provider.endpoint, &cancel).await?
        } else {
            None
        };
        let mut docs = vec![
            "本地文档保存在自己的电脑上，支持关键词检索。".into(),
            "香蕉是一种水果。".into(),
        ];
        docs.truncate(provider.candidate_count.min(2));
        let result = providers::rerank(
            &state.client,
            &provider,
            key.as_deref(),
            "本地文档如何检索",
            &docs,
            &cancel,
        )
        .await?;
        Ok::<_, String>(format!(
            "连接成功，返回 {} 个有效重排结果；请用自己的资料校准分数门槛。",
            result.len()
        ))
    };
    tokio::time::timeout(
        std::time::Duration::from_millis(provider.timeout_ms),
        operation,
    )
    .await
    .map_err(|_| "重排连接测试超时，可调整超时后重试".to_string())?
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceView {
    root: String,
    name: String,
    files: Vec<FileEntry>,
    stats: Stats,
    warning: Option<String>,
    managed_project_id: Option<String>,
}
fn workspace_index_path(data: &std::path::Path, root: &std::path::Path) -> PathBuf {
    data.join("workspaces").join(format!(
        "{}.sqlite3",
        files::hash(root.to_string_lossy().as_bytes())
    ))
}
#[tauri::command]
async fn open_workspace(state: State<'_, AppState>, root: String) -> Result<WorkspaceView, String> {
    #[cfg(feature = "desktop-e2e")]
    desktop_test::workspace(&state.data_dir, std::path::Path::new(&root))?;
    check_idle(&state)?;
    let generation = state.workspace_generation.fetch_add(1, Ordering::SeqCst) + 1;
    work_desktop::stop();
    work::host::inkstone_work_emergency_stop();
    let root = PathBuf::from(root)
        .canonicalize()
        .map_err(|_| "无法打开目录，请重新选择")?;
    if !root.is_dir() {
        return Err("请选择一个文件夹".into());
    }
    let tree = if let Some(id) = library::project_at_root(&state.data_dir, &root) {
        library::flat_tree(&state.data_dir, &id)?
    } else {
        files::list_tree(&root)?
    };
    let db_dir = state.data_dir.join("workspaces");
    fs::create_dir_all(&db_dir).map_err(|e| e.to_string())?;
    let ws = Workspace {
        db: workspace_index_path(&state.data_dir, &root),
        root,
    };
    let profile = providers::fingerprint(&settings(&state)?.embedding);
    let (stats, warning) = match db::open(&ws.db) {
        Ok(conn) => (db::stats(&conn, &profile), None),
        Err(_) => (
            Stats {
                documents: 0,
                keyword_documents: 0,
                vector_documents: 0,
                total_documents: None,
                chunks: 0,
                vectors: 0,
                embedding_ready: false,
            },
            Some("知识索引暂不可用，本地文件仍可编辑。请稍后重建索引。".into()),
        ),
    };
    let mut result = WorkspaceView {
        root: ws.root.display().to_string(),
        managed_project_id: library::project_at_root(&state.data_dir, &ws.root),
        name: ws
            .root
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        files: tree,
        stats,
        warning,
    };
    if let Some(id) = &result.managed_project_id {
        result.name = library::project_title(&state.data_dir, id)?;
    }
    let mut selected_workspace = state.workspace.lock().map_err(|_| "内部状态不可用")?;
    if state.workspace_generation.load(Ordering::SeqCst) != generation {
        return Err("目录请求已被新的选择取代".into());
    }
    *state.last_workspace.lock().map_err(|_| "内部状态不可用")? = Some(result.root.clone());
    *selected_workspace = Some(ws);
    persist(&state)?;
    Ok(result)
}
#[tauri::command]
async fn list_files(state: State<'_, AppState>) -> Result<Vec<FileEntry>, String> {
    let ws = workspace(&state)?;
    if let Some(id) = library::project_at_root(&state.data_dir, &ws.root) {
        library::flat_tree(&state.data_dir, &id)
    } else {
        files::list_tree(&ws.root)
    }
}
#[tauri::command]
async fn read_file(state: State<'_, AppState>, path: String, workspace_root: Option<String>) -> Result<FileData, String> {
    let ws = workspace(&state)?;
    if workspace_root.is_some_and(|expected| ws.root != PathBuf::from(expected)) {
        return Err("已切换空间，请重新选择文档。".into());
    }
    if library::project_at_root(&state.data_dir, &ws.root).is_some()
        && library::title_for(&state.data_dir, &ws.root, &path).is_none()
    {
        return Err("文档已移到回收站或未完成导入，请在文档库恢复后打开。".into());
    }
    let result = documents::read(&ws, &state.data_dir, &path)?;
    library::touch(&state.data_dir, &ws.root, &path);
    Ok(result)
}
#[tauri::command]
async fn file_hash(state: State<'_, AppState>, path: String) -> Result<String, String> {
    let ws = workspace(&state)?;
    Ok(files::hash(files::read_text(&files::resolve(
        &ws.root, &path, false,
    )?)?))
}
#[tauri::command]
async fn resolve_image(
    state: State<'_, AppState>,
    document_path: String,
    url: String,
) -> Result<String, String> {
    let ws = workspace(&state)?;
    let document = files::resolve(&ws.root, &document_path, false)?;
    if url.contains("://") || url.starts_with("data:") || url.starts_with('/') {
        return Err("仅预览工作区内的相对路径图片".into());
    }
    let parent = document.parent().ok_or("文件路径无效")?;
    let path = match parent.join(&url).canonicalize() {
        Ok(path) => path,
        Err(_) if url == "assets/preview.jpg" && files::read_text(&document)
            .is_ok_and(|body| body.starts_with("<!-- inkstone-image:v1 -->")) =>
            media::stored_asset(&document, true)?,
        Err(_) => return Err("图片不存在".into()),
    };
    if !path.starts_with(&ws.root)
        || !matches!(
            path.extension()
                .and_then(|s| s.to_str())
                .map(str::to_lowercase)
                .as_deref(),
            Some("png" | "jpg" | "jpeg" | "webp" | "gif")
        )
    {
        return Err("图片格式或路径不支持".into());
    }
    if fs::metadata(&path).map_err(|_| "无法读取图片")?.len() > 8 * 1024 * 1024 {
        return Err("图片超过 8 MB 预览上限".into());
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("png")
        .to_lowercase();
    let mime = if ext == "jpg" || ext == "jpeg" {
        "jpeg"
    } else {
        ext.as_str()
    };
    use base64::Engine;
    Ok(format!(
        "data:image/{mime};base64,{}",
        base64::engine::general_purpose::STANDARD
            .encode(fs::read(path).map_err(|_| "无法读取图片")?)
    ))
}
#[tauri::command]
async fn save_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
    content: String,
    expected_hash: String,
    workspace_root: String,
) -> Result<documents::SaveResult, String> {
    let result = save_file_for(&state, path, content, expected_hash.clone(), workspace_root)?;
    if result.hash != expected_hash {
        organize::schedule(app.clone());
        wiki::schedule(app);
    }
    Ok(result)
}
fn save_file_for(
    state: &AppState,
    path: String,
    content: String,
    expected_hash: String,
    workspace_root: String,
) -> Result<documents::SaveResult, String> {
    let ws = workspace(&state)?;
    if ws.root != PathBuf::from(workspace_root) {
        return Err("工作区已变化，未保存到其他目录。请重新打开文档。".into());
    }
    let mut result = documents::save(&ws, &state.data_dir, &path, &content, &expected_hash)?;
    if result.hash != expected_hash {
        if let Err(error) = companion::record_save(&state.data_dir, &ws, &path, &result.hash) {
            let warning = format!("正文已保存；同伴操作凭据暂未保存：{error}");
            result.warning = Some(
                result
                    .warning
                    .map(|prior| format!("{prior}\n{warning}"))
                    .unwrap_or(warning),
            );
        }
    }
    Ok(result)
}
#[tauri::command]
async fn save_draft(
    state: State<'_, AppState>,
    path: String,
    content: String,
    base_hash: String,
    workspace_root: String,
    expected: Option<Draft>,
) -> Result<(), String> {
    let ws = workspace(&state)?;
    if ws.root != PathBuf::from(workspace_root) {
        return Err("工作区已变化，请保留当前编辑并另存。".into());
    }
    documents::draft_checked(&ws, &state.data_dir, &path, content, base_hash, expected)
}
#[tauri::command]
async fn discard_draft(
    state: State<'_, AppState>,
    path: String,
    workspace_root: Option<String>,
    expected: Option<Draft>,
) -> Result<(), String> {
    let ws = workspace(&state)?;
    if workspace_root.is_some_and(|root| std::path::Path::new(&root) != ws.root) {
        return Err("工作区已变化，保留原草稿。".into());
    }
    let _permit = maintenance::mutation_scope(
        &state.data_dir,
        maintenance::is_managed_root(&state.data_dir, &ws.root),
    )?;
    let expected = expected.ok_or(documents::DRAFT_CHANGED)?;
    documents::discard_draft_checked(files::draft_path(&state.data_dir, &ws, &path), &expected)
}
#[tauri::command]
async fn create_file(
    state: State<'_, AppState>,
    path: String,
    content: Option<String>,
) -> Result<(), String> {
    let ws = workspace(&state)?;
    let _permit = maintenance::mutation_scope(
        &state.data_dir,
        maintenance::is_managed_root(&state.data_dir, &ws.root),
    )?;
    let p = files::resolve(&ws.root, &path, true)?;
    if !files::supported(&p) {
        return Err("文件名请使用 .md、.txt、.json 或 .mmd 后缀".into());
    }
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(p)
        .map_err(|_| "文件已存在或无法创建")?;
    use std::io::Write;
    file.write_all(content.unwrap_or_default().as_bytes())
        .map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
async fn rename_file(
    state: State<'_, AppState>,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    check_idle(&state)?;
    let ws = workspace(&state)?;
    let _permit = maintenance::mutation_scope(
        &state.data_dir,
        maintenance::is_managed_root(&state.data_dir, &ws.root),
    )?;
    let old = files::resolve(&ws.root, &old_path, false)?;
    let new = files::resolve(&ws.root, &new_path, true)?;
    if !files::supported(&new) || !old.is_file() {
        return Err("只能重命名受支持的文本文件".into());
    }
    if new.exists() {
        return Err("目标文件已存在".into());
    }
    fs::rename(old, new).map_err(|e| e.to_string())?;
    let _ = db::open_with_timeout(&ws.db, std::time::Duration::from_millis(80))
        .and_then(|conn| db::delete_document(&conn, &old_path));
    Ok(())
}
#[tauri::command]
async fn index_stats(state: State<'_, AppState>) -> Result<Stats, String> {
    let ws = workspace(&state)?;
    let mut stats = db::stats(
        &db::open(&ws.db)?,
        &providers::fingerprint(&settings(&state)?.embedding),
    );
    stats.total_documents = managed_sources(&state.data_dir, &ws)?.map(|documents| documents.len());
    Ok(stats)
}
#[tauri::command]
async fn workspace_index_status(
    state: State<'_, AppState>,
) -> Result<workbench::IndexStatusSnapshot, String> {
    let ws = workspace(&state)?;
    let config = settings(&state)?.embedding;
    let data = state.data_dir.clone();
    let active = state
        .indexing_path
        .lock()
        .map_err(|_| "索引状态不可用")?
        .clone();
    let active_path = active
        .filter(|(id, _)| {
            state
                .job
                .lock()
                .is_ok_and(|j| j.as_ref().is_some_and(|j| j.id == *id && j.root == ws.root))
        })
        .map(|(_, p)| p);
    tauri::async_runtime::spawn_blocking(move || {
        workbench::index_status(&data, &ws, &config, active_path.as_deref())
    })
    .await
    .map_err(|_| "索引核对未完成".to_string())?
}
#[tauri::command]
async fn workspace_pins(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    workbench::pins(&state.data_dir, &workspace(&state)?)
}
#[tauri::command]
async fn workspace_set_pin(
    state: State<'_, AppState>,
    id: String,
    pinned: bool,
) -> Result<(), String> {
    workbench::set_pin(&state.data_dir, &workspace(&state)?, &id, pinned)
}
#[tauri::command]
async fn library_create_backup(
    state: State<'_, AppState>,
    target: String,
    work: Option<maintenance::portable_work::Options>,
) -> Result<maintenance::BackupReport, String> {
    check_idle(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        match work {
            Some(options) => maintenance::create_backup_with_options(&data, &PathBuf::from(target), options),
            None => maintenance::create_backup(&data, &PathBuf::from(target)),
        }
    })
    .await
    .map_err(|_| "备份任务未完成".to_string())?
}
#[tauri::command]
async fn library_validate_backup(path: String) -> Result<maintenance::BackupValidation, String> {
    tauri::async_runtime::spawn_blocking(move || maintenance::validate_backup(&PathBuf::from(path)))
        .await
        .map_err(|_| "备份校验未完成".to_string())?
}
#[tauri::command]
async fn library_restore_backup(
    state: State<'_, AppState>,
    path: String,
    manifest_hash: String,
    target: String,
) -> Result<maintenance::BackupReport, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        maintenance::restore_verified_backup(
            &PathBuf::from(path), &PathBuf::from(target), &data, &manifest_hash,
        )
    })
    .await
    .map_err(|_| "恢复预演未完成，当前资料库未切换".to_string())?
}
#[tauri::command]
async fn begin_index(
    state: State<'_, AppState>,
    scope: Option<String>,
) -> Result<IndexPlan, String> {
    check_idle(&state)?;
    let ws = workspace(&state)?;
    let sources = managed_sources(&state.data_dir, &ws)?;
    chunk_manager::writable(&state.data_dir, &ws)?;
    let _permit = maintenance::mutation_scope(&state.data_dir, sources.is_some())?;
    let config = settings(&state)?.embedding;
    providers::validate(&config)?;
    let conn = db::open(&ws.db)?;
    for path in db::paths(&conn)? {
        if sources.as_ref().map_or_else(|| files::resolve(&ws.root, &path, false).is_err(), |map| !map.contains_key(&path)) {
            db::delete_document(&conn, &path)?;
        }
    }
    let mut job = Job {
        id: uuid::Uuid::new_v4().to_string(),
        root: ws.root.clone(),
        profile: providers::fingerprint(&config),
        pending: sources.as_ref().map(|map| index_batch::pending(map, scope.as_deref())).unwrap_or_default(),
    };
    let plan = index_batch::build(&ws,&config,&mut job,sources.as_ref(),scope.as_deref())?;
    let mut guard = state.job.lock().map_err(|_| "内部状态不可用")?;
    if guard.is_some() { return Err("已有索引更新在运行".into()); }
    state.cancel_index.store(false, Ordering::SeqCst);
    *guard = Some(job);
    Ok(plan)
}
#[tauri::command]
async fn index_document(
    state: State<'_, AppState>,
    job_id: String,
    path: String,
    hash: String,
    chunks: Vec<ChunkInput>,
    manifest: Option<ChunkManifest>,
) -> Result<usize, String> {
    let ws = workspace(&state)?;
    let config = settings(&state)?.embedding;
    let profile = providers::fingerprint(&config);
    validate_job(&state, &job_id, &ws, &profile)?;
    let mut manifest = manifest.unwrap_or(ChunkManifest {
        strategy: "structured".into(),
        version: 1,
        source_hash: hash.clone(),
        embedding_profile: None,
    });
    if manifest.strategy != "structured"
        || manifest.version != 1
        || manifest.source_hash != hash
        || manifest
            .embedding_profile
            .as_ref()
            .is_some_and(|p| p != &profile)
    {
        return Err("切片清单与当前文档或模型不一致".into());
    }
    manifest.embedding_profile = Some(profile.clone());
    {
        let mut active = state.indexing_path.lock().map_err(|_| "索引状态不可用")?;
        if active.is_some() {
            return Err("已有文档正在处理，请等待或取消".into());
        }
        *active = Some((job_id.clone(), path.clone()));
    }
    let _active = ActiveIndexPath {
        state: &state,
        job_id: job_id.clone(),
        path: path.clone(),
    };
    if !record_index_attempt_if_current(&state, &job_id, &ws, &path, &hash, &profile, "processing")?
    {
        return Err("建库任务已失效，请重新开始".into());
    }
    let result = index_document_inner(
        state.clone(),
        job_id.clone(),
        path.clone(),
        hash.clone(),
        chunks,
        manifest,
    )
    .await;
    // The job mutex spans identity check and diagnostic write. An end/clear
    // racing a late response cannot resurrect an attempt in a cleared cache.
    let _ = record_index_attempt_if_current(
        &state,
        &job_id,
        &ws,
        &path,
        &hash,
        &profile,
        if result.is_ok() { "complete" } else { "failed" },
    );
    result
}
fn record_index_attempt_if_current(
    state: &AppState,
    job_id: &str,
    ws: &Workspace,
    path: &str,
    hash: &str,
    profile: &str,
    status: &str,
) -> Result<bool, String> {
    let job = state.job.lock().map_err(|_| "建库任务状态不可用")?;
    if !job
        .as_ref()
        .is_some_and(|j| j.id == job_id && j.root == ws.root && j.profile == profile)
    {
        return Ok(false);
    }
    db::record_attempt(&db::open(&ws.db)?, path, hash, profile, status)?;
    Ok(true)
}
struct ActiveIndexPath<'a> {
    state: &'a AppState,
    job_id: String,
    path: String,
}
impl Drop for ActiveIndexPath<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.state.indexing_path.lock() {
            if active.as_ref() == Some(&(self.job_id.clone(), self.path.clone())) {
                *active = None;
            }
        }
    }
}
async fn index_document_inner(
    state: State<'_, AppState>,
    job_id: String,
    path: String,
    hash: String,
    chunks: Vec<ChunkInput>,
    manifest: ChunkManifest,
) -> Result<usize, String> {
    let ws = workspace(&state)?;
    let config = settings(&state)?.embedding;
    let profile = providers::fingerprint(&config);
    validate_job(&state, &job_id, &ws, &profile)?;
    let file = files::resolve(&ws.root, &path, false)?;
    if chunks.len() > 6000
        || chunks.iter().any(|c| {
            c.text.chars().count() + c.heading.chars().count() + 2 > config.max_input_chars
                || c.start_line == 0
                || c.end_line < c.start_line
        })
    {
        return Err("切片长度或来源范围无效".into());
    }
    let pending = documents::with_write_lock(&file, || {
        validate_job(&state, &job_id, &ws, &profile)?;
        library::lifecycle::require_ready(&state.data_dir, &ws, &path)?;
        chunk_manager::writable(&state.data_dir, &ws)?;
        let content = files::read_text(&file)?;
        if files::hash(&content) != hash {
            return Err("文档已变化，请再次更新索引".into());
        }
        chunk_manager::pending(&db::inspect(&ws.db)?, &path, &content, chunks, &config, &profile)
    })?;
    let vectors = if pending.inputs.is_empty() {
        vec![]
    } else {
        let key = read_key(&state, "embedding", &config.base_url, &state.cancel_index).await?;
        validate_job(&state, &job_id, &ws, &profile)?;
        library::lifecycle::require_ready(&state.data_dir, &ws, &path)?;
        chunk_manager::writable(&state.data_dir, &ws)?;
        if files::hash(files::read_text(&file)?) != hash {
            return Err("文档已变化，未发送过期内容".into());
        }
        providers::embed(&state.client, &config, key.as_deref(), &pending.inputs, &state.cancel_index).await?
    };
    documents::with_write_lock(&file, || {
        validate_job(&state, &job_id, &ws, &profile)?;
        let _permit = maintenance::mutation_scope(&state.data_dir, maintenance::is_managed_root(&state.data_dir, &ws.root))?;
        library::lifecycle::require_ready(&state.data_dir, &ws, &path)?;
        chunk_manager::writable(&state.data_dir, &ws)?;
        if files::hash(files::read_text(&file)?) != hash {
            return Err("文档在处理期间变化，请再次更新索引".into());
        }
        let title = library::title_for(&state.data_dir, &ws.root, &path)
            .map(|(_,title)|title).unwrap_or_else(||file.file_name().unwrap_or_default().to_string_lossy().into_owned());
        let mut conn = db::open(&ws.db)?;
        chunk_manager::finish(&mut conn, &path, &title, &hash, pending, manifest, &profile, &vectors)
    })
}
#[tauri::command]
async fn end_index(state: State<'_, AppState>, job_id: String) -> Result<(), String> {
    let mut job = state.job.lock().map_err(|_| "内部状态不可用")?;
    if job.as_ref().is_some_and(|j| j.id == job_id) {
        *job = None;
    }
    Ok(())
}
#[tauri::command]
fn cancel_index(state: State<'_, AppState>) {
    state.cancel_index.store(true, Ordering::SeqCst);
}
#[tauri::command]
async fn clear_index(state: State<'_, AppState>) -> Result<(), String> {
    check_idle(&state)?;
    let ws = workspace(&state)?;
    chunk_manager::writable(&state.data_dir, &ws)?;
    let _permit = maintenance::mutation_scope(&state.data_dir, maintenance::is_managed_root(&state.data_dir, &ws.root))?;
    let mut conn = db::open(&ws.db)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute_batch("DROP TABLE IF EXISTS vectors; DROP TABLE IF EXISTS chunk_fts; CREATE VIRTUAL TABLE chunk_fts USING fts5(title,heading,field_path,text); DELETE FROM chunks; DELETE FROM documents; DELETE FROM meta; DELETE FROM index_attempts;").map_err(|e|e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}
async fn search_inner(
    state: &AppState,
    query: &str,
    scope: Option<&str>,
    semantic: bool,
    requested_mode: Option<&str>,
    cancel: &AtomicBool,
    progress: Option<(&tauri::AppHandle, &str)>,
) -> Result<SearchResponse, String> {
    search_workspace(
        state,
        query,
        scope,
        semantic,
        requested_mode,
        cancel,
        progress,
        None,
    )
    .await
}
async fn search_workspace(
    state: &AppState,
    query: &str,
    scope: Option<&str>,
    semantic: bool,
    requested_mode: Option<&str>,
    cancel: &AtomicBool,
    progress: Option<(&tauri::AppHandle, &str)>,
    fixed_workspace: Option<Workspace>,
) -> Result<SearchResponse, String> {
    search_with_rules(state, query, scope, semantic, requested_mode, cancel, progress, fixed_workspace, None).await
}

async fn search_with_rules(
    state: &AppState,
    query: &str,
    scope: Option<&str>,
    semantic: bool,
    requested_mode: Option<&str>,
    cancel: &AtomicBool,
    progress: Option<(&tauri::AppHandle, &str)>,
    fixed_workspace: Option<Workspace>,
    draft: Option<&space_rules::Rules>,
) -> Result<SearchResponse, String> {
    search_guarded(state,query,scope,semantic,requested_mode,cancel,progress,fixed_workspace,draft,None).await
}

// Work can explicitly opt into the same search pipeline as knowledge Q&A.
// Check the pinned permission again after Keychain or other asynchronous waits.
#[allow(clippy::too_many_arguments)]
async fn search_guarded(
    state: &AppState,
    query: &str,
    scope: Option<&str>,
    semantic: bool,
    requested_mode: Option<&str>,
    cancel: &AtomicBool,
    progress: Option<(&tauri::AppHandle, &str)>,
    fixed_workspace: Option<Workspace>,
    draft: Option<&space_rules::Rules>,
    work_guard: Option<&(dyn Fn(&Settings, &[SearchResult]) -> Result<(),String> + Sync)>,
) -> Result<SearchResponse, String> {
    search_guarded_bounded(state,query,scope,semantic,requested_mode,cancel,progress,fixed_workspace,draft,work_guard,None).await
}

#[allow(clippy::too_many_arguments)]
async fn search_guarded_bounded(
    state: &AppState,
    query: &str,
    scope: Option<&str>,
    semantic: bool,
    requested_mode: Option<&str>,
    cancel: &AtomicBool,
    progress: Option<(&tauri::AppHandle, &str)>,
    fixed_workspace: Option<Workspace>,
    draft: Option<&space_rules::Rules>,
    work_guard: Option<&(dyn Fn(&Settings, &[SearchResult]) -> Result<(),String> + Sync)>,
    budget: Option<&retrieval::sag2::Budget>,
) -> Result<SearchResponse, String> {
    if query.trim().is_empty() || query.chars().count() > 1500 {
        return Err("请输入 1～1500 字符的查询内容".into());
    }
    let knowledge_query = retrieval::knowledge_query(query);
    let query_adjusted = knowledge_query.trim() != query.trim();
    let query = knowledge_query.as_str();
    let fixed = fixed_workspace.is_some();
    let ws = match fixed_workspace {
        Some(ws) => ws,
        None => workspace(state)?,
    };
    let generation = chat_runs::generation(state);
    if let Some(scope) = scope {
        files::resolve(&ws.root, scope, false)?;
    }
    let mut settings = settings(state)?;
    let saved;
    let rules=if let Some(rules)=draft {rules} else {
        let owner=assistant::workspace_id(&state.data_dir,&ws);
        saved=space_rules::resolve(&state.data_dir, &owner)?;
        &saved
    };
    // Work obtains explicit per-run consent for multi-round search.
    // A space default must never opt ordinary Work requests into it.
    let requested_mode = requested_mode.or_else(|| {
        (!rules.mode.is_empty() && semantic &&
            (work_guard.is_none() || !matches!(rules.mode.as_str(),"deep"|"bridges")))
            .then_some(rules.mode.as_str())
    });
    if let Some(score)=rules.min_score {
        settings.rerank.min_score=if settings.rerank.strict {score.max(settings.rerank.min_score)}else{score};
    }
    let plan = retrieval::query_plan(requested_mode, semantic, settings.rerank.enabled)?;
    let semantic = plan.semantic;
    let report = |stage: &str, detail: &str| {
        if let Some((app, request_id)) = progress {
            let _ = app.emit(
                "chat-status",
                ChatStatusEvent {
                    request_id: request_id.into(),
                    stage: stage.into(),
                    detail: detail.into(),
                },
            );
        }
    };
    report("keyword", "正在检索本地关键词");
    if let Some(check)=work_guard { check(&settings,&[])?; }
    let config = settings.embedding.clone();
    let profile = providers::fingerprint(&config);
    let catalogue = managed_sources(&state.data_dir, &ws)?;
    let ready = {
        let conn = db::open(&ws.db)?;
        if let Some(documents) = &catalogue {
            for (path, (_, title)) in documents {
                if cancel.load(Ordering::Relaxed) {
                    return Err("操作已取消".into());
                }
                db::update_title(&conn, path, title)?;
            }
        }
        db::stats(&conn, &profile).embedding_ready
    };
    if matches!(requested_mode, Some("bridges" | "deep")) {
        return retrieval::sag2::search(
            state, &ws, query, scope, catalogue, &settings, rules, requested_mode==Some("deep"),
            cancel, fixed, work_guard, report, budget, draft.is_none(),
        ).await;
    }
    let mut query_vector = None;
    let mut warnings = vec![];
    if query_adjusted {
        warnings.push("已将输出格式要求与知识查询分离；生成仍使用完整问题。".into());
    }
    if requested_mode == Some("rerank") && !settings.rerank.enabled {
        warnings.push("重排服务尚未启用，本次未执行重排。".into());
    }
    if semantic && config.enabled && ready {
        report("embedding", "正在获取语义向量并融合本地候选");
        let attempt = async {
            let key = read_key(state, "embedding", &config.base_url, cancel).await?;
            if let Some(check)=work_guard { check(&settings,&[])?; }
            let vecs = providers::embed(
                &state.client,
                &config,
                key.as_deref(),
                &[query.into()],
                cancel,
            )
            .await?;
            vecs.into_iter().next().filter(|v| !v.is_empty())
                .ok_or_else(|| "模型未返回查询向量".to_owned())
        };
        let (embedding, semantic_used, warning) = retrieval::semantic_fallback(attempt, cancel).await?;
        if semantic_used {
            query_vector = Some(embedding);
        }
        if let Some(warning) = warning {
            warnings.push(warning);
        }
    } else if semantic && config.enabled {
        warnings.push("当前模型尚无有效向量索引，请更新知识库；当前使用关键词。".into());
    } else if semantic {
        warnings.push("向量服务尚未启用，本次使用本地关键词。".into());
    }
    if cancel.load(Ordering::SeqCst) {
        return Err("操作已取消".into());
    }
    if !fixed
        && (workspace(state)?.root != ws.root
            || chat_runs::generation(state) != generation)
    {
        return Err("项目已切换，已忽略旧检索".into());
    }
    // Refresh managed membership after a network round-trip. Do not retain
    // an index snapshot across the request or repeat the embedding on refill.
    let catalogue = if catalogue.is_some() && semantic && config.enabled && ready {
        managed_sources(&state.data_dir, &ws)?
    } else {
        catalogue
    };
    let batch = db::candidates::Query {
        text: query,
        scope,
        recall: rules.recall,
        vector: query_vector.as_deref().map(|v| (v, profile.as_str())),
        catalogue: catalogue.as_ref(),
        cancel,
    }.collect(&ws)?;
    if batch.limited {
        warnings.push(db::candidates::LIMIT_WARNING.into());
    }
    if let Some(warning) = batch.vector_warning {
        warnings.push(warning);
    }
    let used = batch.semantic;
    let mut results = batch.results;
    if rules.wiki && catalogue.is_some() {
        match wiki::recall(&state.data_dir, &ws, query, scope) {
            Ok(wiki_hits) => retrieval::merge_wiki(&mut results, wiki_hits),
            Err(_) => warnings.push("Wiki 暂不可用，已继续检索原文".into()),
        }
    }
    // A scoped search must not even resolve a name from outside its selected document.
    let graph_revision = if catalogue.is_some() && scope.is_none() && requested_mode != Some("keyword") && draft.is_none() {
        match graph::recall::enrich(&state.data_dir,&ws,query,&mut results) {
            Ok(rev)=>rev,
            Err(_)=>{warnings.push("图谱暂不可用，已继续检索原文".into());None}
        }
    } else {None};
    if let Some(documents) = &catalogue {
        results.retain_mut(|r| {
            if let Some((id, title)) = documents.get(&r.path) {
                r.document_id = Some(id.clone());
                r.title = Some(title.clone());
                true
            } else {
                false
            }
        });
    }
    // Topic hints must not resurrect a fragment that has been manually excluded.
    {
        let conn = db::open(&ws.db)?;
        results.retain(|hit|chunk_manager::active_hit(&conn,hit));
    }
    retrieval::mark_lexical_evidence(query, &mut results);
    let reranker = settings.rerank.clone();
    let mut rerank_status = if plan.rerank {
        "no-candidates"
    } else if requested_mode.is_some() && requested_mode != Some("rerank") {
        "not-requested"
    } else {
        "disabled"
    }
    .to_string();
    if plan.rerank && !results.is_empty() {
        report("reranking", "正在重排候选并核对证据");
        retrieval::balance_candidates(&mut results);
        let count = reranker.candidate_count.min(results.len()).min(24);
        let documents = results[..count]
            .iter()
            .map(|r| {
                format!(
                    "{}
{}
{}",
                    r.title.as_deref().unwrap_or(""),
                    r.heading,
                    r.text
                )
            })
            .collect::<Vec<_>>();
        let operation = async {
            let key = read_key(state, "rerank", &reranker.endpoint, cancel).await?;
            // Keychain access may have waited while a source was withdrawn.
            if graph_revision.as_ref().is_some_and(|rev| !graph::recall::still_current(&state.data_dir, &ws, rev)) {
                return Err("图谱或来源已变化，请重新检索".into());
            }
            let active = {
                let conn = db::open(&ws.db)?;
                results[..count].iter().all(|hit| chunk_manager::active_hit(&conn, hit))
            };
            if !active { return Err("候选片段已变化，请重新检索".into()); }
            if let Some(check)=work_guard { check(&settings,&results[..count])?; }
            providers::rerank(
                &state.client,
                &reranker,
                key.as_deref(),
                query,
                &documents,
                cancel,
            )
            .await
        };
        match tokio::time::timeout(
            std::time::Duration::from_millis(reranker.timeout_ms),
            operation,
        )
        .await
        {
            Ok(Ok(ranking)) => {
                retrieval::apply_rerank_policy(
                    &mut results,
                    &ranking,
                    reranker.min_score,
                    reranker.strict,
                );
                rerank_status = "applied".into();
            }
            failure => {
                if cancel.load(Ordering::SeqCst) {
                    return Err("操作已取消".into());
                }
                let e = match failure {
                    Ok(Err(e)) => e,
                    _ => "重排超时".into(),
                };
                warnings.push(format!(
                    "{e}；{}",
                    if reranker.strict {
                        "严格模式不使用未通过重排筛选的证据"
                    } else {
                        "已保留关键词证据和融合候选"
                    }
                ));
                rerank_status = retrieval::rerank_failed(&mut results, reranker.strict).into();
            }
        }
    }
    if cancel.load(Ordering::SeqCst) {
        return Err("操作已取消".into());
    }
    if !fixed
        && (workspace(state)?.root != ws.root
            || chat_runs::generation(state) != generation)
    {
        return Err("项目已切换，已忽略旧检索".into());
    }
    report("validating", "正在核对资料版本与引用范围");
    let removed = retrieval::retain_current_sources(&ws, &mut results);
    if removed > 0 {
        warnings.push("部分资料在检索期间已更新或移除，已忽略旧版本，请重新检索。".into());
    }
    if let Some(documents) = managed_sources(&state.data_dir, &ws)? {
        let before = results.len();
        results.retain_mut(|s| {
            if let Some((_, title)) = documents
                .get(&s.path)
                .filter(|(id, _)| s.document_id.as_ref() == Some(id))
            {
                s.title = Some(title.clone());
                true
            } else {
                false
            }
        });
        if results.len() != before {
            warnings.push("部分来源已移入回收站或身份变化，已忽略旧结果。".into());
        }
    }
    let candidate_count = results.len();
    if cancel.load(Ordering::SeqCst) {
        return Err("操作已取消".into());
    }
    if !fixed
        && (workspace(state)?.root != ws.root
            || chat_runs::generation(state) != generation)
    {
        return Err("项目已切换，已忽略旧检索".into());
    }
    if graph_revision.as_ref().is_some_and(|rev|!graph::recall::still_current(&state.data_dir,&ws,rev)){
        return Err("图谱已更新，请重新检索".into())
    }
    retrieval::finish_ranking(&mut results);
    rules.trim(&mut results);
    let expand_parents = if rules.expand_parents && !(plan.rerank && reranker.strict) {
        let conn = db::open(&ws.db)?;
        !results.iter().any(|hit| chunk_manager::is_configured(&conn, &hit.path))
    } else { false };
    let evidence_count = results.iter().filter(|r| r.evidence).count();
    if evidence_count == 0 && candidate_count > 0 {
        warnings.push("只找到可能相关的候选，尚无足够直接证据；候选不会自动用于生成答案。".into());
    }
    Ok(SearchResponse {
        graph_revision,
        results,
        warning: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(
                "
",
            ))
        },
        semantic: used,
        evidence_count,
        candidate_count,
        expand_parents,
        expand_slices: rules.expand_parents && !(plan.rerank && reranker.strict),
        strict_reader_floor: (plan.rerank && reranker.strict).then_some(reranker.min_score),
        retrieval_mode: if used { "hybrid" } else { "bm25" }.into(),
        rerank_status,
    })
}
#[tauri::command]
async fn search(
    state: State<'_, AppState>,
    query: String,
    scope: Option<String>,
    semantic: bool,
    request_id: Option<String>,
    retrieval_mode: Option<String>,
) -> Result<SearchResponse, String> {
    let id = request_id.unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let cancel = Arc::new(AtomicBool::new(false));
    if let Some((_, old)) = state
        .search_request
        .lock()
        .map_err(|_| "内部状态不可用")?
        .replace((id.clone(), cancel.clone()))
    {
        old.store(true, Ordering::SeqCst);
    }
    let response = search_inner(
        &state,
        &query,
        scope.as_deref(),
        semantic,
        retrieval_mode.as_deref(),
        &cancel,
        None,
    )
    .await;
    let mut active = state.search_request.lock().map_err(|_| "内部状态不可用")?;
    if active
        .as_ref()
        .is_some_and(|(current, token)| current == &id && Arc::ptr_eq(token, &cancel))
    {
        *active = None;
    } else {
        return Err("新查询已替代旧检索".into());
    }
    response
}
#[tauri::command]
fn cancel_search(state: State<'_, AppState>, request_id: Option<String>) {
    if request_id.as_deref().is_some_and(workspace_search::cancel_quick) {
        return;
    }
    if let Ok(active) = state.search_request.lock() {
        if let Some((id, token)) = active.as_ref() {
            if request_id.as_ref().is_none_or(|requested| requested == id) {
                token.store(true, Ordering::SeqCst);
            }
        }
    }
}

struct BusyGuard<'a>(&'a AtomicBool, &'a Mutex<Option<String>>);
impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        if let Ok(mut active) = self.1.lock() {
            *active = None;
        }
        self.0.store(false, Ordering::SeqCst);
    }
}
// Mirror the exact send-time parser in the composer. This command has no
// network, credentials or storage access and returns hostnames only.
#[derive(serde::Serialize)]
struct PublicLinkPreview {
    hosts: Vec<String>,
    offline: bool,
    github: bool,
}

#[tauri::command]
fn preview_public_links(question: String) -> Option<PublicLinkPreview> {
    let question = question.trim();
    if question.chars().count() > 8000 {
        return None;
    }
    let (hosts, github) = web_retrieval::preview_links(question)?;
    Some(PublicLinkPreview {
        hosts,
        github,
        offline: web_retrieval::explicitly_offline(question),
    })
}

#[tauri::command]
async fn ask_question(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    question: String,
    scope: Option<String>,
    request_id: String,
    semantic: Option<bool>,
    retrieval_mode: Option<String>,
) -> Result<ChatResponse, String> {
    let _guard = begin_chat(&state, &request_id)?;
    ask_pipeline(
        Some(&app),
        &state,
        &question,
        &question,
        scope,
        &request_id,
        semantic,
        retrieval_mode,
        None,
        None,
        None,
        assistant_sources::WebAccess::Auto,
        None,
    )
    .await
}
fn begin_chat<'a>(state: &'a AppState, request_id: &str) -> Result<BusyGuard<'a>, String> {
    if state.chat_busy.swap(true, Ordering::SeqCst) {
        return Err("已有回答正在生成".into());
    }
    let guard = BusyGuard(&state.chat_busy, &state.chat_request);
    {
        let mut active = state.chat_request.lock().map_err(|_| "内部状态不可用")?;
        state.cancel_chat.store(false, Ordering::SeqCst);
        *active = Some(request_id.to_string());
    }
    Ok(guard)
}
async fn ask_pipeline(
    app: Option<&tauri::AppHandle>,
    state: &AppState,
    retrieval_question: &str,
    prompt_question: &str,
    scope: Option<String>,
    request_id: &str,
    semantic: Option<bool>,
    retrieval_mode: Option<String>,
    followup_gate: Option<&assistant::grounding::FollowupGate>,
    memory: Option<assistant::memory::Run>,
    web_question: Option<&str>,
    web_access: assistant_sources::WebAccess,
    previous_user: Option<&str>,
) -> Result<ChatResponse, String> {
    use assistant_runtime::AnswerRoute;

    let cancel = chat_runs::cancel(state);
    let generation = chat_runs::generation(state);
    use assistant::memory::ReadingMode;
    use assistant_runtime::reading;
    let settings = chat_runs::settings(state)?;
    let mut config = settings.chat;
    let default_options = assistant::memory::Options::default();
    let options = memory.as_ref().map_or(&default_options, |run| &run.options);
    let owner = if let Some(run) = memory.as_ref() {
        run.workspace.clone()
    } else {
        assistant::workspace_id(&state.data_dir, &workspace(state)?)
    };
    let original = web_question.unwrap_or(retrieval_question);
    let web_scope = assistant::web_policy::WebScope::for_turn(
        &owner, options.branch.as_deref(), options.reading_mode,
    );
    if let Some(blocked) = assistant_runtime::direct_links::preflight(state, original, web_access, &web_scope)? {
        return Ok(blocked);
    }
    if candidate_reading::knowledge::excluded(original) && !reading::explicitly_chat(original) {
        return Ok(reading::blocked(candidate_reading::knowledge::EXCLUSION_NOTICE, scope));
    }
    if assistant_runtime::inventory::local_command(original) {
        if scope.is_some() && options.branch.as_ref().and_then(|b|b.scope.as_ref())!=scope.as_ref() {
            return Ok(reading::blocked("请在知识空间选择要查找的文档。", scope));
        }
        let ws=workspace(state)?;
        return assistant_runtime::inventory::local_answer(state,app,request_id,original,options.branch.as_deref(),options,&ws).await;
    }
    if options.selection.is_some()
        && (scope.is_none() || options.reading_mode == Some(ReadingMode::General))
    {
        return Err("选区必须绑定一篇文档，不能同时指定不带资料".into());
    }
    let space_rules::Snapshot {
        rules, revision, ..
    } = space_rules::settings_snapshot(
        &state.data_dir,
        if options.reading_mode == Some(ReadingMode::General) {
            assistant::GENERAL_OWNER
        } else {
            &owner
        },
    )?;
    let policy = reading::mode(options, &rules.reading_mode);
    if let Some(fact) = app_facts::answer(original, options, policy) {
        return Ok(fact);
    }
    let requested = if semantic == Some(false) && retrieval_mode.is_none() {
        Some("keyword")
    } else {
        retrieval_mode.as_deref()
    };
    let retrieval_mode =
        reading::retrieval_mode(options, requested, &rules.mode)?.map(str::to_owned);
    let strict = settings.rerank.strict
        && retrieval::query_plan(
            retrieval_mode.as_deref(),
            semantic.unwrap_or(true),
            settings.rerank.enabled,
        )?
        .rerank;
    // Chat can drop all document material. It still owes the original
    // conversation its web policy, even after waiting in the queue.
    let web_access = if rules.allow_web && policy != ReadingMode::Grounded {
        web_access
    } else {
        assistant_sources::WebAccess::LocalOnly
    };
    let without_document = reading::explicitly_chat(original);
    if scope.is_none() && followup_gate.is_none() && !strict && !without_document
        && options.decision.is_none() && options.selection.is_none() && options.history.is_none() && options.cards.is_empty()
        && policy!=ReadingMode::General && !matches!(retrieval_mode.as_deref(),Some("keyword"|"deep"|"bridges"))
        && !assistant_runtime::scoped_web_requested(original)
        && !assistant_runtime::inventory::resume(original)
        && options.branch.as_ref().is_none_or(|b| b.followup_sources.is_none()) {
        let graph_ws=workspace(state)?;
        if let Some(mut answer)=graph::recall::direct(&state.data_dir,&graph_ws,original)? {
            if generation!=chat_runs::generation(state)||cancel.load(Ordering::SeqCst){return Err("已取消图谱问答".into())}
            if let Some(trace)=&mut answer.trace{space_rules::record(trace,revision)}
            return Ok(answer)
        }
        if rules.local_lookup && assistant_runtime::local_lookup::eligible(original, rules.gap_lookup) {
            if let Some(answer) = assistant_runtime::local_lookup::answer(
                state, &graph_ws, original, &rules, revision, None,
            )? {
                if generation != chat_runs::generation(state) || cancel.load(Ordering::SeqCst) {
                    return Err("已取消本机查找".into())
                }
                return Ok(answer)
            }
            if !config.enabled { return Ok(assistant_runtime::local_lookup::missing(original)); }
        }
    }
    if !config.enabled {return Err("请在模型设置中启用问答服务".into());}
    if without_document && reading::conflicting_chat_scope(options, policy) {
        return Ok(reading::clarify_chat_scope());
    }
    let plain = reading::plain(original, previous_user, options.branch.as_deref(), options, policy);
    let chat = if options.decision.is_some() { false } else if let Some(path) = scope.as_deref() {
        plain || reading::ambient_conversation(state, path, original, previous_user, options, policy)?
    } else {
        plain && (!strict || policy == ReadingMode::General || without_document)
    };
    if chat {
        return reading::plain_answer(
            app,
            state,
            options.branch.as_deref(),
            original,
            previous_user,
            request_id,
            options,
            web_access,
            &web_scope,
        )
        .await;
    }
    if policy == ReadingMode::General {
        return Err("不带资料时请先移除历史引用或选区".into());
    }
    // Resolve evidence-dependent pronouns only after a turn actually chose
    // local evidence. Doing this before routing treats chat drafts like files.
    let review_next = scope.is_none() && assistant_runtime::inventory::resume(original);
    let prepared = match options.branch.as_deref() {
        Some(started) if !review_next && started.followup_sources.is_some() && followup_gate.is_none()
            && original == retrieval_question && options.selection.is_none()
            && !reading::self_contained(original, previous_user)
            && !(scope.is_some() && reading::facts::refers_to_document(original)) =>
            Some(assistant::grounding::prepare(&state.data_dir, &workspace(state)?, started)?),
        _ => None,
    };
    if let Some(reason) = prepared.as_ref().and_then(|p| p.clarification.as_deref()) {
        return Ok(reading::blocked(reason, scope.clone()));
    }
    let retrieval_question = prepared.as_ref().map_or(retrieval_question, |p| &p.retrieval_question);
    let followup_gate = followup_gate.or_else(|| prepared.as_ref().and_then(|p| p.gate.as_ref()));
    let weekday_continuation = followup_gate.is_some_and(|gate| gate.recheck_weekday)
        || web_question.is_some_and(|q| assistant::grounding::day_pointer(q).is_some());
    // Only an actual follow-up can authorize bringing earlier questions
    // into a grounded request. Never replay unrelated earlier chat as data.
    let prompt_question = if weekday_continuation {
        retrieval_question
    } else if followup_gate.is_none() && options.branch.is_some() {
        original
    } else {
        prompt_question
    };
    let approval =
        crate::candidate_reading::ModelApproval::new(&config, &owner, options.model.as_deref());
    rules.configure(&mut config, options.model.as_deref())?;
    model_catalog::configure_chat(state,&mut config, settings.model_catalog.as_ref())?;
    if let Some(path) = scope.as_deref() {
        let input = reading::Request {
            app,
            state,
            question: original,
            previous: previous_user,
            request_id,
            branch: options.branch.as_deref(),
            options,
            config: &config,
            approval: &approval,
            owner: &owner,
            policy,
            strict,
        };
        if let Some(mut answer) = reading::answer(input, reading::Target::Sidebar(path)).await? {
            if let Some(trace) = &mut answer.trace {
                space_rules::record(trace, revision);
            }
            return Ok(answer);
        }
    }
    let context_workspace = workspace(state)?;
    if options.decision.is_none() && scope.is_none() && followup_gate.is_none() && !weekday_continuation {
        let input = reading::Request {
            app, state, question: original, previous: previous_user, request_id,
            branch: options.branch.as_deref(), options, config: &config,
            approval: &approval, owner: &owner, policy, strict,
        };
        if let Some(answer) = assistant_runtime::inventory::answer(input, &context_workspace, &rules, revision).await? {
            return Ok(answer);
        }
    }
    let decision_len = options.decision.as_ref().map(|d| d.block(state,&owner,&config))
        .transpose()?.map_or(0,|s|s.chars().count());
    let budget = config.context_chars.saturating_sub(
        prompt_question.chars().count() + providers::ANSWER_SYSTEM.chars().count() + decision_len + 500,
    );
    let direct = if !matches!(retrieval_mode.as_deref(),Some("deep"|"bridges")) && scope.is_none() && followup_gate.is_none() && !weekday_continuation
        && !web_question.is_some_and(assistant_runtime::scoped_web_requested) {
        candidate_reading::knowledge::direct(state, &context_workspace, retrieval_question, budget, strict)?
    } else { None };
    let (local, web) = tokio::join!(
        async { if let Some(plan)=&direct {return Ok(plan.receipt());} search_inner(
            state,
            retrieval_question,
            scope.as_deref(),
            semantic.unwrap_or(true),
            retrieval_mode.as_deref(),
            &cancel,
            app.map(|app| (app, request_id))
        ).await },
        async {
            match web_question.filter(|q| !weekday_continuation && assistant_runtime::scoped_web_requested(q)) {
                Some(question) => {
                    assistant_runtime::web(app, state, &config, question, request_id, web_access, &web_scope)
                        .await
                }
                None => assistant_runtime::WebTurn::default(),
            }
        }
    );
    let mut found = local?;
    let graph_current=||found.graph_revision.as_ref().is_none_or(|rev| graph::recall::still_current(&state.data_dir,&context_workspace,rev));
    if !graph_current(){return Err("图谱已更新，请重新检索".into())}
    if cancel.load(Ordering::SeqCst) {
        return Err("已停止生成".into());
    }
    if generation != chat_runs::generation(state) {
        return Err("资料空间已变化，已撤回旧回答".into());
    }
    if web.is_direct() && web.evidence.is_empty() {
        let mut trace = assistant_sources::Trace::default();
        assistant_runtime::record_web_search(&mut trace, &web);
        if let Some(blocked) = web.unavailable(state, &trace.steps)? {
            return Ok(blocked);
        }
    }
    if let Some(gate) = followup_gate {
        assistant::grounding::tighten(gate, &mut found.results);
        found.evidence_count = found.results.iter().filter(|r| r.evidence).count();
    }
    let mut actual_mode = found.retrieval_mode.clone();
    let rerank_status = found.rerank_status.clone();
    let reviewed = if let Some(plan) = direct {plan.scoped()} else {candidate_reading::scoped_context(
        state,
        &context_workspace,
        scope.as_deref(),
        retrieval_question,
        &found,
        followup_gate,
        &config,
        Some(&approval),
        budget,
        !web.evidence.is_empty(),
        generation,
        true,
        !weekday_continuation,
        (web_question.unwrap_or(retrieval_question), previous_user),
    )
    .await? };
    let sources = reviewed.sources;
    let grouped = reviewed.grouped;
    let reader_used = reviewed.step.is_some();
    let provider_reviewed = reviewed.stats.is_some_and(|stats| stats.calls > 0);
    let mut trace = assistant_sources::Trace::default();
    trace.steps.extend(reviewed.step);
    if let Some(step)=retrieval::sag2::summary(&found){trace.steps.push(step);}
    if found.graph_revision.is_some(){trace.steps.push("知识图谱 · 按主体、别名和关系定位原文，与其他候选合并核验".into())}
    space_rules::record(&mut trace,revision);
    trace.steps.push(format!("检索 · {} 候选 · {} 条可用依据 · {} 处原文入选",found.candidate_count,found.evidence_count,sources.len()));

    trace.steps.push(if sources.iter().any(|s| s.match_kind == "reading-original") {
        format!("已选文档 · {} 处原文供核对", sources.len())
    } else {
        format!("文档原文 · {} 条证据", sources.len())
    });
    if sources.iter().any(|s| s.match_kind.contains("wiki")) {
        trace.steps.push("Wiki · 按主题和章节定位原文".into());
    }
    assistant_runtime::record_web_search(&mut trace, &web);
    let external = assistant_runtime::select_external(
        &web.evidence,
        sources.len(),
        budget.saturating_sub(
            providers::chat_source_text(&sources).chars().count()
                + reviewed.guidance.chars().count(),
        ),
        &mut trace.unread,
    );
    if web.is_direct() && external.is_empty() {
        return Ok(assistant_runtime::direct_links::no_evidence(
            assistant_runtime::direct_links::NO_ROOM, &trace.steps,
        ));
    }
    let route = AnswerRoute::from_context(
        true,
        web.expected,
        !sources.is_empty(),
        !external.is_empty(),
    );
    trace.route = route.as_str().into();
    if route == AnswerRoute::Mixed {
        actual_mode = "mixed".into();
    }
    // Search can correctly report zero fast-path evidence before the reader
    // verifies a sentence. Do not show that obsolete warning next to an answer.
    let search_warning = found.warning.and_then(|warning| {
        let lines = warning
            .lines()
            .filter(|line| sources.is_empty() || !line.starts_with("只找到可能相关的候选"))
            .collect::<Vec<_>>();
        (!lines.is_empty()).then(|| lines.join("\n"))
    });
    let warnings = search_warning
        .into_iter()
        .chain(web.warning.clone())
        .chain(reviewed.warning.clone())
        .collect::<Vec<_>>();
    if route == AnswerRoute::NoLocalEvidence {
        let mut warnings = warnings;
        if !external.is_empty() {
            warnings.push(
                "已找到网页，但网页不能替代本轮指定的本地资料。需要只查网页时，请新建通用问答。"
                    .into(),
            );
        }
        let text = if let Some(reason) = reviewed.gap {
            reason
        } else if reviewed.warning.is_some() {
            "候选选句服务未能完成核对，本机也未取得可回答的原句。请检查问答服务后重试。".to_owned()
        } else if rerank_status == "strict-unavailable" {
            "严格重排服务未能完成筛选，请检查重排服务后重试。".to_owned()
        } else if let Some(path) = scope.as_deref() {
            let index = db::inspect(&context_workspace.db)?;
            let body = files::read_text(&files::resolve(&context_workspace.root, path, false)?)?;
            if !db::keyword_complete(&index, path, &files::hash(body)) {
                "当前文档的关键词索引尚未全部就绪，已读取的原文也不足以核实。请更新索引后重试。".to_owned()
            } else {
                "在当前文档的可检索片段中未找到足以核实所问信息的原句。".to_owned()
            }
        } else {
            candidate_reading::subject::space_gap(state, &context_workspace, found.candidate_count, original)?
        };
        return Ok(ChatResponse {
            external_sources: vec![],
            trace: Some(trace),
            memory: None,
            finish_reason: "no_evidence".into(),
            text,
            sources,
            warning: (!warnings.is_empty()).then(|| warnings.join("\n")),
            retrieval_mode: actual_mode,
            rerank_status,
            model: String::new(),
            scope,
            chart_warnings: vec![],
            rejected_charts: vec![],
            citation_checks: vec![],
        });
    }
    let partial = if external.is_empty() {
        reviewed
            .coverage
            .partial_text(|id| sources.get(id - 1).map(|s| s.text.clone()))
    } else {
        None
    };
    let key = if partial.is_none() {
        crate::model_catalog::chat_key(&state, &config, &cancel).await?
    } else {
        None
    };
    if cancel.load(Ordering::SeqCst) {
        return Err("已停止生成".into());
    }
    web.verify_read(state, &web_scope)?;
    if (grouped || web.is_direct() || options.decision.is_some()) && !approval.current(state,&config)? {
        return Err("本轮问答服务已变化，请确认后重新提问".into());
    }
    if provider_reviewed && !candidate_reading::provider_allowed(state, &config, Some(&approval))? {
        return Err("候选核对的传输设置已变化，已撤回本轮结果".into());
    }
    let current = generation == chat_runs::generation(state)
        && graph_current() && sources_current(state, &context_workspace, &sources);
    if cancel.load(Ordering::SeqCst) {
        return Err("已停止生成".into());
    }
    if !current {
        return Ok(ChatResponse {
            external_sources: vec![],
            trace: None,
            memory: None,
            finish_reason: "source_changed".into(),
            text: "所用资料已更新或移除，尚未发送过期内容。请重新提问以使用最新原文。".into(),
            sources: vec![],
            warning: Some("资料版本已变化，已撤回旧引用。".into()),
            retrieval_mode: actual_mode,
            rerank_status,
            model: String::new(),
            scope,
            chart_warnings: vec![],
            rejected_charts: vec![],
            citation_checks: vec![],
        });
    }
    if let Some(text) = partial {
        trace.steps.push("按小问列出已核实原句及待核实项".into());
        let citation_checks = answer_validation::audit_citations(&text, "stop", &sources);
        return Ok(ChatResponse {
            external_sources: vec![],
            trace: Some(trace),
            memory: None,
            finish_reason: "stop".into(),
            text,
            sources,
            warning: (!warnings.is_empty()).then(|| warnings.join("\n")),
            retrieval_mode: actual_mode,
            rerank_status,
            model: String::new(),
            scope,
            chart_warnings: vec![],
            rejected_charts: vec![],
            citation_checks,
        });
    }
    if let Some(app) = app {
        let _ = app.emit(
            "chat-sources",
            ChatSourcesEvent {
                request_id: request_id.to_string(),
                sources: sources.clone(),
            },
        );
        assistant_runtime::progress(
            app,
            request_id,
            "generating",
            "正在依据已保存且版本校验通过的资料生成回答",
        );
    }
    let mut question_for_model = prompt_question.to_string();
    question_for_model.push_str(&reviewed.guidance);
    if web.expected && external.is_empty() {
        question_for_model.push_str("\n公开资料未核验，只回答当前原文支持的部分。");
    }
    let context = providers::chat_source_text(&sources)
        + &external
            .iter()
            .map(assistant_sources::Evidence::as_prompt)
            .collect::<String>();
    let inputs = sources
        .iter()
        .enumerate()
        .map(|(i, s)| (i + 1, s.text.as_str()))
        .collect::<Vec<_>>();
    let available = config.context_chars.saturating_sub(
        providers::ANSWER_SYSTEM.chars().count()
            + context.chars().count()
            + question_for_model.chars().count()
            + 100,
    );
    candidate_reading::add_calculation(
        retrieval_question,
        &inputs,
        &mut question_for_model,
        available,
    );
    if let Some(decision)=&options.decision {
        let block=decision.block(state,&owner,&config)?;
        let available=config.context_chars.saturating_sub(
            question_for_model.chars().count() + providers::ANSWER_SYSTEM.chars().count() + context.chars().count() + 100);
        decisions::reuse::append(&mut question_for_model,&block,available,&mut trace)?;
    }
    let usage = memory.as_ref().map(|run| {
        let available = config.context_chars.saturating_sub(
            question_for_model.chars().count()
                + providers::ANSWER_SYSTEM.chars().count()
                + context.chars().count()
                + 100,
        );
        let (block, usage) = assistant::memory::compose(
            &state.data_dir,
            &run.workspace,
            scope.as_deref(),
            &run.options,
            available,
        );
        question_for_model.push_str(&block);
        usage
    });
    let prompt = format!("资料开始\n{context}\n资料结束\n\n问题：{question_for_model}");
    let check_numbers = answer_validation::measurement_question(retrieval_question);
    let mut output = crate::request_receipt::with_sources(&sources, &external, providers::stream_chat(
        &state.client,
        &config,
        key.as_deref(),
        providers::ANSWER_SYSTEM,
        &prompt,
        &cancel,
        app.filter(|_| !web.is_direct() && !check_numbers && options.decision.is_none()),
        request_id,
    ))
    .await;
    if let Some(decision)=&options.decision { decision.block(state,&owner,&config)?; }
    web.verify_read(state, &web_scope)?;
    if (grouped || web.is_direct() || options.decision.is_some()) && !approval.current(state,&config)? {
        return Err("本轮问答服务已变化，请确认后重新提问".into());
    }
    if provider_reviewed && !candidate_reading::provider_allowed(state, &config, Some(&approval))? {
        return Err("候选核对的传输设置已变化，已撤回本轮结果".into());
    }
    let current = generation == chat_runs::generation(state)
        && graph_current() && sources_current(state, &context_workspace, &sources);
    if cancel.load(Ordering::SeqCst) {
        if reader_used {
            return Err("已停止生成，已撤回候选核对结果".into());
        }
        // Persist a nonempty partial only after the same identity/hash checks
        // as a complete answer; it remains an explicitly stopped candidate.
        if let Ok(partial) = &mut output {
            partial.finish_reason = "cancelled".into();
        }
    }
    if !current {
        return Ok(ChatResponse { external_sources: vec![], trace: None, memory: None, finish_reason: "source_changed".into(), text: "生成期间所用资料发生变化或已被移除，已撤回过期答案和引用。请重新提问以核对最新原文。".into(), sources: vec![], warning: Some("原文已变化，请勿使用生成期间显示的旧内容。".into()), retrieval_mode:actual_mode, rerank_status, model:config.model.clone(), scope,chart_warnings:vec![],rejected_charts:vec![],citation_checks:vec![] });
    }
    let mut output = output?;
    if check_numbers {
        let originals = inputs.iter().copied()
            .chain(external.iter().map(|s| (s.metadata.citation, s.text.as_str())))
            .collect::<Vec<_>>();
        if answer_validation::guard_measurements(retrieval_question, &mut output.text, &originals, &reviewed.coverage) {
            if grouped {
                let labels = sources.iter().map(|s| s.title.as_deref().unwrap_or(&s.path)).collect::<Vec<_>>();
                if let Some(checked) = candidate_reading::knowledge::grouped_result(retrieval_question, &originals, &labels) {
                    output.text = checked;
                }
            }
            trace.steps.push("按本轮原文核对答复中的数值，保留可核实部分".into());
        }
    }
    if output.finish_reason == "stop" {
        reviewed.coverage.complete_text(&mut output.text, |id| {
            sources.get(id - 1).map(|s| s.text.clone())
        });
    }
    web.verify_citations(&output.text, &external)?;
    let chart_sources = sources
        .iter()
        .cloned()
        .chain(
            external
                .iter()
                .map(assistant_sources::Evidence::chart_source),
        )
        .collect::<Vec<_>>();
    let chart_audit = answer_validation::audit_charts(&output.text, &chart_sources);
    let citation_checks =
        answer_validation::audit_citations(&output.text, &output.finish_reason, &chart_sources);
    let mut warnings = warnings;
    if output.finish_reason == "cancelled" {
        warnings.push("已停止，保留的内容尚未完成，请核对后再使用。".into());
    } else if output.finish_reason == "length" {
        warnings.push("回答达到输出长度限制，内容已截断。请缩小问题范围后重试。".into());
    } else if output.finish_reason != "stop" && output.finish_reason != "interrupted" {
        warnings.push(format!(
            "服务结束原因：{}，请核对回答是否完整。",
            output.finish_reason
        ));
    }
    Ok(ChatResponse {
        external_sources: external.into_iter().map(|e| e.metadata).collect(),
        trace: Some(trace),
        memory: usage,
        finish_reason: output.finish_reason.clone(),
        retrieval_mode: actual_mode,
        rerank_status,
        model: config.model,
        scope,
        chart_warnings: chart_audit.warnings,
        rejected_charts: chart_audit.rejected,
        citation_checks,
        text: output.text,
        sources,
        warning: if warnings.is_empty() {
            None
        } else {
            Some(warnings.join("\n"))
        },
    })
}
#[tauri::command]
fn cancel_chat(state: State<'_, AppState>, request_id: Option<String>) {
    if let Some(id) = &request_id {state.chat_runs.cancel(id);}
    if let Ok(active) = state.chat_request.lock() {
        if chat_cancel_matches(active.as_deref(), request_id.as_deref()) {
            state.cancel_chat.store(true, Ordering::SeqCst);
        }
    }
}
fn chat_cancel_matches(active: Option<&str>, requested: Option<&str>) -> bool {
    requested.is_none() || requested.is_some_and(|id| active == Some(id))
}
#[tauri::command]
async fn export_svg(app: tauri::AppHandle, content: String) -> Result<(), String> {
    if content.len() > 10 * 1024 * 1024 || !content.contains("<svg") {
        return Err("请导出为 SVG 文件（上限 10 MB）".into());
    }
    if let Some(target) =
        export_destination::choose(&app, "Inkstone-图表.svg", "SVG 图像", "svg").await?
    {
        files::write_atomic(&target, content.as_bytes())?;
    }
    Ok(())
}

fn png_export_bytes(data_url: &str) -> Result<Vec<u8>, String> {
    use base64::Engine;
    let raw = data_url
        .strip_prefix("data:image/png;base64,")
        .ok_or("PNG 数据格式无效")?;
    if raw.len() > 14 * 1024 * 1024 {
        return Err("PNG 超过 10 MB 保护上限".into());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(raw)
        .map_err(|_| "PNG 编码无效")?;
    if bytes.len() > 10 * 1024 * 1024
        || bytes.len() < 33
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n")
        || bytes[8..12] != 13u32.to_be_bytes()
        || &bytes[12..16] != b"IHDR"
        || !bytes.ends_with(b"\0\0\0\0IEND\xaeB`\x82")
    {
        return Err("PNG 文件无效或超过 10 MB".into());
    }
    let width = u32::from_be_bytes(bytes[16..20].try_into().unwrap());
    let height = u32::from_be_bytes(bytes[20..24].try_into().unwrap());
    if width == 0
        || height == 0
        || width > 8192
        || height > 8192
        || u64::from(width) * u64::from(height) > 32_000_000
    {
        return Err("PNG 尺寸超过保护上限".into());
    }
    Ok(bytes)
}
#[tauri::command]
async fn export_png(app: tauri::AppHandle, data_url: String) -> Result<(), String> {
    let bytes = png_export_bytes(&data_url)?;
    if let Some(target) =
        export_destination::choose(&app, "Inkstone-图表.png", "PNG 图像", "png").await?
    {
        files::write_atomic(&target, &bytes)?;
    }
    Ok(())
}

#[cfg(test)]
mod v05_io_tests {
    use super::*;
    fn index_test_app(
        data: PathBuf,
        ws: Workspace,
        settings: Settings,
    ) -> tauri::App<tauri::test::MockRuntime> {
        let state = AppState {
            credentials: credentials::CredentialReader::default(),
            workspace: Mutex::new(Some(ws)),
            workspace_generation: AtomicU64::new(0),
            settings: Mutex::new(settings),
            settings_write: Mutex::new(()),
            legacy_key_origins: HashMap::new(),
            last_workspace: Mutex::new(None),
            job: Mutex::new(None),
            import_busy: Arc::new(AtomicBool::new(false)),
            import_cancel: Arc::new(AtomicBool::new(false)),
            cancel_index: AtomicBool::new(false),
            indexing_path: Mutex::new(None),
            cancel_chat: std::sync::Arc::new(AtomicBool::new(false)),
            chat_runs: Default::default(),
            provider_test: Mutex::new(None),
            search_request: Mutex::new(None),
            chat_request: Mutex::new(None),
            chat_busy: AtomicBool::new(false),
            allow_quit: AtomicBool::new(false),
            config_file: data.join("settings.json"),
            data_dir: data,
            client: reqwest::Client::new(),
        };
        tauri::test::mock_builder()
            .manage(state)
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap()
    }
    #[tokio::test]
    async fn fixed_search_uses_only_the_authorized_non_active_space() {
        let data = tempfile::tempdir().unwrap();
        let target = library::create_project(data.path(), "指定空间").unwrap();
        let in_scope = library::create_document(
            data.path(),
            &target.id,
            "合成航线.md",
            "白鹭航线开放24小时。",
        )
        .unwrap();
        let out_of_scope =
            library::create_document(data.path(), "inbox", "其他航线.md", "白鹭航线开放72小时。")
                .unwrap();
        documents::refresh_project(data.path(), &target.id).unwrap();
        documents::refresh_project(data.path(), "inbox").unwrap();
        let active = documents::library_workspace(data.path(), "inbox").unwrap();
        let fixed = documents::library_workspace(data.path(), &target.id).unwrap();
        let app = index_test_app(
            data.path().to_path_buf(),
            active.clone(),
            Settings::default(),
        );
        let state = app.state::<AppState>();
        let cancel = AtomicBool::new(false);
        let result = search_workspace(
            &state,
            "白鹭航线开放多久",
            None,
            false,
            Some("keyword"),
            &cancel,
            None,
            Some(fixed),
        )
        .await
        .unwrap();
        assert!(!result.results.is_empty());
        assert!(result
            .results
            .iter()
            .all(|hit| hit.document_id.as_deref() == Some(in_scope.id.as_str())));
        assert!(result.results.iter().all(|hit| !hit.text.contains("72")));
        let ordinary = search_workspace(
            &state,
            "白鹭航线开放多久",
            None,
            false,
            Some("keyword"),
            &cancel,
            None,
            None,
        )
        .await
        .unwrap();
        assert!(!ordinary.results.is_empty());
        assert!(ordinary
            .results
            .iter()
            .all(|hit| hit.document_id.as_deref() == Some(out_of_scope.id.as_str())));
        assert_eq!(workspace(&state).unwrap().root, active.root);
    }
    #[tokio::test]
    #[ignore = "large managed-space acceptance, uses a disposable catalogue and physical files"]
    async fn two_thousand_one_managed_notes_are_searchable_after_paged_index() {
        let data = tempfile::tempdir().unwrap();
        let ws = documents::library_workspace(data.path(), "inbox").unwrap();
        let mut catalogue = library::conn(data.path()).unwrap();
        let tx = catalogue.transaction().unwrap();
        for i in 1..=2001 {
            let id = uuid::Uuid::from_u128(i).to_string();
            let path = format!("documents/{id}/sample-{i}.md");
            let content = if i == 2001 { "小榄溪航站门牌第九号" } else { "一般事项" };
            let physical = ws.root.join(&path);
            fs::create_dir_all(physical.parent().unwrap()).unwrap();
            fs::write(&physical, content).unwrap();
            tx.execute(
                "INSERT INTO documents(id,project,path,title,original_hash,source,updated,opened,status)
                 VALUES(?,'inbox',?,?,?,'',0,0,'ready')",
                rusqlite::params![id,path,format!("sample-{i}.md"),files::hash(content)]
            ).unwrap();
        }
        tx.commit().unwrap();
        let app = index_test_app(data.path().to_path_buf(), ws.clone(), Settings::default());
        let state = app.state::<AppState>();
        for round in 1..=2 {
            let mut plan = begin_index(state.clone(), None).await.unwrap();
            let id = plan.job_id.clone();
            let (mut indexed, mut skipped, mut batches) = (0, 0, 0);
            loop {
                assert!(plan.warnings.is_empty());
                skipped += plan.skipped;
                batches += 1;
                for d in plan.documents {
                    let chunks = db::local_chunks(&d.content, &d.path, plan.max_chunk_chars);
                    index_document(state.clone(), id.clone(), d.path, d.hash, chunks, None).await.unwrap();
                    indexed += 1;
                }
                if plan.remaining == 0 { break; }
                plan = index_batch::next_index_batch(state.clone(), id.clone()).await.unwrap();
            }
            end_index(state.clone(), id).await.unwrap();
            eprintln!("round {round}: {batches} batches, {indexed} indexed, {skipped} skipped");
            assert_eq!((indexed,skipped,batches),if round==1 {(2001,0,8)} else {(0,2001,8)});
        }
        let result = search_workspace(
            &state, "小榄溪航站", None, false, Some("keyword"), &AtomicBool::new(false), None, None
        ).await.unwrap();
        assert!(result.results.iter().any(|hit|hit.path.ends_with("/sample-2001.md") && hit.text.contains("门牌第九号")));
    }
    #[tokio::test]
    async fn index_plan_fails_closed_on_catalogue_errors_and_global_recovery_block() {
        let data = tempfile::tempdir().unwrap();
        let good = library::create_document(data.path(), "inbox", "ready.md", "健康资料").unwrap();
        let trashed =
            library::create_document(data.path(), "inbox", "trashed.md", "不应发送的回收站正文")
                .unwrap();
        library::trash(data.path(), &trashed.id, false).unwrap();
        let ws = documents::library_workspace(data.path(), "inbox").unwrap();
        let app = index_test_app(data.path().to_path_buf(), ws, Settings::default());
        let state = app.state::<AppState>();
        let plan = begin_index(state.clone(), None).await.unwrap();
        assert_eq!(plan.documents.len(), 1);
        assert_eq!(plan.documents[0].path, good.path);
        end_index(state.clone(), plan.job_id).await.unwrap();
        let c =
            rusqlite::Connection::open(library::base(data.path()).join("catalog.sqlite3")).unwrap();
        c.pragma_update(None, "user_version", 99).unwrap();
        assert!(begin_index(state.clone(), None).await.is_err());
        assert!(state.job.lock().unwrap().is_none());
        c.pragma_update(None, "user_version", 3).unwrap();
        maintenance::set_managed_error(data.path(), Some("synthetic recovery failure".into()));
        assert!(begin_index(state.clone(), None)
            .await
            .err()
            .unwrap()
            .contains("暂停受管理写入"));
        assert!(state.job.lock().unwrap().is_none());
        maintenance::set_managed_error(data.path(), None);
    }
    #[tokio::test]
    async fn index_plan_repairs_missing_vectors_and_fts_despite_unchanged_hash_profile_and_manifest(
    ) {
        let data = tempfile::tempdir().unwrap();
        let doc =
            library::create_document(data.path(), "inbox", "资料.md", "预算明细 128").unwrap();
        let ws = documents::library_workspace(data.path(), "inbox").unwrap();
        let mut config = Settings::default();
        config.embedding.enabled = true;
        config.embedding.model = "synthetic-embedding".into();
        let profile = providers::fingerprint(&config.embedding);
        let hash = files::hash("预算明细 128");
        let mut c = db::open(&ws.db).unwrap();
        let chunks = db::local_chunks("预算明细 128", &doc.path, 1200);
        let ids = db::index_text(&mut c, &doc.path, &hash, &chunks).unwrap();
        db::set_chunk_manifest(
            &c,
            &doc.path,
            &ChunkManifest {
                strategy: "structured".into(),
                version: 1,
                source_hash: hash.clone(),
                embedding_profile: Some(profile.clone()),
            },
        )
        .unwrap();
        db::put_vectors_checked(
            &mut c,
            &doc.path,
            &hash,
            &profile,
            &ids,
            &vec![vec![1.0, 0.0]; ids.len()],
        )
        .unwrap();
        let app = index_test_app(data.path().to_path_buf(), ws.clone(), config);
        let state = app.state::<AppState>();
        let ready = begin_index(state.clone(), None).await.unwrap();
        assert!(ready.documents.is_empty());
        assert_eq!(ready.skipped, 1);
        end_index(state.clone(), ready.job_id).await.unwrap();
        c.execute("DELETE FROM vectors WHERE rowid=?", [ids[0]])
            .unwrap();
        assert!(db::indexed(&c, &doc.path, &hash, &profile));
        assert!(!db::vectors_complete(&c, &doc.path, &hash, &profile));
        let repair = begin_index(state.clone(), None).await.unwrap();
        assert_eq!(repair.documents.len(), 1);
        end_index(state.clone(), repair.job_id).await.unwrap();
        db::put_vectors_checked(
            &mut c,
            &doc.path,
            &hash,
            &profile,
            &ids,
            &vec![vec![1.0, 0.0]; ids.len()],
        )
        .unwrap();
        c.execute("DELETE FROM chunk_fts WHERE rowid=?", [ids[0]])
            .unwrap();
        assert!(!db::keyword_complete(&c, &doc.path, &hash));
        let repair = begin_index(state.clone(), None).await.unwrap();
        assert_eq!(repair.documents.len(), 1);
        end_index(state.clone(), repair.job_id).await.unwrap();
        c.execute_batch("DROP TABLE chunk_fts").unwrap();
        let repair = begin_index(state.clone(), None).await.unwrap();
        assert_eq!(repair.documents.len(), 1);
        end_index(state.clone(), repair.job_id).await.unwrap();
        clear_index(state.clone()).await.unwrap();
        assert!(db::paths(&db::open(&ws.db).unwrap()).unwrap().is_empty());
        assert!(db::chunk_manifest(&db::open(&ws.db).unwrap(), &doc.path)
            .unwrap()
            .is_none());
        assert_eq!(
            fs::read_to_string(ws.root.join(&doc.path)).unwrap(),
            "预算明细 128"
        );
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn canonical_data_alias_cannot_bypass_managed_write_gate_but_external_editing_still_works(
    ) {
        let data = tempfile::tempdir().unwrap();
        let aliases = tempfile::tempdir().unwrap();
        let alias = aliases.path().join("data-alias");
        std::os::unix::fs::symlink(data.path(), &alias).unwrap();
        let doc = library::create_document(&alias, "inbox", "原稿.md", "原稿").unwrap();
        let ws = documents::library_workspace(&alias, "inbox").unwrap();
        let app = index_test_app(alias.clone(), ws.clone(), Settings::default());
        let state = app.state::<AppState>();
        maintenance::set_managed_error(&alias, Some("synthetic blocked catalogue".into()));
        let expected = files::hash("原稿");
        let workspace_root = ws.root.to_string_lossy().into_owned();
        assert!(save_file_for(
            &state,
            doc.path.clone(),
            "不能写入".into(),
            expected.clone(),
            workspace_root.clone()
        )
        .is_err());
        assert!(save_draft(
            state.clone(),
            doc.path.clone(),
            "不能写入草稿".into(),
            expected.clone(),
            workspace_root.clone(),
            None
        )
        .await
        .is_err());
        assert!(
            create_file(state.clone(), "new.md".into(), Some("new".into()))
                .await
                .is_err()
        );
        assert!(
            rename_file(state.clone(), doc.path.clone(), "renamed.md".into())
                .await
                .is_err()
        );
        let draft = files::draft_path(&alias, &ws, &doc.path);
        fs::create_dir_all(draft.parent().unwrap()).unwrap();
        fs::write(&draft, b"retained draft").unwrap();
        assert!(discard_draft(state.clone(), doc.path.clone(), None, None)
            .await
            .is_err());
        assert!(draft.exists());
        assert_eq!(fs::read_to_string(ws.root.join(&doc.path)).unwrap(), "原稿");
        let external = tempfile::tempdir().unwrap();
        let external_ws = Workspace {
            root: external.path().canonicalize().unwrap(),
            db: external.path().join("index"),
        };
        fs::write(external_ws.root.join("outside.md"), "外部原稿").unwrap();
        *state.workspace.lock().unwrap() = Some(external_ws.clone());
        save_file_for(
            &state,
            "outside.md".into(),
            "外部仍可保存".into(),
            files::hash("外部原稿"),
            external_ws.root.to_string_lossy().into_owned(),
        )
        .unwrap();
        assert_eq!(
            fs::read_to_string(external_ws.root.join("outside.md")).unwrap(),
            "外部仍可保存"
        );
        maintenance::set_managed_error(&alias, None);
    }
    #[tokio::test]
    async fn ended_index_late_reply_cannot_revive_attempts_after_clear_or_replace_new_job() {
        use std::io::{Read, Write};
        let data = tempfile::tempdir().unwrap();
        let doc =
            library::create_document(data.path(), "inbox", "资料.md", "唯一预算 128").unwrap();
        let ws = documents::library_workspace(data.path(), "inbox").unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(false).unwrap();
        let address = format!("http://{}/v1", listener.local_addr().unwrap());
        let (arrive_tx, arrive_rx) = tokio::sync::oneshot::channel();
        let (release_tx, release_rx) = std::sync::mpsc::channel();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(std::time::Duration::from_secs(5)))
                .unwrap();
            let mut request = [0u8; 16384];
            let _ = stream.read(&mut request).unwrap();
            let _ = arrive_tx.send(());
            release_rx
                .recv_timeout(std::time::Duration::from_secs(5))
                .unwrap();
            let body = r#"{"data":[{"index":0,"embedding":[1.0,0.0]}]}"#;
            let response=format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",body.len(),body);
            let _ = stream.write_all(response.as_bytes());
        });
        let mut config = Settings::default();
        config.embedding.enabled = true;
        config.embedding.base_url = address.clone();
        config.embedding.model = "synthetic".into();
        config.embedding.dimensions = Some(2);
        let app = index_test_app(data.path().to_path_buf(), ws.clone(), config);
        let state = app.state::<AppState>();
        let plan = begin_index(state.clone(), None).await.unwrap();
        let old = plan.job_id;
        let file = &plan.documents[0];
        let chunks = db::local_chunks(&file.content, &file.path, 1200);
        let work = index_document(
            state.clone(),
            old.clone(),
            file.path.clone(),
            file.hash.clone(),
            chunks,
            None,
        );
        let interrupt = async {
            tokio::time::timeout(std::time::Duration::from_secs(5), arrive_rx)
                .await
                .unwrap()
                .unwrap();
            end_index(state.clone(), old.clone()).await.unwrap();
            clear_index(state.clone()).await.unwrap();
            let new = begin_index(state.clone(), None).await.unwrap();
            release_tx.send(()).unwrap();
            new.job_id
        };
        let (result, new) = tokio::join!(work, interrupt);
        assert!(result.is_err());
        server.join().unwrap();
        let c = db::open(&ws.db).unwrap();
        assert!(db::index_attempt(&c, &doc.path).unwrap().is_none());
        assert!(db::paths(&c).unwrap().is_empty());
        assert!(state.indexing_path.lock().unwrap().is_none());
        assert_eq!(state.job.lock().unwrap().as_ref().unwrap().id, new);
        end_index(state.clone(), new).await.unwrap();
    }
    #[test]
    fn late_cancel_cannot_stop_another_answer_and_finished_ids_are_cleared() {
        assert!(!chat_cancel_matches(Some("new"), Some("old")));
        assert!(chat_cancel_matches(Some("new"), Some("new")));
        assert!(!chat_cancel_matches(None, Some("old")));
        assert!(chat_cancel_matches(Some("new"), None));
        let busy = AtomicBool::new(true);
        let active = Mutex::new(Some("finished".to_string()));
        drop(BusyGuard(&busy, &active));
        assert!(!busy.load(Ordering::SeqCst));
        assert!(active.lock().unwrap().is_none());
    }
    #[test]
    fn png_export_checks_format_and_dimensions_before_writing() {
        use base64::Engine;
        let raw = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
        let data = format!("data:image/png;base64,{raw}");
        assert!(png_export_bytes(&data).is_ok());
        assert!(png_export_bytes("data:image/svg+xml;base64,PHN2Zz4=").is_err());
        assert!(png_export_bytes("data:image/png;base64,AAAA").is_err());
        let mut bytes = base64::engine::general_purpose::STANDARD
            .decode(raw)
            .unwrap();
        bytes[16..20].copy_from_slice(&9000u32.to_be_bytes());
        let oversized = format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        );
        assert!(png_export_bytes(&oversized).unwrap_err().contains("尺寸"));
    }
    #[tokio::test]
    async fn keyword_mode_stays_local_with_ready_vectors_and_enabled_remote_reranker() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let data_dir = root.join("application");
        fs::create_dir_all(&data_dir).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let address = format!("http://{}", listener.local_addr().unwrap());
        let settings = Settings {
            embedding: Provider {
                enabled: true,
                base_url: format!("{address}/v1"),
                model: "test".into(),
                dimensions: Some(2),
                ..Default::default()
            },
            rerank: RerankProvider {
                enabled: true,
                endpoint: format!("{address}/rerank"),
                model: "test".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        let ws = Workspace {
            root: root.clone(),
            db: root.join("index.sqlite3"),
        };
        let content = "本地苹果资料";
        fs::write(root.join("a.md"), content).unwrap();
        let mut conn = db::open(&ws.db).unwrap();
        let ids = db::index_text(
            &mut conn,
            "a.md",
            &files::hash(content),
            &[ChunkInput {
                text: content.into(),
                heading: "苹果".into(),
                start_line: 1,
                end_line: 1,
            }],
        )
        .unwrap();
        db::put_vectors(
            &mut conn,
            "a.md",
            &providers::fingerprint(&settings.embedding),
            &ids,
            &[vec![1.0, 0.0]],
        )
        .unwrap();
        assert!(db::stats(&conn, &providers::fingerprint(&settings.embedding)).embedding_ready);
        drop(conn);
        let state = AppState {
            credentials: credentials::CredentialReader::default(),
            workspace: Mutex::new(Some(ws)),
            workspace_generation: AtomicU64::new(0),
            settings: Mutex::new(settings),
            settings_write: Mutex::new(()),
            legacy_key_origins: HashMap::new(),
            last_workspace: Mutex::new(None),
            job: Mutex::new(None),
            import_busy: Arc::new(AtomicBool::new(false)),
            import_cancel: Arc::new(AtomicBool::new(false)),
            cancel_index: AtomicBool::new(false),
            indexing_path: Mutex::new(None),
            cancel_chat: std::sync::Arc::new(AtomicBool::new(false)),
            chat_runs: Default::default(),
            provider_test: Mutex::new(None),
            search_request: Mutex::new(None),
            chat_request: Mutex::new(None),
            chat_busy: AtomicBool::new(false),
            allow_quit: AtomicBool::new(false),
            config_file: data_dir.join("settings.json"),
            data_dir,
            client: reqwest::Client::new(),
        };
        let result = search_inner(
            &state,
            "苹果",
            None,
            true,
            Some("keyword"),
            &AtomicBool::new(false),
            None,
        )
        .await
        .unwrap();
        assert_eq!(result.retrieval_mode, "bm25");
        assert_eq!(result.rerank_status, "not-requested");
        assert_eq!(result.evidence_count, 1);
        assert!(result.warning.is_none());
        assert_eq!(
            listener.accept().unwrap_err().kind(),
            std::io::ErrorKind::WouldBlock
        );
    }
}
#[tauri::command]
async fn open_external(url: String) -> Result<(), String> {
    desktop_open::open_external_url(&url)
}
#[tauri::command]
fn quit_app(app: tauri::AppHandle, state: State<'_, AppState>) {
    state.credentials.invalidate();
    state.allow_quit.store(true, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    if window_lifecycle::reply_to_quit(true) {
        return;
    }
    app.exit(0);
}

#[derive(Default)]
struct QuitGuardReady(AtomicBool);

#[tauri::command]
fn quit_guard_ready(state: State<'_, QuitGuardReady>) {
    state.0.store(true, Ordering::SeqCst);
}

#[tauri::command]
fn cancel_app_quit() {
    #[cfg(target_os = "macos")]
    window_lifecycle::reply_to_quit(false);
}

fn main_commands(dispatch: impl Fn(tauri::ipc::Invoke<tauri::Wry>)->bool + Send + Sync + 'static)
 -> impl Fn(tauri::ipc::Invoke<tauri::Wry>)->bool + Send + Sync + 'static {
    move |request| request.message.webview().label()=="main" && dispatch(request)
}

pub fn run() {
    media::ocr::handle_helper_invocation();
    tauri::Builder::default()
        .manage(QuitGuardReady::default())
        .manage(reading_windows::SingleFile::default())
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                webview.state::<QuitGuardReady>().0.store(false, Ordering::SeqCst);
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            let config_dir = app.path().app_config_dir()?;
            #[cfg(feature = "desktop-e2e")]
            let (data_dir, config_dir) = desktop_test::paths(&app.config().identifier, data_dir, config_dir)?;
            fs::create_dir_all(data_dir.join("drafts"))?;
            fs::create_dir_all(&config_dir)?;
            let config_file = config_dir.join("settings.json");
            #[cfg(not(feature = "desktop-e2e"))]
            let (config, legacy_key_origins) = fs::read(&config_file)
                .ok()
                .and_then(|b| decode_saved_config(&b))
                .unwrap_or_else(|| (SavedConfig::default(), HashMap::new()));
            #[cfg(feature = "desktop-e2e")]
            let (config, legacy_key_origins) = {
                let _ = config_file;
                eprintln!("Inkstone E2E: isolated identity verified; system credentials disabled; fresh model settings; data={}",data_dir.display());
                (SavedConfig::default(), HashMap::new())
            };
            let client = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(std::time::Duration::from_secs(15))
                .timeout(std::time::Duration::from_secs(120))
                .build()?;
            maintenance::set_managed_error(&data_dir, library::lifecycle::recover(&data_dir).and_then(|_|library::recover(&data_dir)).err());
            media::ocr::resume(data_dir.clone());
            app.manage(image_generation::ActiveGeneration::default());
            app.manage(AppState {
                credentials: credentials::CredentialReader::default(),
                workspace: Mutex::new(None),
                import_busy: Arc::new(AtomicBool::new(false)),
                import_cancel: Arc::new(AtomicBool::new(false)),
                workspace_generation: AtomicU64::new(0),
                settings: Mutex::new(config.settings),
                settings_write: Mutex::new(()),
                legacy_key_origins,
                last_workspace: Mutex::new(config.last_workspace),
                job: Mutex::new(None),
                cancel_index: AtomicBool::new(false),
                indexing_path: Mutex::new(None),
                cancel_chat: std::sync::Arc::new(AtomicBool::new(false)),
                chat_runs: Default::default(),
                provider_test: Mutex::new(None),
                search_request: Mutex::new(None),
                chat_request: Mutex::new(None),
                chat_busy: AtomicBool::new(false),
                allow_quit: AtomicBool::new(false),
                data_dir,
                config_file,
                client,
            });
            Ok(())
        })
        .invoke_handler(main_commands(tauri::generate_handler![
            work::work_poll, work::work_redirect, work::recipes::work_recipes, external_access::grants::external_document_choices,
            work::changes::work_changes, note_tools::reference_snapshot, note_tools::save_clipping,
            work::host::work_access_status, work::host::work_access_revoke, work::host::work_undo_move,
            work::work_create, work::work_list, work::work_edit, work::work_apply,
            work::work_control, work::work_pick_files, work::work_delete, work::work_reveal,
            work::desktop_fill, work_agent::work_probe, work_desktop::desktop_status,
            work_desktop::desktop_request, work_desktop::desktop_windows, work_desktop::desktop_stop,
            reading_windows::choose_single_document,reading_windows::single_document_save,
            reading_windows::single_document_close,reading_windows::detach_reading,reading_windows::export_peer_copy,
            desks::desk_groups,
            desks::desk_update,
            maintenance::portable_data::library_backup_estimate,
            scoped_writing::study::study_action,
            scoped_writing::review::study_preview,
            scoped_writing::scoped_sources,
            scoped_writing::scoped_generate,
            scoped_writing::scoped_save_note,
            epub::epub_shelf,
            epub::epub_files,
            epub::epub_visibility,
            epub::epub_open,
            epub::epub_resource,
            epub::epub_store,
            epub::epub_forget,
            epub::epub_notes,
            epub::epub_export,
            reading_notes::reading_note_update,
            quick_capture::configure_quick_capture,
            quick_capture::return_quick_capture_focus,
            external_access::grants::external_grants,
            external_access::grants::external_grant_create,
            external_access::grants::external_grant_revoke,
            task_note::task_note_append,
            personal_tasks::personal_task_batch,
            graph::practice::graph_practice,
            graph::refresh::graph_refresh,
            graph::revision::graph_changes,
            graph::service::graph_sheet,
            graph::mapping::graph_mapping,
            source_impacts::source_impacts,
            source_impacts::digest::space_digest,
            dossier::workbench_note,
            graph::service::graph_source,
            graph::service::graph_extract,
            graph::service::graph_ask,
            graph::recall::clarify::graph_resolve_chat,
            graph::recall::citation::graph_check_citation,
            extraction_session::extraction_session,
            organize::organize,
            knowledge_transfer::knowledge_transfer,
            attributes::attribute_sheet,
            attributes::attribute_source,
            attributes::attribute_extract,
            personal_tasks::task_tree_read,
            personal_tasks::task_tree_commit,
            personal_tasks::personal_task_list,
            personal_tasks::personal_task_save,
            calendar_commands::calendar_list,
            calendar::global::personal_calendar_save,
            calendar::global::planning_projection,
            calendar::global::planning_save,
            calendar_commands::calendar_save,
            calendar_commands::export_calendar_ics,
            library_commands::library_archive_import,
            library_commands::library_list,
            library_commands::library_get_view,
            library_commands::library_set_view,
            library_commands::library_trash_detail,
            library_commands::library_purge_preview,
            library_commands::library_purge_execute,
            library_commands::library_purge_status,
            library_commands::reconcile_library,
            library_commands::open_library,
            library_commands::library_create_project,
            library_commands::library_rename_project,
            library_commands::library_create_document,
            media::media_import,
            media::media_preview,
            media::ocr::media_image_ocr,
            media::media_export_original,
            media::media_describe,
            studio::board_vision,
            board_ask::board_text,
            studio::works::studio_work,
            studio::creation_put,
            studio::shots::studio_reel,
            studio::shots::studio_reel_export,
            studio::creation_list,
            studio::creation_get,
            studio::creation_remove,
            studio::video_models,
            studio::video_create,
            studio::video_check,
            studio::video_confirm_absent,
            studio::video_list,
            studio::video_download,
            studio::video_preview,
            studio::video_export,
            studio::video_note::video_note_preview,
            studio::video_note::video_note_append,
            studio::video_remove,
            image_generation::image_generation_settings,
            image_generation::image_generation_preview,
            image_generation::image_generation_cancel,
            image_generation::image_generation_save,
            image_generation::image_generation_history,
            image_generation::image_generation_conversation,
            organization::library_layout,
            organization::library_collection_metadata,
            organization::library_archived_preview,
            library_commands::library_answer_source,
            library_commands::library_prepare_local_example,
            library_commands::library_rename,
            library_commands::library_trash,
            library_commands::library_import,
            library::library_preview_import,
            library_commands::cancel_import,
            library_commands::library_bundle_preview,
            library_commands::library_scan_page,
            library_commands::library_export,
            library_commands::library_reveal,
            library_commands::library_check_source_update,
            library_commands::library_apply_source_update,
            library_commands::library_history,
            library_commands::library_preview_version,
            library_commands::library_restore_version,
            library_commands::library_recovery_report,
            library_commands::library_retry_recovery,
            library_commands::library_relink_preview,
            library_commands::library_relink_apply,
            bootstrap,
            model_catalog::model_catalog_save,
            model_catalog::model_catalog_probe,
            get_settings,
            save_settings,
            import_legacy_model_key,
            test_provider,
            test_reranker,
            cancel_provider_test,
            open_workspace,
            list_files,
            read_file,
            large_reader::read_large_page,
            file_hash,
            resolve_image,
            save_file,
            save_draft,
            discard_draft,
            create_file,
            rename_file,
            index_stats,
            workspace_index_status,
            chunk_manager::chunk_defaults,
            chunk_manager::chunk_page,
            chunk_manager::chunk_plan,
            chunk_manager::apply_chunk_plan,
            chunk_manager::cancel_chunk_update,
            chunk_manager::undo_chunk_plan,
            workspace_pins,
            workspace_set_pin,
            library_create_backup,
            library_validate_backup,
            maintenance::note::library_backup_note,
            maintenance::portable_work::library_backup_work,
            library_restore_backup,
            begin_index,
            index_batch::next_index_batch,
            index_batch::clear_space_vectors,
            index_document,
            end_index,
            cancel_index,
            clear_index,
            search,
            cancel_search,
            assistant_commands::assistant_recall,
            assistant_commands::assistant_pin,
            assistant_commands::assistant_list,
            assistant_commands::assistant_create,
            assistant_commands::assistant_get,
            assistant_commands::assistant_update,
            assistant_commands::assistant_save_running_draft,
            assistant_commands::assistant_delete_impact,
            assistant_commands::assistant_delete,
            assistant_commands::assistant_export,
            assistant_commands::assistant_select_candidate,
            app_facts::local_version_question,
            assistant_runtime::local_lookup::local_lookup_question,
            assistant_runtime::local_lookup::choice::local_lookup_choose,
            assistant_runtime::reading::question_needs_document,
            assistant_runtime::reading::preview_question_scope,
            assistant_commands::assistant_ask,
            workspace_search::quick_search_passages,
            workspace_search::quick_search_history,
            workspace_search::quick_search_answer,
            space_rules::space_answer_rules,
            space_rules::save_space_answer_rules,
            space_rules::preview_space_retrieval,
            answer_revision::assistant_revise_passage,
            answer_revision::drafts::assistant_load_revision,
            answer_revision::drafts::assistant_save_revision,
            answer_revision::assistant_cancel_revision,
            note_tools::note_context,
            note_tools::note_source_snapshot,
            note_tools::note_selected_image,
            note_tools::note_paste_image,
            note_image::note_image_preview,
            note_image::note_image_append,
            note_image::occurrence::note_image_gallery,
            note_image::occurrence::note_image_reference,
            note_image::occurrence::note_image_replace,
            note_image::occurrence::note_image_undo,
            note_image::occurrence::annotation::annotation_original,
            note_image::occurrence::annotation::annotation_usages,
            note_image::occurrence::annotation::annotation_apply,
            assistant_images::assistant_image_preview,
            assistant::tasks::task_document,
            assistant::tasks::clip_append,
            assistant::tasks::task_prepare_chat_note,
            assistant::office::office_edit_material,
            assistant::office::office_image_attempt,
            assistant::office::office_job,
            meeting_followup::meeting_save_note,
            meeting_followup::meeting_review,
            meeting_followup::meeting_extract,
            meeting_followup::meeting_apply,
            meeting_followup::meeting_undo,
            assistant::office::office_jobs,
            assistant::office::office_plan,
            brief::brief_document,
            decisions::reuse::decision_choices, decisions::decision_list, decisions::decision_save, decisions::decision_forget, decisions::note::decision_save_note,
            brief::lifecycle::brief_purged_documents,
            brief::brief_plan,
            brief::brief_generate,
            brief::brief_job,
            brief::brief_jobs,
            brief::write::impact::brief_impacts,
            brief::write::impact::brief_keep_impact,
            brief::write::brief_review,
            brief::write::brief_apply,
            brief::write::brief_receipts,
            brief::write::brief_undo,
            brief::write::brief_forget,
            brief::write::tasks::brief_tasks,
            brief::write::tasks::brief_reschedule,
            assistant::office::office_generate,
            assistant::office::office_save_material,
            assistant::office::office_link_result,
            assistant::tasks::office_save_answer_note,
            assistant::tasks::task_save_from_chat,
            assistant::tasks::personal_tasks_from_chat,
            assistant::tasks::task_origin,
            assistant::tasks::task_extract,
            assistant::attachments::assistant_attachment_add,
            assistant::attachments::assistant_attachment_list,
            assistant::attachments::assistant_attachment_read,
            assistant::attachments::assistant_attachment_delete,
            preview_public_links,
            web_retrieval::web_search_settings,
            web_retrieval::save_web_search_settings,
            web_retrieval::test_web_search_connection,
            wiki::wiki_status,
            wiki::selection::wiki_document_reviews,
            wiki::wiki_set_policy,
            wiki::wiki_removal_impact,
            wiki::wiki_compile,
            wiki::topics::wiki_topic_reading,
            wiki::topics::wiki_create_topic,
            wiki::topics::wiki_topics,
            wiki::topics::wiki_topic_overview,
            wiki::wiki_cancel,
            wiki::wiki_active_run,
            wiki::wiki_review,
            wiki::wiki_read,
            wiki::wiki_source,
            assistant_commands::assistant_memories,
            assistant_commands::assistant_temporary,
            assistant_commands::compare_question,
            assistant_commands::assistant_memory_settings,
            assistant_commands::assistant_memory_update,
            assistant_commands::assistant_history_preview,
            motuan_desktop::motuan_desktop,
            companion_commands::companion_activity,
            companion_commands::companion_state,
            companion_commands::companion_settings,
            companion_commands::companion_recall,
            companion_commands::companion_recall_source,
            companion_commands::companion_recall_setting,
            companion_commands::companion_preview,
            companion_commands::companion_confirm,
            companion_commands::companion_story,
            companion_commands::companion_card,
            companion_commands::companion_preference,
            companion_commands::companion_reset,
            companion_commands::companion_export,
            ask_question,
            cancel_chat,
            export_svg,
            export_png,
            open_external,
            quit_guard_ready,
            cancel_app_quit,
            quit_app
        ]))
        .build(tauri::generate_context!())
        .expect("无法启动砚台桌面应用")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Ready => {
                window_lifecycle::install(app).expect("macOS quit handler");
            }
            tauri::RunEvent::WindowEvent {
                label, event: tauri::WindowEvent::CloseRequested { api, .. }, ..
            } if label == "main" => {
                #[cfg(not(target_os = "macos"))]
                if !app.state::<QuitGuardReady>().0.load(Ordering::SeqCst) {
                    return;
                }
                api.prevent_close();
                #[cfg(target_os = "macos")]
                if let Some(w) = app.get_webview_window("main") {
                    if w.minimize().is_ok() {
                        let _ = app.emit("inkstone-close-minimized", ());
                    }
                }
                #[cfg(not(target_os = "macos"))]
                let _ = app.emit("request-quit", ());
            }
            #[cfg(target_os = "macos")]
            tauri::RunEvent::Reopen { .. } => window_lifecycle::restore(app),
            tauri::RunEvent::ExitRequested { api, .. } => {
                if app.state::<QuitGuardReady>().0.load(Ordering::SeqCst) && !app.state::<AppState>().allow_quit.load(Ordering::SeqCst) {
                    api.prevent_exit();
                    #[cfg(target_os = "macos")]
                    window_lifecycle::restore(app);
                    let _ = app.emit("request-quit", ());
                }
            }
            _ => {}
        });
}

#[cfg(all(test,target_os="macos",not(feature="desktop-e2e")))]
mod studio_live_test;

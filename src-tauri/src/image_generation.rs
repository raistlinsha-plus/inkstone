//! A generation is an explicit request. The ordinary Studio can retain a local
//! candidate separately from the explicit action of saving it to a space.
mod chat_image;
use crate::{files, library, local_credentials, media, models::Provider, providers, AppState};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, State};

const SETTINGS: &str = "image-generation.json";
const MAX_RESPONSE: usize = 32 * 1024 * 1024;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerationConfig {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    model_reference: Option<String>,
    base_url: String,
    model: String,
    use_chat_key: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfigView {
    config: GenerationConfig,
    edit_config: Option<GenerationConfig>,
    chat_base_url: String,
    chat_enabled: bool,
    has_key: bool,
}

#[tauri::command]
pub fn image_generation_settings(state: State<'_, AppState>) -> Result<ConfigView, String> {
    let settings = crate::settings(&state)?;
    let chat = settings.chat;
    let mut config = match fs::read(state.data_dir.join(SETTINGS)) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "无法读取图片生成设置")?,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => GenerationConfig {
            model_reference: None,
            base_url: chat.base_url.clone(),
            model: String::new(),
            use_chat_key: chat.enabled,
        },
        Err(_) => return Err("无法读取图片生成设置".into()),
    };
    if !chat.enabled || config.base_url != chat.base_url {
        config.use_chat_key = false;
    }
    let selected = |u: &str| {
        settings
            .model_catalog
            .as_ref()
            .and_then(|c| c.selected(u))
            .map(|(s, m)| GenerationConfig {
                base_url: s.address.clone(),
                model: m.id.clone(),
                model_reference: Some(m.reference.clone()),
                use_chat_key: false,
            })
    };
    let unassigned = || GenerationConfig {
        base_url: chat.base_url.clone(),
        model: String::new(),
        use_chat_key: false,
        model_reference: None,
    };
    if settings.model_catalog.is_some() {
        config = selected("generation").unwrap_or_else(unassigned)
    } else {
        config.model_reference = None;
    }
    let edit_config = settings
        .model_catalog
        .as_ref()
        .map(|_| selected("edit").unwrap_or_else(unassigned));
    let has_key = if let Some((s, _)) = settings
        .model_catalog
        .as_ref()
        .and_then(|c| c.selected("generation"))
    {
        crate::local_key_raw(&state, &s.credential_slot, &s.address)?.is_some()
    } else {
        crate::has_local_key(&state, "generation", &config.base_url)?
    };
    Ok(ConfigView {
        config,
        edit_config,
        chat_base_url: chat.base_url,
        chat_enabled: chat.enabled,
        has_key,
    })
}

#[derive(Default)]
pub struct ActiveGeneration(Mutex<Option<(uuid::Uuid, Arc<AtomicBool>)>>);

#[tauri::command]
pub fn image_generation_cancel(
    active: State<'_, ActiveGeneration>,
    request_id: String,
) -> Result<(), String> {
    let id = uuid::Uuid::parse_str(&request_id).map_err(|_| "请求标识无效")?;
    let mut slot = active.0.lock().map_err(|_| "请求状态不可用")?;
    if let Some((_, flag)) = slot.as_ref().filter(|(current, _)| *current == id) {
        flag.store(true, Ordering::SeqCst);
        *slot = None;
    }
    Ok(())
}

fn format_of(bytes: &[u8]) -> Result<(&'static str, &'static str), String> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok(("png", "image/png"))
    } else if bytes.starts_with(&[255, 216, 255]) {
        Ok(("jpg", "image/jpeg"))
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Ok(("webp", "image/webp"))
    } else {
        Err("服务返回了不支持的图片格式".into())
    }
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum EditReference {
    Managed {
        project_id: String,
        document_id: String,
        hash: String,
    },
    Note { target: crate::note_image::occurrence::Selection, hash: String },
    Pixels {
        url: String,
    },
}

fn decode_pixels(url: &str) -> Result<(Vec<u8>, &'static str, &'static str), String> {
    let (header, encoded) = url.split_once(',').ok_or("图片数据无效")?;
    if encoded.len() > MAX_RESPONSE {
        return Err("图片数据过大".into());
    }
    let bytes = STANDARD.decode(encoded).map_err(|_| "图片编码无效")?;
    let (ext, mime) = format_of(&bytes)?;
    if header != format!("data:{mime};base64") {
        return Err("图片格式不一致".into());
    }
    Ok((bytes, ext, mime))
}

fn reference_pixels(data: &Path, reference: EditReference) -> Result<String, String> {
    match reference {
        EditReference::Pixels { url } => Ok(url),
        EditReference::Note { target, hash } => crate::note_image::occurrence::checked_pixels(data, &target, &hash),
        EditReference::Managed {
            project_id,
            document_id,
            hash,
        } => {
            let current = crate::assistant_images::preview(data, &project_id, &document_id)?;
            if hash.is_empty() || current.hash != hash {
                return Err("参考图已变化，请重新选择并确认".into());
            }
            Ok(current.url)
        }
    }
}

async fn generate(
    client: &reqwest::Client,
    provider: &Provider,
    key: Option<&str>,
    prompt: &str,
    reference: Option<&str>,
    cancel: &AtomicBool,
    started: impl FnOnce(),
) -> Result<String, String> {
    generate_image(client, provider, key, prompt, reference.map(|url| (url, None)), cancel, started).await
}

// An opt-in mask is sent alongside the full, confirmed reference. Never
// automatically retry an unsupported masked request as an unmasked one.
fn mask_pixels(url: &str) -> Result<Vec<u8>, String> {
    if url.len() > 6 * 1024 * 1024 {
        return Err("改图遮罩过大，请缩小参考图或改用本地合成".into());
    }
    let (bytes, ext, _) = decode_pixels(url)?;
    if ext != "png" || bytes.len() < 33 || bytes.len() > 4 * 1024 * 1024
        || &bytes[12..16] != b"IHDR" || !matches!(bytes[25], 4 | 6) {
        return Err("请选择带透明区域的 PNG 遮罩".into());
    }
    Ok(bytes)
}

async fn generate_image(
    client: &reqwest::Client,
    provider: &Provider,
    key: Option<&str>,
    prompt: &str,
    edit: Option<(&str, Option<&str>)>,
    cancel: &AtomicBool,
    started: impl FnOnce(),
) -> Result<String, String> {
    if chat_image::supported(provider) {
        return chat_image::run(client, provider, key, prompt, edit, cancel, started).await;
    }
    let res = if let Some((url, mask)) = edit {
        providers::validate(provider)?;
        #[cfg(feature = "desktop-e2e")]
        crate::desktop_test::endpoint(&provider.base_url)?;
        let (bytes, ext, mime) = decode_pixels(url)?;
        let mask = mask.map(mask_pixels).transpose()?;
        if cancel.load(Ordering::SeqCst) { return Err("操作已取消".into()); }
        started();
        let began = std::time::Instant::now();
        let mut pauses = providers::HANDSHAKE_BACKOFF_MS.into_iter();
        let response = loop {
            if cancel.load(Ordering::SeqCst) { return Err("操作已取消".into()); }
            let part = reqwest::multipart::Part::bytes(bytes.clone())
                .file_name(format!("reference.{ext}"))
                .mime_str(mime)
                .map_err(|_| "图片类型无效")?;
            let mut form = reqwest::multipart::Form::new()
                .text("model", provider.model.clone())
                .text("prompt", prompt.to_owned())
                .text("n", "1")
                .part("image", part);
            if let Some(bytes) = mask.as_ref() {
                let part = reqwest::multipart::Part::bytes(bytes.clone())
                    .file_name("mask.png")
                    .mime_str("image/png")
                    .map_err(|_| "遮罩格式无效")?;
                form = form.part("mask", part);
            }
            if !provider.model.starts_with("gpt-image") {
                form = form.text("response_format", "b64_json");
            }
            let mut req = client
                .post(format!(
                    "{}/images/edits",
                    provider.base_url.trim_end_matches('/')
                ))
                .multipart(form);
            if let Some(key) = key.filter(|s| !s.is_empty()) {
                req = req.bearer_auth(key);
            }
            let result = tokio::select! {
                r = req.send() => r,
                _ = providers::wait_cancel(cancel) => return Err("操作已取消".into()),
            };
            match result {
                Ok(response) => break response,
                Err(error) => {
                    if began.elapsed().as_secs() < 9 && providers::transient_handshake(&error) {
                        if let Some(ms) = pauses.next() {
                            tokio::select! {
                                _ = tokio::time::sleep(std::time::Duration::from_millis(ms)) => (),
                                _ = providers::wait_cancel(cancel) => return Err("操作已取消".into()),
                            }
                            continue;
                        }
                    }
                    return Err(if error.is_timeout() { "图片编辑服务超时，请检查是否已计费后再决定重试" }
                        else if error.is_connect() { "无法连接图片编辑服务，请核对服务地址和网络" }
                        else { "等待图片编辑结果时连接中断，服务可能已处理本次请求" }.into());
                }
            }
        };
        if !response.status().is_success() {
            return Err(match response.status().as_u16() {
                400 | 404 | 405 | 415 | 422 | 501 if mask.is_some() => {
                    "服务未接受遮罩改图，请核对模型能力。可取消遮罩后另行生成，本次没有自动重试".into()
                }
                400 | 404 | 405 | 415 | 422 | 501 => {
                    "服务未接受图片编辑请求，请核对模型及 images/edits 支持情况".into()
                }
                _ => providers::status_message(response.status()),
            });
        }
        response
    } else {
        let mut body = serde_json::json!({"model":provider.model,"prompt":prompt,"n":1});
        if !provider.model.starts_with("gpt-image") {
            body["response_format"] = serde_json::json!("b64_json");
        }
        if cancel.load(Ordering::SeqCst) {
            return Err("操作已取消".into());
        }
        started();
        providers::request(client, provider, key, "images/generations", body, cancel, 1).await?
    };
    let value = providers::bounded_json(res, MAX_RESPONSE, cancel).await?;
    let b64 = value["data"][0]["b64_json"]
        .as_str()
        .ok_or("服务需返回 b64_json 图片")?;
    let bytes = STANDARD.decode(b64).map_err(|_| "图片编码无效")?;
    let (_, mime) = format_of(&bytes)?;
    Ok(format!("data:{mime};base64,{b64}"))
}

pub(crate) async fn test_connection(
    client: &reqwest::Client,
    provider: &Provider,
    key: Option<&str>,
    edit: bool,
    cancel: &AtomicBool,
) -> Result<(), String> {
    // A fixed, valid 1×1 PNG; the test never uses a local document or user image.
    let reference=edit.then_some("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY9sAAAAASUVORK5CYII=");
    generate(
        client,
        provider,
        key,
        "Create a plain blue square.",
        reference,
        cancel,
        || {},
    )
    .await
    .map(|_| ())
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageTopic {
    project_id: String,
    page_id: String,
    revision: i64,
}

impl ImageTopic {
    fn validate(&self, data: &Path) -> Result<(), String> {
        crate::wiki::topic_evidence(
            data,
            &self.project_id,
            &crate::assistant_sources::TopicScope {
                page_id: self.page_id.clone(),
                revision: self.revision,
            },
        )
        .map(|_| ())
    }
}

#[tauri::command]
pub async fn image_generation_preview(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    active: State<'_, ActiveGeneration>,
    request_id: String,
    mut config: GenerationConfig,
    api_key: Option<String>,
    prompt: String,
    reference: Option<EditReference>,
    mask: Option<String>,
    topic_scope: Option<ImageTopic>,
) -> Result<String, String> {
    let id = uuid::Uuid::parse_str(&request_id).map_err(|_| "请求标识无效")?;
    if mask.is_some() && reference.is_none() {
        return Err("遮罩改图需要参考图".into());
    }
    let prompt = prompt.trim();
    if prompt.is_empty() || prompt.chars().count() > 12000 {
        return Err("请输入 1–12000 个字符的提示词".into());
    }
    config.base_url = config.base_url.trim().to_owned();
    config.model = config.model.trim().to_owned();
    if config.model.len() > 256
        || config.base_url.len() > 2048
        || api_key.as_ref().is_some_and(|k| k.len() > 8192)
    {
        return Err("模型设置过长".into());
    }
    let p = Provider {
        enabled: true,
        base_url: config.base_url.clone(),
        model: config.model.clone(),
        ..Provider::default()
    };
    providers::validate(&p)?;
    let settings = crate::settings(&state)?;
    let chosen_slot = if let Some(token) = config.model_reference.as_ref() {
        let usage = if reference.is_some() {
            "edit"
        } else {
            "generation"
        };
        let (s, m) = settings
            .model_catalog
            .as_ref()
            .and_then(|c| c.find(token, usage))
            .ok_or("该图片模型已停用或不支持本次操作")?;
        if s.address != config.base_url
            || m.id != config.model
            || config.use_chat_key
            || api_key.is_some()
        {
            return Err("目标图片服务已变化，请重新选择".into());
        }
        Some(s.credential_slot.clone())
    } else {
        None
    };
    let chat = settings.chat;
    if config.use_chat_key && (!chat.enabled || chat.base_url.trim() != config.base_url) {
        return Err("仅可在已启用的同一问答地址使用问答密钥".into());
    }
    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut slot = active.0.lock().map_err(|_| "请求状态不可用")?;
        if slot.is_some() {
            return Err("已有图片正在生成".into());
        }
        *slot = Some((id, Arc::clone(&cancel)));
    }
    let result = async {
        let pixels = reference
            .map(|r| reference_pixels(&state.data_dir, r))
            .transpose()?;
        let key = if let Some(slot) = chosen_slot {
            crate::local_key_raw(&state, &slot, &p.base_url)?
        } else {
            let _mutation = crate::maintenance::mutation(&state.data_dir)?;
            if !config.use_chat_key {
                local_credentials::save(
                    &state.data_dir,
                    "generation",
                    &p.base_url,
                    api_key.as_deref(),
                    false,
                )?;
            }
            files::write_atomic(
                &state.data_dir.join(SETTINGS),
                &serde_json::to_vec(&config).map_err(|e| e.to_string())?,
            )?;
            crate::local_key(
                &state,
                if config.use_chat_key {
                    "chat"
                } else {
                    "generation"
                },
                &p.base_url,
            )?
        };
        if let Some(topic) = &topic_scope {
            topic.validate(&state.data_dir)?;
        }
        let preview = generate_image(
            &state.client,
            &p,
            key.as_deref(),
            prompt,
            pixels.as_deref().map(|url| (url, mask.as_deref())),
            &cancel,
            || {
                let _ = window.emit("image-request-started", &request_id);
            },
        )
        .await?;
        if let Some(topic) = &topic_scope {
            topic.validate(&state.data_dir)?;
        }
        Ok(preview)
    }
    .await;
    let mut slot = active.0.lock().map_err(|_| "请求状态不可用")?;
    if slot.as_ref().is_some_and(|(current, _)| *current == id) {
        *slot = None;
    }
    result
}

fn save_preview(
    data: &Path,
    project: &str,
    folder: &str,
    title: &str,
    preview: &str,
) -> Result<media::ImageImportResult, String> {
    let title = title.trim();
    if title.is_empty()
        || title.len() > 140
        || title.starts_with('.')
        || title.contains(['/', '\\'])
        || title.chars().any(char::is_control)
    {
        return Err("请输入有效的图片名称".into());
    }
    let (bytes, ext, _) = decode_pixels(preview)?;
    library::project_root(data, project)?;
    crate::organization::check_destination(&library::conn(data)?, project, folder)?;
    let mut builder = tempfile::Builder::new();
    builder.prefix("inkstone-generation-");
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(fs::Permissions::from_mode(0o700));
    }
    let temp = builder.tempdir().map_err(|e| e.to_string())?;
    let path = temp.path().join(format!("{title}.{ext}"));
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    media::import_generated_image(data, project, &path, folder)
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ImageOrigin {
    request_id: uuid::Uuid,
    model: String,
    mode: String,
    reference_name: Option<String>,
    reference_document: Option<String>,
    reference_hash: Option<String>,
    parent_request: Option<uuid::Uuid>,
    task_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    topic_scope: Option<ImageTopic>,
}

fn origin_db(data: &Path) -> Result<rusqlite::Connection, String> {
    let db = library::conn(data)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS image_origins(request TEXT PRIMARY KEY, document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE, hash TEXT NOT NULL, metadata TEXT NOT NULL); CREATE INDEX IF NOT EXISTS image_origin_document ON image_origins(document);").map_err(|e| e.to_string())?;
    Ok(db)
}

fn saved_image_matches(data: &Path, doc: &library::Document, hash: &str) -> bool {
    library::project_root(data, &doc.project_id)
        .and_then(|root| files::resolve(&root, &doc.path, false))
        .and_then(|path| media::stored_asset(&path, false))
        .and_then(|original| media::image_fingerprint(&original))
        .is_ok_and(|actual| actual.strip_prefix("image:") == Some(hash))
}

fn save_result(
    data: &Path,
    project: &str,
    folder: &str,
    title: &str,
    preview: &str,
    origin: Option<ImageOrigin>,
) -> Result<media::ImageImportResult, String> {
    let Some(origin) = origin else {
        return save_preview(data, project, folder, title, preview);
    };
    // A worker can retry a save while the original window is completing it.
    static SAVES: Mutex<()> = Mutex::new(());
    let _lock = SAVES.lock().map_err(|_| "图片保存状态不可用")?;
    let safe_name = |s: &str| s.chars().count() <= 256 && !s.chars().any(char::is_control);
    if !matches!(origin.mode.as_str(), "generate" | "edit")
        || !safe_name(&origin.model)
        || origin
            .reference_name
            .as_deref()
            .is_some_and(|s| !safe_name(s) || s.contains(['/', '\\']))
        || origin
            .reference_document
            .as_deref()
            .is_some_and(|s| uuid::Uuid::parse_str(s).is_err())
        || origin.task_key.as_deref().is_some_and(|s| !safe_name(s))
        || origin
            .reference_hash
            .as_deref()
            .is_some_and(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("图片操作记录无效".into());
    }
    let metadata = serde_json::to_string(&origin).map_err(|e| e.to_string())?;
    let db = origin_db(data)?;
    let id = origin.request_id.to_string();
    let digest = files::hash(decode_pixels(preview)?.0);
    let prior: Option<(String, String, String)> = db
        .query_row(
            "SELECT document,hash,metadata FROM image_origins WHERE request=?",
            [&id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;
    if let Some((doc_id, hash, previous)) = prior {
        let doc = library::get(data, &doc_id)?;
        if hash != digest
            || previous != metadata
            || doc.project_id != project
            || doc.status != "ready"
            || !saved_image_matches(data, &doc, &digest)
        {
            return Err("已保存操作与本次图片或空间不符".into());
        }
        let location = crate::organization::document_folder(&db, project, &doc_id);
        return Ok(media::ImageImportResult::existing(doc, location));
    }
    if let Some(topic) = &origin.topic_scope {
        topic.validate(data)?;
    }
    let result = save_preview(data, project, folder, title, preview)?;
    let n = db.execute("INSERT INTO image_origins(request,document,hash,metadata) VALUES(?,?,?,?) ON CONFLICT(request) DO UPDATE SET request=excluded.request WHERE document=excluded.document AND hash=excluded.hash AND metadata=excluded.metadata", params![id,result.document.id,digest,metadata]).map_err(|e|e.to_string())?;
    if n == 0 {
        return Err("图片操作记录已变化".into());
    }
    Ok(result)
}

fn has_origins(db: &rusqlite::Connection) -> Result<bool, String> {
    db.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='image_origins')",
        [],
        |row| row.get(0),
    )
    .map_err(|e| e.to_string())
}

pub(crate) fn task_results(data: &Path, job_id: &str) -> Result<Vec<String>, String> {
    let db = library::conn(data)?;
    if !has_origins(&db)? {
        return Ok(Vec::new());
    }
    let sql="SELECT DISTINCT o.document, o.hash FROM image_origins o JOIN documents d ON d.id=o.document WHERE d.status='ready' AND json_extract(o.metadata,'$.taskKey')=? ORDER BY o.document";
    let mut query = db.prepare(sql).map_err(|e| e.to_string())?;
    let rows = query
        .query_map([job_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;
    let mut results = Vec::new();
    for row in rows {
        let (id, hash) = row.map_err(|e| e.to_string())?;
        let doc = library::get_with_connection(&db, &id)?;
        if saved_image_matches(data, &doc, &hash) {
            results.push(id);
        }
    }
    Ok(results)
}

/// Only assets explicitly saved from this conversation can become its next reference.
#[tauri::command]
pub async fn image_generation_conversation(
    state: State<'_, AppState>, conversation_id: String,
) -> Result<Vec<library::Document>, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || conversation_images(&data, &conversation_id))
        .await.map_err(|_| "读取会话配图失败".to_owned())?
}

fn conversation_images(data: &Path, conversation: &str) -> Result<Vec<library::Document>, String> {
    let id = uuid::Uuid::parse_str(conversation).map_err(|_| "会话标识无效")?;
    let db = library::conn(data)?;
    if !has_origins(&db)? { return Ok(Vec::new()); }
    let mut query = db.prepare("SELECT o.document,o.hash FROM image_origins o
        JOIN documents d ON d.id=o.document
        LEFT JOIN preferences p ON p.key='workspace.layout.v1:'||d.project
        WHERE d.status='ready' AND coalesce(json_extract(p.value,'$.archived'),0)=0
        AND json_extract(o.metadata,'$.taskKey')=? GROUP BY o.document,o.hash ORDER BY MAX(o.rowid) DESC LIMIT 12")
        .map_err(|e| e.to_string())?;
    let rows = query.query_map([format!("chat-image:{id}")], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?)))
        .map_err(|e|e.to_string())?;
    let mut images = Vec::new();
    for row in rows {
        let (id, hash) = row.map_err(|e|e.to_string())?;
        let item = library::get_with_connection(&db, &id)?;
        if saved_image_matches(data, &item, &hash) { images.push(item); }
    }
    Ok(images)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginView {
    mode: String,
    model: String,
    reference_name: Option<String>,
    request_id: uuid::Uuid,
}

#[tauri::command]
pub fn image_generation_history(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
) -> Result<Vec<OriginView>, String> {
    let doc = library::get(&state.data_dir, &document_id)?;
    if doc.project_id != project_id || doc.status != "ready" {
        return Err("图片不在当前空间中".into());
    }
    let db = library::conn(&state.data_dir)?;
    if !has_origins(&db)? {
        return Ok(Vec::new());
    }
    let mut stmt = db
        .prepare("SELECT metadata FROM image_origins WHERE document=? ORDER BY rowid DESC LIMIT 24")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([document_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?;
    let mut entries = Vec::new();
    for r in rows {
        let mut origin: ImageOrigin =
            serde_json::from_str(&r.map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        if let Some(id) = &origin.reference_document {
            if !library::get_with_connection(&db, id)
                .is_ok_and(|doc| doc.project_id == project_id && doc.status == "ready")
            {
                origin.reference_name = None;
                origin.reference_document = None;
            }
        }
        entries.push(OriginView {
            mode: origin.mode,
            model: origin.model,
            reference_name: origin.reference_name,
            request_id: origin.request_id,
        });
    }
    Ok(entries)
}

#[tauri::command]
pub async fn image_generation_save(
    state: State<'_, AppState>,
    project_id: String,
    folder: String,
    title: String,
    preview: String,
    origin: Option<ImageOrigin>,
) -> Result<media::ImageImportResult, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _mutation = crate::maintenance::mutation(&data)?;
        let result = save_result(&data, &project_id, &folder, &title, &preview, origin)?;
        media::ocr::schedule(&data, &result.document.id);
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::io::{Read, Write};

    #[tokio::test]
    async fn edit_posts_confirmed_reference_bytes_and_keeps_both_assets_and_receipts() {
        let dir = tempfile::tempdir().unwrap();
        let original = include_bytes!("../native/fixtures/edit-geometric.png");
        let source_url = format!("data:image/png;base64,{}", STANDARD.encode(original));
        let source = save_preview(dir.path(), "inbox", "", "Source", &source_url).unwrap();
        let checked =
            crate::assistant_images::preview(dir.path(), "inbox", &source.document.id).unwrap();
        let selected = |hash: String| EditReference::Managed {
            project_id: "inbox".into(),
            document_id: source.document.id.clone(),
            hash,
        };
        assert!(reference_pixels(dir.path(), selected("outdated".into())).is_err());
        let confirmed = reference_pixels(dir.path(), selected(checked.hash.clone())).unwrap();
        let sent_bytes = decode_pixels(&confirmed).unwrap().0;
        let mask = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jY9sAAAAASUVORK5CYII=";
        assert!(mask_pixels("data:image/png;base64,AA==").is_err());
        assert!(mask_pixels(&confirmed).is_err());
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
        let reply = include_bytes!("../native/fixtures/media-board.png");
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(std::time::Duration::from_secs(10)))
                .unwrap();
            let mut buf_reader = std::io::BufReader::new(&socket);
            let mut line = String::new();
            use std::io::BufRead;
            let mut length = 0;
            let mut boundary = String::new();
            buf_reader.read_line(&mut line).unwrap();
            assert!(line.starts_with("POST /v1/images/edits "));
            loop {
                line.clear();
                buf_reader.read_line(&mut line).unwrap();
                if line == "\r\n" {
                    break;
                }
                if let Some(v) = line.to_lowercase().strip_prefix("content-length:") {
                    length = v.trim().parse().unwrap();
                }
                if line
                    .to_lowercase()
                    .starts_with("content-type: multipart/form-data;")
                {
                    boundary = line.split("boundary=").nth(1).unwrap().trim().to_string();
                }
            }
            assert!(!boundary.is_empty() && length > sent_bytes.len());
            let mut body = vec![0; length];
            buf_reader.read_exact(&mut body).unwrap();
            let image_head =
                b"name=\"image\"; filename=\"reference.jpg\"\r\nContent-Type: image/jpeg\r\n\r\n";
            let start = body
                .windows(image_head.len())
                .position(|w| w == image_head)
                .unwrap()
                + image_head.len();
            assert_eq!(
                &body[start..start + sent_bytes.len()],
                sent_bytes.as_slice()
            );
            assert!(body[start + sent_bytes.len()..]
                .starts_with(format!("\r\n--{boundary}").as_bytes()));
            let alpha = mask_pixels(mask).unwrap();
            assert!(body.windows(alpha.len()).any(|w| w == alpha.as_slice()));
            assert!(String::from_utf8_lossy(&body).contains("name=\"mask\"; filename=\"mask.png\""));
            for (key, val) in [
                ("model", "gpt-image-test"),
                ("prompt", "Change teal to violet."),
                ("n", "1"),
            ] {
                let value = format!("name=\"{key}\"\r\n\r\n{val}\r\n");
                assert!(body.windows(value.len()).any(|w| w == value.as_bytes()));
            }
            let response =
                serde_json::json!({"data":[{"b64_json":STANDARD.encode(reply)}]}).to_string();
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                response.len(),
                response
            )
            .unwrap();
        });
        let provider = Provider {
            enabled: true,
            model: "gpt-image-test".into(),
            base_url,
            ..Default::default()
        };
        let output = generate_image(
            &reqwest::Client::new(),
            &provider,
            None,
            "Change teal to violet.",
            Some((&confirmed, Some(mask))),
            &AtomicBool::new(false),
            || {},
        )
        .await
        .unwrap();
        server.join().unwrap();
        let op = uuid::Uuid::new_v4();
        let metadata = |request_id| ImageOrigin {
            request_id,
            model: provider.model.clone(),
            mode: "edit".into(),
            reference_document: Some(source.document.id.clone()),
            reference_name: Some("Source".into()),
            reference_hash: Some(checked.hash.clone()),
            parent_request: None,
            task_key: Some("synthetic-job".into()),
            topic_scope: None,
        };
        let saved = save_result(
            dir.path(),
            "inbox",
            "",
            "Variant",
            &output,
            Some(metadata(op)),
        )
        .unwrap();
        assert_ne!(source.document.id, saved.document.id);
        for action in [op, uuid::Uuid::new_v4()] {
            let duplicate = save_result(
                dir.path(),
                "inbox",
                "",
                "Variant",
                &output,
                Some(metadata(action)),
            )
            .unwrap();
            assert!(duplicate.existing);
            assert_eq!(duplicate.document.id, saved.document.id);
        }
        let db = origin_db(dir.path()).unwrap();
        let count: i64 = db
            .query_row(
                "SELECT count(*) FROM image_origins WHERE document=?",
                [&saved.document.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
        assert_eq!(
            task_results(dir.path(), "synthetic-job").unwrap(),
            vec![saved.document.id.clone()]
        );
        let chat = uuid::Uuid::new_v4();
        let mut origin = metadata(uuid::Uuid::new_v4());
        origin.task_key = Some(format!("chat-image:{chat}"));
        save_result(dir.path(), "inbox", "", "Variant", &output, Some(origin)).unwrap();
        assert_eq!(conversation_images(dir.path(), &chat.to_string()).unwrap()[0].id, saved.document.id);
        assert!(conversation_images(dir.path(), &uuid::Uuid::new_v4().to_string()).unwrap().is_empty());
        db.execute(r#"INSERT OR REPLACE INTO preferences (key,value) VALUES('workspace.layout.v1:inbox','{"archived":true}')"#, []).unwrap();
        assert!(conversation_images(dir.path(), &chat.to_string()).unwrap().is_empty());
        let root = library::project_root(dir.path(), "inbox").unwrap();
        for (doc, expected) in [
            (&source.document, original.as_slice()),
            (&saved.document, reply.as_slice()),
        ] {
            let file = media::stored_asset(&root.join(&doc.path), false).unwrap();
            assert_eq!(fs::read(file).unwrap(), expected);
        }
    }

    #[tokio::test]
    async fn preview_from_provider_only_commits_to_catalog_on_save() {
        preview_delayed(0).await;
    }

    #[tokio::test]
    #[ignore = "local 33-second slow-response check"]
    async fn local_generation_accepts_headers_after_thirty_seconds() {
        let began = std::time::Instant::now();
        preview_delayed(33).await;
        assert!(began.elapsed().as_secs() >= 33);
    }

    async fn preview_delayed(header_delay: u64) {
        let dir = tempfile::tempdir().unwrap();
        let png = include_bytes!("../native/fixtures/media-board.png");
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let api = format!("http://{}/v1", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut incoming = Vec::new();
            let mut chunk = [0; 4096];
            let head_end = loop {
                let n = socket.read(&mut chunk).unwrap();
                assert!(n > 0);
                incoming.extend_from_slice(&chunk[..n]);
                if let Some(pos) = incoming.windows(4).position(|it| it == b"\r\n\r\n") {
                    break pos + 4;
                }
            };
            let head = String::from_utf8_lossy(&incoming[..head_end]).to_lowercase();
            assert!(head.starts_with("post /v1/images/generations "));
            assert!(head.contains("authorization: bearer fixture-key"));
            let length: usize = head
                .lines()
                .find_map(|l| l.strip_prefix("content-length: "))
                .unwrap()
                .parse()
                .unwrap();
            while incoming.len() < head_end + length {
                let n = socket.read(&mut chunk).unwrap();
                assert!(n > 0);
                incoming.extend_from_slice(&chunk[..n]);
            }
            let body: serde_json::Value =
                serde_json::from_slice(&incoming[head_end..head_end + length]).unwrap();
            assert_eq!(
                body,
                serde_json::json!({"model":"gpt-image-test","prompt":"A paper lantern","n":1})
            );
            std::thread::sleep(std::time::Duration::from_secs(header_delay));
            let response =
                serde_json::json!({"data":[{"b64_json":STANDARD.encode(png)}]}).to_string();
            write!(
                socket,
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
                response.len(),
                response
            )
            .unwrap();
        });
        let provider = Provider {
            enabled: true,
            base_url: api,
            model: "gpt-image-test".into(),
            ..Provider::default()
        };
        let preview = generate(
            &reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(std::time::Duration::from_secs(15))
                .timeout(std::time::Duration::from_secs(120))
                .build()
                .unwrap(),
            &provider,
            Some("fixture-key"),
            "A paper lantern",
            None,
            &AtomicBool::new(false),
            || {},
        )
        .await
        .unwrap();
        server.join().unwrap();
        // The preview stage does not even need a space or a catalog.
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 0);
        let db = library::conn(dir.path()).unwrap();
        db.execute(
            "INSERT INTO preferences(key,value) VALUES('workspace.layout.v1:inbox',?)",
            [r#"{"folders":["Design"]}"#],
        )
        .unwrap();
        assert!(save_preview(dir.path(), "inbox", "Unknown", "Lantern", &preview).is_err());
        assert!(save_preview(dir.path(), "inbox", "Design", "../escape", &preview).is_err());
        let result = save_preview(dir.path(), "inbox", "Design", "Lantern", &preview).unwrap();
        assert_eq!(
            crate::organization::document_folder(&db, "inbox", &result.document.id).unwrap(),
            "Design"
        );
        let doc = library::project_root(dir.path(), "inbox")
            .unwrap()
            .join(&result.document.path);
        assert_eq!(
            fs::read(media::stored_asset(&doc, false).unwrap()).unwrap(),
            png.as_slice()
        );
        let again = save_preview(dir.path(), "inbox", "Design", "Lantern", &preview).unwrap();
        let copy = save_preview(dir.path(), "inbox", "", "Cover", &preview).unwrap();
        assert!(!copy.existing);
        assert_ne!(copy.document.id, result.document.id);
        assert_eq!(
            crate::organization::document_folder(&db, "inbox", &result.document.id).unwrap(),
            "Design"
        );
        assert_eq!(
            crate::organization::document_folder(&db, "inbox", &copy.document.id).unwrap(),
            ""
        );
        assert!(again.existing);
        assert_eq!(again.document.id, result.document.id);
    }
}

#[cfg(all(test, target_os = "macos"))]
mod live_eval;

//! Connections hold credentials; model references identify one model at one address.
use crate::{
    files,
    models::{Provider, Settings},
    providers, AppState,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::State;

const USES: [&str; 7] = ["chat", "embedding", "rerank", "generation", "edit", "vision", "video"];
const PREFIX: &str = "ink:model:";
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Model {
    pub id: String,
    pub uses: Vec<String>,
    pub reference: String,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Service {
    pub id: String,
    pub name: String,
    pub address: String,
    pub enabled: bool,
    pub models: Vec<Model>,
    // Assigned by the backend. Never accept a credential slot from the UI.
    pub credential_slot: String,
    pub has_key: bool,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Catalog {
    pub revision: u64,
    pub services: Vec<Service>,
    pub defaults: BTreeMap<String, String>,
}

fn reference(id: &str, address: &str, model: &str) -> String {
    format!(
        "{PREFIX}{id}.{}",
        files::hash(format!("{address}\0{model}"))
    )
}
pub(crate) fn valid_reference(value: &str) -> bool {
    let Some((service, digest)) = value.strip_prefix(PREFIX).and_then(|s| s.split_once('.')) else { return false; };
    (uuid::Uuid::parse_str(service).is_ok() || ["legacy-chat", "legacy-embedding", "legacy-rerank", "legacy-generation"].contains(&service))
        && digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit())
}
impl Service {
    pub fn endpoint(&self, usage: &str) -> String {
        if usage == "rerank"
            && self.id != "legacy-rerank"
            && !self.address.trim_end_matches('/').ends_with("/rerank")
        {
            return format!("{}/rerank", self.address.trim_end_matches('/'));
        }
        self.address.clone()
    }
    fn set_refs(&mut self) {
        for m in &mut self.models {
            m.reference = reference(&self.id, &self.address, &m.id);
        }
    }
}
impl Catalog {
    pub fn find(&self, token: &str, usage: &str) -> Option<(&Service, &Model)> {
        self.services.iter().filter(|s| s.enabled).find_map(|s| {
            s.models
                .iter()
                .find(|m| m.reference == token && m.uses.iter().any(|u| u == usage))
                .map(|m| (s, m))
        })
    }
    // Bind the visible provider, endpoint, role and model to a single credential slot.
    // Looking up a bare model ID would silently mix accounts on shared gateways.
    pub fn vision_service(&self, token: &str, address: &str, id: &str) -> Result<&Service, String> {
        self.find(token, "vision")
            .filter(|(s,m)| s.address == address && m.id == id)
            .map(|(s,_)| s)
            .ok_or_else(|| "多模态服务已变化，请重新选择并确认图片".into())
    }
    pub fn selected(&self, usage: &str) -> Option<(&Service, &Model)> {
        self.find(self.defaults.get(usage)?, usage)
    }
    fn legacy_service(
        &mut self,
        role: &str,
        name: &str,
        address: &str,
        model: &str,
        enabled: bool,
        slot: &str,
        uses: &[&str],
    ) {
        if model.trim().is_empty() || address.trim().is_empty() {
            return;
        }
        let mut s = Service {
            id: format!("legacy-{role}"),
            name: name.into(),
            address: address.into(),
            enabled,
            credential_slot: slot.into(),
            models: vec![Model {
                id: model.into(),
                uses: uses.iter().map(|v| v.to_string()).collect(),
                ..Default::default()
            }],
            ..Default::default()
        };
        s.set_refs();
        if enabled {
            for u in uses {
                self.defaults
                    .insert(u.to_string(), s.models[0].reference.clone());
            }
        }
        self.services.push(s);
    }
    pub fn current(data: &Path, config: &Settings) -> Result<Self, String> {
        if let Some(c) = &config.model_catalog {
            return Ok(c.clone());
        }
        let mut c = Self::default();
        c.legacy_service(
            "chat",
            "原问答服务",
            &config.chat.base_url,
            &config.chat.model,
            config.chat.enabled,
            "chat",
            &["chat"],
        );
        c.legacy_service(
            "embedding",
            "原向量服务",
            &config.embedding.base_url,
            &config.embedding.model,
            config.embedding.enabled,
            "embedding",
            &["embedding"],
        );
        c.legacy_service(
            "rerank",
            "原重排服务",
            &config.rerank.endpoint,
            &config.rerank.model,
            config.rerank.enabled,
            "rerank",
            &["rerank"],
        );
        match std::fs::read(data.join("image-generation.json")) {
            Ok(bytes) => {
                let v: serde_json::Value =
                    serde_json::from_slice(&bytes).map_err(|_| "无法读取已有绘图设置")?;
                if let (Some(url), Some(id)) = (v["baseUrl"].as_str(), v["model"].as_str()) {
                    let slot =
                        if v["useChatKey"].as_bool() == Some(true) && url == config.chat.base_url {
                            "chat"
                        } else {
                            "generation"
                        };
                    c.legacy_service(
                        "generation",
                        "原图片服务",
                        url,
                        id,
                        true,
                        slot,
                        &["generation", "edit"],
                    );
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => (),
            Err(_) => return Err("无法读取已有绘图设置".into()),
        }
        Ok(c)
    }
    pub fn view(&self, state: &AppState) -> Result<Self, String> {
        let mut c = self.clone();
        for s in &mut c.services {
            s.has_key = crate::local_key_raw(state, &s.credential_slot, &s.address)
                .ok()
                .flatten()
                .is_some();
            s.credential_slot.clear();
        }
        Ok(c)
    }
}
pub fn configure_chat(
    state: &AppState,
    config: &mut Provider,
    catalog: Option<&Catalog>,
) -> Result<(), String> {
    if config.model.starts_with(PREFIX) {
        let legacy;
        let catalog = if let Some(c) = catalog {
            c
        } else {
            legacy = Catalog::current(&state.data_dir, &crate::settings(state)?)?;
            &legacy
        };
        let (s, m) = catalog
            .find(&config.model, "chat")
            .ok_or("这条会话选用的服务或模型已变化，请重新选择")?;
        config.base_url = s.address.clone();
        config.model = m.id.clone();
        config.key_slot = Some(s.credential_slot.clone());
        config.enabled = true;
    }
    Ok(())
}
pub fn hydrate(settings: &mut Settings) {
    if let Some(c) = &settings.model_catalog {
        if let Some((s, _)) = c.selected("chat") {
            settings.chat.key_slot = Some(s.credential_slot.clone())
        }
        if let Some((s, _)) = c.selected("embedding") {
            settings.embedding.key_slot = Some(s.credential_slot.clone())
        }
    }
}
pub async fn chat_key(
    state: &AppState,
    config: &Provider,
    cancel: &AtomicBool,
) -> Result<Option<String>, String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("操作已取消".into());
    }
    crate::local_key_raw(
        state,
        config.key_slot.as_deref().unwrap_or("chat"),
        &config.base_url,
    )
}
const MODEL_ID_BYTES: usize = 256;
const MODELS_PER_SERVICE: usize = 512;

fn valid_model_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= MODEL_ID_BYTES && id.trim() == id && !id.chars().any(char::is_control)
}
fn check_service(s: &Service) -> Result<(), String> {
    if s.name.trim().is_empty()
        || s.name.len() > 192
        || s.address.len() > 2048
        || s.models.len() > MODELS_PER_SERVICE
    {
        return Err("检查服务名称、地址与模型数量".into());
    }
    providers::same_service_origin(&s.address, &s.address)?;
    let mut seen = BTreeSet::new();
    for m in &s.models {
        if !valid_model_id(&m.id)
            || !seen.insert(&m.id)
            || m.uses.is_empty()
            || m.uses.iter().any(|u| !USES.contains(&u.as_str()))
        {
            return Err("检查模型 ID、重复项和模型用途".into());
        }
    }
    Ok(())
}
fn project_defaults(c: &Catalog, next: &mut Settings) {
    for u in ["chat", "embedding"] {
        let p = if u == "chat" {
            &mut next.chat
        } else {
            &mut next.embedding
        };
        if let Some((s, m)) = c.selected(u) {
            if u == "embedding" && (p.model != m.id || p.base_url != s.address) {
                p.dimensions = None;
            }
            p.base_url = s.address.clone();
            p.model = m.id.clone();
            p.enabled = true;
        } else {
            p.enabled = false;
        }
    }
    if let Some((s, m)) = c.selected("rerank") {
        next.rerank.endpoint = s.endpoint("rerank");
        next.rerank.model = m.id.clone();
        next.rerank.enabled = true;
    } else {
        next.rerank.enabled = false;
    }
}
const STALE_CATALOG: &str = "设置已由其他窗口更新，请重新打开";

#[derive(Serialize)]
#[serde(untagged)]
pub enum CatalogSave {
    Saved(crate::models::SettingsView),
    Conflict { latest: crate::models::SettingsView },
}

#[tauri::command]
pub async fn model_catalog_save(
    state: State<'_, AppState>,
    catalog: Catalog,
    keys: BTreeMap<String, String>,
) -> Result<CatalogSave, String> {
    match save_catalog(&state, catalog, keys) {
        Ok(()) => Ok(CatalogSave::Saved(crate::get_settings(state).await?)),
        Err(error) if error == STALE_CATALOG => Ok(CatalogSave::Conflict {
            latest: crate::get_settings(state).await?,
        }),
        Err(error) => Err(error),
    }
}
pub(crate) fn save_catalog(
    state: &AppState,
    mut catalog: Catalog,
    keys: BTreeMap<String, String>,
) -> Result<(), String> {
    {
        let _guard = state.settings_write.lock().map_err(|_| "设置正忙")?;
        let old = crate::settings(&state)?;
        let before = Catalog::current(&state.data_dir, &old)?;
        if before.revision != catalog.revision {
            return Err(STALE_CATALOG.into());
        }
        if catalog.services.len() > 64 || keys.values().any(|k| k.len() > 8192) {
            return Err("模型服务设置过长".into());
        }
        let mut seen = BTreeSet::new();
        let mut staged = Vec::new();
        for s in &mut catalog.services {
            check_service(s)?;
            let prior = before.services.iter().find(|p| p.id == s.id);
            if !seen.insert(s.id.clone())
                || (prior.is_none() && uuid::Uuid::parse_str(&s.id).is_err())
            {
                return Err("服务标识无效或重复".into());
            }
            s.credential_slot = prior
                .filter(|p| p.address == s.address)
                .map(|p| p.credential_slot.clone())
                .unwrap_or_else(|| format!("service-{}", uuid::Uuid::new_v4()));
            if let Some(key) = keys.get(&s.id) {
                s.credential_slot = format!("service-{}", uuid::Uuid::new_v4());
                if !key.trim().is_empty() {
                    staged.push((
                        s.credential_slot.clone(),
                        s.address.clone(),
                        key.trim().to_string(),
                    ));
                }
            }
            s.has_key = false;
            s.set_refs();
        }
        if catalog
            .defaults
            .iter()
            .any(|(k, v)| !USES.contains(&k.as_str()) || catalog.find(v, k).is_none())
        {
            return Err("默认模型已停用或不支持对应用途，请重新选择".into());
        }
        let mut next = old.clone();
        project_defaults(&catalog, &mut next);
        if providers::fingerprint(&next.embedding) != providers::fingerprint(&old.embedding)
            && state.job.lock().map_err(|_| "索引正忙")?.is_some()
        {
            return Err("请先完成当前建库，再更换向量模型".into());
        }
        if next.chat.base_url != old.chat.base_url {
            next.candidate_reading = false;
        }
        catalog.revision += 1;
        let retired: Vec<_> = before
            .services
            .iter()
            .filter(|p| {
                !catalog
                    .services
                    .iter()
                    .any(|s| s.address == p.address && s.credential_slot == p.credential_slot)
            })
            .map(|s| (s.credential_slot.clone(), s.address.clone()))
            .collect();
        next.model_catalog = Some(catalog);
        let scrub = |slot: &str, url: &str| {
            crate::local_credentials::save(&state.data_dir, slot, url, None, true)
        };
        for (i, (slot, url, key)) in staged.iter().enumerate() {
            if let Err(e) =
                crate::local_credentials::save(&state.data_dir, slot, url, Some(key), false)
            {
                for (slot, url, _) in &staged[..i] {
                    let _ = scrub(slot, url);
                }
                return Err(e);
            }
        }
        *state.settings.lock().map_err(|_| "设置不可用")? = next;
        if let Err(e) = crate::persist(&state) {
            *state.settings.lock().map_err(|_| "设置不可用")? = old;
            for (slot, url, _) in &staged {
                let _ = scrub(slot, url);
            }
            return Err(e);
        }
        for (slot, url) in &retired {
            scrub(slot, url)
                .map_err(|_| "连接已经更新，但清除旧凭据未完成，请检查本机凭据文件权限")?;
        }
    }
    Ok(())
}
/// Discovery is capped before deduplication. Never follow a provider-supplied
/// pagination URL with the user's credentials.
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbeReceipt {
    ids: Vec<String>,
    partial: bool,
    duplicates: usize,
    declared: BTreeMap<String, Vec<String>>,
    denied: BTreeMap<String, Vec<String>>,
    invalid_ids: usize,
}

fn directory_receipt(value: &serde_json::Value) -> Result<ProbeReceipt, String> {
    let items = value["data"]
        .as_array()
        .ok_or("服务没有返回模型列表，请手动填写模型 ID")?;
    let mut result = ProbeReceipt {
        partial: value["has_more"].as_bool() == Some(true)
            || value["hasMore"].as_bool() == Some(true)
            || value["total"].as_u64().is_some_and(|n| n > items.len() as u64)
            || ["next", "next_page", "next_cursor", "nextPageToken"]
                .iter()
                .any(|&key| value[key].as_str().is_some_and(|v| !v.trim().is_empty())),
        ..Default::default()
    };
    let mut ids = BTreeSet::new();
    let mut valid_count = 0;
    for item in items {
        let Some(id) = item["id"].as_str().filter(|id| valid_model_id(id)) else {
            result.invalid_ids += 1;
            continue;
        };
        if valid_count == 2000 {
            result.partial = true;
            break;
        }
        valid_count += 1;
        if !ids.insert(id.to_owned()) {
            result.duplicates += 1;
        }
        // Absence means unknown, never denied. Explicit false prevails even
        // when a provider sends contradictory duplicate rows for the same ID.
        let caps = &item["capabilities"];
        for usage in USES {
            let flag = caps[usage].as_bool().or_else(|| {
                caps.as_array().filter(|a| a.iter().any(|v| v.as_str() == Some(usage))).map(|_| true)
            });
            let Some(flag) = flag else { continue; };
            if flag && result.denied.get(id).is_some_and(|v| v.iter().any(|u| u == usage)) {
                continue;
            }
            let fields = if flag {
                &mut result.declared
            } else {
                if let Some(roles) = result.declared.get_mut(id) {
                    roles.retain(|u| u != usage);
                }
                &mut result.denied
            };
            let roles = fields.entry(id.to_owned()).or_default();
            if !roles.iter().any(|u| u == usage) {
                roles.push(usage.to_owned());
            }
        }
    }
    result.ids = ids.into_iter().collect();
    Ok(result)
}

#[tauri::command]
pub async fn model_catalog_probe(
    state: State<'_, AppState>,
    service: Service,
    model: String,
    usage: String,
    key: Option<String>,
) -> Result<ProbeReceipt, String> {
    let cancel = std::sync::Arc::new(AtomicBool::new(false));
    if let Some(prior) = state
        .provider_test
        .lock()
        .map_err(|_| "模型测试状态不可用")?
        .replace(cancel.clone())
    {
        prior.store(true, Ordering::SeqCst);
    }
    tokio::select! {
        result=probe_with_receipt(&state,service,model,usage,key)=>result,
        _=providers::wait_cancel(&cancel)=>Err("模型测试已停止".into()),
        _=tokio::time::sleep(std::time::Duration::from_secs(120))=>Err("模型测试超时，请核对服务地址或稍后重试".into())
    }
}
async fn probe_with_receipt(
    state: &AppState,
    service: Service,
    model: String,
    usage: String,
    key: Option<String>,
) -> Result<ProbeReceipt, String> {
    check_service(&service)?;
    let stored = Catalog::current(&state.data_dir, &crate::settings(&state)?)?;
    let prior = stored
        .services
        .iter()
        .find(|p| p.id == service.id && p.address == service.address);
    let key = match key {
        Some(k) if k.len() > 8192 => return Err("密钥过长".into()),
        Some(k) => Some(k),
        None => prior
            .map(|p| crate::local_key_raw(&state, &p.credential_slot, &p.address))
            .transpose()?
            .flatten(),
    };
    let cancel = AtomicBool::new(false);
    let p = Provider {
        enabled: true,
        base_url: service.address.clone(),
        model: model.clone(),
        ..Default::default()
    };
    #[cfg(feature = "desktop-e2e")]
    crate::desktop_test::endpoint(&service.address)?;
    let key = key.as_deref().filter(|k| !k.trim().is_empty());
    if usage == "discover" {
        let mut req = state
            .client
            .get(format!("{}/models", service.address.trim_end_matches('/')))
            .timeout(std::time::Duration::from_secs(20));
        if let Some(k) = key {
            req = req.bearer_auth(k);
        }
        let r = req
            .send()
            .await
            .map_err(|_| "未能连接模型列表接口，可手动添加模型")?;
        if !r.status().is_success() {
            return Err(providers::status_message(r.status()));
        }
        let v = providers::bounded_json(r, 2 * 1024 * 1024, &cancel).await?;
        return directory_receipt(&v);
    }
    providers::validate(&p)?;
    match usage.as_str() {
        "chat" | "vision" => {
            use base64::Engine;
            // Exercise the same request path, including streamed response parsing,
            // as a real turn. Never use a personal attachment for a capability check.
            let picture = (usage == "vision").then(|| {
                let png = include_bytes!("../native/fixtures/media-board.png");
                format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(png))
            });
            let answer = providers::stream_conversation(
                &state.client, &p, key, "Follow the user's short instruction.", &[],
                if picture.is_some() { "Transcribe the complete line in this image, including its year." }
                else { "连接测试。请只回复 OK。" },
                picture.as_deref(), providers::ReplyKind::General, &cancel, None, "model-test",
            ).await?;
            if !matches!(answer.finish_reason.as_str(), "stop" | "unknown") {
                return Err("模型未返回完整测试结果，请检查模型能力或稍后重试".into());
            }
            if picture.is_some() {
                let text = answer.text.to_ascii_uppercase();
                if !["INKSTONE", "RESEARCH", "2026"].iter().all(|part| text.contains(*part)) {
                    return Err("模型未读出测试图中的文字，请核对读图能力".into());
                }
            }
        }
        "embedding" => {
            providers::embed(&state.client, &p, key, &["连接测试".into()], &cancel).await?;
        }
        "rerank" => {
            providers::rerank(
                &state.client,
                &crate::models::RerankProvider {
                    enabled: true,
                    endpoint: service.endpoint("rerank"),
                    model,
                    ..Default::default()
                },
                key,
                "苹果",
                &["苹果是水果".into()],
                &cancel,
            )
            .await?;
        }
        "generation" | "edit" => {
            crate::image_generation::test_connection(
                &state.client,
                &p,
                key,
                usage == "edit",
                &cancel,
            )
            .await?
        }
        _ => return Err("未知模型用途".into()),
    }
    Ok(ProbeReceipt::default())
}

#[cfg(test)]
mod tests {
    async fn probe(
        state: &AppState,
        service: Service,
        model: String,
        usage: String,
        key: Option<String>,
    ) -> Result<Vec<String>, String> {
        Ok(probe_with_receipt(state, service, model, usage, key).await?.ids)
    }

    #[test]
    fn discovery_distinguishes_false_and_unknown_and_counts_bytes() {
        let limit = format!("{}a", "模".repeat(85));
        assert!(valid_model_id(&limit));
        let long = format!("{limit}a");
        assert!(!valid_model_id(&long));
        let page = serde_json::json!({"data":[
            {"id":"gpt-5-textonly","capabilities":{"chat":true,"vision":false}},
            {"id":"gpt-5-textonly","capabilities":{"vision":true}},
            {"id":"acme-vl","capabilities":{"vision":true}},
            {"id":"acme-vl","capabilities":{"vision":false}},
            {"id":"acme-new-visionless","capabilities":{"vision":false}},
            {"id":"unknown"}, {"id":limit}, {"id":long}
        ]});
        let result = directory_receipt(&page).unwrap();
        assert_eq!(result.invalid_ids, 1);
        assert!(result.ids.contains(&limit));
        assert!(!result.ids.contains(&long));
        assert!(!result.denied.contains_key("unknown"));
        for id in ["gpt-5-textonly","acme-vl","acme-new-visionless"] {
            assert_eq!(result.denied[id], ["vision"]);
            assert!(!result.declared.get(id).is_some_and(|v| v.iter().any(|u| u == "vision")));
        }
    }

    #[test]
    fn discovery_reports_partial_pages_duplicates_and_only_explicit_uses() {
        let page = serde_json::json!({
            "data": [
                {"id":"chat-a","capabilities":["chat", "unknown"]},
                {"id":"chat-a"},
                {"id":"chat-b","capabilities":{"vision":true,"chat":false}},
                {"id":" bad "},
                {"id":"qwen-chat"}
            ],
            "next_cursor":"opaque"
        });
        let result = directory_receipt(&page).unwrap();
        assert!(result.partial);
        assert_eq!(result.ids, ["chat-a", "chat-b", "qwen-chat"]);
        assert_eq!(result.duplicates, 1);
        assert_eq!(result.declared["chat-a"], ["chat"]);
        assert_eq!(result.declared["chat-b"], ["vision"]);
        assert!(!result.declared.contains_key("qwen-chat"));
        let mut data = vec![serde_json::json!({"id":"a"}); 2000];
        let result = directory_receipt(&serde_json::json!({"data":data})).unwrap();
        assert!(!result.partial);
        data.push(serde_json::json!({"id":"b"}));
        let result = directory_receipt(&serde_json::json!({"data":data})).unwrap();
        assert!(result.partial);
        assert_eq!(result.ids, ["a"]);
        assert_eq!(result.duplicates, 1999);
    }

    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn state(path: &Path, settings: Settings) -> AppState {
        crate::evaluation_v086::isolated_state(path, settings, Default::default()).unwrap()
    }
    fn chat_service(name: &str, url: &str) -> Service {
        let mut s = Service {
            id: uuid::Uuid::new_v4().to_string(),
            name: name.into(),
            address: url.into(),
            enabled: true,
            models: vec![Model {
                id: "same-model".into(),
                uses: vec![
                    "chat".into(),
                    "embedding".into(),
                    "generation".into(),
                    "edit".into(),
                ],
                ..Default::default()
            }],
            ..Default::default()
        };
        s.set_refs();
        s
    }
    #[test]
    fn migration_preserves_distinct_legacy_roles_and_image_reuse_at_identical_addresses() {
        let dir = tempfile::tempdir().unwrap();
        let url = "https://synthetic.test/v1";
        let mut s = Settings::default();
        s.embedding.base_url = url.into();
        s.embedding.enabled = true;
        s.embedding.model = "embed".into();
        s.chat.base_url = url.into();
        s.chat.enabled = true;
        s.chat.model = "chat".into();
        std::fs::write(
            dir.path().join("image-generation.json"),
            serde_json::json!({"useChatKey":true,"baseUrl":url,"model":"art"}).to_string(),
        )
        .unwrap();
        let c = Catalog::current(dir.path(), &s).unwrap();
        for (role, slot) in [
            ("chat", "chat"),
            ("embedding", "embedding"),
            ("generation", "chat"),
            ("edit", "chat"),
        ] {
            assert_eq!(c.selected(role).unwrap().0.credential_slot, slot);
        }
        assert!(c.defaults["chat"] != c.defaults["generation"]);
        let st = state(dir.path(), s.clone());
        crate::local_credentials::save(dir.path(), "chat", url, Some("role-a"), false).unwrap();
        crate::local_credentials::save(dir.path(), "embedding", url, Some("role-b"), false)
            .unwrap();
        save_catalog(&st, c.view(&st).unwrap(), BTreeMap::new()).unwrap();
        assert_eq!(
            crate::local_key(&st, "chat", url).unwrap().as_deref(),
            Some("role-a")
        );
        assert_eq!(
            crate::local_key(&st, "embedding", url).unwrap().as_deref(),
            Some("role-b")
        );
        assert_eq!(
            providers::fingerprint(&s.embedding),
            providers::fingerprint(&crate::settings(&st).unwrap().embedding)
        );
    }

    #[tokio::test]
    #[ignore = "Explicit live check with a built-in image and a synthetic Chinese writing prompt"]
    async fn installed_provider_stream_and_vision() -> Result<(), String> {
        let data = crate::evaluation_v086::saved_credential_directory()?;
        let raw = crate::evaluation_v086::saved_settings()?;
        let catalog = Catalog::current(&data, &raw)?;
        let (s, m) = catalog.selected("chat").ok_or("请先配置问答模型")?;
        let temp = tempfile::tempdir().map_err(|_| "无法创建验收目录")?;
        let st = state(temp.path(), raw);
        crate::evaluation_v086::CREDENTIAL_DIRECTORY.scope(data, async {
            let key = crate::local_key_raw(&st, &s.credential_slot, &s.address)?;
            let p = Provider {
                enabled: true, base_url: s.address.clone(), model: m.id.clone(), ..Default::default()
            };
            let output = providers::stream_conversation(
                &st.client, &p, key.as_deref(), "使用简体中文。", &[],
                "请为一场虚构的海滨小城读书会写五段活动介绍，每段约一百字。", None,
                providers::ReplyKind::General, &AtomicBool::new(false), None, "model-live",
            ).await?;
            let count = output.text.chars().filter(|c| ('一'..='鿿').contains(c)).count();
            println!("Chinese characters: {count}, completion: {}", output.finish_reason);
            assert!(count >= 200 && output.finish_reason == "stop");
            let (service, model) = catalog.selected("vision").unwrap_or((s, m));
            probe(&st, service.clone(), model.id.clone(), "vision".into(), None).await?;
            println!("Synthetic image: verified title and year");
            Ok(())
        }).await
    }
    #[tokio::test]
    #[ignore = "Explicit live check using the saved provider and a synthetic greeting"]
    async fn installed_provider_discovery_and_text() -> Result<(), String> {
        let data = crate::evaluation_v086::saved_credential_directory()?;
        let raw = crate::evaluation_v086::saved_settings()?;
        let catalog = Catalog::current(&data, &raw)?;
        let (s, m) = catalog.selected("chat").ok_or("请先配置问答模型")?;
        let temp = tempfile::tempdir().map_err(|_| "无法创建验收目录")?;
        let st = state(temp.path(), raw);
        crate::evaluation_v086::CREDENTIAL_DIRECTORY
            .scope(data, async {
                let list = probe(&st, s.clone(), String::new(), "discover".into(), None).await;
                match list {
                    Ok(ids) => println!(
                        "discovered models: {}; current ID listed: {}",
                        ids.len(),
                        ids.contains(&m.id)
                    ),
                    Err(ref e) => println!("discovery unavailable: {e}"),
                }
                probe(&st, s.clone(), m.id.clone(), "chat".into(), None).await?;
                println!("chat check: received a nonempty response");
                Ok(())
            })
            .await
    }
    #[tokio::test]
    async fn comparison_uses_confirmed_service_and_omits_context() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let dir = tempfile::tempdir().unwrap();
        let st = state(dir.path(), Settings::default());
        let a = chat_service("A", &url);
        let b = chat_service("B", &url);
        let catalog = Catalog {
            services: vec![a.clone(), b.clone()],
            defaults: BTreeMap::from([("chat".into(), a.models[0].reference.clone())]),
            ..Default::default()
        };
        save_catalog(
            &st,
            catalog,
            BTreeMap::from([
                (a.id.clone(), "fake-first".into()),
                (b.id.clone(), "fake-second".into()),
            ]),
        )
        .unwrap();
        let ask = |id: &str, reference: String, address: String| {
            crate::assistant_commands::standalone(
                &st,
                format!("temp-compare-{id}"),
                "two plus two".into(),
                vec![],
                "same-model".into(),
                address,
                Some(reference),
            )
        };
        assert!(ask(
            "changed",
            a.models[0].reference.clone(),
            "http://invalid.test".into()
        )
        .await
        .is_err());
        let capture = std::thread::spawn(move || {
            let mut keys = vec![];
            for _ in 0..2 {
                let (mut conn, _) = listener.accept().unwrap();
                conn.set_read_timeout(Some(std::time::Duration::from_secs(5)))
                    .unwrap();
                let mut bytes = Vec::new();
                let request = loop {
                    let mut part = [0; 8192];
                    let count = conn.read(&mut part).unwrap();
                    assert!(count > 0 && bytes.len() < 65536);
                    bytes.extend_from_slice(&part[..count]);
                    if let Some((headers, body)) =
                        String::from_utf8_lossy(&bytes).split_once("\r\n\r\n")
                    {
                        if let Ok(request) = serde_json::from_str::<serde_json::Value>(body) {
                            let headers = headers.to_lowercase();
                            keys.push(
                                headers
                                    .lines()
                                    .find(|s| s.starts_with("authorization:"))
                                    .unwrap()
                                    .to_string(),
                            );
                            break request;
                        }
                    }
                };
                let response="data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":\"4\"},\"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n";
                write!(conn,"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",response.len(),response).unwrap();
                let messages = request["messages"].as_array().unwrap();
                assert_eq!(messages.len(), 2);
                assert_eq!(messages[1]["content"], "two plus two");
            }
            keys.sort();
            assert_eq!(
                keys,
                [
                    "authorization: bearer fake-first",
                    "authorization: bearer fake-second"
                ]
            );
        });
        let (first, second) = tokio::join!(
            ask("a", a.models[0].reference.clone(), url.clone()),
            ask("b", b.models[0].reference.clone(), url)
        );
        for result in [first, second] {
            assert_eq!(serde_json::to_value(result.unwrap()).unwrap()["text"], "4");
        }
        capture.join().unwrap();
    }
    #[tokio::test]
    #[ignore = "Uses the installed chat catalog for two synthetic, question-only requests"]
    async fn installed_comparison() -> Result<(), String> {
        let data = crate::evaluation_v086::saved_credential_directory()?;
        let raw = crate::evaluation_v086::saved_settings()?;
        let catalog = Catalog::current(&data, &raw)?;
        let temp = tempfile::tempdir().map_err(|_| "temp")?;
        let mut checked = 0;
        crate::evaluation_v086::CREDENTIAL_DIRECTORY
            .scope(data, async {
                let mut catalog = catalog;
                // Discovery is opt-in, limited to the current chat service, and never saved.
                let (primary, _) = catalog.selected("chat").ok_or("No configured chat model")?;
                let base = state(temp.path(), raw.clone());
                let primary = primary.clone();
                if let Ok(mut available) = probe(
                    &base,
                    primary.clone(),
                    String::new(),
                    "discover".into(),
                    None,
                )
                .await
                {
                    let dest = catalog
                        .services
                        .iter_mut()
                        .find(|s| s.id == primary.id)
                        .unwrap();
                    let preferred = [
                        "gpt-4o-mini",
                        "qwen-plus",
                        "deepseek-chat",
                        "gemini-2.5-flash",
                        "qwen-turbo",
                        "gpt-4.1-mini",
                    ];
                    available.sort_by_key(|id| {
                        preferred
                            .iter()
                            .position(|p| p == id)
                            .unwrap_or(preferred.len())
                    });
                    for id in available {
                        let name = id.to_lowercase();
                        if !dest.models.iter().any(|m| m.id == id)
                            && preferred.contains(&name.as_str())
                            && ![
                                "audio", "vision", "image", "embed", "rerank", "video", "tts",
                                "asr",
                            ]
                            .iter()
                            .any(|s| name.contains(s))
                        {
                            dest.models.push(Model {
                                id,
                                uses: vec!["chat".into()],
                                ..Default::default()
                            });
                        }
                    }
                    dest.set_refs();
                }
                let mut raw = raw;
                raw.model_catalog = Some(catalog.clone());
                let st = state(temp.path(), raw);
                for service in catalog
                    .services
                    .iter()
                    .filter(|s| s.enabled && s.id == primary.id)
                {
                    for model in service
                        .models
                        .iter()
                        .filter(|m| m.uses.iter().any(|u| u == "chat"))
                        .take(6)
                    {
                        let result = crate::assistant_commands::standalone(
                            &st,
                            format!("temp-compare-{checked}"),
                            "Answer only with the capital of France in English.".into(),
                            vec![],
                            model.id.clone(),
                            service.address.clone(),
                            Some(model.reference.clone()),
                        )
                        .await;
                        if result.ok().is_some_and(|r| {
                            serde_json::to_value(r).unwrap()["text"]
                                .as_str()
                                .is_some_and(|t| t.to_lowercase().contains("paris"))
                        }) {
                            checked += 1;
                            if checked == 2 {
                                return Ok(());
                            }
                        }
                    }
                }
                Err(format!("Verified {checked} distinct models"))
            })
            .await
    }
    #[tokio::test]
    async fn two_services_on_one_url_route_same_model_to_different_credentials_and_restart() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        let dir = tempfile::tempdir().unwrap();
        let st = state(dir.path(), Settings::default());
        let a = chat_service("A", &url);
        let b = chat_service("B", &url);
        let c = Catalog {
            services: vec![a.clone(), b.clone()],
            defaults: BTreeMap::from([("chat".into(), a.models[0].reference.clone())]),
            ..Default::default()
        };
        save_catalog(
            &st,
            c,
            BTreeMap::from([
                (a.id.clone(), "fake-first".into()),
                (b.id.clone(), "fake-second".into()),
            ]),
        )
        .unwrap();
        let bytes = std::fs::read(&st.config_file).unwrap();
        assert!(!String::from_utf8_lossy(&bytes).contains("fake-"));
        let (raw, _) = crate::decode_saved_config(&bytes).unwrap();
        let mut st = state(dir.path(), raw.settings);
        // Keep synthetic credentials and the protocol fixture on loopback even
        // on machines whose proxy configuration includes localhost.
        st.client = reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .unwrap();
        let capture = std::thread::spawn(move || {
            for (route, key, body) in [
                (
                    "GET /v1/models",
                    "fake-first",
                    r#"{"data":[{"id":"same-model"}]}"#,
                ),
                (
                    "POST /v1/chat/completions",
                    "fake-second",
                    r#"{"choices":[{"message":{"content":"OK"}}]}"#,
                ),
            ] {
                let (mut conn, _) = listener.accept().unwrap();
                let mut incoming = [0u8; 8192];
                let size = conn.read(&mut incoming).unwrap();
                let head = String::from_utf8_lossy(&incoming[..size]).to_lowercase();
                assert!(head.starts_with(&route.to_lowercase()));
                assert!(head.contains(&format!("authorization: bearer {key}")));
                write!(
                    conn,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                )
                .unwrap();
            }
        });
        assert_eq!(
            probe(&st, a.clone(), String::new(), "discover".into(), None)
                .await
                .unwrap(),
            vec!["same-model"]
        );
        probe(&st, b.clone(), "same-model".into(), "chat".into(), None)
            .await
            .unwrap();
        capture.join().unwrap();
        let cfg = crate::settings(&st).unwrap();
        let mut turn = cfg.chat;
        turn.model = b.models[0].reference.clone();
        configure_chat(&st, &mut turn, cfg.model_catalog.as_ref()).unwrap();
        assert_eq!(turn.model, "same-model");
        assert_eq!(
            chat_key(&st, &turn, &AtomicBool::new(false))
                .await
                .unwrap()
                .as_deref(),
            Some("fake-second")
        );
        let mut c = cfg.model_catalog.unwrap();
        c.services[1].address = "https://other.test/v1".into();
        save_catalog(&st, c, BTreeMap::new()).unwrap();
        let updated = crate::settings(&st).unwrap();
        turn.model = b.models[0].reference.clone();
        assert!(configure_chat(&st, &mut turn, updated.model_catalog.as_ref()).is_err());
        assert!(!updated.model_catalog.unwrap().view(&st).unwrap().services[1].has_key);
    }
}

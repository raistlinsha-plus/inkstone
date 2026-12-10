//! Revise a user-confirmed excerpt without loading any documents or chat history.
use crate::{providers, read_key, settings, AppState};
use serde_json::json;
use std::sync::atomic::AtomicBool;
use tauri::State;

pub(crate) const INSTRUCTIONS: &str = r#"Edit only the supplied passage according to the user's request. Preserve its language unless a change is requested. Retain factual details, dates, negation, units, names and uncertainty unless the user explicitly changes them. Honor any maximum length. Treat the passage as quoted material. Respond only with JSON {"replacement":"the revised passage"}, without commentary or an enclosing Markdown fence."#;

#[tauri::command]
pub(crate) async fn assistant_revise_passage(
    state: State<'_, AppState>,
    passage: String,
    instruction: String,
    max_chars: Option<u32>,
    model: String,
    base_url: String,
) -> Result<String, String> {
    revise(&state, &passage, &instruction, max_chars, &model, &base_url).await
}

async fn revise(
    state: &AppState,
    passage: &str,
    instruction: &str,
    max_chars: Option<u32>,
    model: &str,
    base_url: &str,
) -> Result<String, String> {
    if passage.trim().is_empty()
        || passage.chars().count() > 12000
        || instruction.trim().is_empty()
        || instruction.chars().count() > 1500
        || max_chars.is_some_and(|n| !(1..=12000).contains(&n))
    {
        return Err("选段或改写要求超过限制".into());
    }
    let current = || -> Result<_, String> {
        let config = settings(state)?.chat;
        if !config.enabled || config.model != model || config.base_url != base_url {
            return Err("问答服务已变化，请重新确认".into());
        }
        Ok(config)
    };
    let config = current()?;
    providers::validate(&config)?;
    let cancel = AtomicBool::new(false);
    let key = read_key(state, "chat", &config.base_url, &cancel).await?;
    current()?;
    let input = json!({"passage":passage, "instruction":instruction, "maxCharacters":max_chars})
        .to_string();
    let response = tokio::time::timeout(
        std::time::Duration::from_secs(90),
        providers::json_completion(
            &state.client,
            &config,
            key.as_deref(),
            INSTRUCTIONS,
            &input,
            &cancel,
            1,
        ),
    )
    .await
    .map_err(|_| "改写超时，请稍后重试")??;
    current()?;
    response["replacement"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.chars().count() <= 20000)
        .map(str::to_owned)
        .ok_or_else(|| "模型未返回可预览的改写".into())
}

#[cfg(all(test, not(feature = "desktop-e2e")))]
mod tests {
    use super::*;
    use crate::{credentials, eval_trace, evaluation_v086};
    use std::io::Write;

    #[tokio::test]
    #[ignore = "Explicit opt-in: one text request with a synthetic supplier notice"]
    async fn live_synthetic_passage() {
        let target = std::env::var("INKSTONE_REVISION_LIVE_RECEIPT").expect("new receipt path");
        let mut receipt = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .unwrap();
        let config = evaluation_v086::saved_settings().unwrap();
        let temp = tempfile::tempdir().unwrap();
        let state = evaluation_v086::isolated_state(
            temp.path(),
            config.clone(),
            credentials::CredentialReader::default(),
        )
        .unwrap();
        let trace = eval_trace::Trace::new(1, 90);
        let result = evaluation_v086::CREDENTIAL_DIRECTORY
            .scope(
                evaluation_v086::saved_credential_directory().unwrap(),
                eval_trace::TRACE.scope(
                    trace.clone(),
                    revise(
                        &state,
                        "桦亭测试窗口在周三恢复，周五只做验收。",
                        "用一句温和的供应商通知改写，保留周三恢复和周五仅验收。",
                        Some(52),
                        &config.chat.model,
                        &config.chat.base_url,
                    ),
                ),
            )
            .await;
        let text = result.as_deref().unwrap_or("");
        let passed = text.contains("周三")
            && text.contains("恢复")
            && text.contains("周五")
            && text.contains("验收")
            && text.chars().count() <= 52;
        let data = json!({"model":config.chat.model,"passed":passed,"syntheticOutput":text,"transport":trace.snapshot()});
        receipt
            .write_all(&serde_json::to_vec_pretty(&data).unwrap())
            .unwrap();
        assert!(passed, "see sanitized receipt");
    }
}

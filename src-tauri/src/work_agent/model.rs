//! Only the currently selected, origin-bound chat service may receive a turn.
use super::{active, selected};
use crate::{model_catalog, models::Provider, providers, AppState};
use serde_json::{json, Value};
use std::sync::atomic::AtomicBool;

pub(super) struct Model<'a> {
    pub host: Option<&'a crate::work::host::Host>,
    pub state: &'a AppState,
    pub cfg: Provider,
    pub cancel: &'a AtomicBool,
    pub external: Option<&'a crate::work::ExternalRun<'a>>,
    generation: u64,
    pub research: Option<&'a super::Research>,
    pub hits: std::sync::Mutex<Vec<crate::models::SearchResult>>,
    pub knowledge: std::sync::Mutex<Vec<crate::retrieval::sag2::Knowledge>>,
}

impl<'a> Model<'a> {
    pub fn new(state: &'a AppState, cancel: &'a AtomicBool) -> Result<Self, String> {
        active(cancel)?;
        Ok(Self {
            state,
            host: None,
            cfg: selected(state)?,
            cancel,
            external: None,
            generation: crate::chat_runs::generation(state),
            research: None,
            hits: Default::default(),
            knowledge: Default::default(),
        })
    }

    pub fn check(&self) -> Result<(), String> {
        active(self.cancel)?;
        if let Some(run) = self.external {
            run.check()?;
        }
        if let Some(r) = self.research {
            if self.generation != crate::chat_runs::generation(self.state) {
                return Err("空间已切换，请重新核对工作范围。".into());
            }
            r.scope(self.state)?;
            r.verify(&self.state.data_dir, &[])?;
            for stamp in self.knowledge.lock().map_err(|_| "资料暂不可用。")?.iter() {
                stamp.verify(&self.state.data_dir, &crate::workspace(self.state)?)?;
            }
            super::research::check_hits(
                self.state,
                &self.hits.lock().map_err(|_| "资料暂不可用。")?,
            )?;
        }
        let cfg = selected(self.state)?;
        if cfg.model != self.cfg.model
            || cfg.base_url != self.cfg.base_url
            || cfg.key_slot != self.cfg.key_slot
            || cfg.context_chars != self.cfg.context_chars
        {
            return Err("默认问答服务已变化，请核对后重新开始。".into());
        }
        Ok(())
    }

    pub async fn request(
        &self,
        messages: &[Value],
        tools: Option<&Value>,
        max_tokens: u32,
        progress: &impl Fn(String),
    ) -> Result<Value, String> {
        // A slot covers one network round trip, never local research or review.
        let id = uuid::Uuid::new_v4().to_string();
        let lease = self.state.chat_runs.register(&id, &id)?;
        tokio::select! {
            _ = providers::wait_cancel(self.cancel) => return Err(super::CANCELLED.into()),
            ready = lease.ready(|_| progress("正在等候模型".into())) => ready?,
        }
        self.check()?;
        let mut body = json!({"model":self.cfg.model, "messages":messages,
            "stream":false, "max_tokens":max_tokens});
        if let Some(tools) = tools {
            body["tools"] = tools.clone();
        }
        let key = model_catalog::chat_key(self.state, &self.cfg, self.cancel).await?;
        self.check()?;
        let response = providers::request(
            &self.state.client,
            &self.cfg,
            key.as_deref(),
            "chat/completions",
            body,
            self.cancel,
            1,
        )
        .await?;
        let value = providers::bounded_json(response, 512 * 1024, self.cancel).await?;
        self.check()?;
        Ok(value)
    }
}

pub(super) fn refused_parameters(message: &str) -> bool {
    // Shared transport maps HTTP 400 and 422 to this message. Do not replay
    // timeouts, ambiguous deliveries, rate limits or authentication failures.
    message == providers::status_message(reqwest::StatusCode::BAD_REQUEST)
}

#[derive(Debug)]
pub(super) struct Call {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Debug)]
pub(super) enum Reply {
    Text(String),
    Calls(Value, Vec<Call>),
}

pub(super) fn parse(value: &Value) -> Result<Reply, String> {
    let choice = &value["choices"][0];
    let message = &choice["message"];
    let reason = choice["finish_reason"].as_str();
    match reason {
        Some("length") => return Err("模型输出未完成，请缩小目标或分批处理。".into()),
        Some("stop" | "tool_calls") | None => (),
        _ => return Err("模型未正常完成这一轮，未采纳任何操作。".into()),
    }
    let Some(raw) = message["tool_calls"].as_array().filter(|c| !c.is_empty()) else {
        if reason == Some("tool_calls") || !message["function_call"].is_null() {
            return Err("模型没有返回可识别的工具请求。".into());
        }
        return providers::completion_text(value).map(Reply::Text);
    };
    let invalid = "模型返回了不完整的工具请求。";
    if raw.len() > 8 {
        return Err("一次请求的工具太多，请分批处理。".into());
    }
    let mut calls = Vec::<Call>::new();
    let mut echo = Vec::new();
    for call in raw {
        let id = call["id"].as_str().ok_or(invalid)?;
        let name = call["function"]["name"].as_str().ok_or(invalid)?;
        let arguments = call["function"]["arguments"].as_str().ok_or(invalid)?;
        if call["type"] != "function"
            || id.is_empty()
            || id.len() > 256
            || id.chars().any(char::is_control)
            || calls.iter().any(|c| c.id == id)
            || name.is_empty()
            || name.len() > 64
            || !name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || arguments.len()
                > if crate::work::host::Host::accepts(name) {
                    16384
                } else {
                    1024
                }
        {
            return Err(invalid.into());
        }
        calls.push(Call {
            id: id.into(),
            name: name.into(),
            arguments: arguments.into(),
        });
        echo.push(
            json!({"id":id,"type":"function","function":{"name":name,"arguments":arguments}}),
        );
    }
    let mut assistant = json!({"role":"assistant", "content":null, "tool_calls":echo});
    // DeepSeek-compatible providers may require this opaque field on the
    // immediate follow-up. Never persist, render, or log its content.
    if let Some(text) = message["reasoning_content"].as_str() {
        assistant["reasoning_content"] = json!(text);
    }
    Ok(Reply::Calls(assistant, calls))
}

pub(super) async fn probe(model: &Model<'_>) -> Result<bool, String> {
    let tools = json!([{"type":"function","function":{"name":"read_test",
        "description":"Return the temporary verification code.",
        "parameters":{"type":"object","properties":{},"additionalProperties":false}}}]);
    let mut messages = vec![json!({"role":"user",
        "content":"Call read_test once with {}. Reply with the exact code it returns and nothing else."})];
    let first = match model.request(&messages, Some(&tools), 512, &|_| {}).await {
        Err(message) if refused_parameters(&message) => return Ok(false),
        result => result?,
    };
    let Ok(Reply::Calls(assistant, calls)) = parse(&first) else {
        return Ok(false);
    };
    if calls.len() != 1
        || calls[0].name != "read_test"
        || serde_json::from_str::<Value>(&calls[0].arguments).ok() != Some(json!({}))
    {
        return Ok(false);
    }
    let code = uuid::Uuid::new_v4().simple().to_string()[..10].to_owned();
    messages.push(assistant);
    messages.push(json!({"role":"tool", "tool_call_id":calls[0].id,"content":code}));
    match model.request(&messages, Some(&tools), 512, &|_| {}).await {
        Err(message) if refused_parameters(&message) => Ok(false),
        result => Ok(matches!(parse(&result?), Ok(Reply::Text(text)) if text.trim() == code)),
    }
}

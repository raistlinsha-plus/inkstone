//! AiHubMix serves Gemini image models as multimodal chat, with the picture
//! in a typed part. Ignore hidden reasoning, external links and arbitrary text.
use super::*;
use serde_json::{json, Value};
pub(super) fn supported(provider: &Provider) -> bool {
    let id = provider.model.to_ascii_lowercase();
    provider.base_url.trim_end_matches('/') == "https://aihubmix.com/v1"
        && id.starts_with("gemini-")
        && (id.contains("image") || id.contains("nano-banana"))
}
fn image(value: &Value) -> Result<String, String> {
    let message = &value["choices"][0]["message"];
    for item in ["multi_mod_content", "content", "images"]
        .iter()
        .flat_map(|field| message[*field].as_array().into_iter().flatten())
    {
        if item["thought"] == true || item["type"] == "reasoning" {
            continue;
        }
        for field in ["inline_data", "inlineData"] {
            if let Some(data) = item[field]["data"].as_str() {
                let bytes = STANDARD.decode(data).map_err(|_| "服务图片编码无效")?;
                let (_, mime) = format_of(&bytes)?;
                return Ok(format!("data:{mime};base64,{data}"));
            }
        }
        if let Some(url) = item["image_url"]["url"]
            .as_str()
            .filter(|u| u.starts_with("data:image/"))
        {
            decode_pixels(url)?;
            return Ok(url.into());
        }
    }
    Err("模型未返回可保存的内嵌图片，请检查图片能力。未自动重发。".into())
}
pub(super) async fn run(
    client: &reqwest::Client,
    p: &Provider,
    key: Option<&str>,
    prompt: &str,
    edit: Option<(&str, Option<&str>)>,
    cancel: &AtomicBool,
    started: impl FnOnce(),
) -> Result<String, String> {
    providers::validate(p)?;
    let content = match edit {
        Some((_, Some(_))) => {
            return Err("此图片接口不支持上传遮罩。可关闭发送遮罩，保留本地选区合成。".into())
        }
        Some((url, None)) => {
            decode_pixels(url)?;
            json!([{"type":"text","text":prompt},{"type":"image_url","image_url":{"url":url}}])
        }
        None => json!(prompt),
    };
    if cancel.load(Ordering::SeqCst) {
        return Err("操作已取消".into());
    }
    started();
    let body =
        json!({"model":p.model,"stream":false,"messages":[{"role":"user","content":content}]});
    let r = providers::request(client, p, key, "chat/completions", body, cancel, 1).await?;
    image(&providers::bounded_json(r, MAX_RESPONSE, cancel).await?)
}
#[test]
fn only_visible_typed_inline_image_parts_are_accepted() {
    let parse = |parts: Value| image(&json!({"choices":[{"message":{"multi_mod_content":parts}}]}));
    let sample = "iVBORw0KGgo=";
    assert!(parse(json!([{"thought":true,"inline_data":{"data":sample}},{"image_url":{"url":"https://example.invalid/private"}}])).is_err());
    assert_eq!(
        parse(json!([{"text":"caption"},{"inline_data":{"data":sample}}])).unwrap(),
        format!("data:image/png;base64,{sample}")
    );
    let mut p = Provider {
        base_url: "https://aihubmix.com/v1".into(),
        model: "gemini-3.1-flash-image".into(),
        ..Default::default()
    };
    assert!(supported(&p));
    p.base_url = "https://example.invalid/v1".into();
    assert!(!supported(&p));
}

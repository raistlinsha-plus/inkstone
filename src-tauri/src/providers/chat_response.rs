//! Chat Completions response adapter. Only visible text reaches events, history and
//! first-token diagnostics. No protocol fallback sends another HTTP request.
use super::{wait_cancel, ChatOutput};
use crate::{chat_transport, models::ChatEvent, request_receipt::Handle};
use futures_util::StreamExt;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Emitter;
use tokio::time::{Duration, Instant};

const MAX_FRAME: usize = 1024 * 1024;
const MAX_TEXT: usize = 100_000;
const USAGE_GRACE: Duration = Duration::from_millis(250);
const FILTERED: &str = "模型服务拦截了回答，请检查问题或服务的内容限制。";

#[derive(Default)]
struct Answer {
    text: String,
    reason: Option<&'static str>,
    reasoning: bool,
    // Some gateways embed <think> blocks directly in content. Buffer only a
    // possible delimiter across deltas, never the hidden text itself.
    tag: String,
    hidden_until: Option<&'static str>,
}

// Only an explicit Markdown code span or fence turns a reasoning delimiter
// into an example. An ordinary prose prefix must never expose hidden output.
fn in_code(visible: &str) -> bool {
    let mut fence = None;
    for line in visible.split('\n') {
        let trimmed = line.trim_start();
        let Some(marker @ (b'`' | b'~')) = trimmed.bytes().next() else {
            continue;
        };
        let width = trimmed.bytes().take_while(|&b| b == marker).count();
        if width < 3 {
            continue;
        }
        match fence {
            Some((open, n))
                if open == marker && width >= n && trimmed[width..].trim().is_empty() =>
            {
                fence = None
            }
            None => fence = Some((marker, width)),
            _ => {}
        }
    }
    if fence.is_some() {
        return true;
    }
    let line = visible.rsplit('\n').next().unwrap_or_default();
    let mut span = 0;
    let mut rest = line;
    while let Some(pos) = rest.find('`') {
        let ticks = rest[pos..].bytes().take_while(|&b| b == b'`').count();
        if span == ticks {
            span = 0;
        } else if span == 0 && !rest[..pos].ends_with('\\') {
            span = ticks;
        }
        rest = &rest[pos + ticks..];
    }
    span != 0
}

impl Answer {
    fn visible(&mut self, fragment: &str) {
        const TAGS: [(&str, &str); 3] = [
            ("<think>", "</think>"),
            ("<thinking>", "</thinking>"),
            ("<reasoning>", "</reasoning>"),
        ];
        let mut joined = std::mem::take(&mut self.tag);
        let mut rest = if joined.is_empty() {
            fragment
        } else {
            joined.push_str(fragment);
            &joined
        };
        while !rest.is_empty() {
            let offset = rest.find('<').unwrap_or(rest.len());
            if self.hidden_until.is_none() {
                self.text.push_str(&rest[..offset]);
            }
            rest = &rest[offset..];
            if rest.is_empty() {
                break;
            }
            if let Some(end) = self.hidden_until {
                if let Some(tail) = rest.strip_prefix(end) {
                    self.hidden_until = None;
                    rest = tail;
                    continue;
                }
                if end.starts_with(rest) {
                    self.tag.push_str(rest);
                    break;
                }
            } else if let Some((start, end)) = TAGS.iter().find(|(open, _)| rest.starts_with(open))
            {
                if in_code(&self.text) {
                    self.text.push_str(start);
                } else {
                    self.reasoning = true;
                    self.hidden_until = Some(end);
                }
                rest = &rest[start.len()..];
                continue;
            } else if TAGS.iter().any(|(start, _)| start.starts_with(rest)) {
                self.tag.push_str(rest);
                break;
            } else {
                self.text.push('<');
            }
            rest = &rest[1..];
        }
    }

    fn part(&mut self, part: &Value) {
        if let Some(text) = part.as_str() {
            self.visible(text);
            return;
        }
        match part["type"].as_str() {
            Some("text" | "output_text") | None => {
                if let Some(text) = part["text"]
                    .as_str()
                    .or_else(|| part["text"]["value"].as_str())
                {
                    self.visible(text);
                }
            }
            Some("reasoning" | "reasoning_text" | "thinking") => self.reasoning = true,
            Some("refusal") => self.reason = Some("content_filter"),
            _ => {}
        }
    }

    fn read(&mut self, value: &Value) -> Result<(), &'static str> {
        if !value["error"].is_null() {
            return Err(match value["error"]["code"].as_str() {
                Some("content_filter" | "content_policy_violation") => FILTERED,
                Some("context_length_exceeded") => "模型上下文已满，请减少本轮资料或缩短对话。",
                _ => "模型服务在生成过程中返回错误。",
            });
        }
        self.reasoning |= value
            .pointer("/usage/completion_tokens_details/reasoning_tokens")
            .and_then(Value::as_u64)
            .is_some_and(|n| n > 0);
        // Ignore usage-only frames and alternate candidates.
        let Some(choice) = value["choices"].as_array().and_then(|entries| {
            entries
                .iter()
                .find(|v| v["index"].as_u64().unwrap_or(0) == 0)
        }) else {
            return Ok(());
        };
        let before = self.text.len();
        for field in ["delta", "message"] {
            let body = &choice[field];
            self.reasoning |= ["reasoning_content", "reasoning", "thinking"]
                .iter()
                .any(|name| match &body[*name] {
                    Value::String(s) => !s.is_empty(),
                    Value::Array(items) => !items.is_empty(),
                    Value::Object(fields) => !fields.is_empty(),
                    _ => false,
                });
            if body["refusal"].as_str().is_some_and(|s| !s.is_empty()) {
                self.reason = Some("content_filter");
            }
            let content = &body["content"];
            if let Some(parts) = content.as_array() {
                for part in parts {
                    self.part(part);
                }
            } else {
                self.part(content);
            }
            // A final message may contain the entire answer, including all
            // previous deltas. Compare visible text only, after removing tags.
            if field == "message"
                && before > 0
                && self.text[before..].starts_with(&self.text[..before])
            {
                self.text.drain(before..before * 2);
            }
            if self.text.len() != before {
                break;
            }
        }
        if self.text.len() == before && choice["message"].is_null() && choice["delta"].is_null() {
            if let Some(text) = choice["text"].as_str() {
                self.visible(text);
            }
        }
        if self.reason.is_none() {
            self.reason = match choice["finish_reason"].as_str() {
                None | Some("") => None,
                Some("stop" | "end_turn") => Some("stop"),
                Some("length" | "max_tokens" | "max_output_tokens") => Some("length"),
                Some("content_filter" | "safety" | "refusal") => Some("content_filter"),
                Some("tool_calls" | "function_call") => Some("tool_calls"),
                Some(_) => Some("unknown"),
            };
        }
        Ok(())
    }

    fn finish(mut self) -> Result<ChatOutput, String> {
        let reason = self.reason.unwrap_or("unknown");
        if self.hidden_until.is_none() {
            self.text.push_str(&self.tag);
        }
        if self.text.trim().is_empty() {
            return Err(match reason {
                "cancelled" => "操作已取消",
                "length" if self.reasoning => {
                    "模型在思考阶段用完了输出额度，尚未生成正文。请缩短问题或切换模型。"
                }
                "length" => "模型已达到输出长度限制，未生成正文。请缩短问题或切换模型。",
                "content_filter" => FILTERED,
                "tool_calls" => "模型请求调用工具，未返回正文。请改用支持直接回答的对话模型。",
                _ if self.reasoning => {
                    "模型只返回了思考内容，未生成正文。请检查模型的思考设置或切换模型。"
                }
                _ => "模型未返回可显示的正文，请检查模型是否支持对话。",
            }
            .into());
        }
        Ok(ChatOutput {
            text: self.text,
            finish_reason: reason.into(),
        })
    }

    fn interrupt(mut self, message: &str) -> Result<ChatOutput, String> {
        if self.text.trim().is_empty() {
            return Err(message.into());
        }
        self.reason = Some("interrupted");
        self.finish()
    }
}

pub(crate) fn completion_text(value: &Value) -> Result<String, String> {
    let mut answer = Answer::default();
    answer.read(value)?;
    Ok(answer.finish()?.text)
}

#[derive(Default)]
struct Decoder {
    answer: Answer,
    emitted: usize,
    done: bool,
    have_usage: bool,
    json: bool,
    line: Vec<u8>,
    data: String,
}

impl Decoder {
    fn event(
        &mut self,
        value: Value,
        receipt: Option<Handle>,
        app: Option<&tauri::AppHandle>,
        id: &str,
    ) -> Result<(), &'static str> {
        // The finish frame freezes all visible state. Only an independent
        // accounting frame can be consumed after it, never another choice.
        let finished = self.answer.reason.is_some();
        let usage_only =
            value["choices"].is_null() || value["choices"].as_array().is_some_and(Vec::is_empty);
        if let Some(handle) = receipt.filter(|_| !finished || usage_only) {
            handle.usage(&value);
            self.have_usage |= value["usage"]["prompt_tokens"].is_u64()
                && value["usage"]["completion_tokens"].is_u64();
        }
        if finished {
            return Ok(());
        }
        let thinking = self.answer.reasoning;
        let before = self.answer.text.len();
        self.answer.read(&value)?;
        if self.answer.text.len() + self.answer.tag.len() > MAX_TEXT {
            self.answer.text.truncate(before);
            self.answer.tag.clear();
            return Err("回答超过长度限制");
        }
        let delta = &self.answer.text[self.emitted..];
        if self.emitted == 0 && delta.trim().is_empty() {
            if !thinking && self.answer.reasoning && self.answer.reason.is_none() {
                chat_transport::reasoning(app, id);
            }
            return Ok(());
        }
        if !delta.is_empty() {
            if self.emitted == 0 {
                chat_transport::received_text();
            }
            if let Some(app) = app {
                let _ = app.emit(
                    "chat-delta",
                    ChatEvent {
                        request_id: id.into(),
                        delta: delta.into(),
                    },
                );
            }
            self.emitted = self.answer.text.len();
        }
        Ok(())
    }

    // Inspect the wire payload rather than relying on gateways to label a
    // non-stream response correctly. Keep a complete JSON envelope bounded.
    fn line(&mut self, eof: bool) -> Result<Option<Value>, &'static str> {
        let line = std::str::from_utf8(&self.line)
            .map_err(|_| "服务返回了无效的 UTF-8 数据")?
            .trim()
            .trim_start_matches('\u{feff}')
            .trim();
        if line.starts_with('{') && self.data.is_empty() {
            self.json = true;
            if !eof {
                return Ok(None);
            }
            let value = serde_json::from_str(line).map_err(|_| "模型返回了无效的 JSON")?;
            return Ok(Some(value));
        }
        let Some(data) = line.strip_prefix("data:").map(str::trim) else {
            return Ok(None);
        };
        if data == "[DONE]" {
            if !self.data.is_empty() {
                return Err("服务的流式响应不完整。");
            }
            self.done = true;
            self.answer.reason.get_or_insert("stop");
            return Ok(None);
        }
        if data.is_empty() {
            return Ok(None);
        }
        if self.data.len() + data.len() > MAX_FRAME {
            return Err("服务返回的数据超过限制");
        }
        self.data.push_str(data);
        match serde_json::from_str(&self.data) {
            Ok(value) => {
                self.data.clear();
                Ok(Some(value))
            }
            Err(e) if e.is_eof() && !eof => {
                self.data.push('\n');
                Ok(None)
            }
            _ => Err("服务的流式响应不是兼容的 JSON"),
        }
    }
}

pub(super) async fn receive(
    response: reqwest::Response,
    cancel: &AtomicBool,
    app: Option<&tauri::AppHandle>,
    id: &str,
) -> Result<ChatOutput, String> {
    let receipt = response.extensions().get::<Handle>().copied();
    let mut stream = response.bytes_stream();
    let mut decoder = Decoder::default();
    // One fixed deadline for the entire tail. Keepalives cannot reset it.
    let mut usage_deadline = None;
    'stream: loop {
        let next = tokio::select! {
            biased;
            _ = wait_cancel(cancel) => break,
            _ = async { if let Some(deadline) = usage_deadline { tokio::time::sleep_until(deadline).await } }, if usage_deadline.is_some() => break,
            r = stream.next() => r,
        };
        if cancel.load(Ordering::SeqCst) {
            break;
        }
        let eof = next.is_none();
        let bytes = match next {
            Some(Ok(bytes)) => bytes,
            Some(Err(_)) if usage_deadline.is_some() => break,
            Some(Err(error)) => {
                return decoder.answer.interrupt(if error.is_timeout() {
                    "等待模型首字超时，请检查服务状态或切换模型。"
                } else {
                    "等待模型首字时连接中断。"
                })
            }
            None => Default::default(),
        };
        for piece in bytes
            .split_inclusive(|&b| b == b'\n')
            .chain(eof.then_some(&[][..]))
        {
            if let Some(deadline) = usage_deadline {
                if Instant::now() >= deadline
                    || cancel.load(Ordering::SeqCst)
                    || decoder.line.len() + piece.len() > MAX_FRAME
                {
                    break 'stream;
                }
            } else if decoder.line.len() + piece.len() > MAX_FRAME {
                return decoder.answer.interrupt("服务返回的数据超过限制");
            }
            decoder.line.extend_from_slice(piece);
            if !eof && (decoder.json || !piece.ends_with(b"\n")) {
                continue;
            }
            let result = decoder.line(eof).and_then(|event| match event {
                Some(value) => decoder.event(value, receipt, app, id),
                None => Ok(()),
            });
            if let Err(error) = result {
                if usage_deadline.is_some() {
                    break 'stream;
                }
                return decoder.answer.interrupt(error);
            }
            if !decoder.json {
                decoder.line.clear();
            }
            if decoder.done || (eof && decoder.json) {
                return decoder.answer.finish();
            }
            if decoder.answer.reason.is_some() {
                if receipt.is_none() || decoder.have_usage || eof {
                    return decoder.answer.finish();
                }
                usage_deadline.get_or_insert_with(|| Instant::now() + USAGE_GRACE);
            }
        }
        if eof {
            return decoder.answer.interrupt("等待模型首字时连接提前结束。");
        }
    }
    decoder.answer.reason.get_or_insert("cancelled");
    decoder.answer.finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::{mock_server, stream_chat};
    use serde_json::json;

    async fn from_wire(body: String, content_type: &'static str) -> Result<ChatOutput, String> {
        let (base_url, server) = mock_server(body, content_type);
        let output = stream_chat(
            &reqwest::Client::builder().no_proxy().build().unwrap(),
            &crate::models::Provider {
                enabled: true,
                base_url,
                model: "test".into(),
                ..Default::default()
            },
            None,
            "system",
            "test",
            &AtomicBool::new(false),
            None,
            "test",
        )
        .await;
        assert!(server
            .join()
            .unwrap()
            .starts_with("POST /v1/chat/completions"));
        output
    }

    #[tokio::test]
    async fn mislabelled_json_and_streams_accept_visible_parts_without_echoing_reasoning() {
        let message = json!({"choices":[{"message":{"reasoning_content":"hidden","content":[
            {"type":"thinking","text":"hidden"},
            {"type":"text","text":"早安"},
            {"type":"image_url","text":"hidden"},
            {"type":"output_text","text":{"value":"。"}}
        ]},"finish_reason":"stop"}]});
        assert_eq!(completion_text(&message).unwrap(), "早安。");
        let json = serde_json::to_string_pretty(&message).unwrap();
        let output = from_wire(format!("\u{feff}{json}\n"), "text/event-stream")
            .await
            .unwrap();
        assert_eq!(output.text, "早安。");
        let output = from_wire(format!("data: {message}"), "application/json")
            .await
            .unwrap();
        assert_eq!(output.text, "早安。");
        assert_eq!(output.finish_reason, "stop");
    }

    #[tokio::test]
    async fn reasoning_is_not_first_text_or_a_visible_delta() {
        chat_transport::observe(None, "test", async {
            chat_transport::dispatched();
            let mut decoded = Decoder::default();
            for delta in [
                json!({"reasoning_content":"private"}),
                json!({"reasoning":"private"}),
                json!({"content":"<thi"}),
                json!({"content":"nk>private</th"}),
                json!({"content":"ink>"}),
            ] {
                decoded
                    .event(json!({"choices":[{"delta":delta}]}), None, None, "test")
                    .unwrap();
                assert!(decoded.answer.text.is_empty());
                assert_eq!(decoded.emitted, 0);
                assert!(chat_transport::snapshot().unwrap().first_text_ms.is_none());
            }
            decoded
                .event(
                    json!({"choices":[{"delta":{"content":[{"type":"text","text":"1 < 2"}]}}]}),
                    None,
                    None,
                    "test",
                )
                .unwrap();
            assert!(chat_transport::snapshot().unwrap().first_text_ms.is_some());
            assert_eq!(decoded.answer.text, "1 < 2");
        })
        .await;
    }

    #[tokio::test]
    async fn streamed_delta_and_final_message_do_not_duplicate_or_lose_text() {
        let body = format!(
            ": ping\r\ndata: {}\r\n\r\ndata: {}",
            json!({"choices":[{"index":1,"delta":{"content":"other"}},{"index":0,"delta":{"content":"开"}}]}),
            json!({"choices":[{"message":{"content":[{"type":"text","text":"开始"}]},"finish_reason":"stop"}]})
        );
        let output = from_wire(body, "text/event-stream").await.unwrap();
        assert_eq!(output.text, "开始");
        assert_eq!(output.finish_reason, "stop");
        let body = format!(
            "data: {}\ndata: [DONE]",
            json!({"choices":[{"text":"普通文本"}]})
        );
        assert_eq!(
            from_wire(body, "text/event-stream").await.unwrap().text,
            "普通文本"
        );
    }

    #[test]
    fn empty_response_reasons_are_distinct_and_do_not_echo_upstream_fields() {
        for (reason, body, wanted) in [
            (
                "length",
                json!({"content":null,"reasoning_content":"private"}),
                "思考阶段",
            ),
            ("length", json!({"content":null}), "输出长度限制"),
            ("content_filter", json!({"content":null}), "拦截"),
            ("stop", json!({"refusal":"private"}), "拦截"),
            ("stop", json!({"reasoning":"private"}), "只返回了思考内容"),
            (
                "stop",
                json!({"content":"<think>private"}),
                "只返回了思考内容",
            ),
            ("stop", json!({"content":" "}), "未返回可显示的正文"),
            ("tool_calls", json!({"content":null}), "调用工具"),
        ] {
            let error =
                completion_text(&json!({"choices":[{"finish_reason":reason,"message":body}]}))
                    .unwrap_err();
            assert!(error.contains(wanted), "{error}");
            assert!(!error.contains("private"));
        }
        let error = completion_text(&json!({"error":{"message":"private"}})).unwrap_err();
        assert!(!error.contains("private"));
    }

    #[test]
    fn literal_reasoning_tags_in_markdown_do_not_hide_the_answer() {
        for code in [
            "`<think>`",
            "``<think>``",
            "```xml\n<think>\n```\n",
            "~~~xml\n<think>\n~~~\n",
        ] {
            let mut answer = Answer::default();
            let source = format!("<think>secret</think>示例\n{code}后文<think>hidden</think>完");
            for c in source.chars() {
                answer.visible(&c.to_string());
            }
            assert_eq!(answer.finish().unwrap().text, format!("示例\n{code}后文完"));
        }
    }

    #[tokio::test]
    async fn usage_after_finish_is_bounded_and_cannot_change_the_answer() {
        use crate::request_receipt;
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
        use tokio::net::TcpListener;
        for mode in ["same", "separate", "no_trailer", "cancel"] {
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let base_url = format!("http://{}/v1", listener.local_addr().unwrap());
            let server = tokio::spawn(async move {
                let (socket, _) = listener.accept().await.unwrap();
                socket.set_nodelay(true).unwrap();
                let mut socket = BufReader::new(socket);
                let mut length = 0;
                loop {
                    let mut line = String::new();
                    assert!(socket.read_line(&mut line).await.unwrap() > 0);
                    if line == "\r\n" {
                        break;
                    }
                    if let Some(n) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = n.trim().parse::<usize>().unwrap();
                    }
                }
                socket.read_exact(&mut vec![0; length]).await.unwrap();
                let socket = socket.get_mut();
                let head = format!("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\ndata: {}\n\n",
                    json!({"choices":[{"delta":{"content":"正文"},"finish_reason":"length"}]}));
                let trailer = format!(
                    "data: {}\n\ndata: {}\n\ndata: [DONE]\n\n",
                    json!({"choices":[{"delta":{"content":"late text"},"finish_reason":"stop"}]}),
                    json!({"choices":[],"usage":{"prompt_tokens":51,"completion_tokens":87}})
                );
                match mode {
                    "same" => socket
                        .write_all(format!("{head}{trailer}").as_bytes())
                        .await
                        .unwrap(),
                    "separate" => {
                        socket.write_all(head.as_bytes()).await.unwrap();
                        tokio::time::sleep(Duration::from_millis(25)).await;
                        socket.write_all(trailer.as_bytes()).await.unwrap();
                    }
                    _ => {
                        socket.write_all(head.as_bytes()).await.unwrap();
                        while socket.write_all(b": keepalive\n\n").await.is_ok() {
                            tokio::time::sleep(Duration::from_millis(20)).await;
                        }
                    }
                }
            });
            let cancel = AtomicBool::new(false);
            let client = reqwest::Client::builder().no_proxy().build().unwrap();
            let provider = crate::models::Provider {
                enabled: true,
                base_url,
                model: "fixture".into(),
                ..Default::default()
            };
            let run = chat_transport::observe(
                None,
                "test",
                request_receipt::observe(async {
                    let call = stream_chat(
                        &client, &provider, None, "system", "test", &cancel, None, "test",
                    );
                    let stop = async {
                        if mode == "cancel" {
                            while !chat_transport::snapshot()
                                .is_some_and(|v| v.first_text_ms.is_some())
                            {
                                tokio::task::yield_now().await;
                            }
                            cancel.store(true, Ordering::SeqCst);
                        }
                    };
                    let (output, _) = tokio::join!(call, stop);
                    (output.unwrap(), request_receipt::snapshot().unwrap())
                }),
            );
            let (output, receipt) = tokio::time::timeout(Duration::from_secs(3), run)
                .await
                .unwrap();
            if matches!(mode, "same" | "separate") {
                server.await.unwrap();
            } else {
                server.abort();
            }
            assert_eq!(output.text, "正文");
            assert_eq!(output.finish_reason, "length");
            assert_eq!(receipt.attempts.len(), 1);
            let row = &receipt.attempts[0];
            let counted = matches!(mode, "same" | "separate");
            assert_eq!(row.input_tokens, counted.then_some(51), "{mode}");
            assert_eq!(row.output_tokens, counted.then_some(87), "{mode}");
        }
    }

    #[tokio::test]
    async fn incomplete_stream_keeps_text_without_marking_it_complete() {
        let first = json!({"choices":[{"delta":{"content":"可见正文"}}]});
        for suffix in [
            "",
            "\ndata: {",
            "\ndata: {\"error\":{\"message\":\"private\"}}",
        ] {
            let output = from_wire(format!("data: {first}{suffix}"), "text/event-stream")
                .await
                .unwrap();
            assert_eq!(output.finish_reason, "interrupted");
            assert_eq!(output.text, "可见正文");
        }
    }
}

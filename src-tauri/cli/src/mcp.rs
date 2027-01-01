//! MCP over stdio only. No listener, arbitrary command execution or tool-supplied
//! credentials. One line is one request, and notifications never invoke tools.
use super::{invoke, tool, AccessError, Tool, TOOLS};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::{self, BufRead, Read, Write},
};

pub const VERSION: &str = "2025-11-25";
const STRUCTURED: &str = "2025-06-18";
const BATCH: &str = "2025-03-26";
const LEGACY: &str = "2024-11-05";

fn negotiate(version: &str) -> &'static str {
    [VERSION, STRUCTURED, BATCH, LEGACY]
        .into_iter()
        .find(|candidate| *candidate == version)
        .unwrap_or(VERSION)
}

const MAX_FRAME: u64 = 256 * 1024;

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    New,
    Initializing,
    Ready,
}
#[derive(Default)]
struct Session {
    phase: Phase,
    version: &'static str,
    ids: HashSet<Value>,
}

fn error(id: &Value, code: i32, message: &str) -> Value {
    json!({"jsonrpc":"2.0","id":id,"error":{"code":code,"message":message}})
}

fn descriptor(tool: &Tool, version: &str) -> Value {
    let mut schema = json!({"type":"object","properties":{},"additionalProperties":false});
    if let Some(key) = tool.param {
        schema["properties"][key] = json!({"type":"string","minLength":1});
        schema["required"] = json!([key]);
    }
    if tool.op == "work_create" {
        schema["properties"]["requestId"] =
            json!({"type":"string","pattern":"^[a-zA-Z0-9_.-]{1,96}$"});
        schema["properties"]["template"] = json!({"type":"string","minLength":1});
    }
    let mut spec = json!({
        "name":format!("inkstone_{}",tool.op),
        "description":tool.description,
        "inputSchema":schema
    });
    if version != LEGACY {
        spec["annotations"] = json!({
            "readOnlyHint":!matches!(tool.op,"work_create"|"work_stop"),
            "destructiveHint":tool.op=="work_stop",
            "openWorldHint":false
        });
    }
    spec
}

fn call(tool: &Tool, args: Option<&Value>) -> Result<Value, AccessError> {
    if tool.op == "work_create" {
        let obj = args
            .and_then(Value::as_object)
            .ok_or(AccessError::BadRequest)?;
        if obj
            .keys()
            .any(|k| !matches!(k.as_str(), "goal" | "template" | "requestId"))
        {
            return Err(AccessError::BadRequest);
        }
        let get = |key: &str| {
            obj.get(key)
                .map(|v| {
                    v.as_str()
                        .filter(|s| !s.trim().is_empty())
                        .ok_or(AccessError::BadRequest)
                })
                .transpose()
        };
        return super::run_tool(
            tool.op,
            get("goal")?.ok_or(AccessError::BadRequest)?,
            None,
            get("requestId")?,
            get("template")?,
        );
    }
    let value = match (tool.param, args) {
        (None, None) => "",
        (None, Some(Value::Object(obj))) if obj.is_empty() => "",
        (Some(key), Some(Value::Object(obj))) if obj.len() == 1 => obj
            .get(key)
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .ok_or(AccessError::BadRequest)?,
        _ => return Err(AccessError::BadRequest),
    };
    invoke(tool.op, value, None)
}

fn tool_result(result: Result<Value, AccessError>, version: &str) -> Value {
    let failed = result.is_err();
    let value = result.unwrap_or_else(|err| {
        let hint = match err {
            AccessError::RequestConflict => "This request ID already belongs to a different goal or template.",
            AccessError::Denied => "Check the space, token and work permission in Inkstone.",
            AccessError::BadRequest => "Check the tool arguments and INKSTONE_SPACE.",
            AccessError::StaleReference | AccessError::ReferenceUnavailable => "Run inkstone_search again and use a current ref.",
            _ => "Check the desktop app and its index. Check existing requests before resubmitting work.",
        };
        json!({"error":err,"hint":hint})
    });
    let mut result = json!({"content":[{"type":"text","text":value.to_string()}],"isError":failed});
    if matches!(version, VERSION | STRUCTURED) {
        result["structuredContent"] = value;
    }
    result
}

impl Session {
    fn process(&mut self, frame: Value) -> Option<Value> {
        // Only the March 2025 protocol supports batches. Initialize is always
        // a standalone message. Avoid buffering unbounded document excerpts.
        if let Value::Array(batch) = frame {
            if self.version != BATCH || batch.is_empty() || batch.len() > 32 {
                return Some(error(&Value::Null, -32600, "Invalid batch"));
            }
            let replies: Vec<_> = batch
                .into_iter()
                .filter_map(|request| self.single(request))
                .collect();
            return (!replies.is_empty()).then_some(Value::Array(replies));
        }
        self.single(frame)
    }

    fn single(&mut self, request: Value) -> Option<Value> {
        let invalid = || error(&Value::Null, -32600, "Invalid request");
        let Some(method) = request["method"]
            .as_str()
            .filter(|_| request["jsonrpc"] == "2.0")
        else {
            return Some(invalid());
        };
        let params = &request["params"];
        let Some(id) = request.get("id") else {
            if method == "notifications/initialized"
                && self.phase == Phase::Initializing
                && (request.get("params").is_none() || params.is_object())
            {
                self.phase = Phase::Ready;
            }
            return None;
        };
        if !(id.is_i64() || id.is_u64() || id.as_str().is_some_and(|s| s.len() <= 256)) {
            return Some(invalid());
        }
        // Refuse replay of one-shot submissions. Bound session memory even for
        // a local client that fails to disconnect or sends unbounded ids.
        if self.ids.len() >= 65_536 {
            return Some(error(id, -32000, "Session limit reached. Reconnect."));
        }
        if !self.ids.insert(id.clone()) {
            return Some(error(id, -32600, "Duplicate request id"));
        }
        let bad_params = || error(id, -32602, "Invalid params");
        if request.get("params").is_some() && !params.is_object() {
            return Some(bad_params());
        }
        let result = match method {
            "ping" => json!({}),
            "initialize" if self.phase == Phase::New => {
                if !params["protocolVersion"].is_string()
                    || !params["capabilities"].is_object()
                    || !params["clientInfo"]["name"].is_string()
                    || !params["clientInfo"]["version"].is_string()
                {
                    return Some(bad_params());
                }
                self.phase = Phase::Initializing;
                self.version = negotiate(params["protocolVersion"].as_str().unwrap_or_default());
                json!({
                    "protocolVersion":self.version,
                    "capabilities":{"tools":{}},
                    "serverInfo":{"name":"inkstone","version":env!("CARGO_PKG_VERSION")}
                })
            }
            "initialize" => return Some(error(id, -32600, "Already initialized")),
            _ if self.phase != Phase::Ready => return Some(error(id, -32002, "Not initialized")),
            "tools/list" => {
                if params.get("cursor").is_some() {
                    return Some(bad_params());
                }
                let Ok(status) = invoke("status", "", None) else {
                    return Some(error(
                        id,
                        -32001,
                        "Check the Inkstone connection, INKSTONE_SPACE and INKSTONE_CLI_TOKEN",
                    ));
                };
                let work = status["result"]["work"] == true;
                let list = TOOLS
                    .iter()
                    .filter(|t| work || !t.op.starts_with("work_"))
                    .map(|t| descriptor(t, self.version))
                    .collect::<Vec<_>>();
                json!({"tools":list})
            }
            "tools/call" => {
                let Some(name) = params["name"].as_str() else {
                    return Some(bad_params());
                };
                let Some(definition) = name.strip_prefix("inkstone_").and_then(|op| tool(op).ok())
                else {
                    return Some(error(id, -32602, "Unknown tool"));
                };
                tool_result(call(definition, params.get("arguments")), self.version)
            }
            _ => return Some(error(id, -32601, "Method not found")),
        };
        Some(json!({"jsonrpc":"2.0","id":id,"result":result}))
    }
}

pub fn serve(mut input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    let mut session = Session::default();
    let mut line = Vec::new();
    loop {
        line.clear();
        let len = input
            .by_ref()
            .take(MAX_FRAME + 1)
            .read_until(b'\n', &mut line)?;
        if len == 0 {
            return Ok(());
        }
        let res = if len as u64 > MAX_FRAME {
            // Discard the remainder before parsing another message. In particular
            // never execute the tail of an oversized frame as a new command.
            if !line.ends_with(b"\n") {
                input.skip_until(b'\n')?;
            }
            Some(error(&Value::Null, -32600, "Message too large"))
        } else {
            match serde_json::from_slice(&line) {
                Ok(request) => session.process(request),
                Err(_) => Some(error(&Value::Null, -32700, "Parse error")),
            }
        };
        if let Some(response) = res {
            writeln!(output, "{response}")?;
            output.flush()?;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn init() -> Value {
        json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{
            "protocolVersion":"unspecified","clientInfo":{"name":"test","version":"1"},"capabilities":{}
        }})
    }

    #[test]
    fn negotiate_versions_and_legacy_shapes() {
        for requested in [VERSION, STRUCTURED, BATCH, LEGACY, "2099-01-01"] {
            let mut s = Session::default();
            let mut request = init();
            request["params"]["protocolVersion"] = json!(requested);
            let expected = if requested == "2099-01-01" {
                VERSION
            } else {
                requested
            };
            assert_eq!(
                s.process(request).unwrap()["result"]["protocolVersion"],
                expected
            );
            let result = tool_result(Ok(json!({"ok":true})), s.version);
            assert_eq!(result["content"][0]["text"], r#"{"ok":true}"#);
            assert_eq!(
                result.get("structuredContent").is_some(),
                matches!(expected, VERSION | STRUCTURED)
            );
            assert_eq!(
                descriptor(&TOOLS[0], s.version)
                    .get("annotations")
                    .is_some(),
                expected != LEGACY
            );
            assert!(s
                .process(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
                .is_none());
            let deep = descriptor(tool("deep_search").unwrap(), s.version);
            assert_eq!(deep["name"], "inkstone_deep_search");
            assert_eq!(deep["inputSchema"]["required"], json!(["query"]));
            if expected != LEGACY {
                assert_eq!(deep["annotations"]["readOnlyHint"], true);
            }
            let pings = json!([
                {"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":"none"}},
                {"jsonrpc":"2.0","method":"ping","id":"batch-1"},
                {"jsonrpc":"2.0","method":"ping","id":2}
            ]);
            let response = s.process(pings).unwrap();
            if expected == BATCH {
                assert_eq!(response[0]["id"], "batch-1");
                assert_eq!(response[1]["id"], 2);
                assert!(s
                    .process(json!([{"jsonrpc":"2.0","method":"unknown"}]))
                    .is_none());
            } else {
                assert_eq!(response["error"]["code"], -32600);
            }
        }
    }

    #[test]
    fn initialization_notifications_and_replay() {
        let mut s = Session::default();
        let before = json!({"jsonrpc":"2.0","id":"a","method":"tools/list"});
        assert_eq!(s.process(before).unwrap()["error"]["code"], -32002);
        let result = s.process(init()).unwrap();
        assert_eq!(result["result"]["protocolVersion"], VERSION);
        assert_eq!(result["result"]["capabilities"], json!({"tools":{}}));
        assert_eq!(s.process(init()).unwrap()["error"]["code"], -32600);
        let ping = json!({"jsonrpc":"2.0","id":2,"method":"ping"});
        assert_eq!(s.process(ping).unwrap()["result"], json!({}));
        // No notification, including one with a tool name, is allowed to write.
        assert!(s.process(json!({"jsonrpc":"2.0","method":"tools/call","params":{"name":"inkstone_work_create","arguments":{"goal":"never"}}})).is_none());
        assert!(s
            .process(json!({"jsonrpc":"2.0","method":"notifications/initialized"}))
            .is_none());
        let call = json!({"jsonrpc":"2.0","method":"tools/call","id":3,"params":{"name":"inkstone_execute"}});
        assert_eq!(s.process(call).unwrap()["error"]["code"], -32602);
        for (id, arguments) in [
            (4, json!({"query":"hello","space":"other"})),
            (5, json!({"query":true})),
            (6, json!({})),
        ] {
            let call = json!({"jsonrpc":"2.0","method":"tools/call","id":id,"params":{"name":"inkstone_search","arguments":arguments}});
            assert_eq!(
                s.process(call).unwrap()["result"]["structuredContent"]["error"],
                "bad_request"
            );
        }
    }

    #[test]
    fn invalid_frames_cannot_run_trailing_requests() {
        let ping = b"{\"jsonrpc\":\"2.0\",\"id\":11,\"method\":\"ping\"}\n";
        let mut input = vec![b' '; MAX_FRAME as usize + 2];
        input.extend(ping);
        input.extend(b"invalid\n{}\n[]\n");
        input.extend(ping);
        let mut output = Vec::new();
        serve(input.as_slice(), &mut output).unwrap();
        let frames = output
            .as_slice()
            .lines()
            .map(|s| serde_json::from_str::<Value>(&s.unwrap()).unwrap())
            .collect::<Vec<_>>();
        assert_eq!(frames.len(), 5);
        assert_eq!(frames[0]["error"]["code"], -32600);
        assert_eq!(frames[1]["error"]["code"], -32700);
        assert_eq!(frames[4], json!({"jsonrpc":"2.0","id":11,"result":{}}));
    }
}

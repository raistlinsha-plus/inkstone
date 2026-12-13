//! Per-turn diagnostic metadata. No payload, provider address, credential or upstream error is retained.
use serde::{Deserialize, Serialize};
use std::{cell::RefCell, future::Future, time::Instant};
use tauri::Emitter;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Queued,
    Connecting,
    Waiting,
    Receiving,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Diagnostic {
    pub phase: Phase,
    pub elapsed_ms: u64,
    pub first_text_ms: Option<u64>,
    pub http_status: Option<u16>,
    pub retry_at: Option<i64>,
}
struct Run {
    app: Option<tauri::AppHandle>,
    id: String,
    accepted: Instant,
    dispatched: Instant,
    value: Option<Diagnostic>,
}
tokio::task_local! { static RUN: RefCell<Run>; }
pub async fn observe<F: Future>(app: Option<&tauri::AppHandle>, id: &str, work: F) -> F::Output {
    let now = Instant::now();
    RUN.scope(
        RefCell::new(Run {
            app: app.cloned(),
            id: id.into(),
            accepted: now,
            dispatched: now,
            value: None,
        }),
        work,
    )
    .await
}
pub fn active() -> bool {
    RUN.try_with(|_| ()).is_ok()
}
fn mark(phase: Phase) {
    let _ = RUN.try_with(|cell| {
        let mut run = cell.borrow_mut();
        run.value = Some(Diagnostic {phase, elapsed_ms:0, first_text_ms:None, http_status:None, retry_at:None});
        if matches!(phase, Phase::Waiting) {
            run.dispatched = Instant::now();
            if let Some(app) = &run.app {
                let _ = app.emit("chat-status", serde_json::json!({"requestId":run.id,"stage":"waiting","detail":"正在等待模型回复…"}));
            }
        }
    });
}
pub fn queued() {
    mark(Phase::Queued);
}
pub fn dispatched() {
    mark(Phase::Waiting);
}
pub fn reconnecting() {
    let _ = RUN.try_with(|cell| {
        let run = cell.borrow();
        if let Some(app) = &run.app {
            let _ = app.emit("chat-status", serde_json::json!({
                "requestId": run.id, "stage": "reconnecting",
                "detail": "正在重新连接模型服务，尚未发送问题…"
            }));
        }
    });
}
pub fn connection_failed() {
    mark(Phase::Connecting);
}
pub fn headers(status: u16, retry_after: Option<&str>) {
    let _ = RUN.try_with(|cell| {
        let mut run = cell.borrow_mut();
        if let Some(value) = run.value.as_mut() {
            value.http_status = Some(status);
            if status == 429 || status == 503 {
                value.retry_at = retry_after.and_then(|s| {
                    let now = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .ok()?
                        .as_secs() as i64;
                    s.trim()
                        .parse::<u64>()
                        .ok()
                        .and_then(|delay| i64::try_from(delay).ok())
                        .and_then(|delay| now.checked_add(delay))
                        .or_else(|| {
                            chrono::DateTime::parse_from_rfc2822(s)
                                .ok()
                                .map(|time| time.timestamp())
                        })
                        .filter(|time| chrono::DateTime::from_timestamp(*time, 0).is_some())
                });
            }
        }
    });
}
/// A chat may withhold deltas until source checks finish. A progress event is
/// still safe in that case. It must not start the visible first-token clock.
pub fn reasoning(app: Option<&tauri::AppHandle>, request_id: &str) {
    let emit = |app: &tauri::AppHandle| {
        let _ = app.emit("chat-status", crate::models::ChatStatusEvent {
            request_id: request_id.into(),
            stage: "reasoning".into(),
            detail: "模型正在思考，尚未返回正文…".into(),
        });
    };
    if let Some(app) = app {
        emit(app);
    } else {
        let _ = RUN.try_with(|cell| {
            let run = cell.borrow();
            if run.id == request_id {
                if let Some(app) = &run.app {
                    emit(app);
                }
            }
        });
    }
}
pub fn received_text() {
    let _ = RUN.try_with(|cell| {
        let mut run = cell.borrow_mut();
        let elapsed = run.dispatched.elapsed().as_millis() as u64;
        if let Some(value) = run.value.as_mut() {
            value.phase = Phase::Receiving;
            value.first_text_ms.get_or_insert(elapsed);
        }
    });
}
pub fn snapshot() -> Option<Diagnostic> {
    RUN.try_with(|cell| {
        let run = cell.borrow();
        let mut value = run.value.clone()?;
        value.elapsed_ms = run.accepted.elapsed().as_millis() as u64;
        Some(value)
    })
    .ok()
    .flatten()
}

//! Computer capabilities live here, not in the persisted run, model responses
//! or the IPC command surface. External clients never get a Host.
use super::*;
use crate::work_computer;
use serde_json::{json, Value};
use tauri_plugin_dialog::MessageDialogButtons;
use tokio::sync::oneshot;
mod ops;

#[derive(Default)]
struct Policy {
    epoch: u64,
    grants: HashMap<String, (String, String)>,
    running: HashMap<String, (String, Cancel)>,
}
static POLICY: LazyLock<Mutex<Policy>> = LazyLock::new(Default::default);
const DENIED: &str = "授权已失效或已停止，请核对当前状态。";
const UNCERTAIN: &str = "结果待核对";
impl Policy {
    fn revoke(&mut self, thread: &str) {
        self.epoch = self.epoch.wrapping_add(1);
        self.grants.retain(|t, _| !thread.is_empty() && t != thread);
        for (t, c) in self.running.values() {
            if thread.is_empty() || t == thread {
                c.store(true, Ordering::SeqCst)
            }
        }
    }
    fn valid(&self, thread: &str, token: &str) -> bool {
        self.grants.get(thread).is_some_and(|(id, _)| id == token)
    }
}
#[no_mangle]
pub extern "C" fn inkstone_work_emergency_stop() {
    if let Ok(mut p) = POLICY.lock() {
        p.revoke("")
    }
}
#[tauri::command]
pub(crate) fn work_access_revoke(thread_id: String) -> Res<()> {
    POLICY.lock().map_err(|_| BUSY)?.revoke(&thread_id);
    Ok(())
}
#[tauri::command]
pub(crate) async fn work_access_status() -> Res<Value> {
    if work_computer::locked() {
        inkstone_work_emergency_stop()
    }
    let mut active = POLICY
        .lock()
        .map_err(|_| BUSY)?
        .grants
        .keys()
        .cloned()
        .collect::<Vec<_>>();
    active.sort();
    Ok(
        json!({"active":active,"system":work_computer::status(),"supported":cfg!(target_os = "macos")}),
    )
}
fn approve<R: tauri::Runtime>(
    app: &AppHandle<R>,
    title: &str,
    text: String,
    button: &str,
) -> oneshot::Receiver<bool> {
    let (tx, rx) = oneshot::channel();
    app.dialog()
        .message(text)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(
            button.into(),
            "取消".into(),
        ))
        .show(move |ok| {
            let _ = tx.send(ok);
        });
    rx
}
pub(super) async fn authorize(app: &AppHandle, r: &Record) -> Res<String> {
    if !cfg!(target_os = "macos") {
        return Err("完整电脑授权当前仅支持 Mac。".into());
    }
    if r.run.read_only || !r.grant.is_empty() || work_computer::locked() {
        return Err(DENIED.into());
    }
    let thread = r.run.thread_id.clone();
    let dst = r.run.destination.as_ref().ok_or(SERVICE_CHANGED)?;
    let binding =
        files::hash(serde_json::to_vec(&(dst, r.authorization_generation)).map_err(|_| BUSY)?);
    let epoch = {
        let mut p = POLICY.lock().map_err(|_| BUSY)?;
        if let Some((token, old)) = p.grants.get(&thread) {
            if old == &binding {
                return Ok(token.clone());
            }
            p.revoke(&thread);
        }
        p.epoch
    };
    let message=format!("仅限本机当前工作对话。助手将可使用当前账户的文件（包括空间外）、网络、任意终端命令及获系统许可的应用，无需逐步确认。可能覆盖或删除文件、发送数据、操作已登录账户，且无法全部撤销。工具返回内容会交给 {} · {}。只对可信任务开启。\n\n锁屏、退出、切换空间或收回后失效。⌃⌥⌘. 紧急停止。系统验证仍需本人处理。\n\n当前目标：{}",dst.choice.model,dst.choice.address,r.run.goal.chars().take(220).collect::<String>());
    if !approve(app, "开启完全授权？", message, "了解风险并开启")
        .await
        .unwrap_or(false)
        || work_computer::locked()
    {
        return Err("已取消完全授权，未执行工作。".into());
    }
    let guard = work_computer::guard()?;
    let token = uid();
    {
        let mut p = POLICY.lock().map_err(|_| BUSY)?;
        if epoch != p.epoch {
            return Err(DENIED.into());
        }
        p.grants.insert(thread.clone(), (token.clone(), binding));
    }
    let check = token.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = guard;
        while POLICY.lock().is_ok_and(|p| p.valid(&thread, &check)) {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if work_computer::locked() {
                inkstone_work_emergency_stop();
                break;
            }
        }
    });
    Ok(token)
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Move {
    from: PathBuf,
    to: PathBuf,
    stamp: String,
}
fn conflicts(old: &Move, next: &Move) -> bool {
    let same = |a: &Path, b: &Path| {
        a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
    };
    same(&old.from, &next.from)
        || same(&old.from, &next.to)
        || same(&old.to, &next.from)
        || same(&old.to, &next.to)
}
#[derive(Default)]
struct Totals {
    reads: usize,
    writes: usize,
    failed: usize,
    check_browser: bool,
    check_desktop: bool,
    effects: std::collections::HashSet<String>,
}
pub(crate) struct Host {
    data: PathBuf,
    id: String,
    key: String,
    thread: String,
    token: Option<String>,
    cancel: Cancel,
    prompt: Box<dyn Fn(String) -> oneshot::Receiver<bool> + Send + Sync>,
    totals: Mutex<Totals>,
    read_only: bool,
    pub(crate) history: Vec<Value>,
}
impl Drop for Host {
    fn drop(&mut self) {
        self.cancel.store(true, Ordering::SeqCst);
        if let Ok(mut p) = POLICY.lock() {
            p.running.remove(&self.key);
        }
        work_computer::finish(&self.key)
    }
}
impl Host {
    pub(super) fn new<R: tauri::Runtime>(
        app: AppHandle<R>,
        data: &Path,
        r: &Record,
        cancel: Cancel,
        history: Vec<Value>,
    ) -> Res<Self> {
        let dst = r.run.destination.as_ref().ok_or(SERVICE_CHANGED)?;
        let service = format!("{} · {}", dst.choice.model, dst.choice.address);
        let title: String = r.run.goal.chars().take(128).collect();
        let host = Self {
            data: data.into(),
            id: r.run.id.clone(),
            key: r.generation.clone(),
            thread: r.run.thread_id.clone(),
            token: r.lease.clone(),
            cancel,
            history,
            read_only: r.run.read_only,
            totals: Default::default(),
            prompt: Box::new(move |desc| {
                approve(
                    &app,
                    "允许本次电脑操作？",
                    format!(
                        "目标：{title}\n\n{desc}\n\n仅批准本次操作。返回的内容会交给 {service}。"
                    ),
                    "仅允许这次",
                )
            }),
        };
        POLICY
            .lock()
            .map_err(|_| BUSY)?
            .running
            .insert(host.key.clone(), (host.thread.clone(), host.cancel.clone()));
        Ok(host)
    }
    fn valid(&self) -> Res<()> {
        if self.cancel.load(Ordering::SeqCst)
            || work_computer::locked()
            || self
                .token
                .as_ref()
                .is_some_and(|token| !POLICY.lock().is_ok_and(|p| p.valid(&self.thread, token)))
        {
            return Err(DENIED.into());
        }
        Ok(())
    }
    pub(crate) fn register(&self, tools: &mut Value) {
        let Some(list) = tools.as_array_mut() else {
            return;
        };
        list.push(json!({"type":"function","function":{"name":"system_storage","description":"实际读取本机启动盘容量与空闲字节，不访问文件。","parameters":{"type":"object","properties":{},"additionalProperties":false}}}));
        if !self.read_only {
            list.extend(ops::tools());
            list.extend(work_computer::tools());
        }
    }
    pub(crate) fn accepts(name: &str) -> bool {
        name.starts_with("desktop_")
            || name.starts_with("browser_")
            || name.starts_with("fs_")
            || matches!(name, "system_storage" | "terminal_run")
    }
    pub(crate) fn outcome(&self) -> &'static str {
        let t = self.totals.lock().unwrap();
        if t.failed > 0 || t.check_desktop || t.check_browser {
            if t.reads + t.writes > 0 {
                "partial"
            } else {
                "unverified"
            }
        } else if t.writes > 0 {
            "executed"
        } else if t.reads > 0 {
            "verified"
        } else {
            "answered"
        }
    }
    pub(crate) async fn call(
        &self,
        name: &str,
        args: &str,
        progress: &(impl Fn(String) + Send + Sync),
    ) -> Res<Value> {
        self.valid()?;
        let invalid = |reason: String| {
            self.totals.lock().unwrap().failed += 1;
            Ok(json!({"ok":false,"error":reason}))
        };
        let Ok(v) = serde_json::from_str::<Value>(args) else {
            return invalid("电脑操作参数无效，未执行。".into());
        };
        if name == "system_storage" {
            progress("读取启动磁盘容量".into());
            let d = tauri::async_runtime::spawn_blocking(storage::read)
                .await
                .map_err(|_| BUSY)??;
            change(&self.data, &self.id, |r| {
                if r.generation != self.key {
                    return Err(CHANGED.into());
                }
                r.run.storage = Some(d.clone());
                Ok(())
            })?;
            self.totals.lock().unwrap().reads += 1;
            return Ok(json!(d));
        }
        if self.read_only {
            return Err("仅分析模式不能操作电脑。".into());
        }
        let operation = match ops::Operation::parse(name, &v, &self.key) {
            Ok(op) => op,
            Err(e) => return invalid(e),
        };
        let label = operation.label();
        let write = operation.writes();
        if write {
            let sig = files::hash(serde_json::to_vec(&(name, &v)).map_err(|_| BUSY)?);
            if !self.totals.lock().unwrap().effects.insert(sig) {
                return Ok(
                    json!({"ok":false,"error":"本轮已尝试过同一操作。请读取实际结果，避免重复执行。"}),
                );
            }
        }
        if let ops::Operation::Move(candidate) = &operation {
            let record = get(&db(&self.data)?, &self.id)?;
            if record.moves.iter().any(|m| conflicts(m, candidate)) {
                self.totals.lock().unwrap().failed += 1;
                return Ok(
                    json!({"ok":false, "error":"本轮已移动过这个文件或占用了撤销所需的路径。请先核对结果，必要时下一轮再移动。"}),
                );
            }
        }
        let _guard = if self.token.is_none() {
            progress(format!("等待确认 · {label}"));
            let description = match operation.describe(&self.key) {
                Ok(text) => text,
                Err(e) => return invalid(e),
            };
            if !(self.prompt)(description).await.unwrap_or(false) {
                return Err("已取消这次操作，未继续执行。".into());
            }
            Some(work_computer::guard()?)
        } else {
            None
        };
        self.valid()?;
        change(&self.data, &self.id, |r| {
            if r.generation != self.key || r.run.status != "running" || !r.grant.is_empty() {
                return Err(CHANGED.into());
            }
            if write {
                r.computer_action = true;
                r.pending_action = label.into();
                r.run.outcome = "unverified".into()
            }
            r.run.note(format!("正在{label}"));
            Ok(())
        })?;
        self.valid()?;
        let cancel = self.cancel.clone();
        let key = self.key.clone();
        let result = tauri::async_runtime::spawn_blocking(move || operation.execute(&key, &cancel))
            .await
            .map_err(|_| "结果待核对，请检查目标。")?;
        let observed = match result {
            Ok((s, movement)) => {
                change(&self.data, &self.id, |r| {
                    // Preserve receipts even if Stop raced with the actual write.
                    if let Some(m) = movement {
                        if let Some(prior) = r
                            .moves
                            .iter_mut()
                            .find(|old| old.stamp == m.stamp && old.to == m.from)
                        {
                            prior.to = m.to;
                        } else {
                            r.moves.push(m);
                        }
                        r.run.undo_move = true;
                    }
                    if r.generation == self.key {
                        r.pending_action.clear();
                    }
                    r.run.note(format!(
                        "已{label} · {}",
                        if write {
                            "已收到操作回执"
                        } else {
                            "已读取"
                        }
                    ));
                    Ok(())
                })?;
                let mut t = self.totals.lock().unwrap();
                if write {
                    t.writes += 1
                } else {
                    t.reads += 1
                }
                match name {
                    "desktop_press" => t.check_desktop = true,
                    "browser_press" | "browser_open" => t.check_browser = true,
                    "desktop_observe" => t.check_desktop = false,
                    "browser_observe" => t.check_browser = false,
                    _ => {}
                }
                json!({"ok":true,"result":s})
            }
            Err(e) => {
                self.totals.lock().unwrap().failed += 1;
                if write && e.contains(UNCERTAIN) {
                    return Err(e);
                }
                change(&self.data, &self.id, |r| {
                    if r.generation == self.key {
                        r.pending_action.clear();
                    }
                    r.run.note(format!("{label}未完成，请检查目标状态。"));
                    Ok(())
                })?;
                json!({"ok":false,"error":e})
            }
        };
        self.valid()?;
        Ok(observed)
    }
}
#[tauri::command]
pub(crate) async fn work_undo_move(state: State<'_, AppState>, id: String) -> Res<Run> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let r = change(&data, &id, |r| {
            if !r.grant.is_empty()
                || !r.run.undo_move
                || !r.pending_action.is_empty()
                || matches!(r.run.status.as_str(), "running" | "applying" | "review")
            {
                return Err(CHANGED.into());
            }
            ops::undo(&r.moves)?;
            r.moves.clear();
            r.run.undo_move = false;
            r.run.note("已撤销移动并核对原位置");
            Ok(())
        })?;
        Ok(r.run)
    })
    .await
    .map_err(|_| BUSY)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn moves_do_not_consume_undo_paths() {
        let m = |from: &str, to: &str| Move {
            from: from.into(),
            to: to.into(),
            stamp: "1".into(),
        };
        assert!(conflicts(&m("a", "b"), &m("B", "c")));
        assert!(conflicts(&m("a", "b"), &m("d", "A")));
        assert!(!conflicts(&m("a", "b"), &m("c", "d")));
    }
    #[test]
    fn grant_is_scoped_and_revoke_stops_inflight() {
        let mut p = Policy::default();
        p.grants.insert("a".into(), ("x".into(), "service".into()));
        let cancelled = Arc::new(AtomicBool::new(false));
        p.running
            .insert("run".into(), ("a".into(), cancelled.clone()));
        assert!(p.valid("a", "x") && !p.valid("b", "x") && !p.valid("a", "y"));
        p.revoke("b");
        assert!(!cancelled.load(Ordering::SeqCst));
        p.revoke("a");
        assert!(cancelled.load(Ordering::SeqCst));
        assert!(!p.valid("a", "x"));
    }
}

//! Computer capabilities live here, not in the persisted run, model responses
//! or the IPC command surface. External clients never get a Host.
use super::*;
use crate::work_computer;
use serde_json::{json, Value};
use tauri_plugin_dialog::MessageDialogButtons;
use tokio::sync::oneshot;
pub(super) mod journal;
mod ops;
mod permission;
mod proof;
use proof::Totals;
use tauri::Manager;

#[derive(Default)]
struct Policy {
    epoch: u64,
    focused: String,
    grants: HashMap<String, (String, String)>,
    running: HashMap<String, (String, Cancel)>,
}
static POLICY: LazyLock<Mutex<Policy>> = LazyLock::new(Default::default);
const DENIED: &str = "授权已失效或已停止，请核对当前状态。";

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
/// A grant belongs only to the currently active desktop conversation.
pub(super) fn focus(thread: &str) -> Res<()> {
    let mut p = POLICY.lock().map_err(|_| BUSY)?;
    if p.focused != thread {
        p.epoch = p.epoch.wrapping_add(1);
        p.focused = thread.to_owned();
    }
    let stale: Vec<_> = p
        .grants
        .keys()
        .filter(|k| k.as_str() != thread)
        .cloned()
        .collect();
    for old in stale {
        p.revoke(&old);
    }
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
    cancel: &str,
) -> oneshot::Receiver<bool> {
    let (tx, rx) = oneshot::channel();
    app.dialog()
        .message(text)
        .title(title)
        .buttons(MessageDialogButtons::OkCancelCustom(
            button.into(),
            cancel.into(),
        ))
        .show(move |ok| {
            let _ = tx.send(ok);
        });
    rx
}
fn current_scope(state: &AppState, dst: &Destination, generation: u64) -> bool {
    state.workspace_generation.load(Ordering::SeqCst) == generation
        && Destination::current(state)
            .is_ok_and(|d| d.choice == dst.choice && d.binding == dst.binding)
}
pub(super) async fn authorize(app: &AppHandle, r: &Record) -> Res<String> {
    if !cfg!(target_os = "macos") {
        return Err("完整电脑授权当前仅支持 Mac。".into());
    }
    if r.run.built_in_only
        || crate::work_agent::local_only(&r.run.goal)
        || r.run.read_only
        || !r.grant.is_empty()
        || work_computer::locked()
    {
        return Err(DENIED.into());
    }
    let thread = r.run.thread_id.clone();
    let dst = r.run.destination.as_ref().ok_or(SERVICE_CHANGED)?;
    let generation = r.authorization_generation;
    if !current_scope(&app.state(), dst, generation) {
        return Err(SERVICE_CHANGED.into());
    }
    let binding =
        files::hash(serde_json::to_vec(&(dst, r.authorization_generation)).map_err(|_| BUSY)?);
    let epoch = {
        let mut p = POLICY.lock().map_err(|_| BUSY)?;
        if p.focused != thread {
            return Err(DENIED.into());
        }
        if let Some((token, old)) = p.grants.get(&thread) {
            if old == &binding {
                return Ok(token.clone());
            }
            p.revoke(&thread);
        }
        p.epoch
    };
    let locale = permission::copy(&r.locale);
    let message = locale.message(
        &format!("{} · {}", dst.choice.model, dst.choice.address),
        &crate::work_agent::preserve_tail(&r.run.goal, 220),
    );
    if !approve(app, locale.title, message, locale.allow, locale.cancel)
        .await
        .unwrap_or(false)
        || work_computer::locked()
    {
        return Err("已取消完全授权，未执行工作。".into());
    }
    if !current_scope(&app.state(), dst, generation) {
        return Err(SERVICE_CHANGED.into());
    }
    let guard = work_computer::guard()?;
    let token = uid();
    {
        let mut p = POLICY.lock().map_err(|_| BUSY)?;
        if epoch != p.epoch || p.focused != thread {
            return Err(DENIED.into());
        }
        p.grants.insert(thread.clone(), (token.clone(), binding));
    }
    let check = token.clone();
    let app = app.clone();
    let dst = dst.clone();
    tauri::async_runtime::spawn(async move {
        let _guard = guard;
        while POLICY.lock().is_ok_and(|p| p.valid(&thread, &check)) {
            tokio::time::sleep(Duration::from_millis(500)).await;
            if !current_scope(&app.state(), &dst, generation) {
                // The user may have stopped and reauthorized with a new
                // provider while this watchdog was asleep.
                if let Ok(mut p) = POLICY.lock() {
                    if p.valid(&thread, &check) {
                        p.revoke(&thread);
                    }
                }
                break;
            }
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
    isolated: bool,
    goal: String,
    same_service: Box<dyn Fn() -> bool + Send + Sync>,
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
        let service = permission::plain(&format!("{} · {}", dst.choice.model, dst.choice.address));
        let title = permission::plain(&crate::work_agent::preserve_tail(&r.run.goal, 128));
        let application = app.clone();
        let approved = dst.clone();
        let generation = r.authorization_generation;
        let locale = permission::copy(&r.locale);
        let host = Self {
            data: data.into(),
            id: r.run.id.clone(),
            key: r.generation.clone(),
            thread: r.run.thread_id.clone(),
            token: r.lease.clone(),
            cancel,
            history,
            read_only: r.run.read_only,
            goal: r.run.goal.clone(),
            isolated: !r.run.skill_id.is_empty()
                || r.run.built_in_only
                || crate::work_agent::local_only(&r.run.goal)
                || proof::material_only(r),
            same_service: Box::new(move || {
                current_scope(&application.state(), &approved, generation)
            }),
            totals: Default::default(),
            prompt: Box::new(move |desc| {
                approve(
                    &app,
                    locale.once,
                    format!(
                        "{} {title}\n\n{} {service}\n\n{desc}",
                        locale.goal, locale.service
                    ),
                    locale.single,
                    locale.cancel,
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
        if !(self.same_service)() {
            work_access_revoke(self.thread.clone())?;
            return Err(SERVICE_CHANGED.into());
        }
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
        if self.isolated {
            return;
        }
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
        self.totals.lock().unwrap().outcome(&self.goal)
    }
    pub(crate) fn missing(&self) -> Vec<&'static str> {
        self.totals.lock().unwrap().missing(&self.goal)
    }
    pub(crate) async fn call(
        &self,
        name: &str,
        args: &str,
        progress: &(impl Fn(String) + Send + Sync),
    ) -> Res<Value> {
        if self.isolated {
            return Err("本次工作仅使用授权资料，不允许使用电脑工具。".into());
        }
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
            self.totals.lock().unwrap().record(name, &v);
            return Ok(json!(d));
        }
        if self.read_only {
            return Err("仅分析模式不能操作电脑。".into());
        }
        let mut operation = match ops::Operation::parse(name, &v, &self.key) {
            Ok(op) => op,
            Err(e) => return invalid(e),
        };
        let label = operation.label();
        let write = operation.writes();
        if name == "browser_open" && self.totals.lock().unwrap().needs_page() {
            return invalid("请先核对刚打开的页面，再跳转其他页面。".into());
        }
        let view = self.totals.lock().unwrap().view(&self.key, name, &v);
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
        let cancel = self.cancel.clone();
        let key = self.key.clone();
        let data = self.data.clone();
        let id = self.id.clone();
        let tool = name.to_owned();
        // Keep dispatch and durable receipt handling inside the blocking task.
        // Dropping the async parent on Stop must not lose a late receipt.
        let result =
            tauri::async_runtime::spawn_blocking(move || -> Res<Result<String, ops::Fault>> {
                if cancel.load(Ordering::SeqCst) {
                    return Err(DENIED.into());
                }
                let movement = match operation.prepare() {
                    Ok(m) => m,
                    Err(e) => return Ok(Err(e.into())),
                };
                let worker = journal::Worker::new()?;
                let action_id = &worker.0;
                change(&data, &id, |r| {
                    if r.generation != key
                        || r.run.status != "running"
                        || !r.grant.is_empty()
                        || cancel.load(Ordering::SeqCst)
                    {
                        return Err(CHANGED.into());
                    }
                    if write {
                        journal::begin(r, action_id, &tool, label, movement, operation.target())?;
                    }
                    r.run.note(format!("正在{label}"));
                    Ok(())
                })?;
                let result = operation.execute(&key, &cancel).map(|(s, _)| s);
                change(&data, &id, |r| {
                    let state = match &result {
                        Ok(_) => journal::State::Verified,
                        Err(error) if error.uncertain() => journal::State::Unknown,
                        Err(_) => journal::State::Rejected,
                    };
                    if write {
                        if !journal::settle(r, action_id, state) {
                            return Ok(());
                        }
                    } else if r.generation != key {
                        return Ok(());
                    }
                    if state == journal::State::Verified {
                        if let Some(binding) = view.as_deref() {
                            journal::view(r, action_id, write, binding);
                        }
                    }
                    r.run.note(match state {
                        journal::State::Verified if write => format!("已{label} · 已收到操作回执"),
                        journal::State::Verified => format!("已{label} · 已读取"),
                        journal::State::Unknown => format!("{label}结果待核对，请勿重试。"),
                        _ => format!("{label}未完成。"),
                    });
                    Ok(())
                })?;
                Ok(result)
            })
            .await
            .map_err(|_| "电脑操作中断，请核对目标。")??;
        self.valid()?;
        match result {
            Ok(text) => {
                self.totals.lock().unwrap().record(name, &v);
                Ok(json!({"ok":true,"result":text}))
            }
            Err(e) if e.uncertain() => Err(e.message()),
            Err(e) => invalid(e.message()),
        }
    }
}
#[tauri::command]
pub(crate) async fn work_undo_move(state: State<'_, AppState>, id: String) -> Res<Run> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let r = change(&data, &id, |r| {
            journal::refresh(r);
            if !r.grant.is_empty()
                || !r.run.undo_move
                || !r.pending_action.is_empty()
                || matches!(r.run.status.as_str(), "running" | "applying" | "review")
            {
                return Err(CHANGED.into());
            }
            ops::undo(&r.moves)?;
            journal::undone(r);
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
    fn stopped_thread_waits_for_its_native_receipt_before_follow_up() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let mut previous = Record::default();
        previous.run.id = uid();
        previous.run.thread_id = previous.run.id.clone();
        previous.run.status = "running".into();
        previous.generation = uid();
        let id = previous.run.id.clone();
        let worker = journal::Worker::new().unwrap();
        journal::begin(
            &mut previous,
            &worker.0,
            "desktop_press",
            "点击",
            None,
            "A".into(),
        )
        .unwrap();
        insert(data, &previous).unwrap();
        interrupt(data, &id, "stop", None).unwrap();
        let mut next = Record::default();
        next.run.parent_id = id.clone();
        assert!(bind_parent(data, &mut next).is_err());
        let late = change(data, &id, |r| {
            assert!(journal::settle(r, &worker.0, journal::State::Verified));
            journal::view(r, &worker.0, true, "window-A");
            Ok(())
        })
        .unwrap();
        assert_eq!(late.run.status, "stopped");
        assert!(bind_parent(data, &mut next).is_err());
        change(data, &id, |r| {
            journal::view(r, "read", false, "window-A");
            Ok(())
        })
        .unwrap();
        assert!(bind_parent(data, &mut next).is_ok());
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

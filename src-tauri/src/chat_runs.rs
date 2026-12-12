//! In-process chat slots. SQLite owns the durable question and final candidate.
use crate::{
    models::{Settings, Workspace},
    AppState,
};
use std::{
    collections::{HashMap, VecDeque},
    future::Future,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tokio::sync::Notify;

const CAPACITY: usize = 2;
#[derive(Default)]
pub(crate) struct Runs(Mutex<Pool>);
#[derive(Default)]
struct Pool {
    jobs: HashMap<String, Entry>,
    waiting: VecDeque<String>,
}
struct Entry {
    conversation: String,
    active: bool,
    cancel: Arc<AtomicBool>,
    signal: Arc<Notify>,
}
pub(crate) struct Lease<'a> {
    runs: &'a Runs,
    was_queued: bool,
    id: String,
    cancel: Arc<AtomicBool>,
    signal: Arc<Notify>,
}
impl Runs {
    pub(crate) fn register(&self, id: &str, conversation: &str) -> Result<Lease<'_>, String> {
        let mut pool = self.0.lock().map_err(|_| "问答状态不可用")?;
        if pool.jobs.contains_key(id) || pool.jobs.values().any(|e| e.conversation == conversation)
        {
            return Err("此会话还有一个回答正在生成".into());
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let signal = Arc::new(Notify::new());
        pool.jobs.insert(
            id.to_owned(),
            Entry {
                conversation: conversation.to_owned(),
                active: false,
                cancel: cancel.clone(),
                signal: signal.clone(),
            },
        );
        pool.waiting.push_back(id.to_owned());
        pool.admit();
        Ok(Lease {
            runs: self,
            was_queued: pool.waiting.iter().any(|queued| queued == id),
            id: id.to_owned(),
            cancel,
            signal,
        })
    }
    pub(crate) fn cancel(&self, id: &str) {
        if let Ok(pool) = self.0.lock() {
            if let Some(entry) = pool.jobs.get(id) {
                entry.cancel.store(true, Ordering::SeqCst);
                entry.signal.notify_one();
            }
        }
    }
}
impl Pool {
    fn admit(&mut self) {
        let slots = CAPACITY.saturating_sub(self.jobs.values().filter(|e| e.active).count());
        for _ in 0..slots {
            let Some(id) = self.waiting.pop_front() else {
                break;
            };
            if let Some(e) = self.jobs.get_mut(&id) {
                e.active = true;
                e.signal.notify_one();
            }
        }
    }
}
impl Lease<'_> {
    pub(crate) async fn ready(&self, mut report: impl FnMut(usize)) -> Result<(), String> {
        loop {
            let notified = self.signal.notified();
            if self.cancel.load(Ordering::SeqCst) {
                return Err("已停止生成".into());
            }
            {
                let pool = self.runs.0.lock().map_err(|_| "问答状态不可用")?;
                if pool.jobs.get(&self.id).is_some_and(|e| e.active) {
                    return Ok(());
                }
                if let Some(pos) = pool.waiting.iter().position(|id| id == &self.id) {
                    report(pos + pool.jobs.values().filter(|entry| entry.active).count());
                }
            }
            notified.await;
        }
    }
    pub(crate) async fn ready_for(
        &self,
        state: &AppState,
        started: &crate::assistant::Started,
        owner: &str,
        report: impl FnMut(usize),
    ) -> Result<(), String> {
        let stamp = || queued_sources(state, started, owner);
        let before = self.was_queued.then(stamp).transpose()?;
        self.ready(report).await?;
        if let Some(before) = before {
            if before != stamp()?
                || config_digest(&crate::settings(state)?)? != config_digest(&settings(state)?)?
            {
                return Err("排队期间模型设置或资料已变化，请核对后重试。".into());
            }
        }
        Ok(())
    }
    pub(crate) async fn observe<T>(
        &self,
        state: &AppState,
        operation: impl Future<Output = T>,
    ) -> T {
        let frozen_settings = crate::settings(state);
        let workspace = state.workspace.lock().ok().and_then(|w| w.clone());
        let generation = state.workspace_generation.load(Ordering::SeqCst);
        CURRENT
            .scope(
                Context {
                    workspace,
                    generation,
                    frozen_settings,
                    cancel: self.cancel.clone(),
                },
                operation,
            )
            .await
    }
}
impl Drop for Lease<'_> {
    fn drop(&mut self) {
        if let Ok(mut pool) = self.runs.0.lock() {
            pool.jobs.remove(&self.id);
            pool.waiting.retain(|id| id != &self.id);
            pool.admit();
            for id in &pool.waiting {
                if let Some(e) = pool.jobs.get(id) {
                    e.signal.notify_one();
                }
            }
        }
    }
}
struct Context {
    frozen_settings: Result<Settings, String>,
    cancel: Arc<AtomicBool>,
    workspace: Option<Workspace>,
    generation: u64,
}
tokio::task_local! { static CURRENT: Context; }
pub(crate) fn cancel(state: &AppState) -> Arc<AtomicBool> {
    CURRENT
        .try_with(|ctx| ctx.cancel.clone())
        .unwrap_or_else(|_| state.cancel_chat.clone())
}
pub(crate) fn generation(state: &AppState) -> u64 {
    CURRENT
        .try_with(|ctx| ctx.generation)
        .unwrap_or_else(|_| state.workspace_generation.load(Ordering::SeqCst))
}
pub(crate) fn workspace() -> Option<Option<Workspace>> {
    CURRENT.try_with(|ctx| ctx.workspace.clone()).ok()
}

pub(crate) fn settings(state: &AppState) -> Result<Settings, String> {
    CURRENT
        .try_with(|ctx| ctx.frozen_settings.clone())
        .unwrap_or_else(|_| crate::settings(state))
}
fn config_digest(value: &Settings) -> Result<String, String> {
    serde_json::to_vec(value)
        .map(crate::files::hash)
        .map_err(|e| e.to_string())
}

fn queued_sources(
    state: &AppState,
    started: &crate::assistant::Started,
    owner: &str,
) -> Result<String, String> {
    use crate::{assistant, files, library, space_rules};
    use std::{fs, path::PathBuf};
    let data = &state.data_dir;
    let mut paths: Vec<(PathBuf, String, String)> = Vec::new();
    let selection = started.sources.as_ref();
    let project = selection.and_then(|s| s.project_id.as_deref());
    let rule_owner = project
        .map(|p| format!("managed:{p}"))
        .unwrap_or_else(|| owner.to_owned());
    let revision = space_rules::settings_snapshot(data, &rule_owner)?.revision;
    let detailed = started.scope.is_some() || selection.is_some_and(|s| !s.document_ids.is_empty());
    let workspace = if owner == assistant::GENERAL_OWNER {
        None
    } else {
        Some(crate::workspace(state)?)
    };
    let managed = project.map(str::to_owned).or_else(|| {
        workspace
            .as_ref()
            .and_then(|w| library::project_at_root(data, &w.root))
    });
    if let Some(project) = managed {
        let root = library::project_root(data, &project)?;
        let view = library::list(data)?;
        for doc in view
            .documents
            .iter()
            .filter(|d| d.project_id == project && d.status == "ready")
        {
            if started.scope.as_ref().is_some_and(|p| p != &doc.path)
                || selection.is_some_and(|s| {
                    !s.document_ids.is_empty() && !s.document_ids.contains(&doc.id)
                })
            {
                continue;
            }
            paths.push((root.clone(), doc.path.clone(), doc.id.clone()));
        }
    } else if let Some(ws) = workspace {
        if let Some(path) = &started.scope {
            paths.push((ws.root, path.clone(), String::new()));
        } else {
            let mut tree = files::list_tree(&ws.root)?;
            while let Some(entry) = tree.pop() {
                if entry.directory {
                    tree.extend(entry.children);
                } else {
                    paths.push((ws.root.clone(), entry.path, String::new()));
                }
            }
        }
    }
    let mut stamps = Vec::with_capacity(paths.len());
    for (root, path, id) in paths {
        let local = files::resolve(&root, &path, false)?;
        let meta = fs::metadata(&local).map_err(|_| "排队资料无法读取")?;
        let content = if detailed && files::supported(&local) && meta.len() <= files::MAX_FILE {
            Some(files::hash(files::read_text(&local)?))
        } else {
            None
        };
        stamps.push((id, path, meta.len(), meta.modified().ok(), content));
    }
    stamps.sort();
    serde_json::to_vec(&(revision, stamps))
        .map(files::hash)
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn one_hundred_out_of_order_completions_and_independent_stops() {
        let pool = Runs::default();
        for round in 0..100 {
            let a = pool.register("A", "a").unwrap();
            let b = pool.register("B", "b").unwrap();
            let c = pool.register("C", "c").unwrap();
            let d = pool.register("D", "d").unwrap();
            assert!(pool.register("E", "a").is_err());
            a.ready(|_| panic!("A queued")).await.unwrap();
            b.ready(|_| panic!("B queued")).await.unwrap();
            assert_eq!(pool.0.lock().unwrap().waiting, ["C", "D"]);
            let (early, late) = if round % 2 == 0 { (a, b) } else { (b, a) };
            drop(early);
            c.ready(|_| panic!("C should have entered")).await.unwrap();
            pool.cancel("D");
            assert!(d.ready(|_| {}).await.is_err());
            drop(d);
            pool.cancel(&late.id);
            assert!(late.cancel.load(Ordering::SeqCst));
            assert!(!c.cancel.load(Ordering::SeqCst));
            drop(late);
            drop(c);
            assert!(pool.0.lock().unwrap().jobs.is_empty());
        }
    }
}

//! A local work journal. Models can suggest drafts only. The host owns all
//! capabilities, approval revisions, execution and verification.
use crate::{files, AppState};
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

pub(crate) mod changes;
mod effects;
#[cfg(test)]
mod integration;
pub(crate) mod recipes;
#[cfg(test)]
mod tests;
type Res<T> = Result<T, String>;
const CHANGED: &str = "工作已更新，请刷新后再试。";
const BUSY: &str = "暂时无法读取工作记录，请稍后重试。";
const TYPES: [&str; 4] = ["report", "task", "event", "desktop"];
fn uid() -> String {
    uuid::Uuid::new_v4().to_string()
}
fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
static SESSION: LazyLock<String> = LazyLock::new(uid);
static PICKS: LazyLock<Mutex<HashMap<String, Source>>> = LazyLock::new(Default::default);
type Cancel = Arc<AtomicBool>;
static CANCEL: LazyLock<Mutex<HashMap<String, Cancel>>> = LazyLock::new(Default::default);

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Item {
    pub kind: String,
    pub title: String,
    pub body: String,
    pub start: String,
    pub end: String,
    pub state: String,
    pub receipt: String,
    pub references: Vec<usize>,
}
// Only the visible service identity crosses IPC. Resolve the credential binding
// from the backend, and validate it again when the worker acquires its model.
#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ModelChoice {
    model: String,
    address: String,
    reference: Option<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Destination {
    #[serde(flatten)]
    choice: ModelChoice,
    name: String,
    binding: String,
}
const SERVICE_CHANGED: &str = "问答服务已变化，请核对默认模型和服务后重试。";
impl Destination {
    fn current(state: &AppState) -> Res<Self> {
        let cfg = crate::work_agent::selected(state)?;
        let settings = crate::settings(state)?;
        let catalog = crate::model_catalog::Catalog::current(&state.data_dir, &settings)?;
        let (service, model) = catalog.selected("chat").ok_or(SERVICE_CHANGED)?;
        let current = Self {
            choice: ModelChoice {
                model: model.id.clone(),
                address: service.address.clone(),
                reference: Some(model.reference.clone()),
            },
            name: service.name.clone(),
            binding: files::hash(&service.credential_slot),
        };
        current.check(&cfg)?;
        Ok(current)
    }
    pub(crate) fn check(&self, cfg: &crate::models::Provider) -> Res<()> {
        if cfg.model != self.choice.model
            || cfg.base_url != self.choice.address
            || files::hash(cfg.key_slot.as_deref().unwrap_or("chat")) != self.binding
        {
            return Err(SERVICE_CHANGED.into());
        }
        Ok(())
    }
    fn approved(
        state: &AppState,
        shown: Option<&ModelChoice>,
        original: Option<&Self>,
    ) -> Res<Self> {
        let current = Self::current(state)?;
        if shown != Some(&current.choice)
            || original.is_some_and(|old| old.choice != current.choice)
        {
            return Err(SERVICE_CHANGED.into());
        }
        if original.is_some_and(|old| old.binding != current.binding) {
            return Err("原服务凭据已更换，请重新创建工作并核对材料。".into());
        }
        Ok(current)
    }
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Run {
    #[serde(default)]
    destination: Option<Destination>,
    #[serde(default)]
    watching: bool,
    #[serde(default)]
    duplicates: Vec<usize>,
    desktop_ready: bool,
    id: String,
    revision: u64,
    goal: String,
    created: u64,
    updated: u64,
    status: String,
    log: Vec<String>,
    full: bool,
    auto: Vec<String>,
    web: bool,
    read_only: bool,
    answer: String,
    error: String,
    items: Vec<Item>,
    sources: Vec<String>,
    #[serde(default)]
    evidence: Vec<crate::work_agent::Evidence>,
    external: String,
}
impl Run {
    fn note(&mut self, s: impl AsRef<str>) {
        if self.log.len() >= 48 {
            self.log.remove(0);
        }
        self.log.push(s.as_ref().chars().take(240).collect());
    }
    fn disarm(&mut self) {
        self.full = false;
        self.auto.clear();
    }
    fn finish(&mut self, status: &str) {
        self.status = status.into();
        self.disarm();
    }
}
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct Input {
    destination: Option<ModelChoice>,
    goal: String,
    files: Vec<String>,
    context: String,
    research: crate::work_agent::Research,
    web: bool,
    read_only: bool,
    full: bool,
    auto: Vec<String>,
    zone: String,
}
#[derive(Clone, Serialize, Deserialize)]
struct Source {
    path: PathBuf,
    hash: String,
}
#[derive(Serialize)]
pub(crate) struct Pick {
    id: String,
    name: String,
    size: usize,
}
#[derive(Default, Serialize, Deserialize)]
struct Record {
    #[serde(default)]
    changes: changes::Ledger,
    run: Run,
    session: String,
    #[serde(default)]
    authorization_generation: u64,
    generation: String,
    context: String,
    #[serde(default)]
    research: crate::work_agent::Research,
    zone: String,
    inputs: Vec<Source>,
    grant: String,
    #[serde(default)]
    external_refs: Vec<(String, String)>,
    ops: Vec<String>,
    destinations: HashMap<usize, PathBuf>,
}
impl Record {
    fn new(input: Input, inputs: Vec<Source>) -> Res<Self> {
        input.research.validate()?;
        let goal = input.goal.trim().to_string();
        if goal.is_empty()
            || goal.chars().count() > 8000
            || input.context.chars().count() > 64000
            || inputs.len() > 5
        {
            return Err("请缩短目标或减少材料。".into());
        }
        if input.zone.parse::<chrono_tz::Tz>().is_err() {
            return Err("本机时区无法识别。".into());
        }
        let full = input.full && !input.read_only;
        if full
            && (input.auto.is_empty()
                || input.auto.len() > 4
                || input.auto.iter().any(|k| !TYPES.contains(&k.as_str())))
        {
            return Err("请选择本次允许的操作。".into());
        }
        let time = now();
        let mut r = Self {
            run: Run {
                id: uid(),
                goal,
                created: time,
                updated: time,
                revision: 1,
                status: "running".into(),
                full,
                auto: if full { input.auto } else { vec![] },
                web: input.web,
                read_only: input.read_only,
                ..Default::default()
            },
            session: SESSION.clone(),
            generation: uid(),
            zone: input.zone,
            context: input.context,
            research: input.research,
            inputs,
            ..Default::default()
        };
        r.run.note("已收到目标");
        Ok(r)
    }
    // A space change consumes the automatic grant, even when the user returns
    // to the same path. Manual review can issue a fresh, single-use grant.
    fn write_scope<'a>(
        &self,
        state: &'a AppState,
    ) -> Res<std::sync::MutexGuard<'a, Option<crate::models::Workspace>>> {
        self.research.scope(state)?;
        self.research.verify(&state.data_dir, &self.run.evidence)?;
        self.materials()?;
        let guard = state.workspace.lock().map_err(|_| BUSY)?;
        if self.authorization_generation != state.workspace_generation.load(Ordering::SeqCst) {
            return Err("空间已切换，请重新核对本次操作。".into());
        }
        Ok(guard)
    }
    fn materials(&self) -> Res<Vec<(String, String)>> {
        let mut out = vec![];
        if !self.context.is_empty() {
            out.push(("本次选段".into(), self.context.clone()))
        }
        for s in &self.inputs {
            let text = read_text(&s.path)?;
            if files::hash(&text) != s.hash {
                return Err("所选文件已更改，请重新选择材料并新建工作。".into());
            }
            out.push((name(&s.path), text));
        }
        Ok(out)
    }
    fn verify_external(&self, data: &Path) -> Res<()> {
        if self.grant.is_empty() {
            return Ok(());
        }
        crate::external_access::grants::active(data, &self.grant)?;
        if self.external_refs.is_empty() {
            // Older queued excerpts have no trustworthy document binding.
            if self.context.is_empty() {
                return Ok(());
            }
            return Err("旧版外部工作无法核对原文，请通过原连接重新提交。".into());
        }
        crate::external_access::verify_work_sources(data, &self.grant, &self.external_refs)
            .map_err(|_| "外部工作材料已变化或不在授权范围内，请通过原连接重新提交。".into())
    }
    fn recover(&mut self) -> bool {
        if self.session == *SESSION {
            return false;
        }
        self.session = SESSION.clone();
        self.run.disarm();
        self.run.desktop_ready = false;
        match self.run.status.as_str() {
            "running" => self.run.status = "paused".into(),
            "applying" | "review" => self.run.status = "review".into(),
            // Editing a local paused goal needs the current session too.
            "paused" | "failed" => return self.grant.is_empty() && self.run.items.is_empty(),
            _ => return false,
        }
        self.run
            .note("上次工作已中断，自动执行权限已收回。请核对后继续。");
        true
    }
}
fn db(data: &Path) -> Res<Connection> {
    let db = Connection::open(data.join("work-runs.sqlite3")).map_err(|_| BUSY)?;
    db.busy_timeout(Duration::from_secs(2)).map_err(|_| BUSY)?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, updated INTEGER NOT NULL, owner TEXT NOT NULL, record TEXT NOT NULL); CREATE INDEX IF NOT EXISTS runs_by_update ON runs(updated DESC)").map_err(|_|BUSY)?;
    Ok(db)
}
fn insert(data: &Path, r: &Record) -> Res<()> {
    let mut db = db(data)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| BUSY)?;
    insert_with(&tx, r)?;
    tx.commit().map_err(|_| BUSY).map_err(String::from)
}
fn insert_with(tx: &Connection, r: &Record) -> Res<()> {
    let count:i64=tx.query_row("SELECT count(*) FROM runs WHERE owner=? AND json_extract(record,'$.run.status') IN ('running','paused','review','applying')",[&r.grant],|row|row.get(0)).map_err(|_|BUSY)?;
    if count >= if r.grant.is_empty() { 64 } else { 10 } {
        return Err("有太多未完成的工作，请先停止部分工作。".into());
    }
    tx.execute(
        "INSERT INTO runs VALUES(?,?,?,?)",
        params![
            r.run.id,
            r.run.updated,
            r.grant,
            serde_json::to_string(r).map_err(|_| BUSY)?
        ],
    )
    .map_err(|_| BUSY)?;
    Ok(())
}
fn get(c: &Connection, id: &str) -> Res<Record> {
    let s: String = c
        .query_row("SELECT record FROM runs WHERE id=?", [id], |r| r.get(0))
        .map_err(|_| CHANGED)?;
    serde_json::from_str(&s).map_err(|_| BUSY.into())
}
fn change(data: &Path, id: &str, f: impl FnOnce(&mut Record) -> Res<()>) -> Res<Record> {
    let mut db = db(data)?;
    let tx = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|_| BUSY)?;
    let mut r = get(&tx, id)?;
    f(&mut r)?;
    r.run.revision += 1;
    r.run.updated = now().max(r.run.updated.saturating_add(1));
    tx.execute(
        "UPDATE runs SET record=?,updated=? WHERE id=?",
        params![
            serde_json::to_string(&r).map_err(|_| BUSY)?,
            r.run.updated,
            id
        ],
    )
    .map_err(|_| BUSY)?;
    tx.commit().map_err(|_| BUSY)?;
    Ok(r)
}
fn list(data: &Path) -> Res<Vec<Run>> {
    let c = db(data)?;
    let mut q = c
        .prepare("SELECT record FROM runs WHERE id IN (SELECT id FROM runs ORDER BY updated DESC,rowid DESC LIMIT 100)
            OR json_extract(record,'$.run.status') IN ('running','applying','review','paused')
            OR json_extract(record,'$.run.watching')=1 OR json_extract(record,'$.changes.pending') IS NOT NULL
            ORDER BY updated DESC,rowid DESC")
        .map_err(|_| BUSY)?;
    let records = q
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|_| BUSY)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| BUSY)?;
    drop(q);
    let mut out = vec![];
    for value in records {
        let mut r: Record = serde_json::from_str(&value).map_err(|_| BUSY)?;
        let id = r.run.id.clone();
        if r.recover() {
            r = change(data, &id, |r| {
                r.recover();
                Ok(())
            })?
        }
        out.push(r.run);
    }
    Ok(out)
}
#[tauri::command]
pub(crate) async fn work_list(state: State<'_, AppState>) -> Res<Vec<Run>> {
    let d = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || list(&d))
        .await
        .map_err(|_| BUSY)?
}

// Poll only the active jobs. History and large evidence snapshots are fetched
// on focus, or if any active job actually changed.
#[tauri::command]
pub(crate) async fn work_poll(
    state: State<'_, AppState>,
    known: Vec<(String, u64)>,
) -> Res<Option<Vec<Run>>> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let c = db(&data)?;
        for (id, stamp) in known {
            if c.query_row("SELECT updated FROM runs WHERE id=?", [id], |row| {
                row.get::<_, u64>(0)
            })
            .ok()
                != Some(stamp)
            {
                return list(&data).map(Some);
            }
        }
        Ok(None)
    })
    .await
    .map_err(|_| BUSY)?
}

fn name(path: &Path) -> String {
    path.file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned()
}
fn read_text(path: &Path) -> Res<String> {
    use std::io::Read;
    let err = "请选择不超过 256 KiB 的 UTF-8 普通文本（md、txt 或 csv）。";
    if !matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .unwrap_or("")
            .to_lowercase()
            .as_str(),
        "md" | "txt" | "csv"
    ) || path.canonicalize().ok().as_deref() != Some(path)
        || !path.is_file()
    {
        return Err(err.into());
    }
    let file = std::fs::File::open(path).map_err(|_| err)?;
    let mut s = String::new();
    file.take(262145).read_to_string(&mut s).map_err(|_| err)?;
    if s.len() > 262144 || s.contains('\0') {
        return Err(err.into());
    }
    Ok(s)
}
#[tauri::command]
pub(crate) async fn work_pick_files(app: AppHandle) -> Res<Vec<Pick>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("文本材料", &["txt", "md", "csv"])
        .pick_files(move |files| {
            let _ = tx.send(files);
        });
    let paths = rx.await.map_err(|_| "未能选择文件")?.unwrap_or_default();
    if paths.len() > 5 {
        return Err("每次最多选择 5 个文件。".into());
    }
    let mut out = vec![];
    for p in paths {
        let raw = p.into_path().map_err(|_| "请选本机文件")?;
        if raw.is_symlink() {
            return Err("请直接选择原文件。".into());
        }
        let path = raw.canonicalize().map_err(|_| "找不到所选文件")?;
        let text = read_text(&path)?;
        let id = uid();
        out.push(Pick {
            id: id.clone(),
            name: name(&path),
            size: text.len(),
        });
        let mut picks = PICKS.lock().map_err(|_| BUSY)?;
        if picks.len() >= 256 {
            picks.clear()
        }
        picks.insert(
            id,
            Source {
                path,
                hash: files::hash(&text),
            },
        );
    }
    Ok(out)
}
async fn confirm(app: &AppHandle, r: &Run) -> Res<()> {
    use tauri_plugin_dialog::MessageDialogButtons;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let types = r
        .auto
        .iter()
        .map(|k| match k.as_str() {
            "report" => "保存报告",
            "desktop" => "填入所选文本编辑窗口",
            "task" => "添加个人任务",
            _ => "添加个人日程",
        })
        .collect::<Vec<_>>()
        .join("、");
    app.dialog().message(format!("允许自动执行「{types}」。模型可能出错，已完成的操作会保留。保存位置和目标窗口仍由你选择。结束、暂停或撤回后失效。\n\n本次目标：{}",r.goal.chars().take(180).collect::<String>())).title("授权本次工作自动执行？").buttons(MessageDialogButtons::OkCancel).show(move|ok|{let _=tx.send(ok);});
    if !rx.await.unwrap_or(false) {
        return Err("已取消授权，未启动工作。".into());
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn work_create(
    state: State<'_, AppState>,
    app: AppHandle,
    input: Input,
) -> Res<Run> {
    let sources = {
        let picks = PICKS.lock().map_err(|_| BUSY)?;
        input
            .files
            .iter()
            .map(|k| picks.get(k).cloned().ok_or("请重新选择材料。"))
            .collect::<Result<Vec<_>, _>>()?
    };
    let destination = Destination::approved(&state, input.destination.as_ref(), None)?;
    let mut r = Record::new(input, sources)?;
    r.run.destination = Some(destination);
    r.authorization_generation = state.workspace_generation.load(Ordering::SeqCst);
    r.research.scope(&state)?;
    r.research.verify(&state.data_dir, &[])?;
    if r.run.full {
        confirm(&app, &r.run).await?;
        drop(r.write_scope(&state)?);
        r.run.note("已授权本次工作自动执行选定操作");
    }
    let data = state.data_dir.clone();
    insert(&data, &r)?;
    let run = r.run.clone();
    launch(app, data, r);
    Ok(run)
}

// External tools live in other processes. Their stop operations cannot wake
// CANCEL, so both queued and in-flight requests must observe durable state.
pub(crate) struct ExternalRun<'a> {
    data: &'a Path,
    id: &'a str,
    generation: &'a str,
    grant: &'a str,
}

impl ExternalRun<'_> {
    fn current(&self) -> Res<Record> {
        crate::external_access::grants::active(self.data, self.grant)?;
        let c = Connection::open_with_flags(
            self.data.join("work-runs.sqlite3"),
            rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .map_err(|_| BUSY)?;
        let current = get(&c, self.id)?;
        if current.generation != self.generation
            || current.run.status != "running"
            || current.grant != self.grant
        {
            return Err(CHANGED.into());
        }
        Ok(current)
    }

    // Model::check runs after waiting for a slot and immediately before
    // each request. The cancellation timer need only poll durable state.
    pub(crate) fn check(&self) -> Res<()> {
        self.current()?.verify_external(self.data)
    }

    pub(crate) async fn interrupted(&self) -> String {
        loop {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if let Err(err) = self.current() {
                return err;
            }
        }
    }
}

fn launch<R: tauri::Runtime>(app: AppHandle<R>, data: PathBuf, r: Record) {
    let cancel = Arc::new(AtomicBool::new(false));
    let key = r.generation.clone();
    CANCEL.lock().unwrap().insert(key.clone(), cancel.clone());
    tauri::async_runtime::spawn(async move {
        let id = &r.run.id;
        let progress = |s: String| {
            let _ = change(&data, id, |cur| {
                if cur.generation != key || cur.run.status != "running" {
                    cancel.store(true, Ordering::Release);
                    return Err(CHANGED.into());
                }
                cur.run.note(s);
                Ok(())
            });
        };
        let mut local_refs = Vec::new();
        let result = async {
            let materials = r.materials()?;
            local_refs = changes::local_references(&materials, r.inputs.len());
            let external = (!r.grant.is_empty()).then_some(ExternalRun {
                data: &data,
                id,
                generation: &key,
                grant: &r.grant,
            });
            if get(&db(&data)?, id)?.generation != key {
                return Err(CHANGED.into());
            }
            tokio::time::timeout(
                Duration::from_secs(610),
                crate::work_agent::run(
                    app.clone(),
                    r.run.goal.clone(),
                    materials,
                    r.run.web,
                    r.run.read_only,
                    r.zone.clone(),
                    cancel.clone(),
                    external.as_ref(),
                    &r.research,
                    r.run.destination.as_ref().ok_or(SERVICE_CHANGED)?,
                    progress,
                ),
            )
            .await
            .map_err(|_| "本次工作超时，可以重新开始。")?
        }
        .await;
        CANCEL.lock().unwrap().remove(&key);
        let updated = change(&data, id, |cur| {
            if cur.generation != key || cur.run.status != "running" {
                return Err(CHANGED.into());
            }
            let result = result.and_then(|draft| {
                cur.verify_external(&data)?;
                if !cur.run.read_only {
                    effects::validate(&draft.items, &cur.zone)?;
                }
                Ok(draft)
            });
            let run = &mut cur.run;
            match result {
                Err(e) => {
                    run.finish("failed");
                    run.error = e;
                    run.note("工作未完成");
                }
                Ok(draft) => {
                    run.answer = draft.answer;
                    run.sources = draft.sources;
                    run.evidence = draft.evidence;
                    cur.changes.local_refs = local_refs;
                    if !run.read_only {
                        run.items = draft.items;
                    }
                    for item in &mut run.items {
                        item.state = "pending".into();
                        item.receipt.clear();
                        cur.ops.push(uid());
                    }
                    if draft.review_incomplete {
                        run.disarm();
                        run.error = "独立复核未完整返回，请核对依据。本次不会自动写入。".into();
                        run.note("复核不完整，已关闭自动执行");
                    }
                    if run.items.is_empty() {
                        run.finish("done");
                        run.note("已完成查证");
                    } else {
                        if (!run.sources.is_empty() || !cur.research.space.is_empty())
                            && run.items.iter().any(|item| item.references.is_empty())
                        {
                            run.note("部分草稿未标明依据，请逐项核对。");
                            run.disarm();
                        }
                        match effects::duplicates(&data, run, &cur.zone) {
                            Ok(indices) if !indices.is_empty() => {
                                run.duplicates = indices;
                                run.disarm();
                                run.note("发现同名同时间的事项，已暂停自动执行。");
                            }
                            Err(_) => {
                                run.disarm();
                                run.note("暂时无法排除重复，请先核对草稿。");
                            }
                            _ => {}
                        }
                        if !run.items.iter().all(|i| run.auto.contains(&i.kind)) {
                            run.disarm();
                        }
                        run.status = "review".into();
                        run.note("已生成草稿");
                    }
                }
            }
            Ok(())
        });
        if let Ok(cur) = updated {
            if cur.run.full && cur.run.status == "review" {
                let indices = (0..cur.run.items.len()).collect();
                if let Err(error) = apply(&app, &data, id, cur.run.revision, indices).await {
                    let _ = change(&data, id, |r| {
                        if r.run.status != "review" || r.run.revision != cur.run.revision {
                            return Err(CHANGED.into());
                        }
                        r.run.disarm();
                        r.run.error = error;
                        Ok(())
                    });
                }
            }
        }
    });
}
fn interrupt(data: &Path, id: &str, action: &str, owner: Option<&str>) -> Res<Record> {
    let mut key = String::new();
    let r = change(data, id, |r| {
        if owner.is_some_and(|o| o != r.grant) {
            return Err(CHANGED.into());
        }
        key = r.generation.clone();
        let run = &mut r.run;
        match action {
            "pause" if run.status == "applying" => {
                run.finish("review");
                run.note("已暂停写入。请核对已完成项，再调整剩余操作。");
            }
            "pause" if run.status == "running" => {
                run.finish("paused");
                run.note("已暂停，继续时将重新查证。");
            }
            "stop"
                if matches!(
                    run.status.as_str(),
                    "running" | "paused" | "applying" | "review"
                ) =>
            {
                run.finish("stopped");
                run.note("已停止，已完成的操作保留。");
            }
            "revoke" if run.full || run.desktop_ready => {
                run.disarm();
                if run.status == "applying" {
                    run.status = "review".into();
                }
                run.note("自动执行已关闭");
            }
            _ => return Err(CHANGED.into()),
        }
        if run.status != "running" {
            r.generation = uid();
        }
        r.run.desktop_ready = false;
        Ok(())
    })?;
    if r.run.status != "running" {
        if let Some(c) = CANCEL.lock().unwrap().remove(&key) {
            c.store(true, Ordering::Release);
        }
    }
    if owner.is_none() {
        crate::work_desktop::stop();
    }
    Ok(r)
}
#[tauri::command]
pub(crate) async fn work_control<R: tauri::Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    id: String,
    action: String,
    destination: Option<ModelChoice>,
) -> Res<Run> {
    let data = &state.data_dir;
    match action.as_str() {
        "resume" => {
            let r = change(data, &id, |r| {
                if !matches!(r.run.status.as_str(), "paused" | "failed") || !r.run.items.is_empty()
                {
                    return Err(CHANGED.into());
                }
                r.verify_external(data)?;
                // Legacy runs and new external requests have no original binding.
                // Only an explicit resume for the displayed service can create it.
                r.run.destination = Some(Destination::approved(
                    &state,
                    destination.as_ref(),
                    r.run.destination.as_ref(),
                )?);
                r.research.scope(&state)?;
                r.research.verify(data, &r.run.evidence)?;
                r.materials()?;
                r.run.finish("running");
                r.run.error.clear();
                r.generation = uid();
                r.session = SESSION.clone();
                r.run.note("开始重新查证");
                Ok(())
            })?;
            let run = r.run.clone();
            launch(app, data.clone(), r);
            Ok(run)
        }
        "skipDesktop" => Ok(change(data, &id, |r| {
            if !r.run.desktop_ready || r.run.status != "review" {
                return Err(CHANGED.into());
            }
            r.run.desktop_ready = false;
            for i in &mut r.run.items {
                if i.kind == "desktop" && i.state == "pending" {
                    i.state = "skipped".into()
                }
            }
            r.run.finish("done");
            Ok(())
        })?
        .run),
        "reconcile" => Ok(change(data, &id, |r| {
            if !matches!(r.run.status.as_str(), "review" | "stopped") {
                return Err(CHANGED.into());
            }
            for n in 0..r.run.items.len() {
                if r.run.items[n].state == "uncertain"
                    && effects::verify(data, r, n).unwrap_or(false)
                {
                    r.run.items[n].state = "done".into();
                    r.run.items[n].receipt = "已核对保存内容".into();
                }
            }
            if r.run
                .items
                .iter()
                .all(|i| matches!(i.state.as_str(), "done" | "skipped"))
            {
                r.run.finish("done");
                r.run.error.clear();
            } else {
                r.run.note("仅核对结果，未重试任何写入。");
            }
            Ok(())
        })?
        .run),
        other => Ok(interrupt(data, &id, other, None)?.run),
    }
}
fn redirect(r: &mut Record, revision: u64, goal: Option<String>, skip: &[usize]) -> Res<()> {
    let run = &mut r.run;
    if r.session != *SESSION
        || run.revision != revision
        || !r.grant.is_empty()
        || run.desktop_ready
        || run.items.iter().any(|i| i.state == "uncertain")
    {
        return Err(CHANGED.into());
    }
    if let Some(text) = goal {
        let text = text.trim();
        if !skip.is_empty()
            || !run.items.is_empty()
            || !matches!(run.status.as_str(), "paused" | "failed")
            || text.is_empty()
            || text.chars().count() > 8000
        {
            return Err(CHANGED.into());
        }
        run.note(format!("已调整目标，原目标 · {}", run.goal));
        run.goal = text.into();
        run.answer.clear();
        run.sources.clear();
        run.evidence.clear();
        run.error.clear();
        run.finish("paused");
    } else {
        if run.status != "review"
            || skip.is_empty()
            || skip.len() > run.items.len()
            || skip
                .iter()
                .any(|&index| run.items.get(index).is_none_or(|i| i.state != "pending"))
        {
            return Err(CHANGED.into());
        }
        for &index in skip {
            run.items[index].state = "skipped".into();
        }
        run.note("已修改待办范围。已写入的项目和保留的草稿不变。");
        run.disarm();
        if !run.items.iter().any(|i| i.state == "pending") {
            run.finish("done")
        }
    }
    r.generation = uid();
    Ok(())
}
#[tauri::command]
pub(crate) fn work_redirect(
    state: State<'_, AppState>,
    id: String,
    revision: u64,
    goal: Option<String>,
    skip: Vec<usize>,
) -> Res<Run> {
    Ok(change(&state.data_dir, &id, |r| redirect(r, revision, goal, &skip))?.run)
}

#[tauri::command]
pub(crate) fn work_delete(state: State<'_, AppState>, id: String) -> Res<()> {
    let count=db(&state.data_dir)?.execute("DELETE FROM runs WHERE id=? AND json_extract(record,'$.changes.pending') IS NULL AND json_extract(record,'$.run.status') NOT IN ('running','applying')",[id]).map_err(|_|BUSY)?;
    if count != 1 {
        return Err("请先停止工作。".into());
    }
    Ok(())
}
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn work_edit(
    state: State<'_, AppState>,
    id: String,
    revision: u64,
    index: usize,
    title: String,
    body: String,
    start: String,
    end: String,
) -> Res<Run> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        change(&data, &id, |r| {
            if r.run.status != "review" || r.run.revision != revision {
                return Err(CHANGED.into());
            }
            let i = r
                .run
                .items
                .get_mut(index)
                .filter(|i| i.state == "pending")
                .ok_or(CHANGED)?;
            i.title = title;
            i.body = body;
            i.start = start;
            i.end = end;
            effects::validate(&r.run.items, &r.zone)?;
            r.run.duplicates = effects::duplicates(&data, &r.run, &r.zone)?;
            r.run.desktop_ready = false;
            r.run.disarm();
            r.run.error.clear();
            Ok(())
        })
        .map(|r| r.run)
    })
    .await
    .map_err(|_| BUSY)?
}
#[tauri::command]
pub(crate) async fn work_apply(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    revision: u64,
    indices: Vec<usize>,
) -> Res<Run> {
    apply(&app, &state.data_dir, &id, revision, indices).await
}
fn prepare(r: &mut Record, revision: u64, indices: &[usize]) -> Res<()> {
    if r.session != *SESSION
        || r.run.status != "review"
        || r.run.revision != revision
        || r.run.read_only
        || !r.grant.is_empty()
        || indices.is_empty()
        || indices.len() > r.run.items.len()
        || r.run.items.iter().any(|i| i.state == "uncertain")
        || indices
            .iter()
            .any(|n| r.run.items.get(*n).is_none_or(|i| i.state != "pending"))
    {
        return Err(CHANGED.into());
    }
    effects::validate(&r.run.items, &r.zone)?;
    r.materials()?;
    for (n, i) in r.run.items.iter_mut().enumerate() {
        if i.state == "pending" && !indices.contains(&n) {
            i.state = "skipped".into()
        }
    }
    r.run.status = "applying".into();
    r.run.error.clear();
    r.run.desktop_ready = false;
    r.generation = uid();
    Ok(())
}
async fn apply<R: tauri::Runtime>(
    app: &AppHandle<R>,
    data: &Path,
    id: &str,
    revision: u64,
    indices: Vec<usize>,
) -> Res<Run> {
    use tauri::Manager;
    let state = app.state::<AppState>();
    let record = change(data, id, |r| {
        if !r.run.full {
            r.authorization_generation = state.workspace_generation.load(Ordering::SeqCst);
        }
        drop(r.write_scope(&state)?);
        if r.run.revision != revision
            || r.run.status != "review"
            || !r.grant.is_empty()
            || r.run.read_only
        {
            return Err(CHANGED.into());
        }
        let duplicates = effects::duplicates(data, &r.run, &r.zone)?;
        if duplicates.iter().any(|i| indices.contains(i)) {
            r.run.duplicates = duplicates;
            r.run.disarm();
            r.run.error = "同名同时间的事项已存在，请调整或跳过重复项。".into();
            return Ok(());
        }
        r.run.duplicates.clear();
        prepare(r, revision, &indices)
    })?;
    if record.run.status != "applying" {
        return Ok(record.run);
    }
    let guard = |r: &Record| {
        if r.generation == record.generation && r.run.status == "applying" {
            Ok(())
        } else {
            Err(CHANGED.to_owned())
        }
    };
    let execute = async {
        for (n, i) in record.run.items.iter().enumerate() {
            if i.state != "pending" || i.kind == "desktop" {
                continue;
            }
            guard(&get(&db(data)?, id)?)?;
            let dest = if i.kind == "report" {
                let title: String = i
                    .title
                    .chars()
                    .filter(|c| c.is_alphanumeric() || " -_".contains(*c))
                    .take(55)
                    .collect();
                let file = format!(
                    "{}.md",
                    if title.trim().is_empty() {
                        "工作报告"
                    } else {
                        title.trim()
                    }
                );
                let path = crate::export_destination::choose(app, &file, "Markdown", "md")
                    .await?
                    .ok_or("已取消保存，其余待处理项可以继续。")?;
                if path.try_exists().unwrap_or(true) {
                    return Err("此位置已有文件，请使用新文件名。".into());
                }
                Some(path)
            } else {
                None
            };
            // Durable intent before touching the destination. An interrupted write is
            // never retried automatically, even after a crash between effect and receipt.
            change(data, id, |r| {
                guard(r)?;
                drop(r.write_scope(&state)?);
                if let Some(path) = dest {
                    r.destinations.insert(n, path);
                }
                r.run.items[n].state = "uncertain".into();
                Ok(())
            })?;
            let mut interrupted = None;
            change(data, id, |r| {
                guard(r)?;
                let _workspace = match r.write_scope(&state) {
                    Ok(guard) => guard,
                    Err(error) => {
                        // Nothing was attempted. The item is safe to review again.
                        interrupted = Some(error);
                        r.run.items[n].state = "pending".into();
                        return Ok(());
                    }
                };
                let receipt = effects::write(data, r, n)?;
                if !effects::verify(data, r, n)? {
                    return Err("无法核对写入结果，请检查目标。".into());
                }
                r.run.items[n].state = "done".into();
                r.run.items[n].receipt = receipt;
                r.run.note(format!("已核对 · {}", i.title));
                Ok(())
            })?;
            if let Some(error) = interrupted {
                return Err(error);
            }
        }
        Ok::<(), String>(())
    }
    .await;
    Ok(change(data, id, |r| {
        guard(r)?;
        if let Err(e) = execute {
            r.run.error = e;
            r.run.finish("review");
        } else if r
            .run
            .items
            .iter()
            .any(|i| i.kind == "desktop" && i.state == "pending")
        {
            r.run.desktop_ready = true;
            r.run.status = "review".into();
            r.run.note("请选择空白的文本编辑窗口");
        } else {
            r.run.finish("done");
            r.run.note("已完成所选操作")
        }
        Ok(())
    })?
    .run)
}
#[tauri::command]
pub(crate) fn work_reveal(state: State<'_, AppState>, id: String, index: usize) -> Res<()> {
    let r = get(&db(&state.data_dir)?, &id)?;
    if r.run
        .items
        .get(index)
        .is_none_or(|i| i.kind != "report" || i.state != "done")
        || index >= r.ops.len()
        || !effects::verify(&state.data_dir, &r, index).unwrap_or(false)
    {
        return Err("报告已移动或内容已改变，无法确认是原文件。请重新选择。".into());
    }
    let path = r
        .destinations
        .get(&index)
        .filter(|p| {
            p.is_file()
                && p.is_absolute()
                && r.run.items.get(index).is_some_and(|i| i.state == "done")
        })
        .ok_or("找不到报告")?;
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg("-R")
            .arg(path)
            .spawn()
            .map_err(|_| "无法定位报告")?;
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = path;
        Err("请在保存位置查看报告。".into())
    }
}
fn desktop_index(r: &Record, text: &str) -> Res<usize> {
    if !r.run.desktop_ready
        || r.session != *SESSION
        || r.run.status != "review"
        || r.run.read_only
        || !r.grant.is_empty()
    {
        return Err(CHANGED.into());
    }
    r.materials()?;
    r.run
        .items
        .iter()
        .position(|i| i.kind == "desktop" && i.state == "pending" && i.body == text)
        .ok_or_else(|| CHANGED.into())
}
pub(crate) fn check_desktop(state: &AppState, id: &str, text: &str) -> Res<()> {
    let record = get(&db(&state.data_dir)?, id)?;
    drop(record.write_scope(state)?);
    desktop_index(&record, text).map(|_| ())
}
#[tauri::command]
pub(crate) async fn desktop_fill(
    state: State<'_, AppState>,
    run_id: String,
    id: String,
    text: String,
) -> Res<Run> {
    let data = &state.data_dir;
    let mut n = 0;
    let r = change(data, &run_id, |r| {
        let _workspace = r.write_scope(&state)?;
        n = desktop_index(r, &text)?;
        r.run.desktop_ready = false;
        r.run.status = "applying".into();
        r.run.items[n].state = "uncertain".into();
        Ok(())
    })?;
    let result = crate::work_desktop::fill(run_id.clone(), id, text).await;
    Ok(change(data, &run_id, |cur| {
        if cur.generation != r.generation || cur.run.status != "applying" {
            return Err(CHANGED.into());
        }
        match result {
            Ok(()) => {
                cur.run.items[n].state = "done".into();
                cur.run.items[n].receipt = "已填入文本编辑并回读一致，文件由你保存。".into();
                cur.run.finish("done");
            }
            Err(e) => {
                if e != crate::work_desktop::UNKNOWN {
                    cur.run.desktop_ready = true;
                    cur.run.items[n].state = "pending".into();
                }
                cur.run.error = e;
                cur.run.finish("review");
            }
        }
        Ok(())
    })?
    .run)
}

fn owned(data: &Path, grant: &str) -> Res<Vec<String>> {
    let c = db(data)?;
    let mut q = c
        .prepare("SELECT id FROM runs WHERE owner=?1 AND (id IN (SELECT id FROM runs WHERE owner=?1 ORDER BY updated DESC LIMIT 100)
            OR json_extract(record,'$.run.status') IN ('running','paused')) ORDER BY updated DESC")
        .map_err(|_| BUSY)?;
    let rows = q
        .query_map([grant], |r| r.get::<_, String>(0))
        .map_err(|_| BUSY)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|_| BUSY.into())
}
pub(crate) fn revoke_owner(data: &Path, id: &str) {
    if data.join("work-runs.sqlite3").exists() {
        for k in owned(data, id).unwrap_or_default() {
            let _ = interrupt(data, &k, "stop", Some(id));
        }
    }
}
#[cfg(test)]
fn request(
    data: &Path,
    grant: &crate::external_access::grants::Grant,
    op: &str,
    value: &str,
    context: String,
) -> Result<serde_json::Value, crate::external_access::AccessError> {
    request_with_key(
        data,
        grant,
        op,
        value,
        crate::external_access::WorkMaterials {
            text: context,
            ..Default::default()
        },
        "",
        "",
    )
}
pub(crate) fn request_with_key(
    data: &Path,
    grant: &crate::external_access::grants::Grant,
    op: &str,
    value: &str,
    context: crate::external_access::WorkMaterials,
    key: &str,
    payload: &str,
) -> Result<serde_json::Value, crate::external_access::AccessError> {
    use crate::external_access::AccessError::*;
    use serde_json::json;
    if !grant.work || grant.id.is_empty() {
        return Err(Denied);
    }
    let summary = |r: &Run| json!({"id":r.id,"goal":r.goal,"status":r.status,"updated":r.updated,"requiresApproval":r.status=="paused"});
    match op {
        "work_create" => {
            let mut r = Record::new(
                Input {
                    goal: value.into(),
                    context: context.text,
                    zone: "UTC".into(),
                    read_only: true,
                    ..Default::default()
                },
                vec![],
            )
            .map_err(|_| BadRequest)?;
            r.grant = grant.id.clone();
            r.external_refs = context.references;
            r.run.external = grant.label(data)?;
            r.run.status = "paused".into();
            r.run.note("外部请求 · 继续会将目标和本连接有权读取的匹配片段交给默认模型，结果可由该连接读取。");
            let submitted = recipes::submit(data, &r, key, payload)?;
            Ok(summary(&submitted))
        }
        "work_list" => {
            let c = db(data).map_err(|_| StorageUnavailable)?;
            let mut out = vec![];
            for id in owned(data, &grant.id).map_err(|_| StorageUnavailable)? {
                if let Ok(r) = get(&c, &id) {
                    if r.grant == grant.id {
                        out.push(summary(&r.run));
                    }
                }
            }
            Ok(json!(out))
        }
        "work_get" | "work_stop" => {
            let r = get(&db(data).map_err(|_| StorageUnavailable)?, value).map_err(|_| Denied)?;
            if grant.id != r.grant {
                return Err(Denied);
            }
            if op == "work_stop" && matches!(r.run.status.as_str(), "running" | "paused") {
                return interrupt(data, value, "stop", Some(&grant.id))
                    .map(|r| summary(&r.run))
                    .map_err(|_| TemporarilyBusy);
            }
            let mut res = summary(&r.run);
            if r.run.status == "done" {
                r.verify_external(data).map_err(|_| ReferenceUnavailable)?;
                res["answer"] = json!(r.run.answer);
                res["sources"] = json!(r.run.sources);
            }
            Ok(res)
        }
        _ => Err(BadRequest),
    }
}

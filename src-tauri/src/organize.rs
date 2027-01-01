//! One space, one explicit read scope. Automatic refresh is strictly local.
//! Never persist source text, model responses, credentials or the undo snapshot in the job ledger.
mod apply;
pub(crate) mod engine;
mod queue;
#[cfg(test)]
mod tests;
mod undo;
use crate::models::Provider;
use crate::{attributes, files, library, maintenance, models::Workspace, AppState};
use engine::{Doc, Draft};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{HashMap, HashSet},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc, LazyLock, Mutex,
    },
};
use tauri::{Emitter, Manager};
const BATCH: usize = 20;
const CHANGED: &str =
    "资料、范围或设置已变化，请重新预览。 / Sources or settings changed. Preview again.";
const BUSY: &str = "正在整理这个空间，请稍后重试。 / This space is busy.";
type Res<T> = Result<T, String>;
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn uid() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Default, Deserialize, Clone)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    project: String,
    action: String,
    excerpts: Vec<String>,
    from_queue: bool,
    price: f64,
    ids: Vec<String>,
    goals: Vec<String>,
    remote: bool,
    watch: bool,
    include_imports: bool,
    limit: usize,
    token: String,
    previous_token: Option<String>,
    selected: Vec<String>,
    aliases: HashMap<String, String>,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Job {
    queue: Option<queue::Queue>,
    token: String,
    ids: Vec<String>,
    goals: Vec<String>,
    remote: bool,
    watching: bool,
    include_imports: bool,
    paused: bool,
    limit: usize,
    input: String,
    sources: HashMap<String, String>,
    changed: Vec<String>,
    prior: Vec<String>,
    carry: Vec<String>,
    aliases: HashMap<String, String>,
    wiki_revision: i64,
    done: usize,
    calls: usize,
    request_state: HashMap<String, String>,
    applied: bool,
    saved: Vec<String>,
    selected: Vec<String>,
    notes: Vec<String>,
    // A reservation with no matching live worker is interrupted, never silently replay a POST.
    interrupted: bool,
    undo_digest: String,
    undo_sheet_hash: Option<String>,
    undo_graph_revision: Option<String>,
}
#[derive(Default)]
struct Progress {
    scanner: bool,
    tokens: Mutex<(String, String)>,
    cancel: AtomicBool,
    done: AtomicUsize,
    calls: AtomicUsize,
}
#[derive(Default)]
struct Cache {
    scanning: bool,
    recheck: bool,
    active: Option<Arc<Progress>>,
    // Scoped to one app process. Old model results can never expand a new preview.
    model: Option<(String, Draft)>,
    undo: Option<apply::Undo>,
}
type Key = (PathBuf, String);
static CACHE: LazyLock<Mutex<HashMap<Key, Cache>>> = LazyLock::new(Default::default);
fn cache<T>(key: &Key, f: impl FnOnce(&mut Cache) -> T) -> T {
    let mut map = CACHE.lock().unwrap_or_else(|e| e.into_inner());
    f(map.entry(key.clone()).or_default())
}
struct Running(Key, Arc<Progress>);
impl Running {
    fn start(key: Key, token: &str) -> Res<Self> {
        // A scanner never waits for user work. Give its short checkpoint time
        // to finish so a pause or confirm click need not be repeated.
        for _ in 0..20 {
            if !cache(&key, |c| c.active.as_ref().is_some_and(|p| p.scanner)) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        Self::start_kind(key, token, false)
    }
    fn start_scan(key: Key) -> Res<Self> {
        Self::start_kind(key, "", true)
    }
    fn start_kind(key: Key, token: &str, scanner: bool) -> Res<Self> {
        let p = Arc::new(Progress {
            scanner,
            tokens: Mutex::new((token.into(), String::new())),
            ..Default::default()
        });
        cache(&key, |c| {
            if c.active.is_some() {
                return Err(BUSY.to_string());
            }
            c.active = Some(p.clone());
            Ok(())
        })?;
        Ok(Self(key, p))
    }
}
impl Drop for Running {
    fn drop(&mut self) {
        cache(&self.0, |c| c.active = None)
    }
}

fn context(state: &AppState, project: &str) -> Res<Workspace> {
    let ws = crate::workspace(state)?;
    if project.is_empty()
        || library::project_at_root(&state.data_dir, &ws.root).as_deref() != Some(project)
        || crate::organization::is_archived(&state.data_dir, project)?
    {
        return Err(CHANGED.into());
    }
    Ok(ws)
}
fn pref(project: &str) -> String {
    format!("inkstone.organize.v1:{project}")
}
fn load(c: &Connection, project: &str) -> Res<Job> {
    let text: Option<String> = c
        .query_row(
            "SELECT value FROM preferences WHERE key=?",
            [pref(project)],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    text.map(|s| serde_json::from_str(&s).map_err(err))
        .unwrap_or_else(|| Ok(Job::default()))
}
fn store(c: &Connection, project: &str, j: &Job) -> Res<()> {
    c.execute(
        "INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)",
        params![pref(project), serde_json::to_string(j).map_err(err)?],
    )
    .map_err(err)?;
    Ok(())
}
fn plan(r: &Request) -> Res<Job> {
    if r.ids.is_empty()
        || r.ids.len() > BATCH
        || r.ids.iter().any(|i| i.is_empty() || i.len() > 180)
        || r.ids.iter().collect::<HashSet<_>>().len() != r.ids.len()
        || r.goals.is_empty()
        || r.goals.len() > 3
        || r.goals
            .iter()
            .any(|g| !matches!(g.as_str(), "fields" | "graph" | "wiki"))
        || r.goals.iter().collect::<HashSet<_>>().len() != r.goals.len()
        || r.include_imports && !r.watch
        || r.remote && (r.watch || r.limit == 0 || r.limit > BATCH)
    {
        return Err("请选 1–20 篇资料和整理目标。持续整理仅限本机。 / Select 1–20 documents and a goal. Watching is local only.".into());
    }
    Ok(Job {
        ids: r.ids.clone(),
        goals: r.goals.clone(),
        remote: r.remote,
        watching: r.watch,
        include_imports: r.include_imports,
        limit: if r.remote {
            r.limit.min(r.ids.len())
        } else {
            0
        },
        ..Job::default()
    })
}
fn docs(state: &AppState, p: &str, j: &Job) -> Res<(Vec<Doc>, String)> {
    docs_with(state, p, j, crate::settings(state)?.chat)
}
fn docs_with(
    state: &AppState,
    p: &str,
    j: &Job,
    mut provider: Provider,
) -> Res<(Vec<Doc>, String)> {
    context(state, p)?;
    if j.ids.len() > BATCH {
        return Err(CHANGED.into());
    }

    if !j.remote {
        provider.context_chars = 50500
    }
    let mut docs = Vec::new();
    let mut targets = Vec::new();
    let catalog = library::conn(&state.data_dir)?;
    for id in &j.ids {
        if docs.len() >= j.limit {
            provider.context_chars = 50500;
        }
        if let Ok(s) = attributes::read(state, p, id, &provider, true) {
            if s.text.trim().is_empty() {
                continue;
            }
            let doc = library::get_with_connection(&catalog, id)?;
            if doc.status != "ready" || doc.project_id != p {
                continue;
            }
            if j.remote && docs.len() < j.limit {
                targets.push((s.target, provider.enabled))
            }
            docs.push(Doc {
                id: id.clone(),
                title: doc.title,
                hash: s.hash,
                text: s.text,
                partial: s.partial,
            });
        }
    }
    context(state, p)?;
    let input = files::hash(
        serde_json::to_vec(&(
            p,
            &j.ids,
            &j.goals,
            j.remote,
            j.watching,
            j.include_imports,
            j.limit,
            targets,
            &docs,
        ))
        .map_err(err)?,
    );
    Ok((docs, input))
}
fn consent(j: &Job) -> String {
    if j.queue.is_some() {
        format!("queue-{}", j.token)
    } else {
        j.token.clone()
    }
}
fn preview(input: &str, previous: &str, revision: i64) -> String {
    files::hash(format!("organize-v1|{input}|{previous}|{revision}"))
}
fn revision(s: &AppState, p: &str, j: &Job) -> Res<i64> {
    if j.goals.iter().any(|g| g == "wiki") {
        crate::wiki::organize::revision(&s.data_dir, p)
    } else {
        Ok(0)
    }
}
fn model_info(p: &Provider) -> Res<(String, String)> {
    if !p.enabled || p.model.trim().is_empty() {
        return Ok(Default::default());
    }
    let Ok(u) = reqwest::Url::parse(&p.base_url) else {
        return Ok(Default::default());
    };
    Ok((p.model.clone(), u.origin().ascii_serialization()))
}
fn view(state: &AppState, p: &str, j: Job, is_preview: bool) -> Res<Value> {
    let key = (state.data_dir.clone(), p.into());
    let provider = crate::settings(state)?.chat;
    let (model, host) = model_info(&provider)?;
    if is_preview && j.remote && model.is_empty() {
        return Err("请先启用问答模型 / Enable a chat model first.".into());
    }
    let sheet: Value = serde_json::from_str(&attributes::read_sheet(
        &library::conn(&state.data_dir)?,
        p,
    )?)
    .map_err(err)?;
    let columns: Vec<_> = sheet["fields"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| f["name"].as_str())
        .collect();
    let (active, can_undo, model_result) = cache(&key, |c| {
        (
            c.active.clone().filter(|p| !p.scanner),
            c.undo.as_ref().is_some_and(|u| u.token == j.token),
            c.model
                .as_ref()
                .filter(|(input, _)| *input == j.input)
                .map(|(_, d)| d.clone()),
        )
    });
    let can_undo = !is_preview && (can_undo || undo::available(&state.data_dir, p, &j));
    let (docs, input) = docs_with(state, p, &j, provider)?;
    let current_revision = revision(state, p, &j)?;
    let stale = !is_preview
        && !j.ids.is_empty()
        && (input != j.input
            || !j.applied && current_revision != j.wiki_revision
            || j.interrupted && active.is_none()
            || j.remote && model_result.is_none() && active.is_none() && !j.applied);
    let token = if is_preview {
        preview(&input, &consent(&j), current_revision)
    } else {
        j.token.clone()
    };
    let busy = active.is_some();
    let result = if is_preview || stale || busy || j.ids.is_empty() {
        None
    } else if j.remote {
        model_result
    } else {
        Some(engine::generate(&docs, &HashMap::new(), &j.goals))
    };
    let (done, calls) = active
        .map(|a| {
            (
                a.done.load(Ordering::Relaxed),
                a.calls.load(Ordering::Relaxed),
            )
        })
        .unwrap_or((j.done, j.calls));
    let can_undo = can_undo
        && current_revision == j.wiki_revision
        && !stale
        && j.applied
        && apply::destinations_match(state, p, &j);
    Ok(
        json!({"token":token,"batchLimit":BATCH,"scopeLimit":queue::MAX_SCOPE,"queue":j.queue.as_ref().map(|q|q.stats(&j)),"columns":columns,"changed":j.changed,"prior":j.prior,"carry":j.carry,"aliases":j.aliases,"watching":j.watching,"includeImports":j.include_imports,"paused":j.paused,"busy":busy,"done":done,"total":docs.len(),"calls":calls,"requestState":j.request_state,
 "limit":j.limit,"canUndo":can_undo,"model":model,"host":host,"docs":docs,"skipped":j.ids.len()-docs.len(),
 "goals":j.goals,"remote":j.remote,"applied":j.applied,"saved":j.saved,"selected":j.selected,"stale":stale,"notes":j.notes,"result":result}),
    )
}

async fn generate(
    state: &AppState,
    p: &str,
    j: &mut Job,
    docs_in: &[Doc],
    progress: &Progress,
) -> Res<Draft> {
    let mut responses = HashMap::new();
    j.request_state.clear();
    let provider = crate::settings(state)?.chat;
    if j.remote {
        if !provider.enabled
            || provider.model.is_empty()
            || docs_with(state, p, j, provider.clone())?.1 != j.input
        {
            return Err(CHANGED.into());
        }
        let key = crate::model_catalog::chat_key(state, &provider, &progress.cancel).await?;
        for doc in docs_in.iter().take(j.limit) {
            if progress.cancel.load(Ordering::SeqCst) {
                break;
            }
            if revision(state, p, j)? != j.wiki_revision || docs(state, p, j)?.1 != j.input {
                return Err(CHANGED.into());
            }
            let (system, user) = engine::prompt(doc, &j.goals);
            if user.chars().count() + system.chars().count() > provider.context_chars {
                j.request_state
                    .insert(doc.id.clone(), "contextLimit".into());
                j.notes.push("contextLimit".into());
                progress.done.fetch_add(1, Ordering::Relaxed);
                continue;
            }
            if let Some(q) = &mut j.queue {
                q.charge()?
            }
            j.calls += 1;
            j.request_state.insert(doc.id.clone(), "unknown".into());
            store(&library::conn(&state.data_dir)?, p, j)?;
            progress.calls.store(j.calls, Ordering::Relaxed);
            let reply = crate::providers::json_completion(
                &state.client,
                &provider,
                key.as_deref(),
                &system,
                &user,
                &progress.cancel,
                1,
            )
            .await;
            if progress.cancel.load(Ordering::SeqCst) {
                break;
            }
            if revision(state, p, j)? != j.wiki_revision || docs(state, p, j)?.1 != j.input {
                return Err(CHANGED.into());
            }
            match reply {
                Ok(v) if engine::validate_reply(doc, &v, &j.goals).is_ok() => {
                    j.request_state.insert(doc.id.clone(), "validated".into());
                    responses.insert(doc.id.clone(), v);
                }
                Ok(_) => {
                    j.request_state
                        .insert(doc.id.clone(), "invalidModel".into());
                    j.notes.push("invalidModel".into());
                }
                Err(_) => {
                    j.request_state.insert(doc.id.clone(), "modelFailed".into());
                    j.notes.push("modelFailed".into());
                    break;
                }
            }
            progress.done.fetch_add(1, Ordering::Relaxed);
        }
    }
    if progress.cancel.load(Ordering::SeqCst) {
        return Err("已取消，未写入成果。 / Cancelled.".into());
    }
    Ok(engine::generate(docs_in, &responses, &j.goals))
}

fn hashes(batch: &[Doc]) -> HashMap<String, String> {
    batch
        .iter()
        .map(|d| (d.id.clone(), files::hash(format!("{}:{}", d.hash, d.title))))
        .collect()
}
fn refresh(state: &AppState, p: &str, mut j: Job) -> Res<Job> {
    if j.ids.is_empty() || j.remote {
        return Err(CHANGED.into());
    }
    let (fresh, input) = docs(state, p, &j)?;
    if j.input != input || j.interrupted || j.wiki_revision != revision(state, p, &j)? {
        // Never restore a revoked wiki grant through background refresh.
        if j.wiki_revision != revision(state, p, &j)? {
            return Err(CHANGED.into());
        }
        let sources = hashes(&fresh);
        j.changed = j
            .ids
            .iter()
            .filter(|id| j.sources.get(*id) != sources.get(*id))
            .cloned()
            .collect();
        let draft = engine::generate(&fresh, &HashMap::new(), &j.goals);
        let keep: HashSet<_> = draft
            .facts
            .iter()
            .map(|f| &f.id)
            .chain(
                draft
                    .topics
                    .iter()
                    .filter(|t| !t.sections.iter().any(|v| j.changed.contains(&v.doc)))
                    .map(|t| &t.id),
            )
            .collect();
        j.prior.retain(|id| keep.contains(id));
        j.carry.retain(|id| keep.contains(id));
        j.sources = sources;
        j.token = uid();
        j.input = input;
        j.interrupted = false;
        j.applied = false;
        j.undo_digest.clear();
        j.saved.clear();
        j.selected.clear();
        j.done = fresh.len();
        j.notes = vec!["changed".into()];
        if j.include_imports && j.ids.len() >= BATCH {
            j.notes.push("importLimit".into())
        }
        undo::replace(state, p, &j)?;
    }
    Ok(j)
}
async fn handle(state: &AppState, r: Request) -> Res<Value> {
    let p = &r.project;
    let ws = context(state, p)?;
    let key = (state.data_dir.clone(), p.clone());
    let action = r.action.as_str();
    // Local, read-only sketch of excerpts already selected in a Work draft.
    // These synthetic IDs cannot be used to apply, read files or start a queue.
    if action == "excerptPreview" {
        if r.remote
            || r.watch
            || !r.ids.is_empty()
            || !(1..=12).contains(&r.excerpts.len())
            || r.excerpts.iter().map(String::len).sum::<usize>() > 1024 * 1024
            || r.excerpts.iter().any(|s| s.trim().is_empty())
        {
            return Err(
                "请勾选 1–12 条摘录，合计不超过 1 MB。 / Select 1–12 excerpts up to 1 MB.".into(),
            );
        }
        let sources: Vec<Doc> = r
            .excerpts
            .into_iter()
            .enumerate()
            .map(|(i, text)| Doc {
                id: i.to_string(),
                title: format!("摘录 {}", i + 1),
                hash: files::hash(&text),
                text,
                partial: true,
            })
            .collect();
        let draft = engine::generate(&sources, &HashMap::new(), &["wiki".into(), "graph".into()]);
        return serde_json::to_value(draft).map_err(err);
    }
    if !r.excerpts.is_empty() {
        return Err(CHANGED.into());
    }
    if action == "queueEstimate" {
        return Ok(queue::estimate(state, &r, &load(&library::conn(&state.data_dir)?, p)?)?.1);
    }
    if action.starts_with("queue") {
        let run = Running::start(key.clone(), "")?;
        let permit = maintenance::mutation(&state.data_dir)?;
        let job = queue::change(state, &r, load(&library::conn(&state.data_dir)?, p)?, &key)?;
        drop(permit);
        drop(run);
        return view(state, p, job, false);
    }
    if action == "cancel" {
        cache(&key, |c| -> Res<()> {
            if let Some(a) = &c.active {
                let tokens = a.tokens.lock().map_err(err)?;
                if r.token.is_empty() || r.token != tokens.0 && r.token != tokens.1 {
                    return Err(CHANGED.into());
                }
                a.cancel.store(true, Ordering::SeqCst);
            }
            Ok(())
        })?;
    }
    if matches!(action, "status" | "preview" | "cancel") {
        let mut last = load(&library::conn(&state.data_dir)?, p)?;
        if action == "status" && last.watching && !last.paused && !last.remote {
            if let (Ok(_guard), Ok(_permit)) = (
                Running::start(key.clone(), ""),
                maintenance::mutation(&state.data_dir),
            ) {
                last = load(&library::conn(&state.data_dir)?, p)?;
                if last.watching
                    && !last.paused
                    && !last.remote
                    && last.wiki_revision == revision(state, p, &last)?
                {
                    last = refresh(state, p, last)?;
                }
            }
        }
        if action == "preview" {
            let mut new = queue::bind(&r, &last)?;

            new.token = last.token;
            return view(state, p, new, true);
        }
        return view(state, p, last, false);
    }
    let run = Running::start(key.clone(), if action == "run" { &r.token } else { "" })?;
    let mut job = load(&library::conn(&state.data_dir)?, p)?;
    if action == "run" {
        let _permit = maintenance::mutation(&state.data_dir)?;
        // Recheck after acquiring the job lock. A preview alone is not permission
        // to replace another batch or stop continuous maintenance.
        if let Some(previous) = r.previous_token.as_ref() {
            if previous != &job.token
                || job.queue.as_ref().is_some_and(|q| !q.work)
                || job.watching
                || job.remote
                || r.remote
                || r.watch
                || r.from_queue
            {
                return Err(CHANGED.into());
            }
        }
        let mut next = queue::bind(&r, &job)?;
        next.token = job.token.clone();
        let (batch, input) = docs(state, p, &next)?;
        next.wiki_revision = revision(state, p, &next)?;
        next.sources = hashes(&batch);
        if next.include_imports && next.ids.len() >= BATCH {
            next.notes.push("importLimit".into())
        }
        if batch.is_empty() || preview(&input, &consent(&next), next.wiki_revision) != r.token {
            return Err(CHANGED.into());
        }
        next.token = uid();
        run.1.tokens.lock().map_err(err)?.1 = next.token.clone();
        next.input = input;
        next.interrupted = true;
        undo::replace(state, p, &next)?;
        cache(&key, |c| {
            c.model = None;
            c.undo = None;
        });
        let _network = if next.remote {
            Some(maintenance::begin_answer(&state.data_dir)?)
        } else {
            None
        };
        let draft = generate(state, p, &mut next, &batch, &run.1).await?;
        if revision(state, p, &next)? != next.wiki_revision
            || docs(state, p, &next)?.1 != next.input
            || run.1.cancel.load(Ordering::SeqCst)
        {
            return Err(CHANGED.into());
        }
        next.interrupted = false;
        next.done = batch.len();
        if next.remote {
            cache(&key, |c| c.model = Some((next.input.clone(), draft)))
        }
        job = next;
        store(&library::conn(&state.data_dir)?, p, &job)?;
    } else {
        if job.token.is_empty() || r.token != job.token {
            return Err(CHANGED.into());
        }
        let _permit = maintenance::exclusive(&state.data_dir)?;
        match action {
            "refresh" => job = refresh(state, p, job)?,
            "pause" | "resume" if job.watching && !job.remote => {
                job.paused = action == "pause";
                if !job.paused {
                    job = refresh(state, p, job)?
                }
                job.token = uid();
                cache(&key, |c| {
                    if let Some(u) = &mut c.undo {
                        if u.token == r.token {
                            u.token = job.token.clone()
                        }
                    }
                });
                store(&library::conn(&state.data_dir)?, p, &job)?;
            }
            "apply" if !job.interrupted && !job.applied => {
                let (batch, input) = docs(state, p, &job)?;
                if job.input != input {
                    return Err(CHANGED.into());
                }
                let draft = if job.remote {
                    cache(&key, |c| {
                        c.model
                            .as_ref()
                            .filter(|(i, _)| i == &job.input)
                            .map(|(_, v)| v.clone())
                    })
                    .ok_or(CHANGED)?
                } else {
                    engine::generate(&batch, &HashMap::new(), &job.goals)
                };
                if revision(state, p, &job)? != job.wiki_revision {
                    return Err(CHANGED.into());
                }
                job.aliases = r.aliases;
                job.selected = r.selected;
                job.applied = true;
                job.token = uid();
                let undo = apply::commit(state, &ws, p, &mut job, &draft, &batch)?;
                cache(&key, |c| c.undo = Some(undo));
            }
            "undo" if job.applied => {
                let (batch, input) = docs(state, p, &job)?;
                if input != job.input {
                    return Err(CHANGED.into());
                }
                if revision(state, p, &job)? != job.wiki_revision {
                    return Err(CHANGED.into());
                }
                let undo = match cache(&key, |c| c.undo.clone()).filter(|x| x.token == r.token) {
                    Some(u) => u,
                    None => undo::resume(state, p, &job, &ws)?,
                };
                job.applied = false;
                job.selected.clear();
                job.token = uid();
                job.notes = vec!["undone".into()];
                apply::revert(state, &ws, p, &mut job, &undo, &batch)?;
                cache(&key, |c| c.undo = None);
            }
            _ => return Err(CHANGED.into()),
        }
    }
    drop(run);
    view(state, p, job, false)
}

#[tauri::command]
pub(crate) async fn organize(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    request: Request,
) -> Res<Value> {
    let refresh = matches!(request.action.as_str(), "apply" | "undo");
    let project = request.project.clone();
    let check = request.action != "preview";
    let result = handle(&state, request).await?;
    if check && result["queue"]["scanning"] == true {
        queue::schedule(app.clone(), project, false)
    }
    if refresh {
        let _ = app.emit(
            "wiki-change",
            crate::workspace(&state)?.root.to_string_lossy().as_ref(),
        );
    }
    Ok(result)
}

/// A file save can invalidate this one local batch. Users control publication separately.
pub(crate) fn schedule(app: tauri::AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let Ok(ws) = crate::workspace(&state) else {
            return;
        };
        let Some(p) = library::project_at_root(&state.data_dir, &ws.root) else {
            return;
        };
        let Ok(c) = library::conn(&state.data_dir) else {
            return;
        };
        let Ok(j) = load(&c, &p) else { return };
        if j.queue.is_some() {
            queue::schedule(app.clone(), p, true);
            return;
        }
        if !j.watching || j.paused || j.remote {
            return;
        }
        let Ok(_run) = Running::start((state.data_dir.clone(), p.clone()), "") else {
            return;
        };
        let Ok(_permit) = maintenance::mutation(&state.data_dir) else {
            return;
        };
        let Ok(j) = load(&c, &p) else { return };
        if !j.watching || j.paused || j.remote {
            return;
        }
        let old = j.input.clone();
        if let Ok(job) = refresh(&state, &p, j) {
            if job.input != old {
                let _ = app.emit("organize-change", &p);
            }
        }
    });
}

/// Bind new imports to the policy in effect when the user started importing.
/// This hook records identifiers only. The normal source checks still run
/// before a draft is shown in the active space.
pub(crate) fn import_scope(data: &std::path::Path, p: &str) -> Option<String> {
    let j = load(&library::conn(data).ok()?, p).ok()?;
    if let Some(q) = j.queue {
        return q.accepts_imports().then_some(j.token);
    }
    (j.watching
        && j.include_imports
        && !j.remote
        && !j.paused
        && !j.interrupted
        && j.ids.len() < BATCH)
        .then_some(j.token)
}
pub(crate) fn receive_imports(
    data: &std::path::Path,
    p: &str,
    token: &str,
    result: &library::ImportResult,
) -> Res<()> {
    if result.cancelled {
        return Ok(());
    }
    if result.project_id != p || crate::organization::is_archived(data, p)? {
        return Err(CHANGED.into());
    }
    let _guard = Running::start((data.to_path_buf(), p.into()), "")?;
    let mut c = library::conn(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let mut j = load(&tx, p)?;
    if let Some(q) = &mut j.queue {
        if j.token != token || !q.accepts_imports() {
            return Err(CHANGED.into());
        }
        for item in &result.items {
            let Some(id) = item
                .document_id
                .as_ref()
                .filter(|_| item.status == "imported")
            else {
                continue;
            };
            let doc = library::get_with_connection(&tx, id)?;
            if doc.project_id == p
                && doc.status == "ready"
                && [".md", ".markdown", ".txt"]
                    .iter()
                    .any(|s| doc.path.to_lowercase().ends_with(s))
            {
                q.receive(id);
            }
        }
        // Imports extend the local scan only. Active review, undo and model approval
        // remain scoped to the same immutable IDs and are not silently discarded.
        store(&tx, p, &j)?;
        return tx.commit().map_err(err);
    }
    if j.token != token
        || !j.watching
        || !j.include_imports
        || j.remote
        || j.paused
        || j.interrupted
    {
        return Err(CHANGED.into());
    }
    let before = j.ids.len();
    for item in &result.items {
        if j.ids.len() >= BATCH {
            break;
        }
        let Some(id) = item
            .document_id
            .as_ref()
            .filter(|s| item.status == "imported" && !j.ids.contains(s))
        else {
            continue;
        };
        let doc = library::get_with_connection(&tx, id)?;
        if doc.project_id == p
            && doc.status == "ready"
            && [".md", ".markdown", ".txt"]
                .iter()
                .any(|x| doc.path.to_lowercase().ends_with(x))
        {
            j.ids.push(id.clone())
        }
    }
    if j.ids.len() != before {
        j.token = uid();
        store(&tx, p, &j)?;
    }
    tx.commit().map_err(err)
}

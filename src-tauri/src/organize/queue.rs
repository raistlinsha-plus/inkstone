//! Durable, local discovery in bounded slices. Only IDs, fingerprints, settings and counts
//! survive a restart. The current twenty sources are re-opened for review and again at apply.
//! The scanner cannot send requests or write to Properties, Graph or Wiki.
use super::*;
use std::collections::BTreeSet;

pub(super) const MAX_SCOPE: usize = 10_000;
const SLICE: usize = BATCH;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub(super) struct Queue {
    pub(super) work: bool,
    epoch: String,
    scope: Vec<String>,
    watch: bool,
    imports: bool,
    paused: bool,
    remaining: Vec<String>,
    scanned: usize,
    rescan: bool,
    // Signature includes the title. Renaming a note can change its inferred subject.
    reviewed: HashMap<String, String>,
    ready: Vec<String>,
    failed: BTreeSet<String>,
    skipped: BTreeSet<String>,
    budget: usize,
    used: usize,
    price: f64,
}
impl Queue {
    fn running(&self) -> bool {
        !self.paused && (!self.remaining.is_empty() || self.rescan)
    }
    fn reset(&mut self, mut ids: Vec<String>) {
        ids.reverse();
        self.epoch = uid();
        self.remaining = ids;
        self.scanned = 0;
        self.rescan = false;
    }
    pub(super) fn stats(&self, job: &Job) -> Value {
        json!({
            "work":self.work,"size":self.scope.len(), "scanning":self.running(), "watch":self.watch,
            "imports":self.imports, "paused":self.paused,
            "scanned":self.scanned,"total":self.remaining.len()+self.scanned,
            "pending":self.ready.len(), "reviewed":self.reviewed.len(),
            "skipped":self.skipped.len(), "failed":self.failed,
            "active": !job.applied && !job.ids.is_empty(),
            "budget":self.budget, "used":self.used, "price":self.price,
        })
    }
    pub(super) fn charge(&mut self) -> Res<()> {
        if self.used >= self.budget || self.paused {
            return Err(CHANGED.into());
        }
        self.used += 1;
        Ok(())
    }
    pub(super) fn accepts_imports(&self) -> bool {
        self.watch && self.imports && !self.paused && self.scope.len() < MAX_SCOPE
    }
    pub(super) fn receive(&mut self, id: &str) {
        if self.accepts_imports() && !self.scope.iter().any(|v| v == id) {
            self.scope.push(id.to_owned());
            self.remaining.push(id.to_owned());
            self.epoch = uid();
        }
    }
}

pub(super) fn complete(job: &mut Job, skipped: bool) {
    let Some(q) = &mut job.queue else { return };
    q.ready.retain(|id| !job.ids.contains(id));
    for id in &job.ids {
        if let Some(hash) = job.sources.get(id) {
            q.reviewed.insert(id.clone(), hash.clone());
            q.failed.remove(id);
            if skipped {
                q.skipped.insert(id.clone());
            }
        } else {
            q.failed.insert(id.clone());
        }
    }
}
pub(super) fn uncomplete(job: &mut Job) {
    let Some(q) = &mut job.queue else { return };
    q.ready.retain(|id| !job.ids.contains(id));
    for id in job.ids.iter().rev() {
        q.reviewed.remove(id);
        q.failed.remove(id);
        q.skipped.remove(id);
        q.ready.insert(0, id.clone());
    }
}

// This is an estimate, not a read or model grant. At most one local sample is opened.
// No text or filenames are placed in the persistent queue.
pub(super) fn estimate(state: &AppState, r: &Request, last: &Job) -> Res<(Job, Value)> {
    let p = &r.project;
    if r.ids.is_empty()
        || r.ids.len() > MAX_SCOPE
        || r.ids.iter().collect::<HashSet<_>>().len() != r.ids.len()
        || r.remote
        || r.limit > r.ids.len()
        || !(0.0..=1_000_000.0).contains(&r.price)
    {
        return Err(CHANGED.into());
    }
    // Only Work passes this lock. Do not replace a separate advanced job or
    // broaden the approved scope between estimating and starting a local queue.
    if let Some(previous) = r.previous_token.as_ref() {
        if previous != &last.token
            || last.queue.as_ref().is_some_and(|q| !q.work)
            || last.watching
            || last.remote
            || r.limit != 0
            || r.from_queue
            || r.goals.len() != 3
            || !last.token.is_empty() && last.goals.len() != 3
        {
            return Err(CHANGED.into());
        }
    }
    let mut sample = r.clone();
    sample.ids.truncate(SLICE);
    let mut j = plan(&sample)?;
    let catalog = library::conn(&state.data_dir)?;
    for id in &r.ids {
        let doc = library::get_with_connection(&catalog, id)?;
        if doc.project_id != *p
            || doc.status != "ready"
            || ![".md", ".markdown", ".txt"]
                .iter()
                .any(|s| doc.path.to_lowercase().ends_with(s))
        {
            return Err(CHANGED.into());
        }
    }
    let (sample, input) = docs(state, p, &j)?;
    let draft = engine::generate(
        &sample,
        &HashMap::new(),
        &["fields".into(), "graph".into(), "wiki".into()],
    );
    let links = draft.facts.iter().filter(|f| f.kind == "entity").count();
    let q = Queue {
        work: r.previous_token.is_some(),
        scope: r.ids.clone(),
        watch: r.watch,
        imports: r.include_imports,
        budget: r.limit,
        price: r.price,
        ..Default::default()
    };
    j.ids.clear();
    j.watching = false;
    j.include_imports = false;
    j.wiki_revision = revision(state, p, &j)?;
    let token = files::hash(
        serde_json::to_vec(&(
            "organize-queue-v1",
            p,
            &last.token,
            &input,
            &q,
            j.wiki_revision,
        ))
        .map_err(err)?,
    );
    j.token = uid();
    j.queue = Some(q);
    Ok((
        j,
        json!({"token":token,"size":r.ids.len(),"sample":sample.len(),
        "facts":draft.facts.len(),"relations":links,"topics":draft.topics.len(),
        "review":draft.facts.iter().filter(|f|!f.risk.is_empty()).count(),
        "skipped":r.ids.len().min(SLICE)-sample.len()}),
    ))
}

fn reset_job(job: &mut Job) {
    *job = Job {
        token: uid(),
        goals: std::mem::take(&mut job.goals),
        queue: job.queue.take(),
        wiki_revision: job.wiki_revision,
        ..Default::default()
    };
}
pub(super) fn change(state: &AppState, r: &Request, mut job: Job, key: &Key) -> Res<Job> {
    let p = &r.project;
    let action = r.action.as_str();
    if action == "queueStart" {
        let (next, estimate) = estimate(state, r, &job)?;
        if estimate["token"] != r.token {
            return Err(CHANGED.into());
        }
        job = next;
        let q = job.queue.as_mut().ok_or(CHANGED)?;
        q.reset(q.scope.clone());
    } else {
        if r.token.is_empty() || r.token != job.token {
            return Err(CHANGED.into());
        }
        let q = job.queue.as_mut().ok_or(CHANGED)?;
        match action {
            "queuePause" => q.paused = true,
            "queueResume" => {
                q.paused = false;
                if q.watch {
                    q.rescan = true
                }
            }
            "queueRetry" if !q.running() && !q.paused && !q.failed.is_empty() => {
                q.reset(q.failed.iter().cloned().collect());
            }
            "queueScan" if !q.running() && !q.paused => q.reset(q.scope.clone()),
            "queueSkip" if !job.applied && !job.ids.is_empty() => {
                if docs(state, p, &job)?.1 != job.input {
                    return Err(CHANGED.into());
                }
                complete(&mut job, true);
                reset_job(&mut job);
            }
            "queueNext"
                if !q.paused && (job.applied || job.ids.is_empty()) && !q.ready.is_empty() =>
            {
                let ids = q.ready.iter().take(SLICE).cloned().collect();
                reset_job(&mut job);
                job.ids = ids;
                let (batch, input) = docs(state, p, &job)?;
                job.input = input;
                job.sources = hashes(&batch);
                job.done = batch.len();
                job.wiki_revision = revision(state, p, &job)?;
                if batch.is_empty() {
                    complete(&mut job, true);
                    reset_job(&mut job);
                }
            }
            "queueLocal" if !q.paused && !job.applied && !job.ids.is_empty() => {
                // A stale preview or an interrupted request can always be retried locally.
                let ids = job.ids.clone();
                reset_job(&mut job);
                job.ids = ids;
                let (batch, input) = docs(state, p, &job)?;
                job.input = input;
                job.sources = hashes(&batch);
                job.done = batch.len();
                job.wiki_revision = revision(state, p, &job)?;
            }
            _ => return Err(CHANGED.into()),
        }
        job.token = uid();
    }
    context(state, p)?;
    if matches!(
        action,
        "queueStart" | "queueNext" | "queueSkip" | "queueLocal"
    ) {
        undo::replace(state, p, &job)?;
    } else {
        store(&library::conn(&state.data_dir)?, p, &job)?;
    }
    cache(key, |c| {
        if matches!(
            action,
            "queueStart" | "queueNext" | "queueSkip" | "queueLocal"
        ) {
            c.model = None;
            c.undo = None;
        } else if let Some(u) = &mut c.undo {
            if u.token == r.token {
                u.token = job.token.clone()
            }
        }
    });
    Ok(job)
}

// The wizard may only request model assistance for the active reviewed scope.
// Remote grants are still one-shot and bound to exact texts, model, host and prior job token.
pub(super) fn bind(r: &Request, old: &Job) -> Res<Job> {
    let mut j = plan(r)?;
    if r.from_queue {
        let q = old.queue.as_ref().ok_or(CHANGED)?;
        if q.paused
            || old.applied
            || old.ids != j.ids
            || old.goals != j.goals
            || !j.remote
            || j.limit > q.budget.saturating_sub(q.used)
        {
            return Err(CHANGED.into());
        }
        j.queue = Some(q.clone());
    }
    Ok(j)
}

// Only a source fingerprint is required for incremental discovery. Reuse one catalog
// and one index connection per slice, never expand the authorization of attributes::read.
fn fingerprint(c: &Connection, db: &Connection, ws: &Workspace, p: &str, id: &str) -> Res<String> {
    let d = library::get_with_connection(c, id)?;
    if d.status != "ready"
        || d.project_id != p
        || ![".md", ".markdown", ".txt"]
            .iter()
            .any(|suffix| d.path.to_lowercase().ends_with(suffix))
        || !crate::chunk_manager::allows_full_text(db, &d.path)?
    {
        return Err(CHANGED.into());
    }
    let raw = files::read_text(&files::resolve(&ws.root, &d.path, false)?)?;
    if crate::calendar::tasks::retrieval_text(&files::reading_text(&raw))
        .trim()
        .is_empty()
    {
        return Err(CHANGED.into());
    }
    Ok(files::hash(format!("{}:{}", files::hash(&raw), d.title)))
}
struct Scanner(Key);
impl Drop for Scanner {
    fn drop(&mut self) {
        cache(&self.0, |c| c.scanning = false)
    }
}
// Read outside the writer gate. A changed job, a pause or a switch of spaces makes
// any late slice ineligible. No background work can invalidate a pending model preview.
fn slice(state: &AppState, p: &str, key: &Key, watch_event: bool) -> Res<bool> {
    // A foreground action may have started after the async idle check.
    // Return before opening the library or touching any source.
    if cache(key, |c| c.active.is_some()) {
        return Err(BUSY.into());
    }
    let ws = context(state, p)?;
    let c = library::conn(&state.data_dir)?;
    let j = load(&c, p)?;
    let Some(mut q) = j.queue else {
        return Ok(false);
    };
    if q.paused {
        return Ok(false);
    }
    let epoch = q.epoch.clone();
    if watch_event && q.watch {
        if q.running() {
            q.rescan = true;
        } else {
            q.reset(q.scope.clone());
        }
    }
    if !q.running() {
        return Ok(false);
    }
    if q.remaining.is_empty() && q.rescan {
        q.reset(q.scope.clone())
    }
    let db = crate::db::inspect(&ws.db)?;
    let mut pending = q.ready.iter().cloned().collect::<HashSet<_>>();
    for _ in 0..SLICE {
        let Some(id) = q.remaining.pop() else { break };
        q.scanned += 1;
        let Ok(hash) = fingerprint(&c, &db, &ws, p, &id) else {
            q.failed.insert(id.clone());
            if j.applied || !j.ids.contains(&id) {
                pending.remove(&id);
                q.reviewed.remove(&id);
                q.skipped.remove(&id);
            }
            continue;
        };
        q.failed.remove(&id);
        if q.reviewed.get(&id) != Some(&hash) && pending.insert(id.clone()) {
            q.reviewed.remove(&id);
            q.skipped.remove(&id);
            q.ready.push(id);
        }
    }
    q.ready.retain(|id| pending.contains(id));
    let running = q.running();
    context(state, p)?;
    let _guard = Running::start_scan(key.clone())?;
    let _permit = maintenance::mutation(&state.data_dir)?;
    let mut current = load(&c, p)?;
    if j.token != current.token
        || current
            .queue
            .as_ref()
            .is_none_or(|v| v.epoch != epoch || v.paused)
    {
        return Err(CHANGED.into());
    }
    current.queue = Some(q);
    store(&c, p, &current)?;
    Ok(running)
}

// Only one scanner per space can wait here. Poll the in-memory gate with
// capped backoff. A long request consumes neither a blocking worker nor
// repeated file reads. Pending events stay coalesced until work can start.
async fn wait_for_idle(key: &Key) {
    let mut ms = 50;
    while cache(key, |c| c.active.is_some()) {
        tokio::time::sleep(std::time::Duration::from_millis(ms)).await;
        ms = (ms * 2).min(1000);
    }
}

pub(super) fn schedule(app: tauri::AppHandle, p: String, watch_event: bool) {
    let key = (app.state::<AppState>().data_dir.clone(), p.clone());
    let start = cache(&key, |c| {
        c.recheck |= watch_event;
        if c.scanning {
            return false;
        }
        c.scanning = true;
        true
    });
    if !start {
        return;
    }
    tauri::async_runtime::spawn(async move {
        let guard = Scanner(key.clone());
        let mut changes = 0;
        loop {
            wait_for_idle(&key).await;
            let watch = cache(&key, |c| std::mem::take(&mut c.recheck));
            let (handle, project, task_key) = (app.clone(), p.clone(), key.clone());
            let result = tauri::async_runtime::spawn_blocking(move || {
                slice(&handle.state::<AppState>(), &project, &task_key, watch)
            })
            .await;
            match result {
                Ok(Ok(true)) => changes = 0,
                Ok(Err(e)) if e == BUSY => {
                    // A writer won the checkpoint race. Wait for it without
                    // using up the independent stale-input retry allowance.
                    cache(&key, |c| c.recheck |= watch);
                }
                Ok(Err(e)) if e == CHANGED && changes < 3 => {
                    cache(&key, |c| c.recheck |= watch);
                    changes += 1;
                    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
                }
                _ => break,
            }
        }
        drop(guard);
        let _ = app.emit("organize-change", &p);
        if cache(&key, |c| c.recheck) {
            schedule(app.clone(), p, false)
        }
    });
}

#[cfg(test)]
pub(super) fn tick(state: &AppState, p: &str, watch_event: bool) -> Res<bool> {
    slice(state, p, &(state.data_dir.clone(), p.into()), watch_event)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_busy_writer_holds_only_the_idle_gate_and_preserves_watch_events() {
        let dir = tempfile::tempdir().unwrap();
        let key = (dir.path().to_path_buf(), "test".to_string());
        let writer = Running::start(key.clone(), "foreground").unwrap();
        cache(&key, |c| c.recheck = true);
        let waiting = wait_for_idle(&key);
        tokio::pin!(waiting);
        assert!(
            tokio::time::timeout(std::time::Duration::from_millis(60), &mut waiting)
                .await
                .is_err()
        );
        assert!(cache(&key, |c| c.recheck));
        drop(writer);
        tokio::time::timeout(std::time::Duration::from_secs(2), waiting)
            .await
            .unwrap();
        assert!(cache(&key, |c| c.recheck && c.active.is_none()));
        assert!(dir.path().read_dir().unwrap().next().is_none());
    }
}

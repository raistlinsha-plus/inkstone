//! Read-only source refresh. Rebuild just the selected stale documents in
//! memory. Persist through the normal validated transaction after review.
//! Never return the stored (unmasked) graph, previous quotes, or model data.
use super::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, LazyLock, Mutex,
};
use uuid::Uuid;

static RUNS: LazyLock<Mutex<HashMap<Uuid, Arc<AtomicBool>>>> = LazyLock::new(Default::default);

struct PreviewRun {
    id: Uuid,
    cancelled: Arc<AtomicBool>,
}
impl PreviewRun {
    fn begin(id: Uuid) -> Result<Self, String> {
        let mut runs = RUNS.lock().map_err(err)?;
        if runs.len() >= 8 || runs.contains_key(&id) {
            return Err(RETRY.into());
        }
        let cancelled = Arc::new(AtomicBool::new(false));
        runs.insert(id, cancelled.clone());
        Ok(Self { id, cancelled })
    }
    fn stop(id: Uuid) -> Result<(), String> {
        if let Some(flag) = RUNS.lock().map_err(err)?.get(&id) {
            flag.store(true, Ordering::Release);
        }
        Ok(())
    }
    fn check(&self) -> Result<(), String> {
        if self.cancelled.load(Ordering::Acquire) {
            Err("已停止预览".into())
        } else {
            Ok(())
        }
    }
}
impl Drop for PreviewRun {
    fn drop(&mut self) {
        if let Ok(mut runs) = RUNS.lock() {
            runs.remove(&self.id);
        }
    }
}

const RETRY: &str = "资料、权限或图谱已变化，请重新打开图谱后核对";

#[derive(Serialize)]
pub(crate) struct Change {
    doc: String,
    hash: String,
    partial: bool,
    pending: Vec<String>,
    #[serde(flatten)]
    delta: revision::Delta,
}

#[derive(Serialize)]
pub(crate) struct Preview {
    value: Graph,
    changes: Vec<Change>,
    unavailable: Vec<String>,
    related: Vec<String>,
    linked: Option<linked::Updates>,
}

// A preview needs counts and positions only. Keep private text and the
// full graph in Rust until the user explicitly stages a rechecked batch.
#[derive(Serialize)]
#[serde(untagged)]
pub(crate) enum PreviewResult {
    Staged(Box<Preview>),
    Summary {
        changes: Vec<Change>,
        unavailable: Vec<String>,
        related: Vec<String>,
        linked: Option<linked::Updates>,
        lines: Vec<(String, usize, String)>,
    },
    Cancelled,
}

impl Preview {
    fn summarize(self) -> PreviewResult {
        let wanted: HashSet<_> = self.changes.iter().flat_map(|c| c.pending.iter()).collect();
        let lines = self
            .value
            .facts
            .into_iter()
            .filter(|f| wanted.contains(&f.id))
            .map(|f| (f.id, f.line, f.predicate))
            .collect();
        PreviewResult::Summary {
            changes: self.changes,
            unavailable: self.unavailable,
            related: self.related,
            linked: self.linked,
            lines,
        }
    }
}

struct Prepared {
    preview: Preview,
    baseline: (String, Graph),
    expected: String,
}

struct Scan {
    source: Source,
    graph: Graph,
    delta: revision::Delta,
}

/// Use the schema alone. In particular, room lookups must not consult names
/// from another stale source. Only proven, previously reviewed links can
/// reconnect the rescanned document to the graph.
fn scan(old: &Graph, input: &Input) -> Option<Scan> {
    // A unique line/key in a truncated excerpt need not be unique in the
    // full document. Leave that source intact for a manual extraction.
    if input.partial {
        return None;
    }
    let mut graph = Graph {
        schema: Schema {
            types: old.schema.types.clone(),
            fields: old.schema.fields.clone(),
            separate: vec![],
            bindings: vec![],
        },
        ..Default::default()
    };
    let proposal = extract::local(&graph, input);
    if proposal.facts.len() > 1000 {
        return None;
    }
    graph.entities = proposal.entities;
    graph.facts = proposal.facts;
    let delta = revision::rebase(old, &mut graph, input);
    let source = Source {
        doc: input.doc.clone(),
        hash: input.hash.clone(),
        partial: graph.facts.is_empty() || !proposal.issues.is_empty(),
        issues: proposal.issues,
    };
    Some(Scan {
        source,
        graph,
        delta,
    })
}

fn rebuild(
    mut old: Graph,
    scans: Vec<Scan>,
) -> Result<(Graph, Vec<Change>, HashSet<String>), String> {
    let selected: HashSet<_> = scans.iter().map(|s| s.source.doc.clone()).collect();
    let mut detached = HashSet::new();
    old.facts.retain(|f| {
        if !selected.contains(&f.doc) {
            return true;
        }
        detached.insert(f.subject.clone());
        if !f.object.is_empty() {
            detached.insert(f.object.clone());
        }
        false
    });
    // Preserve the identity behind a confirmed cross-document link only
    // when both typed endpoints and their keys survived a unique quote.
    for scan in &scans {
        for id in scan.delta.links.values() {
            detached.remove(id);
        }
    }
    let related = old
        .facts
        .iter()
        .filter(|f| {
            matches!(f.status.as_str(), "accepted" | "history")
                && (detached.contains(&f.subject) || detached.contains(&f.object))
        })
        .map(|f| f.id.clone())
        .collect();
    service::detach(&mut old, &detached);
    let mut used: HashSet<_> = old.entities.iter().map(|e| e.id.clone()).collect();
    let mut changes = Vec::new();
    for Scan {
        source,
        mut graph,
        mut delta,
    } in scans
    {
        let slot = old
            .sources
            .iter_mut()
            .find(|s| s.doc == source.doc)
            .ok_or(RETRY)?;
        *slot = source.clone();
        let mut links = std::mem::take(&mut delta.links);
        for mut entity in graph.entities {
            if links.contains_key(&entity.id) {
                continue;
            }
            let id = entity.id.clone();
            // Restoring an earlier file revision can repeat a deterministic
            // ID. A collision alone never establishes shared identity.
            while !used.insert(entity.id.clone()) {
                entity.id = files::hash(format!(
                    "refresh\0{}\0{}\0{}",
                    source.doc, source.hash, entity.id
                ));
            }
            links.insert(id, entity.id.clone());
            old.entities.push(entity);
        }
        let mut pending = vec![];
        for f in &mut graph.facts {
            f.subject = links.get(&f.subject).ok_or(RETRY)?.clone();
            if !f.object.is_empty() {
                f.object = links.get(&f.object).ok_or(RETRY)?.clone();
            }
            if f.status == "pending" && !delta.carried.contains(&f.id) {
                pending.push(f.id.clone());
            }
        }
        changes.push(Change {
            doc: source.doc,
            hash: source.hash,
            partial: source.partial,
            pending,
            delta,
        });
        old.facts.append(&mut graph.facts);
    }
    service::trim_pairs(&mut old);
    validate::shape(&old)?;
    Ok((old, changes, related))
}

fn prepare(
    state: &AppState,
    c: &mut Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    ids: &[String],
) -> Result<Prepared, String> {
    prepare_checked(state, c, ws, space, expected, ids, None)
}

fn prepare_checked(
    state: &AppState,
    c: &mut Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    ids: &[String],
    run: Option<&PreviewRun>,
) -> Result<Prepared, String> {
    let check = || run.map_or(Ok(()), PreviewRun::check);
    check()?;
    if ids.is_empty() || ids.len() > 20 || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err("一次可核对 1 至 20 篇变更资料，请勿重复选择".into());
    }
    service::current(state, space)?;
    let tx = c.transaction().map_err(err)?;
    let (rev, old) = store::read(&tx, space)?;
    check()?;
    let (visible, mut stale) = service::availability(&tx, ws, space, &rev, &old)?;
    tx.commit().map_err(err)?;
    if visible != expected || ids.iter().any(|id| !stale.contains(id)) {
        return Err(RETRY.into());
    }
    let mut scans = vec![];
    let mut unavailable = vec![];
    for id in ids {
        check()?;
        let result = service::read_input(state, space, id, true)
            .ok()
            .filter(|input| {
                old.sources
                    .iter()
                    .any(|s| s.doc == *id && s.hash != input.hash)
            })
            .and_then(|input| scan(&old, &input));
        if let Some(result) = result {
            scans.push(result);
            stale.retain(|doc| doc != id);
        } else {
            unavailable.push(id.clone());
        }
    }
    check()?;
    let linked = linked::updates(
        state,
        c,
        space,
        &old,
        scans
            .iter()
            .filter(|s| !s.source.partial)
            .map(|s| (&s.source.doc, &s.graph)),
    )?;
    check()?;
    let (graph, mut changes, related) = rebuild(old, scans)?;
    check()?;
    // Read *all* authorizations again, including selected sources that
    // would still have the same stale bit under the persisted revision.
    let checked = service::project(c, ws, space, (rev.clone(), graph.clone()))?;
    service::current(state, space)?;
    if checked.stale != stale || store::revision(c, space)? != rev {
        return Err(RETRY.into());
    }
    check()?;
    let visible: HashSet<_> = checked.graph.facts.iter().map(|f| &f.id).collect();
    for change in &mut changes {
        change.pending.retain(|id| visible.contains(id));
    }
    let related = checked
        .graph
        .facts
        .iter()
        .filter(|f| related.contains(&f.id))
        .map(|f| f.id.clone())
        .collect();
    Ok(Prepared {
        preview: Preview {
            linked: linked.and_then(|l| l.visible(&visible)),
            value: checked.graph,
            changes,
            unavailable,
            related,
        },
        baseline: (rev, graph),
        expected: checked.rev,
    })
}

#[tauri::command]
pub(crate) async fn graph_refresh(
    app: tauri::AppHandle,
    project_id: String,
    expected: String,
    ids: Vec<String>,
    preview_id: Option<String>,
    summary_only: Option<bool>,
    cancel: Option<bool>,
) -> Result<PreviewResult, String> {
    use tauri::Manager;
    let id = preview_id
        .as_deref()
        .map(Uuid::parse_str)
        .transpose()
        .map_err(err)?
        .unwrap_or_else(Uuid::new_v4);
    if cancel == Some(true) {
        PreviewRun::stop(id)?;
        return Ok(PreviewResult::Cancelled);
    }
    let run = PreviewRun::begin(id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ws = service::current(&state, &project_id)?;
        let mut c = library::conn(&state.data_dir)?;
        let preview = prepare_checked(
            &state,
            &mut c,
            &ws,
            &project_id,
            &expected,
            &ids,
            Some(&run),
        )?
        .preview;
        run.check()?;
        Ok(if summary_only == Some(true) {
            preview.summarize()
        } else {
            PreviewResult::Staged(Box::new(preview))
        })
    })
    .await
    .map_err(err)?
}

/// Recompute the baseline from the actual source and the saved decisions.
/// Never trust preview entity IDs, old hashes or stale flags supplied by UI.
#[cfg(test)]
pub(super) fn save(
    state: &AppState,
    c: &mut Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    ids: &[String],
    g: &Graph,
) -> Result<String, String> {
    save_linked(state, c, ws, space, expected, ids, g, None)
}

#[allow(clippy::too_many_arguments)]
pub(super) fn save_linked(
    state: &AppState,
    c: &mut Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    ids: &[String],
    g: &Graph,
    requested: Option<&linked::Updates>,
) -> Result<String, String> {
    let prepared = prepare(state, c, ws, space, expected, ids)?;
    let base = &prepared.preview.value;
    if !prepared.preview.unavailable.is_empty()
        || g.sources != base.sources
        || g.schema.types != base.schema.types
        || g.schema.fields != base.schema.fields
        || g.schema.bindings != base.schema.bindings
    {
        return Err(RETRY.into());
    }
    // Reviews can change status and resolve identities, but cannot splice
    // other facts into this batch or silently drop facts from other sources.
    let facts: HashMap<_, _> = base.facts.iter().map(|f| (&f.id, f)).collect();
    if g.facts.len() != facts.len()
        || g.facts.iter().any(|f| {
            facts.get(&f.id).is_none_or(|b| {
                (f.subject != b.subject && requested.is_some_and(|r| r.ids.contains(&f.id)))
                    || f.doc != b.doc
                    || f.hash != b.hash
                    || f.line != b.line
                    || f.quote != b.quote
                    || f.value != b.value
                    || f.predicate != b.predicate
                    || f.date != b.date
                    || f.method != b.method
            })
        })
    {
        return Err(RETRY.into());
    }
    // Validation appends masked records back to the visible draft. If the
    // user left visible ordering unchanged, restore hidden rows to their
    // exact baseline positions as well, including between review batches.
    let same_order = base.entities == g.entities
        && base
            .facts
            .iter()
            .map(|f| &f.id)
            .eq(g.facts.iter().map(|f| &f.id));
    let hidden = prepared.baseline.1.facts.len() != g.facts.len()
        || prepared.baseline.1.entities.len() != g.entities.len();
    let order = (same_order && hidden).then(|| {
        let graph = &prepared.baseline.1;
        let entities: HashMap<_, _> = graph
            .entities
            .iter()
            .enumerate()
            .map(|(i, e)| (e.id.clone(), i))
            .collect();
        let facts: HashMap<_, _> = graph
            .facts
            .iter()
            .enumerate()
            .map(|(i, f)| (f.id.clone(), i))
            .collect();
        (entities, facts)
    });
    let linkable = prepared.preview.linked;
    let (rev, mut saved) =
        service::checked_changes(c, ws, space, &prepared.expected, g, prepared.baseline)?;
    if let Some((entities, facts)) = order {
        saved
            .entities
            .sort_by_key(|e| entities.get(&e.id).copied().unwrap_or(usize::MAX));
        saved
            .facts
            .sort_by_key(|f| facts.get(&f.id).copied().unwrap_or(usize::MAX));
    }
    if let Some(request) = requested {
        linked::commit(state, c, space, &rev, &saved, ids, request, linkable)
    } else {
        store::write_refresh(c, space, &rev, &saved, ids)
    }
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod cost;

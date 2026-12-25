//! Portable knowledge is a narrow, versioned projection, never a database dump.
//! The renderer holds a short-lived ticket, not a path or editable payload.
//! Rehearsal and commit share the same merge rules and re-read current sources.
mod sheet;
#[cfg(test)]
mod tests;

use crate::{
    attributes, db, decisions::transfer as decisions, files, graph::transfer as graph, library,
    models::Workspace, wiki::transfer as wiki, AppState,
};
use rusqlite::{Connection, OpenFlags, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri_plugin_dialog::DialogExt;

const EXT: &str = "inkknowledge";
const FORMAT: &str = "inkstone.knowledge.v1";
const MAX_BYTES: usize = 48 * 1024 * 1024;
const MAX_DOCS: usize = 10_000;
pub(crate) const INVALID: &str = "invalid";
const CHANGED: &str = "changed";
const LIMIT: &str = "limit";
pub(crate) fn err(e: impl std::fmt::Display) -> String {
    if cfg!(test) {
        e.to_string()
    } else {
        "unavailable".into()
    }
}
fn digest(value: &impl Serialize) -> Result<String, String> {
    Ok(files::hash(serde_json::to_vec(value).map_err(err)?))
}
#[derive(Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
struct Selection {
    properties: bool,
    graph: bool,
    wiki: bool,
    decisions: bool,
}
#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Package {
    format: String,
    sources: BTreeMap<String, Source>,
    properties: Option<sheet::Sheet>,
    graph: Option<crate::graph::Graph>,
    wiki: Vec<wiki::Topic>,
    decisions: Vec<decisions::History>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    digest: String,
    payload: Package,
}
#[derive(Clone, Debug, Default, Serialize, PartialEq, Eq)]
pub(crate) struct Stats {
    pub ready: usize,
    pub same: usize,
    pub conflicts: usize,
    pub missing: usize,
    pub examples: Vec<String>,
}
impl Stats {
    pub fn conflict(&mut self, name: &str) {
        self.conflicts += 1;
        if self.examples.len() < 6 {
            self.examples.push(name.chars().take(100).collect());
        }
    }
}
#[derive(Default, Serialize, PartialEq, Eq, Debug)]
struct Report {
    properties: Stats,
    graph: Stats,
    wiki: Stats,
    decisions: Stats,
    sources: usize,
    unmatched: Vec<String>,
    matched: usize,
    // Server-only data to recheck just before publishing a staged export.
    #[serde(skip)]
    export_check: Option<(BTreeSet<String>, String)>,
}
impl Report {
    fn ready(&self) -> usize {
        self.properties.ready + self.graph.ready + self.wiki.ready + self.decisions.ready
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    title: String,
    hash: String,
}
pub(crate) struct Doc {
    pub id: String,
    pub title: String,
    pub path: String,
    pub hash: String,
    pub raw: String,
    pub body: String,
    pub indexed: bool,
}
pub(crate) struct Docs(BTreeMap<String, Doc>);
impl Docs {
    fn binding(&self) -> Result<String, String> {
        digest(
            &self
                .0
                .iter()
                .map(|(id, d)| (id, &d.id, &d.title, &d.path, &d.hash, d.indexed))
                .collect::<Vec<_>>(),
        )
    }

    pub fn get(&self, id: &str, hash: &str) -> Option<&Doc> {
        self.0.get(id).filter(|d| d.hash == hash)
    }
}

// Patched paths supplied by the package never participate in file lookup.
// A stable ID wins only with the exact digest. Otherwise require a unique
// matching document in both spaces. Never collapse two old sources into one.
fn scan(
    c: &Connection,
    ws: &Workspace,
    space: &str,
    wanted: &BTreeSet<String>,
    from: Option<&BTreeMap<String, Source>>,
) -> Result<Docs, String> {
    if wanted.is_empty() {
        return Ok(Docs(BTreeMap::new()));
    }
    if wanted.len() > MAX_DOCS {
        return Err(LIMIT.into());
    }
    let mut hashes: HashMap<&str, Vec<&String>> = HashMap::new();
    if let Some(manifest) = from {
        for id in wanted {
            let src = manifest.get(id).ok_or(INVALID)?;
            if src.hash.len() != 64
                || !src.hash.bytes().all(|b| b.is_ascii_hexdigit())
                || src.title.len() > 4096
            {
                return Err(INVALID.into());
            }
            hashes.entry(&src.hash).or_default().push(id);
        }
    }
    let index = db::inspect(&ws.db)?;
    let mut q = c
        .prepare(
            "SELECT id,title,path FROM documents WHERE project=? AND status='ready' ORDER BY id",
        )
        .map_err(err)?;
    let rows = q
        .query_map([space], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
            ))
        })
        .map_err(err)?;
    let mut candidates = BTreeMap::new();
    let mut by_hash: HashMap<String, Vec<String>> = HashMap::new();
    let mut total = 0usize;
    for row in rows {
        let (id, title, path) = row.map_err(err)?;
        if from.is_none() && !wanted.contains(&id) {
            continue;
        }
        if !crate::chunk_manager::allows_full_text(&index, &path)? {
            continue;
        }
        let Ok(file) = files::resolve(&ws.root, &path, false) else {
            continue;
        };
        if file != ws.root.join(&path) || !file.is_file() {
            continue;
        }
        let Ok(raw) = files::read_text(&file) else {
            continue;
        };
        let hash = files::hash(&raw);
        if from.is_some() && !hashes.contains_key(hash.as_str()) {
            continue;
        }
        total += raw.len();
        if total > 96 * 1024 * 1024 || candidates.len() >= MAX_DOCS {
            return Err(LIMIT.into());
        }
        let body = crate::calendar::tasks::retrieval_text(&files::reading_text(&raw)).to_string();
        let indexed = raw.len() <= 2_000_000
            && db::keyword_complete(&index, &path, &hash)
            && index
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM chunks WHERE path=? AND hash=?)",
                    [&path, &hash],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(err)?;
        by_hash.entry(hash.clone()).or_default().push(id.clone());
        candidates.insert(
            id.clone(),
            Doc {
                id,
                title,
                path,
                hash,
                raw,
                body,
                indexed,
            },
        );
    }
    let Some(manifest) = from else {
        return Ok(Docs(candidates));
    };
    let mut matched = BTreeMap::new();
    for old in wanted {
        let source = &manifest[old];
        if candidates.get(old).is_some_and(|d| d.hash == source.hash) {
            matched.insert(old.clone(), candidates.remove(old).ok_or(INVALID)?);
        }
    }
    for (hash, ids) in hashes {
        let Some(local) = by_hash.get(hash) else {
            continue;
        };
        let mut left = ids.into_iter().filter(|old| !matched.contains_key(*old));
        let mut right = local.iter().filter(|id| candidates.contains_key(*id));
        if let (Some(old), None, Some(id), None) =
            (left.next(), left.next(), right.next(), right.next())
        {
            matched.insert(old.clone(), candidates.remove(id).ok_or(INVALID)?);
        }
    }
    Ok(Docs(matched))
}

impl Package {
    fn wanted(&self, s: Selection) -> BTreeSet<String> {
        let mut ids = BTreeSet::new();
        if let Some(sheet) = self.properties.as_ref().filter(|_| s.properties) {
            ids.extend(sheet.rows.keys().cloned())
        }
        if let Some(g) = self.graph.as_ref().filter(|_| s.graph) {
            ids.extend(g.sources.iter().map(|d| d.doc.clone()))
        }
        if s.wiki {
            for t in &self.wiki {
                ids.extend(t.sources())
            }
        }
        if s.decisions {
            for d in &self.decisions {
                ids.extend(d.sources())
            }
        }
        ids
    }
    fn encode(self) -> Result<Vec<u8>, String> {
        let data = serde_json::to_vec(&Archive {
            digest: digest(&self)?,
            payload: self,
        })
        .map_err(err)?;
        if data.len() > MAX_BYTES {
            return Err(LIMIT.into());
        }
        Ok(data)
    }
    fn decode(data: &[u8]) -> Result<Self, String> {
        if data.len() > MAX_BYTES {
            return Err(LIMIT.into());
        }
        let archive: Archive = serde_json::from_slice(data).map_err(|_| INVALID)?;
        if archive.payload.format != FORMAT
            || archive.digest != digest(&archive.payload)?
            || archive.payload.sources.len() > MAX_DOCS
        {
            return Err(INVALID.into());
        }
        Ok(archive.payload)
    }
}

fn context(state: &AppState, space: &str, c: &Connection) -> Result<Workspace, String> {
    let ws = crate::workspace(state)?;
    if (space != "inbox" && uuid::Uuid::parse_str(space).is_err())
        || library::base(&state.data_dir)
            .join("projects")
            .canonicalize()
            .map_err(err)?
            .join(space)
            != ws.root
        || !c
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM projects WHERE id=?)",
                [space],
                |r| r.get::<_, bool>(0),
            )
            .map_err(err)?
    {
        return Err(CHANGED.into());
    }
    let layout: Option<String> = c
        .query_row(
            "SELECT value FROM preferences WHERE key=?",
            [format!("workspace.layout.v1:{space}")],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?;
    if let Some(raw) = layout {
        if serde_json::from_str::<serde_json::Value>(&raw).map_err(err)?["archived"] == true {
            return Err(CHANGED.into());
        }
    }
    Ok(ws)
}

fn regular(path: &Path) -> Result<bool, String> {
    match path.symlink_metadata() {
        Ok(m) if m.file_type().is_file() => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        _ => Err(INVALID.into()),
    }
}
fn connect(data: &Path, s: Selection, write: bool) -> Result<Connection, String> {
    let catalog = library::base(data).join("catalog.sqlite3");
    let flags = if write {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    } else {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    };
    if !regular(&catalog)? {
        return Err(CHANGED.into());
    }
    let c = Connection::open_with_flags(catalog, flags).map_err(err)?;
    c.busy_timeout(Duration::from_secs(3)).map_err(err)?;
    c.execute_batch("PRAGMA foreign_keys=ON").map_err(err)?;
    if s.wiki {
        let file = data.join("wiki.sqlite3");
        if regular(&file)? || write {
            if write {
                wiki::prepare(data)?;
            }
            c.execute(
                "ATTACH DATABASE ? AS portable_wiki",
                [file.to_str().ok_or(INVALID)?],
            )
            .map_err(err)?;
            wiki::check_store(&c)?;
        }
    }
    if s.decisions {
        let file = data.join("assistant.sqlite3");
        if regular(&file)? || write {
            if write {
                decisions::prepare(data)?;
            }
            c.execute(
                "ATTACH DATABASE ? AS portable_decisions",
                [file.to_str().ok_or(INVALID)?],
            )
            .map_err(err)?;
        }
    }
    if !write {
        c.execute_batch("PRAGMA query_only=ON").map_err(err)?;
    }
    Ok(c)
}

fn collect(state: &AppState, space: &str, s: Selection) -> Result<(Vec<u8>, Report), String> {
    let c = connect(&state.data_dir, s, false)?;
    let tx = c.unchecked_transaction().map_err(err)?;
    let ws = context(state, space, &tx)?;
    let mut pack = Package {
        format: FORMAT.into(),
        ..Default::default()
    };
    let mut report = Report::default();
    if s.properties {
        pack.properties = sheet::read(&tx, space)?
    }
    if s.graph {
        pack.graph = graph::read(&tx, &ws, space, &mut report.graph)?
    }
    if s.wiki {
        pack.wiki = wiki::read(&tx, space)?
    }
    if s.decisions {
        pack.decisions = decisions::read(&tx, space)?
    }
    let requested = pack.wanted(s);
    let docs = scan(&tx, &ws, space, &requested, None)?;
    report.export_check = Some((requested, docs.binding()?));
    if let Some(sheet) = &mut pack.properties {
        sheet.filter(&docs, &mut report.properties)?
    }
    if report.properties.ready == 0 {
        pack.properties = None;
    }
    if let Some(g) = &pack.graph {
        if g.sources
            .iter()
            .any(|source| docs.get(&source.doc, &source.hash).is_none())
        {
            return Err(CHANGED.into());
        }
    }
    report.wiki.missing = pack.wiki.len();
    report.decisions.missing = pack.decisions.len();
    pack.wiki.retain(|t| t.current(&docs));
    pack.decisions.retain_mut(|h| h.available(&docs));
    report.wiki.missing -= pack.wiki.len();
    report.decisions.missing -= pack.decisions.len();
    report.wiki.ready = pack.wiki.len();
    report.decisions.ready = pack.decisions.len();
    for id in pack.wanted(s) {
        let d = docs.0.get(&id).ok_or(CHANGED)?;
        pack.sources.insert(
            id,
            Source {
                title: d.title.clone(),
                hash: d.hash.clone(),
            },
        );
    }
    report.sources = pack.sources.len();
    report.matched = report.sources;
    context(state, space, &tx)?;
    Ok((pack.encode()?, report))
}

fn restore(
    state: &AppState,
    space: &str,
    s: Selection,
    data: &[u8],
    expected: Option<&str>,
) -> Result<(Report, String), String> {
    let pack = Package::decode(data)?;
    let chosen = Selection {
        properties: s.properties && pack.properties.is_some(),
        graph: s.graph && pack.graph.is_some(),
        wiki: s.wiki && !pack.wiki.is_empty(),
        decisions: s.decisions && !pack.decisions.is_empty(),
    };
    let write = expected.is_some();
    if write {
        context(
            state,
            space,
            &connect(&state.data_dir, Selection::default(), false)?,
        )?;
    }
    let mut c = connect(&state.data_dir, chosen, write)?;
    let tx = c
        .transaction_with_behavior(if write {
            TransactionBehavior::Immediate
        } else {
            TransactionBehavior::Deferred
        })
        .map_err(err)?;
    let ws = context(state, space, &tx)?;
    let wanted = pack.wanted(chosen);
    let docs = scan(&tx, &ws, space, &wanted, Some(&pack.sources))?;
    let mut report = Report {
        sources: wanted.len(),
        matched: docs.0.len(),
        unmatched: wanted
            .iter()
            .filter(|id| !docs.0.contains_key(*id))
            .take(8)
            .map(|id| pack.sources[id].title.chars().take(100).collect())
            .collect(),
        ..Default::default()
    };
    let binding = docs.binding()?;
    if let Some(sheet) = pack.properties.filter(|_| chosen.properties) {
        sheet.merge(&tx, space, &docs, write, &mut report.properties)?
    }
    if let Some(g) = pack.graph.filter(|_| chosen.graph) {
        graph::merge(&tx, &ws, space, g, &docs, write, &mut report.graph)?
    }
    if chosen.wiki {
        wiki::merge(&tx, space, pack.wiki, &docs, write, &mut report.wiki)?
    }
    if chosen.decisions {
        decisions::merge(
            &tx,
            space,
            pack.decisions,
            &docs,
            write,
            &mut report.decisions,
        )?
    }
    drop(docs);
    let hash = digest(&(space, s, files::hash(data), &binding, &report))?;
    context(state, space, &tx)?;
    if let Some(key) = expected {
        if key != hash || report.ready() == 0 {
            return Err(CHANGED.into());
        }
        // A writer outside Inkstone can replace a source while a batch is
        // being checked. Reopen the index and resolve all matches again.
        if scan(&tx, &ws, space, &wanted, Some(&pack.sources))?.binding()? != binding {
            return Err(CHANGED.into());
        }
        context(state, space, &tx)?;
        tx.commit().map_err(err)?;
    }
    Ok((report, hash))
}

fn read(path: &Path) -> Result<Vec<u8>, String> {
    if !regular(path)?
        || path
            .extension()
            .and_then(|e| e.to_str())
            .is_none_or(|e| !e.eq_ignore_ascii_case(EXT))
    {
        return Err(INVALID.into());
    }
    let mut buf = Vec::new();
    fs::File::open(path)
        .map_err(err)?
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(err)?;
    if buf.len() > MAX_BYTES {
        return Err(LIMIT.into());
    }
    Ok(buf)
}
fn save(
    state: &AppState,
    space: &str,
    path: &Path,
    data: &[u8],
    report: &Report,
) -> Result<(), String> {
    let mut file = tempfile::NamedTempFile::new_in(path.parent().ok_or(INVALID)?).map_err(err)?;
    file.write_all(data).map_err(err)?;
    file.as_file().sync_all().map_err(err)?;
    let (wanted, binding) = report.export_check.as_ref().ok_or(CHANGED)?;
    let c = connect(&state.data_dir, Selection::default(), false)?;
    let ws = context(state, space, &c)?;
    if scan(&c, &ws, space, wanted, None)?.binding()? != *binding {
        return Err(CHANGED.into());
    }
    context(state, space, &c)?;
    file.persist(path).map_err(err)?;
    Ok(())
}

struct Ticket {
    time: Instant,
    nonce: String,
    project: String,
    hash: String,
    path: PathBuf,
}
static PREVIEW: Mutex<Option<Ticket>> = Mutex::new(None);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Request {
    project: String,
    action: String,
    selection: Selection,
    #[serde(default)]
    token: String,
}

#[tauri::command]
pub(crate) async fn knowledge_transfer(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    request: Request,
) -> Result<serde_json::Value, String> {
    use serde_json::json;
    let Request {
        project,
        action,
        selection: s,
        token,
    } = request;
    if s == Selection::default() {
        return Err(INVALID.into());
    }
    let mut picked = None;
    if action == "preview" {
        let (send, receive) = tokio::sync::oneshot::channel();
        app.dialog()
            .file()
            .add_filter("Inkstone", &[EXT])
            .pick_file(move |file| {
                let _ = send.send(file);
            });
        let Some(file) = receive.await.map_err(err)? else {
            return Ok(json!(null));
        };
        picked = Some(file.into_path().map_err(err)?);
    }
    if action == "export" {
        picked = crate::export_destination::choose(&app, "Inkstone.inkknowledge", "Inkstone", EXT)
            .await?;
        if picked.is_none() {
            return Ok(json!(null));
        }
    }
    run(
        &state,
        Request {
            project,
            action,
            selection: s,
            token,
        },
        picked,
    )
}

// Hold no library permit while the user is choosing a path. A writer or
// exclusion already in progress blocks publication, without waiting on it.
fn run(
    state: &AppState,
    request: Request,
    picked: Option<PathBuf>,
) -> Result<serde_json::Value, String> {
    use serde_json::json;
    let Request {
        project,
        action,
        selection: s,
        token,
    } = request;
    let writing = matches!(action.as_str(), "apply" | "export");
    let _writer = writing
        .then(|| crate::maintenance::exclusive(&state.data_dir))
        .transpose()?;
    let _reader = (!writing)
        .then(|| crate::maintenance::mutation_scope(&state.data_dir, false))
        .transpose()?;
    match action.as_str() {
        "inspect" | "export" => {
            let (bytes, report) = collect(state, &project, s)?;
            let key = digest(&(&project, s, files::hash(&bytes), &report))?;
            if let Some(file) = picked {
                if key != token || report.ready() == 0 {
                    return Err(CHANGED.into());
                }
                save(state, &project, &file, &bytes, &report)?;
            }
            Ok(json!({"report":report,"token":key}))
        }
        "preview" => {
            let path = picked.ok_or(INVALID)?;
            let (report, hash) = restore(state, &project, s, &read(&path)?, None)?;
            let nonce = uuid::Uuid::new_v4().to_string();
            *PREVIEW.lock().map_err(err)? = Some(Ticket {
                time: Instant::now(),
                nonce: nonce.clone(),
                project,
                hash,
                path,
            });
            Ok(json!({"report":report,"token":nonce}))
        }
        "apply" => {
            let ticket = PREVIEW
                .lock()
                .map_err(err)?
                .take()
                .filter(|t| {
                    t.nonce == token
                        && t.project == project
                        && t.time.elapsed() < Duration::from_secs(900)
                })
                .ok_or(CHANGED)?;
            let bytes = read(&ticket.path)?;
            if restore(state, &project, s, &bytes, None)?.1 != ticket.hash {
                return Err(CHANGED.into());
            }
            let (report, _) = restore(state, &project, s, &bytes, Some(&ticket.hash))?;
            Ok(json!({"report":report,"token":""}))
        }
        _ => Err(INVALID.into()),
    }
}

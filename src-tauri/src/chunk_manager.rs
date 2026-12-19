//! Local, revision-checked chunk inspection and editing. The only authority for
//! text is the selected workspace or an already indexed generation. No text or
//! vector supplied in an edit request is trusted or sent to a provider.
pub(crate) mod portable;
mod policy;
pub(crate) mod defaults;
mod neighbors;
pub(crate) use neighbors::expand_active;
mod slicing;
mod storage;
#[cfg(test)]
mod tests;

use crate::{db, files, library, maintenance, models::*, AppState};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use slicing::*;
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use storage::*;
use tauri::{Manager, State};
/// Reads that bypass retrieval must not cross an exclusion or an unresolved anchor.
pub(crate) fn allows_full_text(c: &Connection, path: &str) -> Result<bool, String> {
    Ok(stored(c, path)?.is_none_or(|layout| {
        layout.strategy != "conflict" && !layout.parts.iter().any(|p| p.excluded)
    }))
}
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn digest(t: &impl Serialize) -> Result<String, String> {
    Ok(files::hash(serde_json::to_vec(t).map_err(err)?))
}
fn target(state: &AppState, root: &str) -> Result<Workspace, String> {
    let ws = crate::workspace(state)?;
    if ws.root.to_string_lossy() != root {
        return Err("工作区已切换，请重新打开空间管理".into());
    }
    Ok(ws)
}
type Catalogue = Option<HashMap<String, (String, String)>>;
fn title_of(catalogue: &Catalogue, path: &str) -> Result<String, String> {
    if let Some(docs) = catalogue {
        Ok(docs.get(path).ok_or("文档已移除或不在当前空间")?.1.clone())
    } else {
        Ok(Path::new(path)
            .file_name()
            .ok_or("文件名无效")?
            .to_string_lossy()
            .into_owned())
    }
}
fn read(ws: &Workspace, path: &str) -> Result<String, String> {
    let canonical = files::resolve(&ws.root, path, false)?;
    if canonical != ws.root.join(path) {
        return Err("请从文件的实际路径管理切片".into());
    }
    files::read_text(&canonical)
}
pub(crate) fn writable(data: &Path, ws: &Workspace) -> Result<(), String> {
    if let Some(id) = library::project_at_root(data, &ws.root) {
        if crate::organization::is_archived(data, &id)? {
            return Err("归档空间仅可查看，请先恢复空间".into());
        }
    }
    Ok(())
}
pub(crate) fn counts(
    c: &Connection,
    path: &str,
    hash: Option<&str>,
) -> Result<(usize, usize, usize, bool), String> {
    let chunks = c
        .query_row("SELECT count(*) FROM chunks WHERE path=?", [path], |r| {
            r.get(0)
        })
        .map_err(err)?;
    let vectors = if db::has_vectors(c) {
        c.query_row("SELECT count(*) FROM chunks c JOIN vectors v ON c.id=v.rowid WHERE c.path=?1 AND v.doc_path=?1",[path],|r|r.get(0)).map_err(err)?
    } else {
        0
    };
    let excluded = if schema(c) {
        c.query_row(
            "SELECT excluded FROM slice_layout WHERE path=?",
            [path],
            |r| r.get(0),
        )
        .optional()
        .map_err(err)?
        .unwrap_or(0)
    } else {
        0
    };
    Ok((
        chunks,
        vectors,
        excluded,
        hash.is_some_and(|h| available(c, path, h)),
    ))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    index: usize,
    start_line: usize,
    end_line: usize,
    heading: String,
    chars: usize,
    preview: String,
    vector: bool,
    excluded: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
}
impl Item {
    fn new(index: usize, p: &Piece, vector: bool, source: Option<&str>) -> Self {
        let c = &p.chunk;
        Self {
            index,
            start_line: c.start_line,
            end_line: c.end_line,
            heading: c.heading.clone(),
            chars: c.text.chars().count(),
            preview: c.text.trim().chars().take(150).collect(),
            vector,
            excluded: p.excluded,
            text: source.map(|_| c.text.clone()),
            source: source.map(|s| {
                s.lines()
                    .skip(c.start_line.saturating_sub(1))
                    .take(c.end_line.saturating_sub(c.start_line) + 1)
                    .collect::<Vec<_>>()
                    .join("\n")
            }),
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    source_hash: String,
    indexed_hash: Option<String>,
    revision: String,
    strategy: String,
    max_chars: usize,
    stale: bool,
    can_undo: bool,
    total: usize,
    items: Vec<Item>,
}
#[derive(Default)]
struct Filter {
    offset: Option<usize>,
    limit: Option<usize>,
    query: Option<String>,
    line: Option<usize>,
    detail: Option<usize>,
}
fn page(c: &Connection, path: &str, content: &str, f: Filter) -> Result<Page, String> {
    let hash = files::hash(content);
    let before = StateBefore::load(c, path)?;
    let stale = before.hash.as_ref().is_some_and(|h| h != &hash);
    let revision = before.revision(path, &hash)?;
    let query = f.query.as_deref().unwrap_or_default().trim().to_lowercase();
    if query.chars().count() > 1500 {
        return Err("请输入 1,500 字以内的检索词".into());
    }
    let mut total = 0;
    let mut items = vec![];
    if !stale {
        for (i, p) in before.layout.parts.iter().enumerate() {
            let part = &p.chunk;
            if let Some(index) = f.detail {
                if index != i {
                    continue;
                }
            } else if f
                .line
                .is_some_and(|n| n < part.start_line || n > part.end_line)
                || (!query.is_empty()
                    && !part.text.to_lowercase().contains(&query)
                    && !part.heading.to_lowercase().contains(&query))
            {
                continue;
            }
            total += 1;
            if f.detail.is_none()
                && (total <= f.offset.unwrap_or(0)
                    || items.len() >= f.limit.unwrap_or(50).clamp(1, 100))
            {
                continue;
            }
            items.push(Item::new(
                i,
                p,
                before.vector_indices.binary_search(&i).is_ok(),
                f.detail.map(|_| content),
            ));
        }
    }
    Ok(Page {
        can_undo: !stale && available(c, path, &hash),
        source_hash: hash,
        indexed_hash: before.hash,
        revision,
        strategy: before.layout.strategy,
        max_chars: before.layout.max_chars,
        stale,
        total,
        items,
    })
}
#[tauri::command]
pub(crate) async fn chunk_defaults(
    state: State<'_,AppState>,
    root: String,
    choice: Option<defaults::Choice>,
) -> Result<defaults::Choice,String> {
    let ws = target(&state,&root)?;
    if let Some(next)=choice {
        crate::check_idle(&state)?;
        writable(&state.data_dir,&ws)?;
        let mut c=db::open(&ws.db)?;
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
        let _guard=maintenance::exclusive(&state.data_dir)?;
        target(&state,&root)?;
        writable(&state.data_dir,&ws)?;
        let saved=defaults::write(&tx,next)?;
        tx.commit().map_err(err)?;
        Ok(saved)
    } else {
        defaults::read(&db::inspect(&ws.db)?)
    }
}
#[tauri::command]
pub(crate) async fn chunk_page(
    state: State<'_, AppState>,
    root: String,
    path: String,
    offset: Option<usize>,
    limit: Option<usize>,
    query: Option<String>,
    line: Option<usize>,
    detail: Option<usize>,
) -> Result<Page, String> {
    let ws = target(&state, &root)?;
    let data = state.data_dir.clone();
    let generation = state.workspace_generation.load(Ordering::SeqCst);
    let report = tauri::async_runtime::spawn_blocking(move || {
        library::lifecycle::require_ready(&data, &ws, &path)?;
        let content = read(&ws, &path)?;
        let p = page(
            &db::inspect(&ws.db)?,
            &path,
            &content,
            Filter {
                offset,
                limit,
                query,
                line,
                detail,
            },
        )?;
        library::lifecycle::require_ready(&data, &ws, &path)?;
        if files::hash(read(&ws, &path)?) != p.source_hash {
            return Err("原文已更新，请重新读取切片".into());
        }
        Ok::<_, String>(p)
    })
    .await
    .map_err(|_| "未能读取切片")??;
    target(&state, &root)?;
    if state.workspace_generation.load(Ordering::SeqCst) != generation {
        return Err("空间已切换，请重新读取切片".into());
    }
    Ok(report)
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Edit {
    action: String,
    index: usize,
    at: Option<usize>,
}
#[derive(Deserialize, Serialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    root: String,
    paths: Vec<String>,
    strategy: String,
    max_chars: usize,
    #[serde(default)]
    edits: Vec<Edit>,
    #[serde(default,skip_serializing_if="Option::is_none")]
    preview_query:Option<String>,
    revision: Option<String>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Report {
    path: String,
    before: usize,
    after: usize,
    excluded: usize,
    characters: usize,
    reused_vectors: usize,
    items: Vec<Item>,
    protected: bool,
    changed: bool,
    strategy: String,
    marker_count:usize,
    heading_count:usize,
    duplicate_chars:usize,
    omitted_chars:usize,
    shortest:usize,
    longest:usize,
    unmatched:bool,
    current_hits:Vec<policy::SearchHit>,
    proposed_hits:Vec<policy::SearchHit>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Plan {
    token: String,
    documents: Vec<Report>,
    changed: usize,
}
struct Change {
    path: String,
    title: String,
    hash: String,
    before: StateBefore,
    next: Layout,
}
fn gather(
    c: &Connection,
    data: &Path,
    ws: &Workspace,
    catalogue: &Catalogue,
    r: &Request,
) -> Result<Vec<IndexDocument>, String> {
    if (!matches!(r.strategy.as_str(), "keep" | "auto" | "section" | "length" | "paragraph")
        && !policy::valid(&r.strategy,r.max_chars))
        || r.preview_query.as_ref().is_some_and(|q|q.chars().count()>120 || r.paths.len()!=1)
        || !(128..=12000).contains(&r.max_chars)
        || r.paths.len() > 2000
        || r.edits.len() > 256
    {
        return Err("请核对切片方式、长度和文档范围".into());
    }
    if !r.edits.is_empty() && (r.paths.len() != 1 || r.strategy != "keep" || r.revision.is_none()) {
        return Err("手动调整只适用于有版本号的单篇文档".into());
    }
    // An explicitly added JSON remains in scope on subsequent workspace runs,
    // but never pull an unselected JSON into a bulk operation.
    let included_json = if r.paths.len() != 1 {
        db::paths(c)?
            .into_iter()
            .filter(|p| p.to_ascii_lowercase().ends_with(".json"))
            .collect::<HashSet<_>>()
    } else {
        HashSet::new()
    };
    if r.paths.is_empty() {
        let (mut docs, warnings) = if let Some(project) = library::project_at_root(data, &ws.root) {
            library::scan_documents(data, &project, None)?
        } else {
            files::scan(ws, None)?
        };
        if !warnings.is_empty() {
            return Err(format!(
                "{} 篇资料暂不能读取，请先核对或单独选择可读文档",
                warnings.len()
            ));
        }
        let mut bytes = docs.iter().map(|d| d.content.len()).sum::<usize>();
        for path in included_json {
            if title_of(catalogue, &path).is_err() || !ws.root.join(&path).is_file() {
                continue;
            }
            let content = read(ws, &path)?;
            bytes += content.len();
            if docs.len() >= 2000 || bytes > crate::files::MAX_FILE as usize {
                return Err("资料超过单次上限，请分批试切".into());
            }
            docs.push(IndexDocument {
                path,
                hash: files::hash(&content),
                content,
            });
        }
        docs.sort_by(|a, b| a.path.cmp(&b.path));
        return Ok(docs);
    }
    let mut bytes = 0;
    let mut seen = HashSet::new();
    let mut docs = vec![];
    for path in &r.paths {
        title_of(catalogue, path)?;
        if !seen.insert(path) {
            return Err("选择中有重复文档".into());
        }
        if r.paths.len() > 1
            && path.to_lowercase().ends_with(".json")
            && !included_json.contains(path)
        {
            return Err("请单独选择 JSON 文档试切".into());
        }
        let content = read(ws, path)?;
        bytes += content.len();
        if bytes > crate::files::MAX_FILE as usize {
            return Err("资料超过 32 MiB，请分批试切".into());
        }
        docs.push(IndexDocument {
            path: path.clone(),
            hash: files::hash(&content),
            content,
        });
    }
    Ok(docs)
}
fn check_cancel(cancel: &AtomicBool) -> Result<(), String> {
    if cancel.load(Ordering::SeqCst) {
        return Err("已取消本次更新，原索引未切换".into());
    }
    Ok(())
}
fn prepare(
    c: &Connection,
    data: &Path,
    ws: &Workspace,
    r: &Request,
    cancel: &AtomicBool,
) -> Result<(Plan, Vec<Change>), String> {
    check_cancel(cancel)?;
    let catalogue = crate::managed_sources(data, ws)?;
    let sources = gather(c, data, ws, &catalogue, r)?;
    let single = r.paths.len() == 1;
    let mut documents = vec![];
    let mut changes = vec![];
    let mut fingerprints = vec![];
    for IndexDocument {
        path,
        hash,
        content,
    } in sources
    {
        check_cancel(cancel)?;
        let title = title_of(&catalogue, &path)?;
        let before = StateBefore::load(c, &path)?;
        let revision = before.revision(&path, &hash)?;
        if single
            && r.revision
                .as_ref()
                .is_some_and(|expected| expected != &revision)
        {
            return Err("切片版本已变化，请刷新后再预览".into());
        }
        let current = before.hash.as_deref() == Some(&hash);
        let protected =
            before.layout.protected() && r.edits.is_empty() && !(single && r.strategy == "auto");
        let mut info=policy::Summary::default();
        let mut unmatched=false;
        let next = if !r.edits.is_empty() {
            if before.layout.strategy.starts_with("window2:") {
                return Err("当前切片有重叠。请先选择不重叠的策略，再手动调整，避免相邻切片保留同一段原文。".into());
            }
            if !current
                || r.revision.as_ref() != Some(&revision)
                || before.layout.strategy == "conflict"
            {
                return Err("原文或切片已改变，请刷新后再调整".into());
            }
            let mut next = before.layout.clone();
            next.edit(&r.edits)?;
            next
        } else if protected || (r.strategy == "keep" && current) {
            before.layout.clone()
        } else if r.strategy == "keep" && before.hash.is_none() {
            defaults::initial(c,&path,&content)?.unwrap_or_else(||generate(&content,&path,"auto",r.max_chars))
        } else {
            let (method, max) = if r.strategy == "keep" {
                if before.managed {
                    (before.layout.strategy.as_str(), before.layout.max_chars)
                } else {
                    ("auto", r.max_chars)
                }
            } else {
                (policy::upgrade(&r.strategy), r.max_chars)
            };
            if let Some((layout,summary))=policy::generate(&content,method,max){
                info=summary;
                unmatched=(method.starts_with("marker2:")&&info.marks==0)||
                    (method.starts_with("heading2:")&&layout.parts.iter().all(|p|p.chunk.heading.is_empty()));
                if unmatched {
                    generate(&content,&path,"paragraph",max)
                }else{layout}
            }else{generate(&content, &path, method, max)}
        };
        next.validate()?;
        let altered = !protected && !unmatched
            && (!current
                || digest(&next)? != digest(&before.layout)?
                || !db::keyword_complete(c, &path, &hash));
        let keys = before.keys();
        let mut items = vec![];
        let mut reused = 0;
        let mut chars = 0;
        let start = r.edits.first().map_or(0, |e| e.index.saturating_sub(2));
        for (index, piece) in next.parts.iter().enumerate() {
            let matched = !piece.excluded && keys.contains(&identity(&piece.chunk));
            if !piece.excluded {
                chars += piece.chunk.text.chars().count();
            }
            reused += usize::from(matched);
            if single && index >= start && items.len() < 100 && !(protected && !current) {
                items.push(Item::new(index, piece, matched, None));
            }
        }
        let after = next.active().count();
        let query=r.preview_query.as_deref().unwrap_or_default();
        let current_hits=if current{policy::search(&before.layout,query)}else{vec![]};
        let proposed_hits=if !protected||current{policy::search(&next,query)}else{vec![]};
        documents.push(Report {
            marker_count:info.marks,heading_count:info.headings,duplicate_chars:info.overlap,omitted_chars:info.omitted,
            shortest:next.active().map(|c|c.text.chars().count()).min().unwrap_or(0),
            longest:next.active().map(|c|c.text.chars().count()).max().unwrap_or(0),
            unmatched,current_hits,proposed_hits,
            path: path.clone(),
            before: before.layout.active().count(),
            after,
            excluded: next.parts.len() - after,
            characters: chars,
            reused_vectors: reused,
            items,
            protected,
            changed: altered,
            strategy: next.strategy.clone(),
        });
        fingerprints.push(digest(&(&path, &title, &revision, &next, altered))?);
        if altered {
            changes.push(Change {
                path,
                title,
                hash,
                before,
                next,
            });
        }
    }
    let token = digest(&("preview-v1", r, fingerprints))?;
    Ok((
        Plan {
            token,
            documents,
            changed: changes.len(),
        },
        changes,
    ))
}
#[tauri::command]
pub(crate) async fn chunk_plan(
    state: State<'_, AppState>,
    request: Request,
) -> Result<Plan, String> {
    let root = request.root.clone();
    let ws = target(&state, &root)?;
    let data = state.data_dir.clone();
    let generation = state.workspace_generation.load(Ordering::SeqCst);
    let plan = tauri::async_runtime::spawn_blocking(move || {
        let plan = prepare(
            &db::inspect(&ws.db)?,
            &data,
            &ws,
            &request,
            &AtomicBool::new(false),
        )
        .map(|p| p.0)?;
        if let Some(docs) = crate::managed_sources(&data, &ws)? {
            if plan.documents.iter().any(|d| !docs.contains_key(&d.path)) {
                return Err("有文档已移除，请重新选择范围".to_string());
            }
        }
        Ok::<_, String>(plan)
    })
    .await
    .map_err(|_| "试切未完成")??;
    target(&state, &root)?;
    if state.workspace_generation.load(Ordering::SeqCst) != generation {
        return Err("空间已切换，请重新试切".into());
    }
    Ok(plan)
}
fn save_layout(c: &Connection, change: &Change, checkpoint: bool) -> Result<Vec<i64>, String> {
    let Change {
        path,
        title,
        hash,
        before,
        next,
    } = change;
    let vectors = before.vectors(c, path)?;
    let manifest = ChunkManifest {
        strategy: next.strategy.clone(),
        version: 1,
        source_hash: hash.clone(),
        embedding_profile: before
            .vector_profile
            .clone()
            .filter(|_| !vectors.is_empty()),
    };
    let profile = if vectors.is_empty() {
        "keyword-v3"
    } else {
        before.vector_profile.as_deref().unwrap_or("")
    };
    let ids = publish(
        c,
        path,
        title,
        hash,
        next,
        true,
        Some(&manifest),
        profile,
        &vectors,
    )?;
    if checkpoint {
        before.checkpoint(c, path, hash, &vectors)?
    }
    Ok(ids)
}
fn apply(
    data: &Path,
    ws: &Workspace,
    r: &Request,
    token: &str,
    cancel: &AtomicBool,
    check: impl FnOnce() -> Result<(), String>,
) -> Result<usize, String> {
    writable(data, ws)?;
    check_cancel(cancel)?;
    let mut c = db::open(&ws.db)?;
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    let (plan, changes) = prepare(&tx, data, ws, r, cancel)?;
    if token != plan.token {
        return Err("预览之后文档、索引或规则有变化，请重新预览".into());
    }
    for change in &changes {
        check_cancel(cancel)?;
        save_layout(&tx, change, true)?;
    }
    // Only the switch needs to block source mutations. A concurrent save or
    // revocation during the expensive tokenization invalidates this transaction.
    let _switch = maintenance::exclusive(data)?;
    writable(data, ws)?;
    let catalogue = crate::managed_sources(data, ws)?;
    for change in &changes {
        check_cancel(cancel)?;
        if title_of(&catalogue, &change.path)? != change.title
            || files::hash(read(ws, &change.path)?) != change.hash
        {
            return Err("资料在更新期间变化，未切换索引".into());
        }
    }
    check()?;
    check_cancel(cancel)?;
    tx.commit().map_err(err)?;
    Ok(changes.len())
}
struct Working<'a> {
    state: &'a AppState,
    id: String,
}
impl<'a> Working<'a> {
    fn start(state: &'a AppState, ws: &Workspace) -> Result<Self, String> {
        crate::check_idle(state)?;
        let mut job = state.job.lock().map_err(|_| "无法检查建库状态")?;
        if job.is_some() {
            return Err("已有索引更新在运行".into());
        }
        let id = format!("slice-{}", uuid::Uuid::new_v4());
        state.cancel_index.store(false, Ordering::SeqCst);
        *job = Some(Job {
            pending: Default::default(),
            id: id.clone(),
            root: ws.root.clone(),
            profile: "local-slices".into(),
        });
        Ok(Self { state, id })
    }
}
impl Drop for Working<'_> {
    fn drop(&mut self) {
        if let Ok(mut job) = self.state.job.lock() {
            if job.as_ref().is_some_and(|j| j.id == self.id) {
                *job = None;
            }
        }
    }
}
#[tauri::command]
pub(crate) async fn apply_chunk_plan(
    app: tauri::AppHandle,
    request: Request,
    token: String,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ws = target(&state, &request.root)?;
        let work = Working::start(&state, &ws)?;
        apply(
            &state.data_dir,
            &ws,
            &request,
            &token,
            &state.cancel_index,
            || {
                target(&state, &request.root)?;
                crate::validate_job(&state, &work.id, &ws, "local-slices")
            },
        )
    })
    .await
    .map_err(|_| "更新中断，未完成的切换已回滚")?
}
#[tauri::command]
pub(crate) fn cancel_chunk_update(state: State<'_, AppState>, root: String) -> Result<(), String> {
    let ws = target(&state, &root)?;
    let job = state.job.lock().map_err(|_| "无法检查索引任务")?;
    if job
        .as_ref()
        .is_some_and(|j| j.root == ws.root && j.id.starts_with("slice-"))
    {
        state.cancel_index.store(true, Ordering::SeqCst);
    }
    Ok(())
}
#[tauri::command]
pub(crate) async fn undo_chunk_plan(
    app: tauri::AppHandle,
    root: String,
    path: String,
    revision: String,
) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let ws = target(&state, &root)?;
        let work = Working::start(&state, &ws)?;
        let _switch = maintenance::exclusive(&state.data_dir)?;
        writable(&state.data_dir, &ws)?;
        let title = title_of(&crate::managed_sources(&state.data_dir, &ws)?, &path)?;
        let source_hash = files::hash(read(&ws, &path)?);
        let mut c = db::open(&ws.db)?;
        let tx = c
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(err)?;
        restore(&tx, &path, &title, &source_hash, &revision)?;
        if files::hash(read(&ws, &path)?) != source_hash {
            return Err("原文已变化，未回退".into());
        }
        target(&state, &root)?;
        crate::validate_job(&state, &work.id, &ws, "local-slices")?;
        tx.commit().map_err(err)?;
        Ok(1)
    })
    .await
    .map_err(|_| "恢复切片未完成")?
}

/// Document saves regenerate automatic layouts and migrate unambiguous manual
/// anchors. The caller has already saved the real document under its write lock.
pub(crate) fn refresh(
    c: &mut Connection,
    path: &str,
    title: &str,
    content: &str,
) -> Result<bool, String> {
    // A legacy document can also retain unchanged paid vectors on a local
    // save. Opt in only when an overlay or reusable embedding actually exists.
    let configured = is_configured(c, path);
    if !configured && db::meta(c,"chunk_default_v2").is_some()
        && !c.query_row("SELECT EXISTS(SELECT 1 FROM documents WHERE path=?)",[path],|r|r.get::<_,bool>(0)).map_err(err)?
    {
        let tx=c.transaction_with_behavior(TransactionBehavior::Immediate).map_err(err)?;
        let before=StateBefore::load(&tx,path)?;
        if before.hash.is_none() {
            if let Some(next)=defaults::initial(&tx,path,content)? {
                save_layout(&tx,&Change{path:path.into(),title:title.into(),hash:files::hash(content),before,next},false)?;
                tx.commit().map_err(err)?;
                return Ok(true)
            }
        }
    }
    if !configured && (!db::has_vectors(c) || !c.query_row(
        "SELECT EXISTS(SELECT 1 FROM chunks c JOIN vectors v ON c.id=v.rowid WHERE c.path=?1 AND v.doc_path=?1)",[path],|r|r.get::<_,bool>(0)).map_err(err)?) {
        return Ok(false);
    }
    let hash = files::hash(content);
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    let before = StateBefore::load(&tx, path)?;
    if before.hash.as_ref() == Some(&hash) {
        drop(tx);
        db::update_title(c, path, title)?;
        return Ok(true);
    }
    if !before.managed {
        let next = Layout::from_chunks("lexical", 1800, db::local_chunks(content, path, 1800));
        let vectors = before.vectors(&tx, path)?;
        let manifest = ChunkManifest {
            strategy: "lexical".into(),
            version: 1,
            source_hash: hash.clone(),
            embedding_profile: before.vector_profile.clone(),
        };
        publish(
            &tx,
            path,
            title,
            &hash,
            &next,
            false,
            Some(&manifest),
            before.vector_profile.as_deref().unwrap_or(""),
            &vectors,
        )?;
        tx.commit().map_err(err)?;
        return Ok(true);
    }
    let next = remap(&before.layout, content, path);
    let conflict = next.strategy == "conflict";
    save_layout(
        &tx,
        &Change {
            path: path.into(),
            title: title.into(),
            hash,
            before,
            next,
        },
        false,
    )?;
    tx.commit().map_err(err)?;
    if conflict {
        return Err("手动切片无法唯一定位，已暂停本篇检索，请核对切片".into());
    }
    Ok(true)
}

/// Derived knowledge, stale searches and parent expansion cannot reintroduce
/// excluded text as an indexed hit, even when two pieces share one source line.
pub(crate) fn active_hit(c: &Connection, hit: &SearchResult) -> bool {
    if !is_configured(c, &hit.path) {
        return true;
    }
    c.query_row("SELECT EXISTS(SELECT 1 FROM chunks WHERE id=? AND path=? AND hash=? AND start_line=? AND end_line=? AND text=?)",
        params![hit.id,hit.path,hit.hash,hit.start_line,hit.end_line,hit.text],|r|r.get(0)).unwrap_or(false)
}
pub(crate) fn is_configured(c: &Connection, path: &str) -> bool {
    schema(c)
        && c.query_row(
            "SELECT EXISTS(SELECT 1 FROM slice_layout WHERE path=?)",
            [path],
            |r| r.get(0),
        )
        .unwrap_or(false)
}

// The structured worker may reindex a saved layout, but never replace its
// boundaries or reintroduce excluded material. No disk change precedes the last
// model response, so a failed or cancelled embedding leaves the old index usable.
pub(crate) struct Pending {
    next: Layout,
    managed: bool,
    revision: String,
    pub(crate) inputs: Vec<String>,
}
pub(crate) fn clear_vectors(c: &mut Connection) -> Result<(), String> {
    let tx = c.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate).map_err(err)?;
    // History keeps the old layout and exclusions, with its old model bytes removed.
    tx.execute_batch("DROP TABLE IF EXISTS vectors;
        DELETE FROM meta WHERE key IN ('vector_dim','vector_profile');
        UPDATE documents SET embedding_profile='' WHERE embedding_profile<>'keyword-v3';
        UPDATE chunk_manifests SET manifest=json_remove(manifest,'$.embeddingProfile');
        DELETE FROM slice_history_vectors;
        UPDATE slice_history SET snapshot=json_set(snapshot,
            '$.vector_indices',json('[]'),'$.vector_profile',NULL,'$.profile','keyword-v3');
        UPDATE slice_history SET snapshot=json_remove(snapshot,'$.manifest.embeddingProfile');").map_err(err)?;
    tx.commit().map_err(err)
}

pub(crate) fn pending(
    c: &Connection,
    path: &str,
    content: &str,
    chunks: Vec<ChunkInput>,
    config: &Provider,
    profile: &str,
) -> Result<Pending, String> {
    let hash = files::hash(content);
    let before = StateBefore::load(c, path)?;
    let revision = before.revision(path, &hash)?;
    let initial = if before.hash.is_none() { defaults::initial(c,path,content)? } else { None };
    let managed=before.managed||initial.is_some();
    let next = if let Some(layout)=initial {
        layout
    } else if before.managed {
        if before.hash.as_ref() == Some(&hash) {
            before.layout.clone()
        } else {
            remap(&before.layout, content, path)
        }
    } else {
        Layout::from_chunks("structured", config.max_input_chars, chunks)
    };
    if next.strategy == "conflict" {
        return Err("手动切片无法唯一定位，请先在管理此空间中确认切片".into());
    }
    next.validate()?;
    if config.enabled
        && db::has_vectors(c)
        && before.vector_profile.as_deref() != Some(profile)
        && c.query_row("SELECT EXISTS(SELECT 1 FROM vectors)", [], |r| {
            r.get::<_, bool>(0)
        })
        .map_err(err)?
    {
        return Err(
            "空间仍有其他模型的向量，请先恢复原模型，或在资料索引中选择「只清除向量」后重新建库。未发起向量请求。"
                .into(),
        );
    }
    let mut known = before.keys();
    let mut inputs = vec![];
    if config.enabled {
        for chunk in next.active() {
            let text = format!("{}\n\n{}", chunk.heading, chunk.text);
            if text.chars().count() > config.max_input_chars {
                return Err(
                    "已选切片超过模型输入长度，请先缩短切片或改用支持更长输入的模型".into(),
                );
            }
            if known.insert(files::hash(&text)) {
                inputs.push(text)
            }
        }
    }
    Ok(Pending {
        next,
        managed,
        revision,
        inputs,
    })
}
pub(crate) fn finish(
    c: &mut Connection,
    path: &str,
    title: &str,
    hash: &str,
    pending: Pending,
    mut manifest: ChunkManifest,
    profile: &str,
    vectors: &[Vec<f32>],
) -> Result<usize, String> {
    if pending.inputs.len() != vectors.len() {
        return Err("向量返回数量与请求不符".into());
    }
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    let before = StateBefore::load(&tx, path)?;
    if before.revision(path, hash)? != pending.revision {
        return Err("切片已变化，未写入过期结果".into());
    }
    let mut cache = before.vectors(&tx, path)?;
    if let Some(first) = vectors.first() {
        if vectors
            .iter()
            .any(|v| v.len() != first.len() || v.iter().any(|x| !x.is_finite()))
        {
            return Err("向量维度或数值无效".into());
        }
        db::ensure_vectors(&tx, profile, first.len())?;
        for (text, vec) in pending.inputs.iter().zip(vectors) {
            cache.insert(
                files::hash(text),
                vec.iter().flat_map(|f| f.to_ne_bytes()).collect(),
            );
        }
    }
    manifest.strategy = pending.next.strategy.clone();
    let ids = publish(
        &tx,
        path,
        title,
        hash,
        &pending.next,
        pending.managed,
        Some(&manifest),
        profile,
        &cache,
    )?;
    if profile != "keyword-v3" && !db::vectors_complete(&tx, path, hash, profile) {
        return Err("向量自检失败，未切换旧版索引".into());
    }
    tx.commit().map_err(err)?;
    Ok(ids.len())
}

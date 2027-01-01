//! Read-only document evidence for separately authorized local tools.
pub(crate) mod grants;
#[cfg(test)]
mod tests;

use crate::{db, files, library, models::Workspace, retrieval};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::Serialize;
use std::{
    collections::HashMap,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

const MAX_LINES: usize = 40;
const MAX_CHARS: usize = 2_400;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessError {
    Denied,
    RequestConflict,
    BadRequest,
    IndexNotReady,
    Cancelled,
    TimedOut,
    SearchFailed,
    UpgradeRequired,
    TemporarilyBusy,
    ReferenceUnavailable,
    StaleReference,
    StorageUnavailable,
}
impl From<rusqlite::Error> for AccessError {
    fn from(err: rusqlite::Error) -> Self {
        match err.sqlite_error_code() {
            Some(rusqlite::ErrorCode::DatabaseBusy | rusqlite::ErrorCode::DatabaseLocked) => {
                Self::TemporarilyBusy
            }
            _ => Self::StorageUnavailable,
        }
    }
}

fn open_readonly(path: &Path, version: i64) -> Result<Connection, AccessError> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    conn.busy_timeout(Duration::from_millis(800))?;
    if conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? != version {
        return Err(AccessError::UpgradeRequired);
    }
    Ok(conn)
}

struct Source {
    title: String,
    path: String,
}

struct Space<'a> {
    data: &'a Path,
    id: &'a str,
    token: &'a str,
    workspace: Workspace,
    catalog: Connection,
    scope: grants::Scope,
}

impl<'a> Space<'a> {
    fn open(data: &'a Path, id: &'a str, token: &'a str) -> Result<Self, AccessError> {
        let scope = grants::identity(data, token, id)?.scope;
        Self::authorized(data, id, token, scope)
    }

    fn authorized(
        data: &'a Path,
        id: &'a str,
        token: &'a str,
        scope: grants::Scope,
    ) -> Result<Self, AccessError> {
        if id != "inbox" && uuid::Uuid::parse_str(id).is_err() {
            return Err(AccessError::Denied);
        }
        let base = library::base(data);
        let catalog = open_readonly(&base.join("catalog.sqlite3"), 4)?;
        let parent = base
            .join("projects")
            .canonicalize()
            .map_err(|_| AccessError::StorageUnavailable)?;
        let root = parent.join(id);
        if root.canonicalize().ok().as_ref() != Some(&root) {
            return Err(AccessError::ReferenceUnavailable);
        }
        let db = crate::workspace_index_path(data, &root);
        Ok(Self {
            data,
            id,
            token,
            workspace: Workspace { root, db },
            catalog,
            scope,
        })
    }
    fn source(&self, doc: &str) -> Result<Source, AccessError> {
        if !self.scope.permits(doc) {
            return Err(AccessError::ReferenceUnavailable);
        }
        self.catalog
            .query_row(
                "SELECT title,path FROM documents WHERE project=? AND id=? AND status='ready'",
                params![self.id, doc],
                |r| {
                    Ok(Source {
                        title: r.get(0)?,
                        path: r.get(1)?,
                    })
                },
            )
            .optional()?
            .ok_or(AccessError::ReferenceUnavailable)
    }
    fn excerpt(&self, reference: &Reference) -> Result<Excerpt, AccessError> {
        let src = self.source(reference.doc)?;
        let path = files::resolve(&self.workspace.root, &src.path, false)
            .map_err(|_| AccessError::ReferenceUnavailable)?;
        if path != self.workspace.root.join(&src.path) {
            return Err(AccessError::ReferenceUnavailable);
        }
        let text = files::read_text(&path).map_err(|_| AccessError::ReferenceUnavailable)?;
        if files::hash(&text) != reference.hash {
            return Err(AccessError::StaleReference);
        }
        let mut lines = text.split('\n').skip(reference.start - 1);
        let mut excerpt = String::new();
        let mut remaining_chars = MAX_CHARS;
        let mut truncated = false;
        for line_no in reference.start..=reference.end {
            let line = lines.next().ok_or(AccessError::ReferenceUnavailable)?;
            if line_no > reference.start {
                if remaining_chars == 0 {
                    truncated = true;
                    break;
                }
                excerpt.push('\n');
                remaining_chars -= 1;
            }
            let mut chars = line.chars();
            let part = chars.by_ref().take(remaining_chars).collect::<String>();
            remaining_chars -= part.chars().count();
            excerpt.push_str(&part);
            if chars.next().is_some() {
                truncated = true;
                break;
            }
        }
        Ok(Excerpt {
            title: src.title,
            document_id: reference.doc.to_owned(),
            version: reference.hash.to_owned(),
            start_line: reference.start,
            end_line: reference.end,
            text: excerpt,
            truncated,
        })
    }

    fn verify_grant(&self) -> Result<(), AccessError> {
        grants::authorize(self.data, self.token, self.id)
    }
}

struct Reference<'a> {
    doc: &'a str,
    hash: &'a str,
    start: usize,
    end: usize,
}
impl<'a> Reference<'a> {
    fn parse(space: &str, value: &'a str) -> Result<Self, AccessError> {
        let fields: Vec<_> = value.split(':').take(7).collect();
        let ["v1", scope, doc, hash, start, end] = fields.as_slice() else {
            return Err(AccessError::BadRequest);
        };
        if *scope != space {
            return Err(AccessError::ReferenceUnavailable);
        }
        if uuid::Uuid::parse_str(doc).is_err()
            || hash.len() != 64
            || !hash.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(AccessError::BadRequest);
        }
        let start = start
            .parse::<usize>()
            .map_err(|_| AccessError::BadRequest)?;
        let end = end.parse::<usize>().map_err(|_| AccessError::BadRequest)?;
        if start == 0
            || end < start
            || end - start >= MAX_LINES
            || end > files::MAX_FILE as usize + 1
        {
            return Err(AccessError::BadRequest);
        }
        Ok(Self {
            doc,
            hash,
            start,
            end,
        })
    }
    fn encode(&self, space: &str) -> String {
        format!(
            "v1:{space}:{}:{}:{}:{}",
            self.doc, self.hash, self.start, self.end
        )
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Excerpt {
    title: String,
    document_id: String,
    version: String,
    start_line: usize,
    end_line: usize,
    text: String,
    truncated: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Hit {
    #[serde(rename = "ref")]
    reference: String,
    evidence: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    via: Option<String>,
    #[serde(flatten)]
    excerpt: Excerpt,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Search {
    pub status: &'static str,
    pub mode: &'static str,
    pub results: Vec<Hit>,
}

pub fn read(data: &Path, space: &str, token: &str, value: &str) -> Result<Excerpt, AccessError> {
    let space = Space::open(data, space, token)?;
    let reference = Reference::parse(space.id, value)?;
    let excerpt = space.excerpt(&reference)?;
    space.source(reference.doc)?;
    space.verify_grant()?;
    Ok(excerpt)
}

pub fn search(data: &Path, space: &str, token: &str, query: &str) -> Result<Search, AccessError> {
    search_cancellable(data, space, token, query, false, &AtomicBool::new(false))
}

/// Local-only multi-hop retrieval. No provider keys, chat or desktop authority.
pub fn deep_search(
    data: &Path,
    space: &str,
    token: &str,
    query: &str,
) -> Result<Search, AccessError> {
    search_cancellable(data, space, token, query, true, &AtomicBool::new(false))
}

/// Both CLI and MCP route their own cancellation token here. The deadline
/// includes acquiring the read snapshot and verifying the final excerpts.
pub fn search_cancellable(
    data: &Path,
    space: &str,
    token: &str,
    query: &str,
    deep: bool,
    cancel: &AtomicBool,
) -> Result<Search, AccessError> {
    let request = Request {
        cancel,
        deadline: Instant::now() + Duration::from_secs(45),
    };
    request.check()?;
    let result = run_search(data, space, token, query, deep, &request);
    request.check()?;
    result
}

struct Request<'a> {
    cancel: &'a AtomicBool,
    deadline: Instant,
}
impl Request<'_> {
    fn check(&self) -> Result<(), AccessError> {
        if self.cancel.load(Ordering::SeqCst) {
            return Err(AccessError::Cancelled);
        }
        if Instant::now() >= self.deadline {
            return Err(AccessError::TimedOut);
        }
        Ok(())
    }
}

fn run_search(
    data: &Path,
    space: &str,
    token: &str,
    query: &str,
    deep: bool,
    request: &Request<'_>,
) -> Result<Search, AccessError> {
    let space = Space::open(data, space, token)?;
    if query.trim().is_empty() || query.chars().count() > 1500 {
        return Err(AccessError::BadRequest);
    }
    if !space.workspace.db.is_file() {
        return Err(AccessError::IndexNotReady);
    }
    let index = open_readonly(&space.workspace.db, 3)?;
    request.check()?;
    // A single FTS query can spend seconds inside SQLite. Interrupt just
    // this request's connection, even while it is scanning a long posting list.
    let interrupt = index.get_interrupt_handle();
    let (finished, rx) = std::sync::mpsc::channel::<()>();
    std::thread::scope(|scope| {
        scope.spawn(move || {
            while matches!(
                rx.recv_timeout(Duration::from_millis(20)),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            ) {
                if request.check().is_err() {
                    interrupt.interrupt();
                    break;
                }
            }
        });
        let result = rank(&space, &index, query, deep, request);
        drop(finished);
        request.check()?;
        result
    })
}

fn rank(
    space: &Space<'_>,
    index: &Connection,
    query: &str,
    deep: bool,
    request: &Request<'_>,
) -> Result<Search, AccessError> {
    // Pin a single WAL read snapshot across FTS ranking and chunk lookup.
    index.execute_batch("BEGIN")?;
    let mut docs = space
        .catalog
        .prepare("SELECT path,id,title FROM documents WHERE project=? AND status='ready'")?;
    let mut catalog = docs
        .query_map([space.id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                (r.get::<_, String>(1)?, r.get::<_, String>(2)?),
            ))
        })?
        .collect::<Result<HashMap<_, _>, _>>()?;
    catalog.retain(|_, (id, _)| space.scope.permits(id));
    if !catalog.is_empty()
        && !index.query_row("SELECT EXISTS(SELECT 1 FROM documents)", [], |r| {
            r.get::<_, bool>(0)
        })?
    {
        return Err(AccessError::IndexNotReady);
    }
    request.check()?;
    let query = retrieval::knowledge_query(query);
    let ranked = if deep {
        retrieval::sag2::local(index, &space.workspace, catalog, &query, request.cancel)
            .map_err(|_| AccessError::SearchFailed)?
    } else {
        let lexical = if space.scope.documents.is_some() {
            let paths = catalog.keys().map(String::as_str).collect::<Vec<_>>();
            db::lexical_in_paths(index, &query, &paths)
        } else {
            db::lexical_scored(index, &query, None)
        }
        .map_err(|_| AccessError::SearchFailed)?;
        let mut ranked = db::merge_candidates(index, &space.workspace, &lexical, &[])
            .map_err(|_| AccessError::SearchFailed)?;
        ranked.retain_mut(|hit| {
            if let Some((id, title)) = catalog.get(&hit.path) {
                hit.document_id = Some(id.clone());
                hit.title = Some(title.clone());
                true
            } else {
                false
            }
        });
        retrieval::mark_lexical_evidence(&query, &mut ranked);
        retrieval::finish_ranking(&mut ranked);
        ranked
    };
    let mut results = vec![];
    for hit in ranked {
        request.check()?;
        if hit.start_line == 0 || hit.end_line < hit.start_line {
            continue;
        }
        let Some(doc) = hit.document_id.as_deref() else {
            continue;
        };
        let reference = Reference {
            doc,
            hash: &hit.hash,
            start: hit.start_line,
            end: hit
                .end_line
                .min(hit.start_line.saturating_add(MAX_LINES - 1)),
        };
        match space.excerpt(&reference) {
            Ok(mut excerpt) => {
                // A line-addressed lookup may cover a neighboring, excluded
                // portion of the same line. Return only the actual indexed hit.
                if crate::chunk_manager::is_configured(index, &hit.path) {
                    if !crate::chunk_manager::active_hit(index, &hit) {
                        continue;
                    }
                    let text = hit
                        .text
                        .lines()
                        .take(MAX_LINES)
                        .collect::<Vec<_>>()
                        .join("\n");
                    excerpt.truncated =
                        hit.text.lines().count() > MAX_LINES || text.chars().count() > MAX_CHARS;
                    excerpt.text = text.chars().take(MAX_CHARS).collect();
                }
                results.push(Hit {
                    reference: reference.encode(space.id),
                    evidence: hit.evidence,
                    via: hit.match_kind.strip_prefix("bridge:").map(str::to_owned),
                    excerpt,
                });
            }
            Err(AccessError::StaleReference | AccessError::ReferenceUnavailable) if !deep => {
                continue
            }
            Err(e) => return Err(e),
        }
    }
    request.check()?;
    let current = grants::identity(space.data, space.token, space.id)?.scope;
    if results
        .iter()
        .any(|h| !current.permits(&h.excerpt.document_id))
    {
        return Err(AccessError::Denied);
    }
    let status = if results.is_empty() {
        "no_results"
    } else if results.iter().any(|h| h.evidence) {
        "ok"
    } else {
        "candidates_only"
    };
    Ok(Search {
        status,
        mode: if deep { "bridges" } else { "bm25" },
        results,
    })
}

// Retain only document/version/line references and their displayed titles
// alongside the bounded excerpts. Never retain a CLI or MCP credential.
#[derive(Default)]
pub(crate) struct WorkMaterials {
    pub text: String,
    pub references: Vec<(String, String)>,
}

pub(crate) fn verify_work_sources(
    data: &Path,
    owner: &str,
    references: &[(String, String)],
) -> Result<(), AccessError> {
    let grant = grants::list(data)
        .map_err(|_| AccessError::Denied)?
        .into_iter()
        .find(|g| g.id == owner && g.work)
        .ok_or(AccessError::Denied)?;
    let space = Space::authorized(data, &grant.space, "", grant.scope)?;
    for (encoded, title) in references {
        let source = Reference::parse(&grant.space, encoded)?;
        // Read to verify the current file and its version. Never replace the
        // original bounded excerpt with a whole line or newly added content.
        if space.excerpt(&source)?.title != *title {
            return Err(AccessError::StaleReference);
        }
    }
    grants::active(data, owner).map_err(|_| AccessError::Denied)
}

/// All transports use the same connection-specific authority. Never accept a
/// path, capability, model configuration or list of tools from the client.
pub fn request(
    data: &Path,
    space: &str,
    token: &str,
    op: &str,
    value: &str,
) -> Result<serde_json::Value, AccessError> {
    with_options(data, space, token, op, value, None, None)
}
pub fn with_options(
    data: &Path,
    space: &str,
    token: &str,
    op: &str,
    value: &str,
    request_id: Option<&str>,
    template: Option<&str>,
) -> Result<serde_json::Value, AccessError> {
    let grant = grants::identity(data, token, space)?;
    if (request_id.is_some() || template.is_some()) && op != "work_create"
        || request_id.is_some_and(|k| {
            k.is_empty()
                || k.len() > 96
                || !k
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b))
        })
    {
        return Err(AccessError::BadRequest);
    }
    if op == "status" {
        return Ok(serde_json::json!({"work":grant.work,"space":space,"read":true}));
    }
    if !grant.work {
        return Err(AccessError::Denied);
    }
    if op == "work_templates" {
        let list = crate::work::recipes::shared(data, &grant.id)
            .map_err(|_| AccessError::StorageUnavailable)?;
        grants::active(data, &grant.id).map_err(|_| AccessError::Denied)?;
        return Ok(serde_json::json!(list
            .into_iter()
            .map(|(id, name, steps)| serde_json::json!({"id":id,"name":name,"instructions":steps}))
            .collect::<Vec<_>>()));
    }
    let mut context = WorkMaterials::default();
    if op == "work_create" {
        if value.trim().is_empty() || value.chars().count() > 1500 {
            return Err(AccessError::BadRequest);
        }
        match search(data, space, token, value) {
            Ok(results) => {
                for hit in results.results.into_iter().take(4) {
                    let excerpt = hit.excerpt;
                    if !context.text.is_empty() {
                        context.text.push_str("\n\n");
                    }
                    context.text.push_str(&format!(
                        "{} · L{}–{}\n{}",
                        excerpt.title, excerpt.start_line, excerpt.end_line, excerpt.text
                    ));
                    context.references.push((hit.reference, excerpt.title));
                }
            }
            Err(AccessError::IndexNotReady) => {}
            Err(e) => return Err(e),
        }
    }
    let goal = if let Some(t) = template {
        let (_, _, steps) = crate::work::recipes::shared(data, &grant.id)
            .map_err(|_| AccessError::StorageUnavailable)?
            .into_iter()
            .find(|r| r.0 == t)
            .ok_or(AccessError::Denied)?;
        format!("{value}\n\n{steps}")
    } else {
        value.into()
    };
    let payload = files::hash(&serde_json::json!([template, value, goal]).to_string());
    let result = crate::work::request_with_key(
        data,
        &grant,
        op,
        &goal,
        context,
        request_id.unwrap_or_default(),
        &payload,
    )?;
    grants::active(data, &grant.id).map_err(|_| AccessError::Denied)?;
    Ok(result)
}

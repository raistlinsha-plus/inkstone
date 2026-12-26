//! Personal, versioned decisions and fixed-scope comparisons. A saved decision is
//! never an instruction or a fact for retrieval. Quotes are resolved server-side.
use crate::{
    assistant_sources::Selection, db, files, library, maintenance, models::Workspace, AppState,
};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::State;

pub(crate) mod transfer;
pub(crate) mod note;
pub(crate) mod reuse;

const STALE: &str = "记录或来源已变化，请刷新后核对。 / Refresh and check the sources.";
const INVALID: &str = "请核对决定、来源及空间。 / Check the decision, sources and space.";
fn err(_: impl std::fmt::Display) -> String {
    "无法访问本机决策记录 / Local records unavailable".into()
}
pub(crate) fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Anchor {
    document_id: String,
    hash: String,
    start_line: usize,
    end_line: usize,
    #[serde(default)]
    role: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Draft {
    id: String,
    revision: i64,
    question: String,
    decision: String,
    reason: String,
    counter: String,
    pending: String,
    tracking: bool,
    expires: i64,
    comparison: bool,
    anchors: Vec<Anchor>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    draft: Draft,
    at: i64,
    quotes: Vec<String>,
    snapshot: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Reference {
    status: String,
    title: String,
    path: String,
    quote: String,
    previous: String,
    current: Option<Anchor>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Record {
    draft: Draft,
    at: i64,
    references: Vec<Reference>,
    snapshot: String,
}

fn store(data: &Path) -> Result<Connection, String> {
    let c = crate::assistant::open(data)?;
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS decision_versions(
 project TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL, entry TEXT NOT NULL,
 PRIMARY KEY(project,id,revision));",
    )
    .map_err(err)?;
    Ok(c)
}
fn context(state: &AppState, project: &str) -> Result<Workspace, String> {
    let ws = crate::workspace(state)?;
    if library::project_at_root(&state.data_dir, &ws.root).as_deref() != Some(project)
        || crate::organization::is_archived(&state.data_dir, project)?
    {
        return Err(INVALID.into());
    }
    Ok(ws)
}
fn check(d: &Draft) -> Result<(), String> {
    if uuid::Uuid::parse_str(&d.id).is_err()
        || d.revision < 0
        || d.revision > 1000
        || d.decision.trim().is_empty()
        || d.question.trim().is_empty()
        || d.question.chars().count() > 1500
        || [&d.question, &d.decision, &d.reason, &d.counter, &d.pending]
            .iter()
            .any(|s| s.contains('\0') || s.chars().count() > 4000)
        || d.anchors.len() > 12
        || d.expires < 0
        || (d.comparison && !(2..=5).contains(&d.anchors.len()))
        || d.anchors.iter().enumerate().any(|(i, a)| {
            a.start_line == 0
                || a.end_line < a.start_line
                || a.hash.len() != 64
                || uuid::Uuid::parse_str(&a.document_id).is_err()
                || !matches!(a.role.as_str(), "support" | "against" | "context")
                || d.anchors[..i]
                    .iter()
                    .any(|b| {
                        b.document_id == a.document_id
                            && (d.comparison
                                || b.hash != a.hash
                                || (b.start_line == a.start_line && b.end_line == a.end_line))
                    })
        })
    {
        return Err(INVALID.into());
    }
    Ok(())
}
// Fail closed on excluded, moved across spaces, unindexed or stale files. Only
// an exact unique quote can be relocated without proposing a changed passage.
struct Verified {
    title: String,
    path: String,
    body: String,
    hash: String,
}
struct Inspection<'a> {
    ws: &'a Workspace,
    project: &'a str,
    index: Option<Connection>,
    catalog: Option<Connection>,
    documents: HashMap<String, Verified>,
    bytes: usize,
}
impl<'a> Inspection<'a> {
    fn new(state: &AppState, project: &'a str, ws: &'a Workspace) -> Self {
        Self {
            ws,
            project,
            index: db::inspect(&ws.db).ok(),
            catalog: library::conn(&state.data_dir).ok(),
            documents: HashMap::new(),
            bytes: 0,
        }
    }
    // Request-local only. Reopening the view, previewing or saving always revalidates.
    fn document(&mut self, id: &str) -> Option<&Verified> {
        if !self.documents.contains_key(id) {
            let c = self.index.as_ref()?;
            let doc = library::get_with_connection(self.catalog.as_ref()?, id).ok()?;
            if doc.status != "ready"
                || doc.project_id != self.project
                || !crate::chunk_manager::allows_full_text(c, &doc.path).ok()?
            {
                return None;
            }
            let file = files::resolve(&self.ws.root, &doc.path, false).ok()?;
            if file != self.ws.root.join(&doc.path) || file.metadata().ok()?.len() > 2_000_000 {
                return None;
            }
            let raw = files::read_text(&file).ok()?;
            let hash = files::hash(&raw);
            if !db::keyword_complete(c, &doc.path, &hash)
                || !c
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM chunks WHERE path=? AND hash=?)",
                        params![doc.path, hash],
                        |row| row.get::<_, bool>(0),
                    )
                    .ok()?
            {
                return None;
            }
            let visible = files::reading_text(&raw);
            let body = crate::calendar::tasks::retrieval_text(&visible).to_string();
            if self.bytes + body.len() > 8 * 1024 * 1024 {
                self.documents.clear();
                self.bytes = 0;
            }
            self.bytes += body.len();
            self.documents.insert(
                id.to_string(),
                Verified {
                    title: doc.title,
                    path: doc.path,
                    hash,
                    body,
                },
            );
        }
        self.documents.get(id)
    }
    fn reference(&mut self, a: &Anchor, old: &str) -> Option<Reference> {
        let doc = self.document(&a.document_id)?;
        let lines: Vec<_> = doc.body.lines().collect();
        let mut start = a.start_line.checked_sub(1)?;
        let mut end = a.end_line.min(lines.len());
        let mut status = "current";
        if doc.hash != a.hash {
            status = "changed";
            if !old.is_empty() {
                let needle: Vec<_> = old.split('\n').collect();
                if needle.len() == a.end_line - a.start_line + 1 {
                    let mut matches = lines
                        .windows(needle.len())
                        .enumerate()
                        .filter(|(_, v)| *v == needle);
                    if let Some((i, _)) = matches.next() {
                        if matches.next().is_none() {
                            start = i;
                            end = i + needle.len();
                            status = "moved";
                        }
                    }
                }
            }
        } else if a.end_line > lines.len() {
            return None;
        }
        if start >= end {
            return None;
        }
        let quote = lines[start..end].join("\n");
        if quote.trim().is_empty() || quote.chars().count() > 4096 {
            return None;
        }
        let current = Anchor {
            hash: doc.hash.clone(),
            start_line: start + 1,
            end_line: end,
            ..a.clone()
        };
        Some(Reference {
            status: status.into(),
            title: doc.title.clone(),
            path: doc.path.clone(),
            quote,
            previous: old.into(),
            current: Some(current),
        })
    }
    fn inspect(&mut self, s: Saved) -> Result<Record, String> {
        let mut refs = vec![];
        for (i, a) in s.draft.anchors.iter().enumerate() {
            let r = self.reference(a, s.quotes.get(i).map_or("", String::as_str));
            refs.push(r.unwrap_or_else(|| Reference {
                status: "unavailable".into(),
                title: String::new(),
                path: String::new(),
                quote: String::new(),
                previous: String::new(),
                current: None,
            }));
        }
        let hidden = refs.iter().any(|r| r.current.is_none());
        Ok(Record {
            draft: s.draft,
            at: s.at,
            references: refs,
            snapshot: if hidden { String::new() } else { s.snapshot },
        })
    }
}
fn calculate(state: &AppState, ws: &Workspace, p: &str, d: &mut Draft) -> Result<String, String> {
    if !d.comparison {
        return Ok(String::new());
    }
    let owner = format!("managed:{p}");
    let rules = crate::space_rules::settings_snapshot(&state.data_dir, &owner)?;
    let rerank = crate::settings(state)?.rerank;
    if !rules.rules.local_lookup
        || rules.rules.mode == "keyword"
        || (rerank.enabled && rerank.strict)
    {
        return Err(INVALID.into());
    }
    let sel = Selection {
        project_id: Some(p.into()),
        document_ids: d.anchors.iter().map(|a| a.document_id.clone()).collect(),
        ..Default::default()
    };
    sel.validate()?;
    let r = crate::assistant_runtime::local_lookup::answer(
        state,
        ws,
        &d.question,
        &rules.rules,
        rules.revision,
        Some(&sel),
    )?
    .ok_or(STALE)?;
    if r.retrieval_mode != "local-compare"
        || r.finish_reason != "stop"
        || r.external_sources.len() != d.anchors.len()
    {
        return Err(STALE.into());
    }
    // A comparison always quotes the exact fields read by this calculation.
    // Keep the approved document order, identity and hash. Never accept a newer
    // revision silently between the preview and the final write.
    for anchor in &mut d.anchors {
        let source = r
            .external_sources
            .iter()
            .find(|s| {
                s.kind == "document"
                    && s.project_id.as_deref() == Some(p)
                    && s.document_id.as_ref() == Some(&anchor.document_id)
                    && s.content_hash.as_ref() == Some(&anchor.hash)
            })
            .ok_or(STALE)?;
        let (_, start, end) = crate::assistant_runtime::local_range(source).ok_or(STALE)?;
        if start == 0 || end < start {
            return Err(STALE.into());
        }
        anchor.start_line = start;
        anchor.end_line = end;
    }
    Ok(r.text)
}
fn prepare(state: &AppState, p: &str, mut d: Draft) -> Result<Record, String> {
    check(&d)?;
    let ws = context(state, p)?;
    let snapshot = calculate(state, &ws, p, &mut d)?;
    let r = Inspection::new(state, p, &ws).inspect(Saved {
        draft: d,
        at: now(),
        quotes: vec![],
        snapshot,
    })?;
    if r.references.iter().any(|r| r.status != "current") {
        return Err(STALE.into());
    }
    context(state, p)?;
    Ok(r)
}
fn latest(c: &Connection, p: &str, id: &str) -> Result<i64, String> {
    c.query_row(
        "SELECT COALESCE(MAX(revision),0) FROM decision_versions WHERE project=? AND id=?",
        params![p, id],
        |r| r.get(0),
    )
    .map_err(err)
}
fn put(state: &AppState, p: &str, d: Draft) -> Result<Record, String> {
    let _guard = maintenance::mutation(&state.data_dir)?;
    let mut c = store(&state.data_dir)?;
    let mut r = prepare(state, p, d)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    if r.draft.revision >= 1000 || latest(&tx, p, &r.draft.id)? != r.draft.revision {
        return Err(STALE.into());
    }
    r.draft.revision += 1;
    let body = serde_json::to_string(&Saved {
        draft: r.draft.clone(),
        at: r.at,
        quotes: r.references.iter().map(|v| v.quote.clone()).collect(),
        snapshot: r.snapshot.clone(),
    })
    .map_err(err)?;
    context(state, p)?;
    tx.execute(
        "INSERT INTO decision_versions VALUES(?,?,?,?)",
        params![p, r.draft.id, r.draft.revision, body],
    )
    .map_err(err)?;
    tx.commit().map_err(err)?;
    Ok(r)
}
fn list(
    state: &AppState,
    p: &str,
    id: Option<String>,
    before_revision: Option<i64>,
) -> Result<Vec<Record>, String> {
    let ws = context(state, p)?;
    let c = store(&state.data_dir)?;
    let limit = if id.is_some() { 20 } else { -1 };
    let mut inspect = Inspection::new(state, p, &ws);
    let mut stmt=c.prepare("SELECT entry FROM decision_versions a WHERE project=?1 AND
 ((?2 IS NULL AND revision=(SELECT MAX(revision) FROM decision_versions b WHERE b.project=a.project AND b.id=a.id)) OR (id=?2 AND (?3 IS NULL OR revision < ?3)))
 ORDER BY rowid DESC LIMIT ?4").map_err(err)?;
    let rows = stmt
        .query_map(params![p, id, before_revision, limit], |r| {
            r.get::<_, String>(0)
        })
        .map_err(err)?;
    let mut out = vec![];
    for row in rows {
        let saved: Saved = serde_json::from_str(&row.map_err(err)?).map_err(err)?;
        check(&saved.draft)?;
        out.push(inspect.inspect(saved)?)
    }
    context(state, p)?;
    Ok(out)
}
#[tauri::command(async)]
pub(crate) fn decision_list(
    state: State<'_, AppState>,
    project: String,
    id: Option<String>,
    before_revision: Option<i64>,
) -> Result<Vec<Record>, String> {
    list(&state, &project, id, before_revision)
}
#[tauri::command(async)]
pub(crate) fn decision_save(
    state: State<'_, AppState>,
    project: String,
    draft: Draft,
    preview: bool,
) -> Result<Record, String> {
    if preview {
        prepare(&state, &project, draft)
    } else {
        put(&state, &project, draft)
    }
}
#[tauri::command(async)]
pub(crate) fn decision_forget(
    state: State<'_, AppState>,
    project: String,
    id: String,
    revision: i64,
) -> Result<(), String> {
    let _guard = maintenance::mutation(&state.data_dir)?;
    context(&state, &project)?;
    let mut c = store(&state.data_dir)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    if revision <= 0 || latest(&tx, &project, &id)? != revision {
        return Err(STALE.into());
    }
    tx.execute(
        "DELETE FROM decision_versions WHERE project=? AND id=?",
        params![project, id],
    )
    .map_err(err)?;
    tx.commit().map_err(err)
}

pub(crate) fn validate_snapshot(c: &Connection) -> Result<(), String> {
    let exists:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE name='decision_versions' AND type='table')",[],|r|r.get(0)).map_err(err)?;
    if !exists {
        return Ok(());
    }
    let mut stmt = c
        .prepare("SELECT project,id,revision,entry FROM decision_versions")
        .map_err(err)?;
    let mut rows = stmt.query([]).map_err(err)?;
    while let Some(row) = rows.next().map_err(err)? {
        let p: String = row.get(0).map_err(err)?;
        let id: String = row.get(1).map_err(err)?;
        let revision: i64 = row.get(2).map_err(err)?;
        let entry: String = row.get(3).map_err(err)?;
        if entry.len() > 1_000_000 {
            return Err(INVALID.into());
        }
        let rec: Saved = serde_json::from_str(&entry).map_err(err)?;
        check(&rec.draft)?;
        if (p != "inbox" && uuid::Uuid::parse_str(&p).is_err())
            || revision < 1
            || revision != rec.draft.revision
            || id != rec.draft.id
            || rec.quotes.len() != rec.draft.anchors.len()
            || rec.quotes.iter().any(|q| q.chars().count() > 4096)
            || rec.draft.comparison == rec.snapshot.is_empty()
        {
            return Err(INVALID.into());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{credentials, documents, evaluation_v086, models::Settings};
    pub(super) struct Fixture {
        _dir: tempfile::TempDir,
        pub(super) state: AppState,
        pub(super) ws: Workspace,
    }
    impl Fixture {
        pub(super) fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let state = evaluation_v086::isolated_state(
                dir.path(),
                Settings::default(),
                credentials::CredentialReader::default(),
            )
            .unwrap();
            let ws = documents::library_workspace(dir.path(), "inbox").unwrap();
            *state.workspace.lock().unwrap() = Some(ws.clone());
            Self {
                _dir: dir,
                state,
                ws,
            }
        }
        fn index(&self, path: &str, text: &str) {
            let mut c = db::open(&self.ws.db).unwrap();
            db::index_text(
                &mut c,
                path,
                &files::hash(text),
                &db::local_chunks(text, path, 1024),
            )
            .unwrap();
        }
        fn add(&self, name: &str, text: &str) -> Anchor {
            let doc = library::create_document(&self.state.data_dir, "inbox", name, text).unwrap();
            self.index(&doc.path, text);
            Anchor {
                document_id: doc.id,
                hash: files::hash(text),
                start_line: 1,
                end_line: 2,
                role: "context".into(),
            }
        }
        pub(super) fn draft(&self) -> Draft {
            Draft {
                id: uuid::Uuid::new_v4().to_string(),
                revision: 0,
                question: "比较两个项目的预算，告诉我总额。".into(),
                decision: "先做阅读计划".into(),
                reason: "经费".into(),
                counter: "延期".into(),
                pending: "审批".into(),
                tracking: true,
                expires: 0,
                comparison: false,
                anchors: vec![self.add("甲.md", "项目：北岸阅读计划（P-17）\n预算：1200元")],
            }
        }
    }
    #[test]
    fn same_note_can_supply_distinct_decision_evidence_but_not_two_comparison_slots() {
        let f = Fixture::new();
        let mut d = f.draft();
        d.anchors[0].end_line = 1;
        d.anchors[0].role = "support".into();
        let mut next = d.anchors[0].clone();
        next.start_line = 2;
        next.end_line = 2;
        next.role = "against".into();
        d.anchors.push(next);
        let record = put(&f.state, "inbox", d.clone()).unwrap();
        assert_eq!(record.references.len(), 2);
        assert_eq!(record.references[1].quote, "预算：1200元");
        assert_eq!(record.draft.anchors[1].role, "against");
        validate_snapshot(&store(&f.state.data_dir).unwrap()).unwrap();
        d.comparison = true;
        assert!(check(&d).is_err());
        d.comparison = false;
        d.anchors[1].start_line = 1;
        d.anchors[1].end_line = 1;
        assert!(check(&d).is_err());
    }
    #[test]
    fn decision_reopen_conflict_reanchor_and_validate_backup() {
        let f = Fixture::new();
        let d = f.draft();
        assert!(put(&f.state, "other", d.clone()).is_err());
        let mut r = put(&f.state, "inbox", d.clone()).unwrap();
        assert_eq!(r.draft.revision, 1);
        assert!(put(&f.state, "inbox", d).is_err());
        r.draft.reason = "已复核".into();
        put(&f.state, "inbox", r.draft.clone()).unwrap();
        assert_eq!(
            list(&f.state, "inbox", Some(r.draft.id.clone()), None)
                .unwrap()
                .len(),
            2
        );
        let rows = list(&f.state, "inbox", None, None).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].draft.reason, "已复核");
        let path = &r.references[0].path;
        let file = f.ws.root.join(path);
        let new = format!("前言\n{}", r.references[0].quote);
        std::fs::write(&file, &new).unwrap();
        let hidden = list(&f.state, "inbox", None, None).unwrap();
        assert_eq!(hidden[0].references[0].status, "unavailable");
        assert!(hidden[0].references[0].previous.is_empty());
        f.index(path, &new);
        let moved = list(&f.state, "inbox", None, None).unwrap();
        assert_eq!(moved[0].references[0].status, "moved");
        assert_eq!(
            moved[0].references[0].current.as_ref().unwrap().start_line,
            2
        );
        assert!(prepare(&f.state, "inbox", rows[0].draft.clone()).is_err());
        let c = store(&f.state.data_dir).unwrap();
        validate_snapshot(&c).unwrap();
        c.execute("UPDATE decision_versions SET entry='{}'", [])
            .unwrap();
        assert!(validate_snapshot(&c).is_err());
    }
    #[test]
    fn comparison_keeps_scope_rechecks_totals_and_preserves_history() {
        let f = Fixture::new();
        let mut d = f.draft();
        d.anchors
            .push(f.add("乙.md", "项目：骑行（P-32）\n预算：0.08万元"));
        f.add("丙.md", "项目：无关（P-56）\n预算：9999元");
        d.comparison = true;
        let r = put(&f.state, "inbox", d).unwrap();
        assert!(r.snapshot.contains("2000"));
        assert!(!r.snapshot.contains("9999"));
        let path = &r.references[0].path;
        let new = "项目：北岸阅读计划（P-17）\n预算：1500元";
        std::fs::write(f.ws.root.join(path), new).unwrap();
        let blocked = list(&f.state, "inbox", None, None).unwrap().pop().unwrap();
        assert!(blocked.snapshot.is_empty() && blocked.references[0].previous.is_empty());
        f.index(path, new);
        let updated = list(&f.state, "inbox", None, None).unwrap().pop().unwrap();
        assert_eq!(updated.references[0].status, "changed");
        let mut d = updated.draft;
        d.anchors[0] = updated.references[0].current.clone().unwrap();
        let preview = prepare(&f.state, "inbox", d.clone()).unwrap();
        assert!(preview.snapshot.contains("2300"));
        assert!(list(&f.state, "inbox", None, None).unwrap()[0]
            .snapshot
            .contains("2000"));
        assert_eq!(put(&f.state, "inbox", d).unwrap().draft.revision, 2);
    }
    #[test]
    fn comparison_rebinds_to_the_actual_field_after_line_eight_and_rejects_stale_previews() {
        let f = Fixture::new();
        let mut d = f.draft();
        d.comparison = true;
        d.anchors
            .push(f.add("补充.md", "项目：骑行（P-32）\n预算：800元"));
        let original = put(&f.state, "inbox", d).unwrap();
        let path = &original.references[0].path;
        let update = |amount: &str| {
            let text = format!(
                "项目：北岸阅读计划（P-17）\n{}预算：{amount}元",
                "\n".repeat(7)
            );
            std::fs::write(f.ws.root.join(path), &text).unwrap();
            f.index(path, &text);
        };
        update("1500");
        let mut current = list(&f.state, "inbox", None, None).unwrap().pop().unwrap();
        current.draft.anchors[0] = current.references[0].current.clone().unwrap();
        assert_eq!(current.draft.anchors[0].end_line, 2);
        let preview = prepare(&f.state, "inbox", current.draft).unwrap();
        assert_eq!(preview.draft.anchors[0].end_line, 9);
        assert!(preview.references[0].quote.ends_with("预算：1500元"));
        assert!(preview.snapshot.contains("2300"));
        put(&f.state, "inbox", preview.draft).unwrap();
        update("1550");
        let mut row = list(&f.state, "inbox", None, None).unwrap().pop().unwrap();
        assert_eq!(row.references[0].status, "changed");
        assert!(row.references[0].previous.ends_with("预算：1500元"));
        row.draft.anchors[0] = row.references[0].current.clone().unwrap();
        let preview = prepare(&f.state, "inbox", row.draft).unwrap();
        update("1900");
        assert!(put(&f.state, "inbox", preview.draft).is_err());
        assert_eq!(
            list(&f.state, "inbox", None, None).unwrap()[0]
                .draft
                .revision,
            2
        );
    }

    #[test]
    fn decision_history_pages_are_bounded_and_do_not_repeat_the_boundary() {
        let f = Fixture::new();
        let mut d = f.draft();
        d.anchors.clear();
        for _ in 0..23 {
            d = put(&f.state, "inbox", d).unwrap().draft;
        }
        let first = list(&f.state, "inbox", Some(d.id.clone()), Some(23)).unwrap();
        assert_eq!(first.len(), 20);
        assert_eq!(first[0].draft.revision, 22);
        assert_eq!(first[19].draft.revision, 3);
        let next = list(&f.state, "inbox", Some(d.id), Some(3)).unwrap();
        assert_eq!(next.len(), 2);
        assert_eq!(next[0].draft.revision, 2);
        assert_eq!(next[1].draft.revision, 1);
    }
}

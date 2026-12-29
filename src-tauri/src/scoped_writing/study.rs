//! One plan has a single managed Markdown destination. Tasks and their calendar
//! slots live in that document, so accepting a subset needs one file write.
//! The journal contains hashes, IDs and offsets, never prompts or document text.
use super::*;
use rusqlite::{params, OptionalExtension};
use std::sync::Mutex;
static LOCK: Mutex<()> = Mutex::new(());
const CHANGED:&str="目标或草稿已变化。已保留手动编辑，请重新核对。 / The destination or its draft changed. Edits were preserved.";
type Res<T> = Result<T, String>;
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Destination {
    pub(super) id: String,
    pub(super) hash: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Plan {
    pub(super) run_id: String,
    pub(super) operation: String,
    pub(super) sources: Vec<Source>,
    pub(super) destination: Option<Destination>,
    pub(super) title: String,
    pub(super) body: String,
    pub(super) tasks: Vec<String>,
    pub(super) selected: Vec<(usize, usize)>,
    pub(super) heading: String,
    pub(super) bindings: Vec<super::review::Binding>,
}
#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Action {
    Apply { plan: Plan, ticket: String },
    History,
    Undo { operation: String },
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    operation: String,
    document: String,
    title: String,
    before: Option<String>,
    prefix: usize,
    after: String,
    payload: String,
    status: String,
    tasks: usize,
}
fn key(p: &str) -> String {
    format!("study.receipts.v1:{p}")
}
fn history(data: &Path, p: &str) -> Res<Vec<Entry>> {
    let raw = library::conn(data)?
        .query_row("SELECT value FROM preferences WHERE key=?", [key(p)], |r| {
            r.get::<_, String>(0)
        })
        .optional()
        .map_err(err)?;
    serde_json::from_str(raw.as_deref().unwrap_or("[]")).map_err(err)
}
fn persist(data: &Path, p: &str, h: &[Entry]) -> Res<()> {
    library::conn(data)?.execute("INSERT INTO preferences(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
 params![key(p),serde_json::to_string(h).map_err(err)?]).map_err(err)?;
    Ok(())
}
pub(super) fn current(data: &Path, p: &str, id: &str) -> Res<(library::Document, String)> {
    let doc = library::get(data, id)?;
    if doc.project_id != p || doc.status != "ready" {
        return Err(CHANGED.into());
    }
    let f = documents::read(&documents::library_workspace(data, p)?, data, &doc.path)?;
    if f.draft.is_some() || f.missing {
        return Err(CHANGED.into());
    }
    Ok((doc, f.content))
}
fn reconcile(data: &Path, p: &str, r: &mut Entry) -> Res<()> {
    if r.status == "undone" {
        return Ok(());
    }
    if r.before.is_none() && r.document.is_empty() {
        let k = format!("office.answer-note.v1:{p}:scoped-{}", r.operation);
        let id = library::conn(data)?
            .query_row("SELECT value FROM preferences WHERE key=?", [k], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .map_err(err)?;
        let Some(id) = id else { return Ok(()) };
        r.document = id;
    }
    if r.status == "undoing"
        && r.before.is_none()
        && library::get(data, &r.document)?.status == "trashed"
    {
        r.status = "undone".into();
        return Ok(());
    }
    match current(data, p, &r.document) {
        Ok((doc, text)) if files::hash(&text) == r.after => {
            r.title = doc.title;
            r.status = "applied".into()
        }
        Ok((_, text)) if r.before.as_deref() == Some(&files::hash(&text)) => {
            if r.status != "pending" {
                r.status = "undone".into()
            }
        }
        _ => r.status = "changed".into(),
    }
    Ok(())
}
fn write(data: &Path, p: &str, h: &mut Vec<Entry>, plan: Plan) -> Res<()> {
    let Plan {
        operation,
        sources,
        destination,
        title,
        body,
        tasks,
        ..
    } = plan;
    let id = uuid::Uuid::parse_str(&operation).map_err(err)?;
    if id.to_string() != operation
        || body.trim().is_empty()
        || body.len() > 96_000
        || tasks.len() > 8
        || title.len() > 512
        || !title.to_lowercase().ends_with(".md")
        || sources.is_empty()
        || sources.len() > 5
    {
        return Err(STALE.into());
    }
    let payload = files::hash(
        serde_json::to_vec(&(p, &sources, &destination, &title, &body, &tasks)).map_err(err)?,
    );
    let existing = h.iter().position(|r| r.operation == operation);
    if let Some(i) = existing {
        let prev = &mut h[i];
        if prev.payload != payload {
            return Err(CHANGED.into());
        }
        reconcile(data, p, prev)?;
        match prev.status.as_str() {
            "applied" => return Ok(()),
            "pending" => return Err(CHANGED.into()),
            _ => return Err(CHANGED.into()),
        }
    }
    let (target, prefix, content, expected) = if let Some(dest) = destination {
        let (doc, text) = current(data, p, &dest.id)?;
        if doc.title != title
            || files::hash(&text) != dest.hash
            || sources.iter().any(|s| s.id == dest.id)
        {
            return Err(CHANGED.into());
        }
        let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
        let appended = body.replace("\r\n", "\n").replace('\n', eol);
        (
            Some(doc),
            text.len(),
            format!("{text}{eol}{eol}{appended}"),
            Some(dest.hash),
        )
    } else {
        (None, 0, body.clone(), None)
    };
    // Detect broken Markdown (e.g. appending into an unclosed fence), invalid dates,
    // repeated task identifiers or duplicate task titles before touching the note.
    let rows = crate::calendar::tasks::rows(&content);
    let prior = crate::calendar::tasks::rows(&content[..prefix]);
    if rows.len() != prior.len() + tasks.len()
        || tasks.iter().any(|id| {
            let Some(row) = rows.iter().find(|r| r.id() == id) else {
                return true;
            };
            row.duplicate() || rows.iter().filter(|r| r.title() == row.title()).count() != 1
        })
    {
        return Err("任务重复、日期无效，或目标格式无法接收任务。 / Check duplicate tasks, dates and destination Markdown.".into());
    }
    recheck(data, p, &sources)?;
    if existing.is_none() {
        h.insert(
            0,
            Entry {
                operation: operation.clone(),
                document: target.as_ref().map(|d| d.id.clone()).unwrap_or_default(),
                title: title.clone(),
                before: expected.clone(),
                prefix,
                after: files::hash(&content),
                payload,
                status: "pending".into(),
                tasks: tasks.len(),
            },
        );
        let mut settled = 0;
        h.retain(|r| {
            if matches!(r.status.as_str(), "pending" | "undoing") {
                return true;
            }
            settled += 1;
            settled <= 25
        });
        persist(data, p, h)?;
    }
    for s in &sources {
        current(data, p, &s.id)?;
    }
    let r = &mut h[existing.unwrap_or(0)];
    if let (Some(doc), Some(hash)) = (target, expected) {
        let workspace = documents::library_workspace(data, p)?;
        recheck(data, p, &sources)?;
        documents::save_if_clean(&workspace, data, &doc.path, &content, &hash)?;
    } else {
        r.document = save(data, p, &sources, &operation, &title, &content)?.id;
    }
    reconcile(data, p, r)
}
fn undo(data: &Path, p: &str, h: &mut [Entry], operation: String) -> Res<()> {
    let i = h
        .iter()
        .position(|r| r.operation == operation)
        .ok_or(CHANGED)?;
    reconcile(data, p, &mut h[i])?;
    if h[i].status == "undone" {
        return Ok(());
    }
    if h[i].status != "applied" {
        return Err(CHANGED.into());
    }
    h[i].status = "undoing".into();
    persist(data, p, h)?;
    let r = &mut h[i];
    let ws = documents::library_workspace(data, p)?;
    let (doc, text) = current(data, p, &r.document)?;
    if files::hash(&text) != r.after {
        return Err(CHANGED.into());
    }
    if let Some(old) = &r.before {
        let original = text.get(..r.prefix).ok_or(CHANGED)?;
        if files::hash(original) != *old {
            return Err(CHANGED.into());
        }
        documents::save_if_clean(&ws, data, &doc.path, original, &r.after)?;
    } else {
        documents::with_write_lock(&files::resolve(&ws.root, &doc.path, false)?, || {
            let (now, content) = current(data, p, &doc.id)?;
            if now.path != doc.path || files::hash(&content) != r.after {
                return Err(CHANGED.into());
            }
            library::trash(data, &doc.id, false)
        })?;
    }
    r.status = "undone".into();
    Ok(())
}
fn run(data: &Path, p: &str, action: Action) -> Res<Vec<Entry>> {
    let _lock = LOCK.lock().map_err(err)?;
    let _permit = crate::maintenance::mutation(data)?;
    project(data, p)?;
    let mut h = history(data, p)?;
    match action {
        Action::History => {
            for r in &mut h {
                reconcile(data, p, r)?
            }
        }
        Action::Undo { operation } => undo(data, p, &mut h, operation)?,
        Action::Apply { plan, .. } => write(data, p, &mut h, plan)?,
    }
    persist(data, p, &h)?;
    Ok(h)
}
#[tauri::command]
pub async fn study_action(
    state: State<'_, AppState>,
    project_id: String,
    action: Action,
) -> Res<Vec<Entry>> {
    let data = state.data_dir.clone();
    if crate::workspace(&state)?.root != project(&data, &project_id)? {
        return Err(STALE.into());
    }
    if let Action::Apply { plan, ticket } = &action {
        super::review::consume(
            &project_id,
            state
                .workspace_generation
                .load(std::sync::atomic::Ordering::SeqCst),
            plan,
            ticket,
        )?;
    }
    tauri::async_runtime::spawn_blocking(move || run(&data, &project_id, action))
        .await
        .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    fn fixture(data: &Path) -> (String, Plan) {
        let p = library::create_project(data, "验收").unwrap().id;
        let d = library::create_document(data, &p, "A.md", "明天通知小组").unwrap();
        let sources = sources(
            data,
            &p,
            &[Range {
                id: d.id,
                start: 0,
                count: 100,
            }],
        )
        .unwrap();
        let task = uuid::Uuid::new_v4().to_string();
        let body=format!("# 纪要\n\n- [ ] 通知小组 <!--inkstone-task:v1 {{\"id\":\"{task}\",\"due\":\"2027-01-15\"}}-->\n\n> 明天通知小组\n");
        (
            p,
            Plan {
                run_id: uuid::Uuid::new_v4().to_string(),
                operation: uuid::Uuid::new_v4().to_string(),
                sources,
                destination: None,
                title: "纪要.md".to_owned(),
                body,
                tasks: vec![task],
                heading: "纪要".into(),
                selected: vec![(1, 1)],
                bindings: Vec::new(),
            },
        )
    }
    #[test]
    fn recover_missing_reply_and_undo_once() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let (p, plan) = fixture(data);
        let raw = serde_json::to_vec(&plan).unwrap();
        let mut pending = run(
            data,
            &p,
            Action::Apply {
                plan,
                ticket: String::new(),
            },
        )
        .unwrap();
        let id = std::mem::take(&mut pending[0].document);
        pending[0].status = "pending".into();
        persist(data, &p, &pending).unwrap();
        let h = run(data, &p, Action::History).unwrap();
        assert_eq!(h[0].document, id);
        assert_eq!(h[0].status, "applied");
        let h = run(
            data,
            &p,
            Action::Apply {
                plan: serde_json::from_slice(&raw).unwrap(),
                ticket: String::new(),
            },
        )
        .unwrap();
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].document, id);
        for _ in 0..2 {
            let result = run(
                data,
                &p,
                Action::Undo {
                    operation: h[0].operation.clone(),
                },
            )
            .unwrap();
            assert_eq!(result[0].status, "undone");
        }
        assert_eq!(library::get(data, &id).unwrap().status, "trashed");
    }
    #[test]
    fn append_undo_keeps_manual_work_and_rechecks_sources() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let (p, mut plan) = fixture(data);
        let original = "初稿\r\n还有一点";
        let doc = library::create_document(data, &p, &plan.title, original).unwrap();
        plan.destination = Some(Destination {
            id: doc.id.clone(),
            hash: files::hash(original),
        });
        let raw = serde_json::to_vec(&plan).unwrap();
        let h = run(
            data,
            &p,
            Action::Apply {
                plan,
                ticket: String::new(),
            },
        )
        .unwrap();
        run(
            data,
            &p,
            Action::Undo {
                operation: h[0].operation.clone(),
            },
        )
        .unwrap();
        assert_eq!(current(data, &p, &doc.id).unwrap().1, original);
        let mut plan: Plan = serde_json::from_slice(&raw).unwrap();
        plan.operation = uuid::Uuid::new_v4().to_string();
        plan.sources[0].text.push('错');
        assert!(run(
            data,
            &p,
            Action::Apply {
                plan,
                ticket: String::new()
            }
        )
        .is_err());
        let mut plan: Plan = serde_json::from_slice(&raw).unwrap();
        plan.operation = uuid::Uuid::new_v4().to_string();
        let h = run(
            data,
            &p,
            Action::Apply {
                plan,
                ticket: String::new(),
            },
        )
        .unwrap();
        let ws = documents::library_workspace(data, &p).unwrap();
        documents::save_if_clean(&ws, data, &doc.path, "手改", &h[0].after).unwrap();
        assert!(run(
            data,
            &p,
            Action::Undo {
                operation: h[0].operation.clone()
            }
        )
        .is_err());
        assert_eq!(current(data, &p, &doc.id).unwrap().1, "手改");
    }
}

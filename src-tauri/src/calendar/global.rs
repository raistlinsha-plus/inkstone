//! Global planning is a view, not a workspace. Personal records live in the
//! portable catalogue. Foreign notes expose planning rows, never adjacent text.
use super::*;
use crate::{documents, maintenance, models::Workspace, AppState};
use rusqlite::OptionalExtension;
use tauri::State;

const CALENDAR_ID: &str = "personal-calendar";
const BLOCK_ID: &str = "9a0cb731-3935-45ab-a50d-f99cc48da28a";
const CHANGED: &str = "来源已变化、归档或移除，请刷新后重试。";
const HIDDEN: &str = "<!--inkstone-hidden:";

fn calendar_db(data: &Path) -> Result<Connection, String> {
    let conn = library::conn(data)?;
    conn.execute_batch("CREATE TABLE IF NOT EXISTS personal_calendar_v1 (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)").map_err(error)?;
    Ok(conn)
}
fn body(c: &Connection) -> Result<String, String> {
    let saved: Option<String> = c
        .query_row(
            "SELECT body FROM personal_calendar_v1 WHERE id=1",
            [],
            |r| r.get(0),
        )
        .optional()
        .map_err(error)?;
    Ok(saved.unwrap_or_else(||format!("~~~calendar\n{{\"schema\":\"inkstone.calendar/v1\",\"id\":\"{BLOCK_ID}\",\"view\":\"month\",\"timeZone\":\"UTC\",\"events\":[]}}\n~~~\n")))
}
pub(crate) fn personal_calendar(data: &Path) -> Result<CalendarDocument, String> {
    let content = body(&calendar_db(data)?)?;
    Ok(CalendarDocument {
        document_id: CALENDAR_ID.into(),
        title: String::new(),
        path: String::new(),
        hash: files::hash(&content),
        content,
        task_hash: String::new(),
        task_rows: vec![],
        chat_task_ids: vec![],
    })
}
pub(crate) fn update_personal(data: &Path, expected: &str, content: &str) -> Result<String, String> {
    let _guard = maintenance::mutation(data)?;
    if content.len() > 1_200_128 {
        return Err("个人日程内容过长，请减少备注或重复次数。".into());
    }
    let source = content
        .strip_prefix("~~~calendar\n")
        .and_then(|s| s.strip_suffix("\n~~~\n"))
        .ok_or("个人日历格式无效")?;
    if parse_block(source)?.id != BLOCK_ID {
        return Err("个人日历标识无效".into());
    }
    let mut c = calendar_db(data)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(error)?;
    let current = body(&tx)?;
    if current != content && files::hash(&current) != expected {
        return Err("个人日程已更新，请刷新后重试。".into());
    }
    tx.execute("INSERT INTO personal_calendar_v1(id,body) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",[content]).map_err(error)?;
    tx.commit().map_err(error)?;
    Ok(files::hash(content))
}
#[tauri::command]
pub async fn personal_calendar_save(
    state: State<'_, AppState>,
    expected_hash: String,
    content: String,
) -> Result<String, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || update_personal(&data, &expected_hash, &content))
        .await
        .map_err(error)?
}

// Each hidden line is an immutable slot. It preserves line numbers, endings,
// and blank/nonblank boundaries without sending a different note's prose.
fn visible(text: &str, rows: &[tasks::TaskRow]) -> HashSet<usize> {
    let mut visible: HashSet<usize> = rows.iter().map(|t| t.line_number() - 1).collect();
    if !might_have_calendar(text)
        && !text.contains("<!--inkstone-plan:")
        && !text.contains("<!--inkstone-progress:")
    {
        return visible;
    }
    let mut starts = vec![0];
    starts.extend(text.match_indices('\n').map(|(i, _)| i + 1));
    let line = |off: usize| starts.partition_point(|p| *p <= off) - 1;
    for (ev, range) in Parser::new(text).into_offset_iter() {
        match ev {
            Event::Start(Tag::CodeBlock(CodeBlockKind::Fenced(lang)))
                if lang
                    .split_whitespace()
                    .next()
                    .is_some_and(|s| s.eq_ignore_ascii_case("calendar")) =>
            {
                let value = &text[range.clone()];
                if closed_fence(value) {
                    visible.extend(line(range.start)..=line(range.end.saturating_sub(1)));
                }
            }
            Event::Html(value)
                if (value.starts_with("<!--inkstone-plan:v1 ")
                    || value.starts_with("<!--inkstone-progress:v1 "))
                    && value.trim_end().ends_with("-->")
                    && !value.trim_end().contains('\n') =>
            {
                visible.insert(line(range.start));
            }
            _ => {}
        }
    }
    visible
}
fn mask(i: usize, raw: &str) -> String {
    format!(
        "{HIDDEN}{i}-->{}",
        if raw.ends_with('\r') { "\r" } else { "" }
    )
}
fn redact(text: &str, rows: &[tasks::TaskRow]) -> String {
    let visible = visible(text, rows);
    let mut i = 0;
    text.split('\n')
        .enumerate()
        .map(|(n, l)| {
            if visible.contains(&n) || l.trim().is_empty() {
                l.to_string()
            } else {
                let marker = mask(i, l);
                i += 1;
                marker
            }
        })
        .collect::<Vec<_>>()
        .join("\n")
}
fn checkbox(line: &str) -> bool {
    [
        "- [ ] ", "- [x] ", "- [X] ", "* [ ] ", "* [x] ", "* [X] ", "+ [ ] ", "+ [x] ", "+ [X] ",
    ]
    .iter()
    .any(|p| line.trim_start().starts_with(p))
}
fn merge(original: &str, previous: &str, edited: &str) -> Result<String, String> {
    let err = "只能修改有效的任务与日程，其他内容请在原文中编辑。";
    let old = tasks::rows(original);
    let allowed = visible(original, &old);
    let mut slots = vec![];
    let mut previous_lines = previous.split('\n');
    let mut untracked = HashSet::new();
    for (n, l) in original.split('\n').enumerate() {
        let last = previous_lines.next().ok_or(CHANGED)?;
        if allowed.contains(&n) || l.trim().is_empty() || (checkbox(l) && l == last) {
            if last != l {
                return Err(CHANGED.into());
            }
            if checkbox(l) {
                untracked.insert(
                    l.trim_end()
                        .split("<!--inkstone-task:v1 ")
                        .next()
                        .unwrap_or("")
                        .trim_end(),
                );
            }
        } else {
            if last != mask(slots.len(), l) {
                return Err(CHANGED.into());
            }
            slots.push(l);
        }
    }
    if previous_lines.next().is_some() {
        return Err(CHANGED.into());
    }
    let mut idx = 0;
    let mut restored = String::new();
    for (n, l) in edited.split('\n').enumerate() {
        if n > 0 {
            restored.push('\n')
        }
        if l.starts_with(HIDDEN) {
            let line = slots.get(idx).ok_or(err)?;
            if l != mask(idx, line) {
                return Err(err.into());
            }
            restored.push_str(line);
            idx += 1;
        } else {
            restored.push_str(l)
        }
    }
    if idx != slots.len() {
        return Err(err.into());
    }
    // The production Markdown parser must agree with the projection. In
    // particular, appending inside an unclosed fenced example is rejected.
    let actual = tasks::rows(&restored);
    let allowed = visible(&restored, &actual);
    for (n, l) in edited.split('\n').enumerate() {
        if l.starts_with(HIDDEN) || l.trim().is_empty() {
            continue;
        }
        if !allowed.contains(&n) && !untracked.contains(l.trim_end()) {
            return Err(err.into());
        }
    }
    if actual.iter().any(|r| r.duplicate()) {
        return Err("同一笔记中的任务标识重复，请先核对原文。".into());
    }
    validate_edit(original, &restored)?;
    Ok(restored)
}

pub(crate) fn all(data: &Path, active: Option<&str>) -> Result<CalendarView, String> {
    let mut result = CalendarView {
        documents: vec![personal_calendar(data)?],
        personal_tasks: crate::personal_tasks::list(data)?,
        deferred_ids: vec![],
        warnings: vec![],
        sources: Default::default(),
    };
    let spaces = library::list(data)?.projects;
    for space in spaces.into_iter().filter(|p| !p.archived) {
        match compact(data, &space.id) {
            Ok(mut view) => {
                if crate::organization::is_archived(data, &space.id).unwrap_or(true) {
                    continue;
                }
                for doc in &mut view.documents {
                    result
                        .sources
                        .insert(doc.document_id.clone(), space.id.clone());
                    if active != Some(&space.id) && !doc.content.is_empty() {
                        doc.content = redact(&doc.content, &doc.task_rows);
                        // Cached rows use source line numbers, preserved by redact().
                    }
                }
                result.documents.append(&mut view.documents);
                result.deferred_ids.append(&mut view.deferred_ids);
                result.warnings.extend(
                    view.warnings
                        .into_iter()
                        .map(|warning| match warning {
                            CalendarWarning::Source(m) => {
                                CalendarWarning::Source(format!("{} · {m}", space.title))
                            }
                            issue => issue,
                        }),
                );
            }
            Err(_) => result.warnings.push(CalendarWarning::Source(format!(
                "{} · 无法读取该来源，其他安排仍可用。",
                space.title
            ))),
        }
    }
    Ok(result)
}
fn source(
    data: &Path,
    project: &str,
    id: &str,
    expected: &str,
) -> Result<(Workspace, String, String), String> {
    let doc = library::get(data, id)?;
    if doc.project_id != project
        || doc.status != "ready"
        || crate::organization::is_archived(data, project)?
        || ![".md", ".markdown"]
            .iter()
            .any(|ext| doc.path.to_ascii_lowercase().ends_with(ext))
    {
        return Err(CHANGED.into());
    }
    let root = library::existing_project_root(&library::conn(data)?, data, project)?;
    let content = files::read_text(&files::resolve(&root, &doc.path, false)?)?;
    if files::hash(&content) != expected {
        return Err(CHANGED.into());
    }
    let ws = Workspace {
        db: crate::workspace_index_path(data, &root),
        root,
    };
    Ok((ws, doc.path, content))
}
#[tauri::command]
pub async fn planning_projection(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
    expected_hash: String,
) -> Result<String, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (_, _, text) = source(&data, &project_id, &document_id, &expected_hash)?;
        Ok(redact(&text, &tasks::rows(&text)))
    })
    .await
    .map_err(error)?
}
#[tauri::command]
pub async fn planning_save(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
    expected_hash: String,
    previous: String,
    content: String,
) -> Result<documents::SaveResult, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (ws, path, text) = source(&data, &project_id, &document_id, &expected_hash)?;
        let full = merge(&text, &previous, &content)?;
        documents::save_if_clean(&ws, &data, &path, &full, &expected_hash)
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_notices_identify_bad_blocks_without_exposing_their_content() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let bad = "~~~calendar\n{private example\n~~~\n";
        let source = format!("# Notes\n{bad}\n{bad}");
        let doc = library::create_document(data, "inbox", "layout.md", &source).unwrap();
        let notes = || serde_json::to_value(all(data, None).unwrap().warnings).unwrap();
        let first = notes();
        assert_eq!(first[0]["documentId"], doc.id);
        assert_eq!(first[0]["line"], 2);
        assert_eq!(first[1]["line"], 6);
        assert_ne!(first[0]["key"], first[1]["key"]);
        assert!(!first.to_string().contains("private example"));
        let ws = documents::library_workspace(data, "inbox").unwrap();
        let path = ws.root.join(&doc.path);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), source);
        std::fs::write(&path, format!("Extra line\n{source}")).unwrap();
        let moved = notes();
        assert_eq!(first[0]["key"], moved[0]["key"]);
        assert_ne!(first[0]["sourceHash"], moved[0]["sourceHash"]);
        assert_eq!(moved[0]["line"], 3);
        std::fs::write(&path, source.replace("private", "changed")).unwrap();
        assert_ne!(first[0]["key"], notes()[0]["key"]);
        std::fs::write(&path, "# Notes").unwrap();
        assert_eq!(notes(), serde_json::json!([]));
    }

    #[test]
    fn personal_calendar_without_space_is_versioned_and_reversible() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let initial = personal_calendar(data).unwrap();
        let changed = initial.content.replace("\"events\":[]", r#""events":[{"id":"11bec4c6-dfa0-4f80-a591-564e971f3305","title":"评审","start":"2026-10-28T10:00:00+08:00","end":"2026-10-28T11:00:00+08:00","timeZone":"Asia/Shanghai","allDay":false,"status":"planned","notes":""}]"#);
        let next = update_personal(data, &initial.hash, &changed).unwrap();
        assert_ne!(initial.hash, next);
        let view = all(data, None).unwrap();
        assert_eq!(view.documents[0].content, changed);
        assert!(view.sources.is_empty());
        assert!(update_personal(data, &initial.hash, &initial.content).is_err());
        assert!(update_personal(
            data,
            &next,
            &changed.replace(BLOCK_ID, "11bec4c6-dfa0-4f80-a591-564e971f3305")
        )
        .is_err());
        update_personal(data, &next, &initial.content).unwrap();
        assert_eq!(personal_calendar(data).unwrap().content, initial.content);
    }

    #[test]
    fn same_named_notes_never_share_writes_or_unrelated_prose() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let project = library::create_project(data, "Research").unwrap().id;
        let note="# Private\r\n\r\n- [ ] Prep <!--inkstone-task:v1 {\"id\":\"3d80bc87-409c-4a11-adae-624430c64a2d\"}-->\r\n\r\nSecret\r\n";
        let a = library::create_document(data, "inbox", "Daily.md", note).unwrap();
        let b = library::create_document(data, &project, "Daily.md", note).unwrap();
        let view = all(data, Some("inbox")).unwrap();
        assert_eq!(view.sources.get(&a.id).unwrap(), "inbox");
        assert_eq!(view.sources.get(&b.id).unwrap(), &project);
        let doc = view
            .documents
            .iter()
            .find(|d| d.document_id == b.id)
            .unwrap();
        let prev = &doc.content;
        assert!(!prev.contains("Private") && !prev.contains("Secret") && prev.contains("Prep"));
        assert!(source(data, "inbox", &b.id, &doc.hash).is_err());
        let layout_key = format!("workspace.layout.v1:{project}");
        let set_archived = |flag| {
            library::conn(data)
                .unwrap()
                .execute(
                    "INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)",
                    params![layout_key, format!("{{\"archived\":{flag}}}")],
                )
                .unwrap();
        };
        set_archived(true);
        assert!(!all(data, None).unwrap().sources.contains_key(&b.id));
        assert!(source(data, &project, &b.id, &doc.hash).is_err());
        set_archived(false);
        let (ws, path, original) = source(data, &project, &b.id, &doc.hash).unwrap();
        assert!(merge(&original, prev, &prev.replace("0-->", "1-->")).is_err());
        assert!(merge(&original, prev, &format!("{prev}Extraneous prose")).is_err());
        let full = merge(&original, prev, &prev.replace("[ ]", "[x]")).unwrap();
        assert_eq!(full, note.replace("[ ]", "[x]"));
        let saved = documents::save_if_clean(&ws, data, &path, &full, &doc.hash).unwrap();
        assert!(source(data, &project, &b.id, &doc.hash).is_err());
        assert_eq!(source(data, &project, &b.id, &saved.hash).unwrap().2, full);
        assert_eq!(source(data, "inbox", &a.id, &doc.hash).unwrap().2, note);
        library::trash(data, &b.id, false).unwrap();
        assert!(source(data, &project, &b.id, &saved.hash).is_err());
        assert!(!all(data, None).unwrap().sources.contains_key(&b.id));
    }

    #[test]
    fn schedule_update_and_undo_keep_unrelated_text_and_due_date() {
        let id = "3d80bc87-409c-4a11-adae-624430c64a2d";
        let task = format!(
            "- [ ] Prep <!--inkstone-task:v1 {{\"id\":\"{id}\",\"due\":\"2026-10-23\"}}-->"
        );
        let plan = format!("<!--inkstone-plan:v1 {id} 2026-10-20 2026-10-21-->");
        let text = format!("# Private\n\n{task}\n{plan}\n\nSecret\n");
        let previous = redact(&text, &tasks::rows(&text));
        assert!(previous.contains(&plan));
        let edited = previous.replace("2026-10-20", "2026-10-19");
        let updated = merge(&text, &previous, &edited).unwrap();
        assert_eq!(updated, text.replace("2026-10-20", "2026-10-19"));
        assert_eq!(merge(&updated, &edited, &previous).unwrap(), text);
    }

    #[test]
    fn hidden_fenced_examples_cannot_be_turned_into_tasks() {
        let text = "~~~example\nPrivate\n";
        let prev = redact(text, &[]);
        let edited=format!("{prev}\n- [ ] Prep <!--inkstone-task:v1 {{\"id\":\"3d80bc87-409c-4a11-adae-624430c64a2d\"}}-->\n");
        assert!(merge(text, &prev, &edited).is_err());
    }
}

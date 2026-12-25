//! Export the approved version as an independent note. No request here contacts a model.
use super::*;

/// Localized headings and formatted timestamp from the preview. The text of the
/// decision and its quotes are always taken from the saved record on disk.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct NoteRequest {
    id: String,
    revision: i64,
    at: i64,
    title: String,
    preview: String,
    labels: [String; 8],
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NoteResult {
    title: String,
    created: bool,
    indexed: bool,
}

fn render(r: &Record, labels: &[String; 8]) -> Result<String, String> {
    let d = &r.draft;
    let [date, reason, counter, pending, support, against, context, unchanged] = labels;
    let mut lines = vec![
        format!("## {}", d.decision),
        format!("{date} · v{}", d.revision),
        d.question.clone(),
    ];
    for (heading, value) in [
        (reason, &d.reason),
        (counter, &d.counter),
        (pending, &d.pending),
    ] {
        if !value.is_empty() {
            lines.extend([format!("### {heading}"), value.clone()]);
        }
    }
    if !r.snapshot.is_empty() {
        lines.push(r.snapshot.clone());
    }
    for (a, source) in d.anchors.iter().zip(&r.references) {
        if source.status != "current" || source.quote != source.previous {
            return Err(STALE.into());
        }
        let role = match a.role.as_str() {
            "support" => support,
            "against" => against,
            _ => context,
        };
        lines.push(format!(
            "{role} · {} · {unchanged}\n> {}",
            source.title,
            source.quote.replace('\n', "\n> ")
        ));
    }
    Ok(lines.join("\n\n"))
}

fn save(state: &AppState, project: &str, req: &NoteRequest) -> Result<NoteResult, String> {
    if req.revision <= 0
        || uuid::Uuid::parse_str(&req.id).is_err()
        || req.title.trim() != req.title
        || !req.title.ends_with(".md")
        || req.title.starts_with('.')
        || req.title.len() > 240
        || req
            .title
            .contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        || req.title.chars().any(char::is_control)
        || req
            .labels
            .iter()
            .any(|s| s.trim().is_empty() || s.len() > 512 || s.chars().any(char::is_control))
    {
        return Err(INVALID.into());
    }
    // Local writers, project changes, active answers and maintenance may prevent a
    // safe snapshot. Refuse immediately in that case. A retry is keyed to the
    // version, not to a user-supplied title (or a particular window).
    let _guard = maintenance::exclusive(&state.data_dir)?;
    let ws = context(state, project)?;
    let conn = store(&state.data_dir)?;
    let raw: String = conn.query_row(
        "SELECT entry FROM decision_versions WHERE project=? AND id=? ORDER BY revision DESC LIMIT 1",
        params![project, req.id],
        |row| row.get(0),
    ).map_err(|_| STALE)?;
    let saved: Saved = serde_json::from_str(&raw).map_err(err)?;
    check(&saved.draft)?;
    if saved.draft.id != req.id || saved.draft.revision != req.revision || saved.at != req.at {
        return Err(STALE.into());
    }
    let record = Inspection::new(state, project, &ws).inspect(saved)?;
    let content = render(&record, &req.labels)?;
    if content != req.preview {
        return Err(STALE.into());
    }
    let key = format!("{}:{}:{}", req.id, req.revision, req.at);
    // Hold only for the write, after all source reads. Workspace changes can
    // otherwise race the final check from an additional window.
    let active = state.workspace.lock().map_err(err)?;
    if active.as_ref().map(|w| &w.root) != Some(&ws.root)
        || (record.draft.expires != 0 && record.draft.expires <= now())
    {
        return Err(STALE.into());
    }
    let (doc, created) = library::create_managed_document(
        &state.data_dir,
        project,
        &req.title,
        &content,
        Some(library::RememberedNote::Decision(&key)),
    )?;
    drop(active);
    // A previously saved copy may have been edited. Never index stale preview text.
    let indexed = files::resolve(&ws.root, &doc.path, false)
        .and_then(|path| files::read_text(&path))
        .and_then(|body| crate::documents::refresh_local(&ws, &state.data_dir, &doc.path, &body))
        .is_ok();
    Ok(NoteResult {
        title: doc.title,
        created,
        indexed,
    })
}

#[tauri::command(async)]
pub(crate) fn decision_save_note(
    state: State<'_, AppState>,
    project: String,
    request: NoteRequest,
) -> Result<NoteResult, String> {
    save(&state, &project, &request)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::decisions::tests::Fixture;

    fn request(r: &Record) -> NoteRequest {
        let labels = [
            "12:00",
            "Reason",
            "Objections",
            "Pending",
            "Support",
            "Oppose",
            "Context",
            "Unchanged",
        ]
        .map(String::from);
        NoteRequest {
            id: r.draft.id.clone(),
            at: r.at,
            revision: r.draft.revision,
            title: "决定.md".into(),
            preview: render(r, &labels).unwrap(),
            labels,
        }
    }

    #[test]
    fn one_copy_per_version_even_after_rename_and_retry() {
        let f = Fixture::new();
        let original = put(&f.state, "inbox", f.draft()).unwrap();
        let entry = list(&f.state, "inbox", None, None).unwrap().remove(0);
        let mut req = request(&entry);
        let first = save(&f.state, "inbox", &req).unwrap();
        assert!(first.created && first.indexed);
        req.title = "再试.md".into();
        let retry = save(&f.state, "inbox", &req).unwrap();
        assert!(!retry.created);
        assert_eq!(first.title, retry.title);
        put(&f.state, "inbox", original.draft).unwrap();
        assert!(save(&f.state, "inbox", &req).is_err());
        let revised = list(&f.state, "inbox", None, None).unwrap().remove(0);
        assert!(save(&f.state, "inbox", &request(&revised)).unwrap().created);
    }

    #[test]
    fn stale_preview_and_content_changes_never_write() {
        let f = Fixture::new();
        let mut draft = f.draft();
        draft.expires = 1;
        let old = put(&f.state, "inbox", draft).unwrap();
        let expired = list(&f.state, "inbox", None, None).unwrap().remove(0);
        assert!(save(&f.state, "inbox", &request(&expired)).is_err());
        let mut draft = old.draft;
        draft.expires = 0;
        put(&f.state, "inbox", draft).unwrap();
        let r = list(&f.state, "inbox", None, None).unwrap().remove(0);
        let mut req = request(&r);
        req.preview.push_str("forged");
        assert!(save(&f.state, "inbox", &req).is_err());
        let req = request(&r);
        assert!(save(&f.state, "other", &req).is_err());
        let writer = maintenance::mutation(&f.state.data_dir).unwrap();
        assert!(save(&f.state, "inbox", &req)
            .unwrap_err()
            .starts_with("BUSY:"));
        drop(writer);
        std::fs::write(f.ws.root.join(&r.references[0].path), "new").unwrap();
        assert!(save(&f.state, "inbox", &req).is_err());
        let count: i64 = library::conn(&f.state.data_dir)
            .unwrap()
            .query_row("SELECT count(*) FROM documents", [], |row| row.get(0))
            .unwrap();
        assert_eq!(count, 1);
    }

    #[test]
    fn simultaneous_windows_commit_once_and_cannot_overwrite_a_trashed_copy() {
        let f = Fixture::new();
        put(&f.state, "inbox", f.draft()).unwrap();
        let r = list(&f.state, "inbox", None, None).unwrap().remove(0);
        let req = request(&r);
        let barrier = std::sync::Barrier::new(2);
        let attempt = || {
            barrier.wait();
            save(&f.state, "inbox", &req)
        };
        std::thread::scope(|scope| {
            let first = scope.spawn(attempt);
            let second = attempt();
            let both = [first.join().unwrap(), second];
            assert_eq!(
                both.iter()
                    .filter(|res| res.as_ref().is_ok_and(|n| n.created))
                    .count(),
                1
            );
            assert!(both
                .iter()
                .all(|res| res.is_ok() || res.as_ref().unwrap_err().starts_with("BUSY:")));
        });
        let c = library::conn(&f.state.data_dir).unwrap();
        let id: String = c
            .query_row(
                "SELECT id FROM documents WHERE title=?",
                [&req.title],
                |row| row.get(0),
            )
            .unwrap();
        library::trash(&f.state.data_dir, &id, false).unwrap();
        assert_eq!(
            save(&f.state, "inbox", &req).unwrap_err(),
            "DECISION_NOTE_TRASHED"
        );
        assert_eq!(
            c.query_row("SELECT count(*) FROM documents", [], |row| row
                .get::<_, i64>(0))
                .unwrap(),
            2
        );
    }
}

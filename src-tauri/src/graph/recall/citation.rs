//! Cross-space chat citations may outlive the source or the graph opt-in.
//! Only confirm the exact line the caller already has. Never return text or
//! resolve a renderer-supplied path as a file.
use super::*;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Citation {
    project_id: String,
    document_id: String,
    path: String,
    hash: String,
    line: usize,
    quote: String,
}

fn authorized(data: &Path, r: &Citation) -> Result<bool, String> {
    if r.line == 0
        || r.quote.is_empty()
        || r.quote.len() > 16384
        || crate::organization::is_archived(data, &r.project_id)?
    {
        return Ok(false);
    }
    let ws = crate::documents::library_workspace(data, &r.project_id)?;
    let Some(snap) = service::snapshot(data, &ws, &r.project_id, true)? else {
        return Ok(false);
    };
    if !snap
        .paths
        .get(&r.document_id)
        .is_some_and(|(path, _)| path == &r.path)
    {
        return Ok(false);
    }
    Ok(snap.graph.facts.iter().any(|f| {
        f.doc == r.document_id
            && f.hash == r.hash
            && matches!(f.status.as_str(), "accepted" | "history")
            && ((f.line == r.line && f.quote == r.quote)
                || snap
                    .key_headings
                    .get(&f.id)
                    .is_some_and(|(n, text)| *n == r.line && text == &r.quote))
    }))
}

#[tauri::command]
pub(crate) async fn graph_check_citation(
    state: tauri::State<'_, AppState>,
    citation: Citation,
) -> Result<bool, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || authorized(&data, &citation).unwrap_or(false))
        .await
        .map_err(|_| "图谱引文检查未完成".to_string())
}

#[test]
fn graph_citation_rechecks_access_line_project_and_version() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let project = "inbox";
    let ws = crate::documents::library_workspace(data, project).unwrap();
    let raw = "# 人物：许青\n任职于：白鹭社";
    let note = library::create_document(data, project, "甲.md", raw).unwrap();
    let mut graph = Graph {
        enabled: true,
        schema: default_schema(),
        ..Default::default()
    };
    let input = Input {
        doc: note.id.clone(),
        hash: files::hash(raw),
        text: raw.into(),
        ..Default::default()
    };
    let draft = extract::local(&graph, &input);
    graph.entities = draft.entities;
    graph.facts = draft.facts;
    for fact in &mut graph.facts {
        fact.status = "accepted".into();
    }
    graph.sources.push(Source {
        doc: note.id.clone(),
        hash: input.hash.clone(),
        ..Default::default()
    });
    let mut conn = library::conn(data).unwrap();
    let rev = service::save(&mut conn, &ws, project, "", &graph).unwrap();
    let mut r = Citation {
        project_id: project.into(),
        document_id: note.id,
        path: note.path.clone(),
        hash: input.hash.clone(),
        quote: "任职于：白鹭社".into(),
        line: 2,
    };
    assert!(authorized(data, &r).unwrap());
    r.project_id = library::create_project(data, "乙").unwrap().id;
    assert!(!authorized(data, &r).unwrap());
    r.project_id = project.into();
    r.line = 1;
    assert!(!authorized(data, &r).unwrap());
    r.line = 2;
    r.quote.push('。');
    assert!(!authorized(data, &r).unwrap());
    r.quote.pop();
    r.path.push('x');
    assert!(!authorized(data, &r).unwrap());
    r.path.pop();
    let file = ws.root.join(&note.path);
    std::fs::write(&file, "已更改").unwrap();
    assert!(!authorized(data, &r).unwrap());
    std::fs::write(&file, raw).unwrap();
    let mut db = crate::db::open(&ws.db).unwrap();
    let chunks = crate::db::local_chunks(raw, &note.path, 1200);
    crate::db::index_text(&mut db, &note.path, &input.hash, &chunks).unwrap();
    let mut part = serde_json::json!(chunks[0]);
    part["excluded"] = true.into();
    let layout = serde_json::json!({"strategy":"manual","maxChars":1200,"parts":[part]});
    db.execute(
        "INSERT OR REPLACE INTO slice_layout(path,layout,excluded) VALUES(?,?,1)",
        params![note.path, layout.to_string()],
    )
    .unwrap();
    assert!(!authorized(data, &r).unwrap());
    db.execute("DELETE FROM slice_layout WHERE path=?", params![note.path])
        .unwrap();
    assert!(authorized(data, &r).unwrap());
    graph.enabled = false;
    service::save(&mut conn, &ws, project, &rev, &graph).unwrap();
    assert!(!authorized(data, &r).unwrap());
}

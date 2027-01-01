//! All outcomes use the same transaction. Never overwrite a user-edited value.
use super::*;
use crate::{graph::organize as graph, wiki::organize as wiki};

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Undo {
    pub token: String,
    prior: Vec<String>,
    carry: Vec<String>,
    sheet: Option<(String, String)>,
    graph: Option<graph::Undo>,
    wiki: Option<wiki::Undo>,
}

impl Undo {
    pub(super) fn bind(&mut self, ws: &Workspace) {
        if let Some(graph) = self.graph.as_mut() {
            graph.bind(ws)
        }
    }
}
// Keep the button accurate after a manual edit without reading the full undo payload.
// The write transaction still repeats all checks independently of this preview.
pub(super) fn destinations_match(state: &AppState, p: &str, job: &Job) -> bool {
    if job.undo_graph_revision.is_none() && job.undo_sheet_hash.is_none() {
        return true;
    }
    let Ok(c) = library::conn(&state.data_dir) else {
        return false;
    };
    job.undo_graph_revision
        .as_ref()
        .is_none_or(|version| graph::saved_revision(&c, p).is_ok_and(|v| v == *version))
        && job
            .undo_sheet_hash
            .as_ref()
            .is_none_or(|hash| attributes::read_sheet(&c, p).is_ok_and(|v| files::hash(v) == *hash))
}
fn sheet(
    c: &Connection,
    p: &str,
    facts: &[engine::Fact],
    batch: &[Doc],
    notes: &mut Vec<String>,
) -> Res<Option<(String, String)>> {
    let previous = attributes::read_sheet(c, p)?;
    let mut next: Value = serde_json::from_str(&previous).map_err(err)?;
    let mut fields = next["fields"].as_array().cloned().ok_or(CHANGED)?;
    if !next["rows"].is_object() {
        return Err(CHANGED.into());
    }
    let mut skipped = false;
    let mut touched = HashSet::new();
    for f in facts {
        let name = f.field.trim().to_lowercase();
        let kind = match f.kind.as_str() {
            "entity" => "entity",
            "number"
                if !f.value.contains([',', '，'])
                    && f.value
                        .trim_start_matches(['+', '-'])
                        .starts_with(|x: char| x.is_ascii_digit()) =>
            {
                "number"
            }
            "date" if f.value.chars().next().is_some_and(|c| c.is_ascii_digit()) => "date",
            _ => "text",
        };
        let existing = fields.iter().find(|a| {
            a["name"]
                .as_str()
                .is_some_and(|s| s.trim().to_lowercase() == name)
        });
        let column = if let Some(a) = existing {
            if a["kind"] != kind && a["kind"] != "text" {
                skipped = true;
                continue;
            }
            a["id"].as_str().ok_or(CHANGED)?.to_string()
        } else {
            if fields.len() >= 40 || name.is_empty() || name.chars().count() > 48 {
                skipped = true;
                continue;
            }
            let id = uid();
            fields.push(json!({"name":f.field,"id":id,"kind":kind,"options":"","hint":""}));
            id
        };
        let row = &mut next["rows"][&f.doc];
        if row.is_null() {
            *row = json!({"cells":{},"hash":f.hash,"partial":false})
        }
        if !row.is_object() || !row["cells"].is_object() {
            return Err(CHANGED.into());
        }
        let cell = &row["cells"][&column];
        if !cell.is_null() {
            // A previous automatic value may be renewed only if the user has not edited it.
            let mut before = cell.clone();
            let prior = before.as_object_mut().ok_or(CHANGED)?.remove("organized");
            if prior != Some(json!(files::hash(before.to_string()))) {
                if cell["accepted"] != f.value
                    || cell["hash"] != f.hash
                    || cell["locked"] != true
                    || cell["rejected"] == true
                {
                    return Err("已有手工值或待核对内容。请取消该项或另选属性列。 / Existing value protected. Deselect this item or choose another column.".into());
                }
                skipped = true;
                continue;
            }
        }
        let mut value = json!({"hash":f.hash,"origin":if f.method=="model"{"ai"}else{"local"},"locked":true,
    "accepted":f.value,"hits":[{"value":f.value,"field":column,"line":f.line}]});
        value["organized"] = json!(files::hash(value.to_string()));
        row["cells"][&column] = value;
        row["hash"] = json!(f.hash);
        // Other cells retain their own revision and cannot become current through this operation.
        touched.insert(f.doc.clone());
    }
    if skipped {
        notes.push("fieldsSkipped".into())
    }
    if touched.is_empty() {
        return Ok(None);
    }
    let schema = Value::Array(
        fields
            .iter()
            .map(|a| json!([a["id"], a["kind"], a["options"], a["hint"]]))
            .collect(),
    )
    .to_string();
    for doc in touched {
        let row = &mut next["rows"][&doc];
        row["schema"] = json!(schema);
        row["partial"] = json!(
            batch
                .iter()
                .any(|source| source.id == doc && source.partial)
                || fields.iter().any(|v| v["id"]
                    .as_str()
                    .is_none_or(|id| row["cells"][id]["hash"] != row["hash"]))
        );
    }
    next["fields"] = json!(fields);
    let encoded = next.to_string();
    if encoded.len() > 32 * 1024 * 1024 {
        return Err("属性表超过保存上限".into());
    }
    if encoded == previous {
        return Ok(None);
    }
    c.execute(
        "INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)",
        params![format!("inkstone.attributes.v1:{p}"), encoded],
    )
    .map_err(err)?;
    Ok(Some((previous, files::hash(encoded))))
}

pub(super) fn commit(
    state: &AppState,
    ws: &Workspace,
    p: &str,
    j: &mut Job,
    d: &Draft,
    batch: &[Doc],
) -> Res<Undo> {
    let ids: HashSet<_> = j.selected.iter().collect();
    if ids.is_empty() || ids.len() != j.selected.len() {
        return Err(CHANGED.into());
    }
    let facts: Vec<_> = d
        .facts
        .iter()
        .filter(|f| ids.contains(&f.id))
        .cloned()
        .collect();
    let topics: Vec<_> = d.topics.iter().filter(|f| ids.contains(&f.id)).collect();
    if facts.len() + topics.len() != ids.len() {
        return Err(CHANGED.into());
    }
    if j.aliases.len() > 128
        || j.aliases.iter().any(|(k, v)| {
            !d.facts.iter().any(|f| &f.field == k)
                || v.trim().is_empty()
                || v.trim().chars().count() > 48
                || v.chars()
                    .any(|x| x.is_control() || matches!(x, '<' | '>' | '|' | '`'))
        })
    {
        return Err(CHANGED.into());
    }
    let mut original = HashSet::new();
    if facts
        .iter()
        .any(|f| !original.insert((&f.doc, f.field.to_lowercase())))
    {
        return Err(CHANGED.into());
    }
    let mut mapped = facts.clone();
    if j.goals.iter().any(|g| g == "fields") {
        for f in &mut mapped {
            if let Some(name) = j.aliases.get(&f.field) {
                f.field = name.trim().into()
            }
        }
    }
    let mut picks = HashSet::new();
    for f in &mapped {
        if matches!(f.risk.as_str(), "uncertain" | "ambiguous")
            || !batch.iter().any(|doc| {
                doc.id == f.doc
                    && doc.hash == f.hash
                    && doc.text.lines().nth(f.line.saturating_sub(1)) == Some(&f.quote)
                    && f.line > 0
                    && f.quote.contains(&f.value)
            })
        {
            return Err(CHANGED.into());
        }
        if !picks.insert((&f.doc, f.field.to_lowercase())) {
            return Err(
                "同篇同一字段请只选一个值。 / Select one value per field per document.".into(),
            );
        }
    }
    let mut c = library::conn(&state.data_dir)?;
    undo::attach(&c, &state.data_dir)?;
    if !topics.is_empty() {
        wiki::attach(&c, &state.data_dir)?
    }
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let has = |s: &str| j.goals.iter().any(|g| g == s);
    let sheet = if has("fields") && !facts.is_empty() {
        sheet(&tx, p, &mapped, batch, &mut j.notes)?
    } else {
        None
    };
    let graph = if has("graph") && !facts.is_empty() {
        Some(graph::apply(&tx, ws, p, &facts, &mut j.notes)?)
    } else {
        None
    };
    let wiki = if has("wiki") && !topics.is_empty() {
        if wiki::current(&tx, p)? != j.wiki_revision {
            return Err(CHANGED.into());
        }
        let undo = wiki::apply(&tx, ws, p, &topics, batch, &mut j.notes)?;
        j.wiki_revision = wiki::current(&tx, p)?;
        Some(undo)
    } else {
        None
    };
    if sheet.is_none()
        && !graph.as_ref().is_some_and(graph::Undo::changed)
        && !wiki.as_ref().is_some_and(wiki::Undo::changed)
    {
        return Err("没有可写入的新内容，已保留现有成果。请检查原文、已有列或同名专题。 / No new items could be saved. Check the source, columns and topic titles.".into());
    }
    j.saved.clear();
    if sheet.is_some() {
        j.saved.push("fields".into());
    }
    if graph.as_ref().is_some_and(graph::Undo::changed) {
        j.saved.push("graph".into());
    }
    if wiki.as_ref().is_some_and(wiki::Undo::changed) {
        j.saved.push("wiki".into());
    }
    let prior = std::mem::replace(
        &mut j.prior,
        d.facts
            .iter()
            .map(|f| f.id.clone())
            .chain(d.topics.iter().map(|t| t.id.clone()))
            .collect(),
    );
    let carry = j.carry.clone();
    for id in &j.selected {
        if !j.carry.contains(id) {
            j.carry.push(id.clone())
        }
    }
    let current = state.workspace.lock().map_err(err)?;
    if current.as_ref().is_none_or(|w| w.root != ws.root) {
        return Err(CHANGED.into());
    }
    check_sources(&tx, ws, p, batch)?;
    queue::complete(j, false);
    j.undo_sheet_hash = sheet.as_ref().map(|(_, digest)| digest.clone());
    j.undo_graph_revision = if graph.as_ref().is_some_and(graph::Undo::changed) {
        Some(graph::saved_revision(&tx, p)?)
    } else {
        None
    };
    let slot = Undo {
        token: j.token.clone(),
        sheet,
        graph,
        wiki,
        prior,
        carry,
    };
    undo::save(&tx, p, j, &slot)?;
    store(&tx, p, j)?;
    tx.commit().map_err(err)?;
    Ok(slot)
}
fn check_sources(c: &Connection, ws: &Workspace, p: &str, batch: &[Doc]) -> Res<()> {
    let db = crate::db::inspect(&ws.db)?;
    for doc in batch {
        let rec = library::get_with_connection(c, &doc.id)?;
        if rec.status != "ready"
            || rec.project_id != p
            || rec.title != doc.title
            || !crate::chunk_manager::allows_full_text(&db, &rec.path)?
            || files::hash(files::read_text(&files::resolve(
                &ws.root, &rec.path, false,
            )?)?)
                != doc.hash
        {
            return Err(CHANGED.into());
        }
    }
    Ok(())
}
pub(super) fn revert(
    state: &AppState,
    ws: &Workspace,
    p: &str,
    job: &mut Job,
    undo: &Undo,
    batch: &[Doc],
) -> Res<()> {
    let mut c = library::conn(&state.data_dir)?;
    undo::attach(&c, &state.data_dir)?;
    if undo.wiki.is_some() {
        wiki::attach(&c, &state.data_dir)?
    }
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    if let Some((before, hash)) = &undo.sheet {
        if files::hash(attributes::read_sheet(&tx, p)?) != *hash {
            return Err(CHANGED.into());
        }
        tx.execute(
            "UPDATE preferences SET value=? WHERE key=?",
            params![before, format!("inkstone.attributes.v1:{p}")],
        )
        .map_err(err)?;
    }
    if let Some(graph) = &undo.graph {
        graph::revert(&tx, p, graph)?
    }
    if let Some(wiki) = &undo.wiki {
        wiki::revert(&tx, p, wiki)?;
        job.wiki_revision = wiki::current(&tx, p)?;
    }
    let current = state.workspace.lock().map_err(err)?;
    if current.as_ref().is_none_or(|w| w.root != ws.root) {
        return Err(CHANGED.into());
    }
    check_sources(&tx, ws, p, batch)?;
    job.carry = undo.carry.clone();
    job.prior = undo.prior.clone();
    queue::uncomplete(job);
    undo::clear(&tx, p)?;
    job.undo_digest.clear();
    job.undo_sheet_hash = None;
    job.undo_graph_revision = None;
    job.saved.clear();
    store(&tx, p, job)?;
    tx.commit().map_err(err)
}

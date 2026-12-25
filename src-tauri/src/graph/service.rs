use super::*;
use serde_json::{json, Value};

pub(super) struct Snapshot {
    pub rev: String,
    pub key_headings: HashMap<String, (usize, String)>,
    pub graph: Graph,
    pub stale: Vec<String>,
    pub paths: HashMap<String, (String, String)>,
}
impl Snapshot {
    fn response(&self) -> Value {
        json!({"revision":self.rev,"value":self.graph,"stale":self.stale})
    }
}
pub(super) fn current(state: &AppState, space: &str) -> Result<Workspace, String> {
    let ws = crate::workspace(state)?;
    if library::project_at_root(&state.data_dir, &ws.root).as_deref() != Some(space) {
        return Err("空间已切换，请重新打开知识图谱".into());
    }
    Ok(ws)
}
fn allowed(path: &str) -> bool {
    [".txt", ".md", ".markdown"]
        .iter()
        .any(|suffix| path.to_lowercase().ends_with(suffix))
}
pub(super) fn inputs(
    c: &Connection,
    ws: &Workspace,
    space: &str,
    g: &Graph,
) -> Result<(HashMap<String, Input>, HashMap<String, (String, String)>), String> {
    let mut data = HashMap::new();
    let mut paths = HashMap::new();
    if g.sources.is_empty() {
        return Ok((data, paths));
    }
    let db = crate::db::inspect(&ws.db)?;
    let mut meta = c
        .prepare("SELECT path,title FROM documents WHERE id=? AND project=? AND status='ready'")
        .map_err(err)?;
    let mut bytes = 0;
    for s in &g.sources {
        let Some((path, title)) = meta
            .query_row(params![s.doc, space], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
            })
            .optional()
            .map_err(err)?
        else {
            continue;
        };
        if !allowed(&path) || !crate::chunk_manager::allows_full_text(&db, &path)? {
            continue;
        }
        let Ok(raw) = files::resolve(&ws.root, &path, false).and_then(|p| files::read_text(&p))
        else {
            continue;
        };
        if files::hash(&raw) != s.hash {
            continue;
        }
        let visible = files::reading_text(&raw);
        let text = crate::calendar::tasks::retrieval_text(&visible);
        // Never hydrate unrestricted text into the webview or send it to a model.
        let text: String = text.chars().take(48000).collect();
        bytes += text.len();
        if bytes > 96 * 1024 * 1024 {
            return Err("本次原文核验超过 96 MiB，请减少来源".into());
        }
        data.insert(
            s.doc.clone(),
            Input {
                doc: s.doc.clone(),
                hash: s.hash.clone(),
                text,
                title: title.clone(),
                ..Default::default()
            },
        );
        paths.insert(s.doc.clone(), (path, title));
    }
    Ok((data, paths))
}

fn visible_revision(rev: &str, g: &Graph, data: &HashMap<String, Input>) -> (String, Vec<String>) {
    let stale: Vec<_> = g
        .sources
        .iter()
        .filter(|s| !data.contains_key(&s.doc))
        .map(|s| s.doc.clone())
        .collect();
    if stale.is_empty() {
        return (rev.into(), stale);
    }
    (format!("{}-{}", rev, files::hash(&stale.join("\n"))), stale)
}
pub(super) fn availability(
    c: &Connection,
    ws: &Workspace,
    space: &str,
    rev: &str,
    graph: &Graph,
) -> Result<(String, Vec<String>), String> {
    let (data, _) = inputs(c, ws, space, graph)?;
    Ok(visible_revision(rev, graph, &data))
}

fn protected(g: &Graph, data: &HashMap<String, Input>) -> HashSet<String> {
    let mut hidden: HashSet<_> = g
        .facts
        .iter()
        .filter(|f| !data.contains_key(&f.doc))
        .flat_map(|f| [&f.subject, &f.object])
        .filter(|id| !id.is_empty())
        .cloned()
        .collect();
    // A withdrawn roster must not hide a room that has its own independent,
    // current quote in the registration book. Never infer hidden aliases.
    let independently_named: HashMap<_, _> = g
        .entities
        .iter()
        .filter(|e| hidden.contains(&e.id) && e.aliases.is_empty())
        .map(|e| (&e.id, e.name.as_str()))
        .collect();
    for f in g
        .facts
        .iter()
        .filter(|f| f.status == "accepted" && data.contains_key(&f.doc))
    {
        for id in [&f.subject, &f.object] {
            if independently_named
                .get(id)
                .is_some_and(|name| f.quote.contains(*name))
            {
                hidden.remove(id);
            }
        }
    }
    hidden
}
fn touches(f: &Fact, hidden: &HashSet<String>) -> bool {
    hidden.contains(&f.subject) || hidden.contains(&f.object)
}
fn restore_hidden(
    old: &Graph,
    g: &mut Graph,
    hidden: &HashSet<String>,
    prior: &HashMap<String, Input>,
) -> Result<(), String> {
    let kept: HashMap<_, _> = g.sources.iter().map(|s| (&s.doc, &s.hash)).collect();
    let mut needed = HashSet::new();
    let entities: HashMap<_, _> = old.entities.iter().map(|e| (&e.id, e)).collect();
    for f in old
        .facts
        .iter()
        .filter(|f| !prior.contains_key(&f.doc) || touches(f, hidden))
    {
        if kept.get(&f.doc) != Some(&&f.hash) {
            continue;
        }
        if old.schema.fields.iter().find(|p| p.id == f.predicate)
            != g.schema.fields.iter().find(|p| p.id == f.predicate)
        {
            return Err("暂不可读的来源仍引用此字段，请恢复或移除来源后再修改".into());
        }
        needed.insert(&f.subject);
        if !f.object.is_empty() {
            needed.insert(&f.object);
        }
        g.facts.push(f.clone());
    }
    let present: HashMap<_, _> = g.entities.iter().map(|e| (&e.id, e)).collect();
    for id in &needed {
        if present.get(id).is_some_and(|e| **e != *entities[id])
            || (!hidden.contains(*id) && !present.contains_key(id))
        {
            return Err("暂不可读的来源仍关联此主体，请恢复或移除来源后再修改".into());
        }
    }
    let missing: Vec<_> = old
        .entities
        .iter()
        .filter(|e| needed.contains(&e.id) && !present.contains_key(&e.id))
        .cloned()
        .collect();
    g.entities.extend(missing);
    Ok(())
}
/// On explicit source removal a shared identity has to be reviewed again.
/// Do not keep names/aliases derived from removed material in the catalog.
pub(super) fn detach(g: &mut Graph, removed: &HashSet<String>) {
    if removed.is_empty() {
        return;
    }
    let mut names: HashMap<String, Vec<&str>> = HashMap::new();
    for f in &mut g.facts {
        if !touches(f, removed) {
            continue;
        }
        if f.status == "accepted" || f.status == "history" {
            f.status = "pending".into();
        }
        for id in [&f.subject, &f.object] {
            if removed.contains(id) {
                names.entry(id.clone()).or_default().push(&f.quote);
            }
        }
    }
    g.entities.retain_mut(|e| {
        if !removed.contains(&e.id) {
            return true;
        }
        let Some(lines) = names.get(&e.id) else {
            return false;
        };
        let label = std::iter::once(&e.name)
            .chain(e.aliases.iter())
            .find(|v| lines.iter().any(|l| l.contains(v.as_str())))
            .cloned();
        e.name = label.unwrap_or_else(|| format!("待核对主体-{}", &files::hash(&e.id)[..8]));
        e.aliases.clear();
        true
    })
}

// Source integrity and semantic support are distinct. A hand-entered
// association may be useful even when its quote proves only the object.
fn constrain(g: &mut Graph, data: &HashMap<String, Input>) {
    let notes: Vec<_> = g
        .facts
        .iter()
        .enumerate()
        .filter_map(|(i, f)| {
            if matches!(f.status.as_str(), "accepted" | "history")
                && matches!(f.method.as_str(), "manual" | "sheet" | "ai")
                && data
                    .get(&f.doc)
                    .is_some_and(|input| !validate::supported(g, f, input))
            {
                Some(i)
            } else {
                None
            }
        })
        .collect();
    for i in notes {
        g.facts[i].status = "note".into();
    }
    for s in &mut g.sources {
        s.partial |= !s.issues.is_empty();
    }
}
pub(super) fn trim_pairs(g: &mut Graph) {
    let ids: HashSet<_> = g.entities.iter().map(|e| &e.id).collect();
    g.schema.separate.retain(|pair| {
        pair.len() == 2 && pair[0] != pair[1] && pair.iter().all(|id| ids.contains(id))
    });
}
// A reviewed ID line does not by itself identify a named section. When
// citing it, retain the literal typed heading from the same authorized
// revision. Never infer a title from a filename or a previous section.
fn key_headings(g: &Graph, data: &HashMap<String, Input>) -> HashMap<String, (usize, String)> {
    let keys: HashSet<_> = g
        .schema
        .fields
        .iter()
        .filter(|p| p.identity)
        .map(|p| &p.id)
        .collect();
    let mut out = HashMap::new();
    let entities: HashMap<_, _> = g.entities.iter().map(|e| (&e.id, e)).collect();
    let mut positions: HashMap<_, Vec<_>> = HashMap::new();
    for f in g.facts.iter().filter(|f| {
        f.status == "accepted"
            && (keys.contains(&f.predicate)
                || entities
                    .get(&f.subject)
                    .is_some_and(|e| notation::project(e).is_some()))
    }) {
        positions.entry((&f.doc, f.line)).or_default().push(f);
    }
    if positions.is_empty() {
        return out;
    }
    for (doc, input) in data {
        let mut heading = None;
        for (line, raw) in extract::eligible_lines(&input.text) {
            let text = raw.trim();
            let title = text.trim_start_matches('#').trim();
            let pair = title.split_once(['：', ':']);
            if text.starts_with('#')
                || pair.is_some_and(|(kind, _)| g.schema.types.iter().any(|k| k == kind.trim()))
            {
                heading = pair.map(|(kind, name)| (line, raw, kind.trim(), name.trim()));
                continue;
            }
            let Some((n, quote, kind, name)) = heading else {
                continue;
            };
            let Some(rows) = positions.get(&(doc, line)) else {
                continue;
            };
            for row in rows {
                if quote.len() <= 2048
                    && entities.get(&row.subject).is_some_and(|e| {
                        e.name == name
                            && (e.kind == kind
                                || extract::kind_alias(&e.kind).eq_ignore_ascii_case(kind))
                    })
                {
                    out.insert(row.id.clone(), (n, quote.to_string()));
                }
            }
        }
    }
    out
}
pub(super) fn load(c: &Connection, ws: &Workspace, space: &str) -> Result<Snapshot, String> {
    project(c, ws, space, store::read(c, space)?)
}

/// Apply the same authorization, stale-source masking, and evidence validation
/// to an in-memory refresh preview as to a persisted graph.
pub(super) fn project(
    c: &Connection,
    ws: &Workspace,
    space: &str,
    (rev, mut graph): (String, Graph),
) -> Result<Snapshot, String> {
    let (data, paths) = inputs(c, ws, space, &graph)?;
    let (rev, stale) = visible_revision(&rev, &graph, &data);
    if !stale.is_empty() {
        let hidden = protected(&graph, &data);
        for source in &mut graph.sources {
            if !data.contains_key(&source.doc) {
                source.partial = true;
                source.issues.clear();
            }
        }
        // Names and aliases can have come from either side of a merge. Never
        // expose a shared name from a withdrawn document, even via another edge.
        graph
            .facts
            .retain(|f| data.contains_key(&f.doc) && !touches(f, &hidden));
        graph.entities.retain(|e| !hidden.contains(&e.id));
    }
    trim_pairs(&mut graph);
    constrain(&mut graph, &data);
    validate::evidence(&graph, &data)?;
    Ok(Snapshot {
        key_headings: key_headings(&graph, &data),
        rev,
        graph,
        stale,
        paths,
    })
}
pub(super) fn snapshot(
    data: &Path,
    ws: &Workspace,
    space: &str,
    only_active: bool,
) -> Result<Option<Snapshot>, String> {
    let mut c = library::conn(data)?;
    let tx = c.transaction().map_err(err)?;
    if only_active && !store::active(&tx, space)? {
        return Ok(None);
    }
    let snap = load(&tx, ws, space)?;
    tx.commit().map_err(err)?;
    Ok(Some(snap))
}
#[cfg(test)]
pub(super) fn save(
    c: &mut Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    g: &Graph,
) -> Result<String, String> {
    save_checked(c, ws, space, expected, g, None)
}

pub(super) fn save_checked(
    c: &mut Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    g: &Graph,
    mapped_revision: Option<&str>,
) -> Result<String, String> {
    let stored = store::read(c, space)?;
    let (rev, saved) = checked_changes(c, ws, space, expected, g, stored)?;
    store::write_checked(c, space, &rev, &saved, mapped_revision)
}

pub(super) fn checked_changes(
    c: &Connection,
    ws: &Workspace,
    space: &str,
    expected: &str,
    g: &Graph,
    (rev, old): (String, Graph),
) -> Result<(String, Graph), String> {
    validate::shape(g)?;
    let (prior_data, _) = inputs(c, ws, space, &old)?;
    let (visible, stale) = visible_revision(&rev, &old, &prior_data);
    if expected != visible {
        return Err("图谱已更新，请重新打开并核对".into());
    }
    let (data, _) = inputs(c, ws, space, g)?;
    for s in &g.sources {
        if !data.contains_key(&s.doc)
            && !(s.partial
                && old
                    .sources
                    .iter()
                    .any(|o| o.doc == s.doc && o.hash == s.hash))
        {
            return Err("来源不可用或已更新，请重新选择资料".into());
        }
    }
    let prior: HashMap<_, _> = old.schema.fields.iter().map(|p| (&p.id, p)).collect();
    let changed: HashSet<_> = g
        .schema
        .fields
        .iter()
        .filter(|p| {
            prior.get(&p.id).is_some_and(|o| {
                o.temporal != p.temporal
                    || o.identity != p.identity
                    || o.name != p.name
                    || o.inverse != p.inverse
                    || o.kind != p.kind
                    || o.from != p.from
                    || o.to != p.to
                    || o.unit != p.unit
                    || o.many != p.many
            })
        })
        .map(|f| &f.id)
        .collect();
    validate::evidence(g, &data)?;
    let mut saved = g.clone();
    constrain(&mut saved, &data);
    if saved
        .sources
        .iter()
        .any(|s| s.issues.len() > 128 || s.issues.iter().any(|x| x.chars().count() > 512))
    {
        return Err("来源异常记录过多，请分批核对".into());
    }

    if !stale.is_empty() {
        let hidden = protected(&old, &prior_data);
        if g.entities.iter().any(|e| hidden.contains(&e.id)) {
            return Err("资料状态已变化，请重新打开图谱".into());
        }
        restore_hidden(&old, &mut saved, &hidden, &prior_data)?;
        saved.schema.separate.extend(
            old.schema
                .separate
                .iter()
                .filter(|pair| pair.iter().any(|id| hidden.contains(id)))
                .cloned(),
        );
        for s in &mut saved.sources {
            if !data.contains_key(&s.doc) {
                let before = old
                    .sources
                    .iter()
                    .find(|o| o.doc == s.doc)
                    .ok_or("来源已变化")?;
                s.partial = before.partial;
                s.issues.clone_from(&before.issues);
            }
        }
    }
    if saved.facts.iter().any(|f| {
        matches!(f.status.as_str(), "accepted" | "history") && changed.contains(&f.predicate)
    }) {
        return Err("字段含义已改变，请先将关联事实改为待核对".into());
    }
    let retained: HashSet<_> = saved.sources.iter().map(|s| (&s.doc, &s.hash)).collect();
    let removed = old
        .facts
        .iter()
        .filter(|f| !retained.contains(&(&f.doc, &f.hash)))
        .flat_map(|f| [&f.subject, &f.object])
        .filter(|id| !id.is_empty())
        .cloned()
        .collect();
    detach(&mut saved, &removed);
    for input in data.values() {
        if old
            .sources
            .iter()
            .any(|s| s.doc == input.doc && s.hash != input.hash)
        {
            revision::rebase(&old, &mut saved, input);
        }
    }
    validate::shape(&saved)?;
    constrain(&mut saved, &data);
    if !stale.is_empty() {
        let mut active = saved.clone();
        active.facts.retain(|f| data.contains_key(&f.doc));
        validate::evidence(&active, &data)?;
    }
    trim_pairs(&mut saved);
    Ok((rev, saved))
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn graph_sheet(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected: Option<String>,
    value: Option<Graph>,
    mapped_revision: Option<String>,
    refresh_ids: Option<Vec<String>>,
    linked_update: Option<linked::Updates>,
    reused: Option<Vec<String>>,
    undo_linked: Option<bool>,
) -> Result<Value, String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    let ws = current(&state, &project_id)?;
    if undo_linked == Some(true) {
        if value.is_some() || crate::organization::is_archived(&state.data_dir, &project_id)? {
            return Err("当前空间不可撤销。Cannot undo in this space.".into());
        }
        linked::undo(
            &state,
            &mut library::conn(&state.data_dir)?,
            &project_id,
            expected.as_deref().ok_or("图谱缺少原版本")?,
        )?;
    } else if let Some(g) = value {
        if crate::organization::is_archived(&state.data_dir, &project_id)? {
            return Err("已归档空间只读".into());
        }
        let mut c = library::conn(&state.data_dir)?;
        let expected = expected.as_deref().ok_or("图谱缺少原版本")?;
        if let Some(ids) = refresh_ids {
            if mapped_revision.is_some() {
                return Err("请先保存来源更新，再进行属性映射".into());
            }
            refresh::save_linked(
                &state,
                &mut c,
                &ws,
                &project_id,
                expected,
                &ids,
                &g,
                linked_update.as_ref(),
            )?;
        } else {
            linked::verify_mapping(
                &state,
                &c,
                &project_id,
                mapped_revision.as_deref(),
                &g,
                reused.as_deref().unwrap_or_default(),
            )?;
            save_checked(
                &mut c,
                &ws,
                &project_id,
                expected,
                &g,
                mapped_revision.as_deref(),
            )?;
        }
    }
    let snap = snapshot(&state.data_dir, &ws, &project_id, false)?.ok_or("图谱不可用")?;
    current(&state, &project_id)?;
    let mut result = snap.response();
    result["resumable"] = json!(crate::extraction_session::exists(
        &library::conn(&state.data_dir)?,
        &project_id,
        "graph"
    )?);
    Ok(result)
}

pub(super) fn read_input(
    state: &AppState,
    project: &str,
    id: &str,
    local: bool,
) -> Result<Input, String> {
    let mut provider = crate::settings(state)?.chat;
    if local {
        provider.context_chars = 50500;
    }
    let source = crate::attributes::read(state, project, id, &provider, true)?;
    let title = library::get(&state.data_dir, id)?.title;
    let partial = source.partial || source.text.lines().any(|l| l.chars().count() > 1024);
    Ok(Input {
        doc: id.into(),
        hash: source.hash,
        text: source.text,
        title,
        partial,
        target: source.target,
        model: source.model,
        host: source.host,
    })
}
#[tauri::command]
pub(crate) async fn graph_source(
    state: tauri::State<'_, AppState>,
    project_id: String,
    id: String,
    local: bool,
) -> Result<Input, String> {
    current(&state, &project_id)?;
    read_input(&state, &project_id, &id, local)
}

#[tauri::command]
pub(crate) async fn graph_extract(
    state: tauri::State<'_, AppState>,
    project_id: String,
    id: String,
    local: bool,
    hash: String,
    target: String,
    schema: Schema,
) -> Result<Value, String> {
    let ws = current(&state, &project_id)?;
    validate::schema(&schema)?;
    if crate::organization::is_archived(&state.data_dir, &project_id)? {
        return Err("归档空间只读".into());
    }
    let input = read_input(&state, &project_id, &id, local)?;
    if input.hash != hash || input.target != target || input.text.trim().is_empty() {
        return Err("来源或模型服务已变化，请重新预览".into());
    }
    let mut snap = snapshot(&state.data_dir, &ws, &project_id, false)?.ok_or("空间不可用")?;
    snap.graph.schema = schema;
    snap.graph.schema.separate.clear();
    let proposal = if local {
        extract::local(&snap.graph, &input)
    } else {
        model::suggest(&state, &snap.graph, &input).await?
    };
    current(&state, &project_id)?;
    if proposal.facts.len() > 1000
        || proposal
            .facts
            .iter()
            .any(|f| f.quote.chars().count() > 4096 || f.line == 0)
    {
        return Err("候选超出一篇 1000 条或单行上限，请拆分笔记后重试".into());
    }
    if !local && read_input(&state, &project_id, &id, false)? != input {
        return Err("原文或模型已变化，请重新核对".into());
    }
    let complete_scan = snap
        .graph
        .sources
        .iter()
        .any(|s| s.doc == id && s.hash == input.hash && !s.partial);
    let mut issues = proposal.issues;
    if !local && !complete_scan {
        issues.push("模型仅提供候选，尚未逐行核对覆盖范围".into())
    }
    Ok(
        json!({"facts":proposal.facts,"entities":proposal.entities,"partial":input.partial || !issues.is_empty(),"issues":issues}),
    )
}

#[tauri::command]
pub(crate) async fn graph_ask(
    state: tauri::State<'_, AppState>,
    project_id: String,
    question: String,
    expected: String,
    choice: Option<String>,
) -> Result<Reply, String> {
    let ws = current(&state, &project_id)?;
    if question.trim().is_empty() || question.chars().count() > 1500 {
        return Err("请输入 1 到 1500 字的问题".into());
    }
    let snap = snapshot(&state.data_dir, &ws, &project_id, false)?.ok_or("图谱不可用")?;
    if snap.rev != expected {
        return Err("图谱已更新，请重新打开".into());
    }
    let reply = if let Some(key) = choice {
        query::clarify(&snap.graph, question.trim(), &key).ok_or("候选对象已变化，请重新查询")?
    } else {
        query::ask(&snap.graph, question.trim()).unwrap_or_else(|| Reply {
            text: if question.is_ascii() {
                "No verified match. Specify an entity and field, or use document search."
            } else {
                "图谱中没有匹配的已核对依据。请明确主体、字段或关系，或改用文档检索。"
            }
            .into(),
            status: "missing".into(),
            ..Default::default()
        })
    };
    current(&state, &project_id)?;
    let check = snapshot(&state.data_dir, &ws, &project_id, false)?.ok_or("图谱不可用")?;
    if check.rev != expected || check.stale != snap.stale || check.paths != snap.paths {
        return Err("来源或图谱已变化，请重新核对".into());
    }
    Ok(reply)
}

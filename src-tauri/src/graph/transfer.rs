use super::*;
use crate::knowledge_transfer::{Docs, Stats, INVALID};

pub(crate) fn read(
    c: &Connection,
    ws: &Workspace,
    p: &str,
    stats: &mut Stats,
) -> Result<Option<Graph>, String> {
    let snapshot = service::load(c, ws, p)?;
    let mut g = snapshot.graph;
    if snapshot.rev.is_empty()
        || g == (Graph {
            schema: default_schema(),
            ..Default::default()
        })
    {
        return Ok(None);
    }
    if !snapshot.stale.is_empty() {
        stats.missing += snapshot.stale.len();
        // Even a field alias or an orphaned entity can be derived from a withdrawn source.
        return Ok(None);
    }
    g.enabled = false;
    validate::shape(&g)?;
    stats.ready = g.facts.len().max(1);
    Ok(Some(g))
}

pub(crate) fn merge(
    c: &Connection,
    ws: &Workspace,
    p: &str,
    mut g: Graph,
    docs: &Docs,
    write: bool,
    stats: &mut Stats,
) -> Result<(), String> {
    validate::shape(&g)?;
    if g.enabled {
        return Err(INVALID.into());
    }
    let count = g.facts.len().max(1);
    let mut mapping = HashMap::new();
    for s in &mut g.sources {
        let Some(doc) = docs.get(&s.doc, &s.hash) else {
            stats.missing = count;
            return Ok(());
        };
        mapping.insert(s.doc.clone(), doc.id.clone());
        s.doc = doc.id.clone();
    }
    for f in &mut g.facts {
        f.doc = mapping.get(&f.doc).ok_or(INVALID)?.clone()
    }
    validate::shape(&g)?;
    let (rev, mut local) = store::read(c, p)?;
    local.enabled = false;
    if !rev.is_empty() {
        if local == g {
            stats.same = count
        } else {
            stats.conflicts = count
        }
        return Ok(());
    }
    let (inputs, _) = service::inputs(c, ws, p, &g)?;
    if inputs.len() != g.sources.len() {
        stats.missing = count;
        return Ok(());
    }
    validate::evidence(&g, &inputs)?;
    // An imported "local" label cannot bypass source support checks.
    for f in &g.facts {
        if matches!(f.status.as_str(), "accepted" | "history")
            && !validate::supported(&g, f, &inputs[&f.doc])
        {
            stats.conflicts = count;
            return Ok(());
        }
    }
    stats.ready = count;
    if write {
        store::replace_in(c, p, &uuid::Uuid::new_v4().to_string(), &g)?
    }
    Ok(())
}

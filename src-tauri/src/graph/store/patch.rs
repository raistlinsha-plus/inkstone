//! Fast path for changed source rows only. All structure, other records and
//! ordering must remain intact. Parent performs full read-back before commit.
use super::*;

pub(super) fn eligible(old: &Graph, next: &Graph, selected: &HashSet<&str>) -> bool {
    if selected.is_empty()
        || old.schema != next.schema
        || old.entities != next.entities
        || old.sources.len() != next.sources.len()
    {
        return false;
    }
    let mut matched = 0;
    for (before, after) in old.sources.iter().zip(&next.sources) {
        if before.doc != after.doc {
            return false;
        }
        if selected.contains(after.doc.as_str()) {
            matched += 1;
        } else if before != after {
            return false;
        }
    }
    // Rowid order is part of the saved graph. A local refresh appends
    // selected rows after unaffected ones; an explicit reorder needs a full save.
    let mut current = next.facts.iter();
    for fact in old
        .facts
        .iter()
        .filter(|f| !selected.contains(f.doc.as_str()))
    {
        if current.next() != Some(fact) {
            return false;
        }
    }
    matched == selected.len() && current.all(|f| selected.contains(f.doc.as_str()))
}

pub(super) fn apply(
    c: &Connection,
    space: &str,
    revision: &str,
    graph: &Graph,
    selected: &HashSet<&str>,
) -> Result<(), String> {
    // Full replacement checks project membership when inserting each
    // source. Retain that protection even though unchanged rows stay put.
    let missing: bool = c
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM knowledge_source_v1 s LEFT JOIN documents d
         ON d.id=s.document AND d.project=s.project WHERE s.project=? AND d.id IS NULL)",
            [space],
            |row| row.get(0),
        )
        .map_err(err)?;
    if missing {
        return Err("图谱来源已不在本空间".into());
    }
    let mut remove = c
        .prepare("DELETE FROM knowledge_fact_v1 WHERE project=? AND document=?")
        .map_err(err)?;
    let mut source = c
        .prepare(
            "UPDATE knowledge_source_v1 SET digest=?1,partial=?2,issues=?3
         WHERE project=?4 AND document=?5 AND EXISTS(
             SELECT 1 FROM documents WHERE id=?5 AND project=?4 AND status='ready')",
        )
        .map_err(err)?;
    for s in graph
        .sources
        .iter()
        .filter(|s| selected.contains(s.doc.as_str()))
    {
        remove.execute(params![space, s.doc]).map_err(err)?;
        if source
            .execute(params![
                s.hash,
                s.partial,
                serde_json::to_string(&s.issues).map_err(err)?,
                space,
                s.doc
            ])
            .map_err(err)?
            != 1
        {
            return Err("图谱来源暂不可用".into());
        }
    }
    insert_facts(
        c,
        space,
        graph
            .facts
            .iter()
            .filter(|f| selected.contains(f.doc.as_str())),
    )?;
    c.execute(
        "UPDATE knowledge_space_v1 SET revision=?,enabled=? WHERE project=?",
        params![revision, graph.enabled, space],
    )
    .map_err(err)?;
    Ok(())
}

/// The normal reader decodes the JSON payloads. Check the parallel SQL
/// columns used for source lookup, endpoint traversal and purging as well.
pub(super) fn indexes_match(c: &Connection, space: &str, graph: &Graph) -> Result<bool, String> {
    let mut entities = c
        .prepare("SELECT id FROM knowledge_entity_v1 WHERE project=? ORDER BY rowid")
        .map_err(err)?;
    let mut rows = entities.query([space]).map_err(err)?;
    for e in &graph.entities {
        let Some(row) = rows.next().map_err(err)? else {
            return Ok(false);
        };
        if row.get::<_, String>(0).map_err(err)? != e.id {
            return Ok(false);
        }
    }
    let mut facts = c
        .prepare(
            "SELECT id,subject,predicate,object,document FROM knowledge_fact_v1
         WHERE project=? ORDER BY rowid",
        )
        .map_err(err)?;
    let mut rows = facts.query([space]).map_err(err)?;
    for f in &graph.facts {
        let Some(row) = rows.next().map_err(err)? else {
            return Ok(false);
        };
        if row.get::<_, String>(0).map_err(err)? != f.id
            || row.get::<_, String>(1).map_err(err)? != f.subject
            || row.get::<_, String>(2).map_err(err)? != f.predicate
            || row.get::<_, Option<String>>(3).map_err(err)?.as_deref()
                != (!f.object.is_empty()).then_some(f.object.as_str())
            || row.get::<_, String>(4).map_err(err)? != f.doc
        {
            return Ok(false);
        }
    }
    Ok(true)
}

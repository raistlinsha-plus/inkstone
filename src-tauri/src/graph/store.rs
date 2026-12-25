//! Rows live in the managed catalog. The same write transaction owns all four tables.
//! Existing catalogs stay untouched until the first explicit save.
use super::*;

fn exists(c: &Connection) -> Result<bool, String> {
    c.table_exists(None, "knowledge_space_v1").map_err(err)
}

fn create(c: &Connection) -> Result<(), String> {
    c.execute_batch("
    CREATE TABLE IF NOT EXISTS knowledge_space_v1(
      project TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
      revision TEXT NOT NULL, enabled INTEGER NOT NULL, ontology TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS knowledge_entity_v1(
      project TEXT NOT NULL REFERENCES knowledge_space_v1(project) ON DELETE CASCADE,
      id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(project,id));
    CREATE TABLE IF NOT EXISTS knowledge_source_v1(
      project TEXT NOT NULL REFERENCES knowledge_space_v1(project) ON DELETE CASCADE,
      document TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      digest TEXT NOT NULL, partial INTEGER NOT NULL, PRIMARY KEY(project,document));
    CREATE TABLE IF NOT EXISTS knowledge_fact_v1(
      project TEXT NOT NULL,id TEXT NOT NULL,subject TEXT NOT NULL, predicate TEXT NOT NULL,
      object TEXT, document TEXT NOT NULL, payload TEXT NOT NULL,
      PRIMARY KEY(project,id),
      FOREIGN KEY(project,document) REFERENCES knowledge_source_v1(project,document) ON DELETE CASCADE,
      FOREIGN KEY(project,subject) REFERENCES knowledge_entity_v1(project,id),
      FOREIGN KEY(project,object) REFERENCES knowledge_entity_v1(project,id));
    CREATE INDEX IF NOT EXISTS kg_by_source ON knowledge_fact_v1(project,document);
    CREATE INDEX IF NOT EXISTS kg_out ON knowledge_fact_v1(project,subject,predicate);
    CREATE INDEX IF NOT EXISTS kg_in ON knowledge_fact_v1(project,object,predicate);
    ").map_err(err)?;
    if !has_issues(c)? {
        c.execute_batch(
            "ALTER TABLE knowledge_source_v1 ADD COLUMN issues TEXT NOT NULL DEFAULT '[]'",
        )
        .map_err(err)?;
    }
    Ok(())
}
fn has_issues(c: &Connection) -> Result<bool, String> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('knowledge_source_v1') WHERE name='issues')",
        [],
        |r| r.get(0),
    )
    .map_err(err)
}

pub(super) fn revision(c: &Connection, space: &str) -> Result<String, String> {
    if !exists(c)? {
        return Ok(String::new());
    }
    Ok(c.query_row(
        "SELECT revision FROM knowledge_space_v1 WHERE project=?",
        [space],
        |r| r.get(0),
    )
    .optional()
    .map_err(err)?
    .unwrap_or_default())
}
pub(super) fn active(c: &Connection, space: &str) -> Result<bool, String> {
    if !exists(c)? {
        return Ok(false);
    }
    Ok(c.query_row(
        "SELECT enabled FROM knowledge_space_v1 WHERE project=?",
        [space],
        |r| r.get(0),
    )
    .optional()
    .map_err(err)?
    .unwrap_or(false))
}

fn rows<T: serde::de::DeserializeOwned>(
    c: &Connection,
    sql: &str,
    space: &str,
    limit: usize,
) -> Result<Vec<T>, String> {
    let mut stmt = c.prepare(sql).map_err(err)?;
    let mut cursor = stmt.query([space]).map_err(err)?;
    let mut out = Vec::new();
    while let Some(row) = cursor.next().map_err(err)? {
        if out.len() >= limit {
            return Err("图谱记录超过本版本可读取的上限".into());
        }
        let data: String = row.get(0).map_err(err)?;
        out.push(serde_json::from_str(&data).map_err(err)?);
    }
    Ok(out)
}
pub(super) fn read(c: &Connection, space: &str) -> Result<(String, Graph), String> {
    let rev = revision(c, space)?;
    if rev.is_empty() {
        return Ok((
            rev,
            Graph {
                schema: default_schema(),
                ..Default::default()
            },
        ));
    }
    let (encoded, enabled): (String, bool) = c
        .query_row(
            "SELECT ontology,enabled FROM knowledge_space_v1 WHERE project=?",
            [space],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(err)?;
    let sql = if has_issues(c)? {
        "SELECT document,digest,partial,issues FROM knowledge_source_v1 WHERE project=? ORDER BY rowid"
    } else {
        "SELECT document,digest,partial,'[]' FROM knowledge_source_v1 WHERE project=? ORDER BY rowid"
    };
    let mut stmt = c.prepare(sql).map_err(err)?;
    let sources = stmt
        .query_map([space], |row| {
            Ok(Source {
                doc: row.get(0)?,
                hash: row.get(1)?,
                partial: row.get(2)?,
                issues: serde_json::from_str(&row.get::<_, String>(3)?).map_err(|e| {
                    rusqlite::Error::FromSqlConversionFailure(
                        3,
                        rusqlite::types::Type::Text,
                        Box::new(e),
                    )
                })?,
            })
        })
        .map_err(err)?
        .collect::<Result<Vec<_>, _>>()
        .map_err(err)?;
    let g = Graph {
        schema: serde_json::from_str(&encoded).map_err(err)?,
        enabled,
        sources,
        entities: rows(
            c,
            "SELECT payload FROM knowledge_entity_v1 WHERE project=? ORDER BY rowid",
            space,
            20000,
        )?,
        facts: rows(
            c,
            "SELECT payload FROM knowledge_fact_v1 WHERE project=? ORDER BY rowid",
            space,
            100000,
        )?,
    };
    validate::shape(&g)?;
    Ok((rev, g))
}

#[cfg(test)]
pub(super) fn write(
    c: &mut Connection,
    space: &str,
    expected: &str,
    g: &Graph,
) -> Result<String, String> {
    write_checked(c, space, expected, g, None)
}

pub(super) fn write_checked(
    c: &mut Connection,
    space: &str,
    expected: &str,
    g: &Graph,
    mapped_revision: Option<&str>,
) -> Result<String, String> {
    write_transaction(c, space, expected, g, mapped_revision, None, None)
}

pub(super) fn write_refresh(
    c: &mut Connection,
    space: &str,
    expected: &str,
    g: &Graph,
    ids: &[String],
) -> Result<String, String> {
    write_transaction(c, space, expected, g, None, Some(ids), None)
}

fn insert_facts<'a>(
    c: &Connection,
    space: &str,
    facts: impl IntoIterator<Item = &'a Fact>,
) -> Result<(), String> {
    let mut fact = c
        .prepare("INSERT INTO knowledge_fact_v1 VALUES(?,?,?,?,?,?,?)")
        .map_err(err)?;
    for f in facts {
        fact.execute(params![
            space,
            f.id,
            f.subject,
            f.predicate,
            (!f.object.is_empty()).then_some(&f.object),
            f.doc,
            serde_json::to_string(f).map_err(err)?
        ])
        .map_err(err)?;
    }
    Ok(())
}

fn verify_rows(c: &Connection, space: &str, rev: &str, g: &Graph) -> Result<bool, String> {
    let (found, graph) = read(c, space)?;
    Ok(found == rev && graph == *g && patch::indexes_match(c, space, g)?)
}

pub(super) fn write_transaction(
    c: &mut Connection,
    space: &str,
    expected: &str,
    g: &Graph,
    mapped_revision: Option<&str>,
    refresh: Option<&[String]>,
    linked_sheet: Option<(&str, &str)>,
) -> Result<String, String> {
    validate::shape(g)?;
    let mut tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    create(&tx)?;
    if let Some(revision) = mapped_revision {
        mapping::verify_revision(&tx, space, revision)?;
    }
    if revision(&tx, space)? != expected {
        return Err("图谱已在别处更新，请重新打开并核对更改".into());
    }
    if let Some((before, after)) = linked_sheet {
        mapping::verify_revision(&tx, space, before)?;
        if after.len() > 32 * 1024 * 1024
            || tx
                .execute(
                    "UPDATE preferences SET value=? WHERE key=?",
                    params![after, format!("inkstone.attributes.v1:{space}")],
                )
                .map_err(err)?
                != 1
        {
            return Err("属性表无法更新，本批未保存。Could not update properties.".into());
        }
    }
    let check_sheet = |tx: &Connection| -> Result<(), String> {
        if let Some((_, after)) = linked_sheet {
            mapping::verify_revision(tx, space, &files::hash(after))?;
        }
        Ok(())
    };
    let rev = uuid::Uuid::new_v4().to_string();
    if let Some(ids) = refresh {
        let selected: HashSet<&str> = ids.iter().map(String::as_str).collect();
        let (_, old) = read(&tx, space)?;
        if patch::eligible(&old, g, &selected) {
            let mut attempt = tx.savepoint().map_err(err)?;
            patch::apply(&attempt, space, &rev, g, &selected)?;
            if verify_rows(&attempt, space, &rev, g)? {
                attempt.commit().map_err(err)?;
                check_sheet(&tx)?;
                tx.commit().map_err(err)?;
                return Ok(rev);
            }
            // Never mix a failed partial write with the complete fallback.
            // Keep the original revision lock across both paths.
            attempt.rollback().map_err(err)?;
            attempt.commit().map_err(err)?;
        }
    }
    replace_in(&tx, space, &rev, g)?;
    if refresh.is_some() && !verify_rows(&tx, space, &rev, g)? {
        return Err("更新图谱后核验不一致，本批未保存".into());
    }
    check_sheet(&tx)?;
    tx.commit().map_err(err)?;
    Ok(rev)
}

pub(crate) fn validate_snapshot(c: &Connection) -> Result<(), String> {
    if !exists(c)? {
        return Ok(());
    }
    let bad:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM knowledge_source_v1 s LEFT JOIN documents d ON d.id=s.document WHERE d.id IS NULL OR d.project<>s.project)",[],|r|r.get(0)).map_err(err)?;
    if bad {
        return Err("备份中存在跨空间图谱来源".into());
    }
    let mut stmt = c
        .prepare("SELECT project FROM knowledge_space_v1")
        .map_err(err)?;
    for space in stmt
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(err)?
    {
        let (rev, _) = read(c, &space.map_err(err)?)?;
        if rev.is_empty() {
            return Err("图谱修订号缺失".into());
        }
    }
    Ok(())
}

pub(crate) fn purge_document(data: &Path, space: &str, id: &str) -> Result<(), String> {
    let mut c = library::conn(data)?;
    if !exists(&c)? {
        return Ok(());
    }
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let affected=tx.prepare("SELECT subject FROM knowledge_fact_v1 WHERE project=? AND document=? UNION SELECT object FROM knowledge_fact_v1 WHERE project=? AND document=? AND object IS NOT NULL").map_err(err)?
        .query_map(params![space,id,space,id],|r|r.get::<_,String>(0)).map_err(err)?.collect::<Result<Vec<_>,_>>().map_err(err)?;
    let changed = tx
        .execute(
            "DELETE FROM knowledge_source_v1 WHERE project=? AND document=?",
            params![space, id],
        )
        .map_err(err)?;
    if changed > 0 {
        let (_, mut remaining) = read(&tx, space)?;
        let ids: HashSet<_> = affected.into_iter().collect();
        service::detach(&mut remaining, &ids);
        for id in &ids {
            tx.execute("DELETE FROM knowledge_entity_v1 WHERE project=?1 AND id=?2 AND NOT EXISTS (SELECT 1 FROM knowledge_fact_v1 f WHERE f.project=?1 AND (f.subject=knowledge_entity_v1.id OR f.object=knowledge_entity_v1.id))",params![space,id]).map_err(err)?;
        }
        for e in remaining.entities.iter().filter(|e| ids.contains(&e.id)) {
            tx.execute(
                "UPDATE knowledge_entity_v1 SET payload=? WHERE project=? AND id=?",
                params![serde_json::to_string(e).map_err(err)?, space, e.id],
            )
            .map_err(err)?;
        }
        for f in remaining
            .facts
            .iter()
            .filter(|f| ids.contains(&f.subject) || ids.contains(&f.object))
        {
            tx.execute(
                "UPDATE knowledge_fact_v1 SET payload=? WHERE project=? AND id=?",
                params![serde_json::to_string(f).map_err(err)?, space, f.id],
            )
            .map_err(err)?;
        }
        tx.execute(
            "UPDATE knowledge_space_v1 SET revision=? WHERE project=?",
            params![uuid::Uuid::new_v4().to_string(), space],
        )
        .map_err(err)?;
    }
    tx.commit().map_err(err)
}

mod patch;

/// Writes within an already locked catalog transaction shared with a reviewed sheet.
pub(super) fn replace_in(tx:&Connection, space:&str, rev:&str, g:&Graph)->Result<(),String>{
    create(tx)?;
    tx.execute("DELETE FROM knowledge_fact_v1 WHERE project=?", [space])
        .map_err(err)?;
    tx.execute("DELETE FROM knowledge_source_v1 WHERE project=?", [space])
        .map_err(err)?;
    tx.execute("DELETE FROM knowledge_entity_v1 WHERE project=?", [space])
        .map_err(err)?;
    tx.execute(
        "INSERT OR REPLACE INTO knowledge_space_v1 VALUES(?,?,?,?)",
        params![
            space,
            rev,
            g.enabled,
            serde_json::to_string(&g.schema).map_err(err)?
        ],
    )
    .map_err(err)?;
    {
        let mut source=tx.prepare("INSERT INTO knowledge_source_v1(project,document,digest,partial,issues) SELECT ?1,id,?3,?4,?5 FROM documents WHERE project=?1 AND id=?2").map_err(err)?;
        for s in &g.sources {
            if source
                .execute(params![
                    space,
                    s.doc,
                    s.hash,
                    s.partial,
                    serde_json::to_string(&s.issues).map_err(err)?
                ])
                .map_err(err)?
                != 1
            {
                return Err("图谱来源已不在本空间".into());
            }
        }
        let mut entity = tx
            .prepare("INSERT INTO knowledge_entity_v1 VALUES(?,?,?)")
            .map_err(err)?;
        for e in &g.entities {
            entity
                .execute(params![space, e.id, serde_json::to_string(e).map_err(err)?])
                .map_err(err)?;
        }
    }
    insert_facts(tx, space, &g.facts)?;
    Ok(())
}

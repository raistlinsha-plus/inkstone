use super::*;
use crate::knowledge_transfer::{Docs, Stats, INVALID};

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Topic {
    revision: i64,
    draft: bool,
    content: Content,
}

pub(crate) fn prepare(data: &Path) -> Result<(), String> {
    drop(store::write(data)?);
    Ok(())
}
pub(crate) fn check_store(c: &Connection) -> Result<(), String> {
    if c.query_row("PRAGMA portable_wiki.user_version", [], |r| {
        r.get::<_, i64>(0)
    })
    .map_err(error)?
        != 3
    {
        return Err(INVALID.into());
    }
    for name in ["policies", "revisions", "changes", "pages"] {
        if c.table_exists(Some("main"), name).map_err(error)? {
            return Err(INVALID.into());
        }
    }
    Ok(())
}
fn present(c: &Connection) -> Result<bool, String> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_database_list WHERE name='portable_wiki')",
        [],
        |r| r.get(0),
    )
    .map_err(error)
}

pub(crate) fn read(c: &Connection, p: &str) -> Result<Vec<Topic>, String> {
    if !present(c)? {
        return Ok(vec![]);
    }
    let policy = store::policy(c, p)?;
    if !policy.enabled || policy.paused {
        return Ok(vec![]);
    }
    let mut topics: Vec<_> = store::pages(c, p)?
        .into_iter()
        .map(|(_, revision, content)| Topic {
            revision,
            draft: false,
            content,
        })
        .collect();
    topics.extend(store::pending(c, p)?.into_iter().map(|change| Topic {
        revision: change.base,
        draft: true,
        content: change.content,
    }));
    topics.retain(|t| {
        t.content
            .inputs
            .iter()
            .all(|i| policy.document_ids.contains(&i.document_id))
    });
    Ok(topics)
}

impl Topic {
    pub(crate) fn sources(&self) -> impl Iterator<Item = String> + '_ {
        self.content.inputs.iter().map(|i| i.document_id.clone())
    }
    // A renamed source is stale in the original Wiki. Only destination
    // mapping may rebind an approved excerpt to a different title/path.
    pub(crate) fn current(&self, docs: &Docs) -> bool {
        self.available(docs)
            && self.content.inputs.iter().all(|i| {
                docs.get(&i.document_id, &i.hash)
                    .is_some_and(|d| i.path == d.path && i.title == d.title)
            })
    }
    fn available(&self, docs: &Docs) -> bool {
        let content = &self.content;
        if content.title.trim().is_empty()
            || content.title.chars().count() > 120
            || content.sections.is_empty()
            || content.sections.len() > MAX_SECTIONS
            || content.inputs.is_empty()
            || content.inputs.len() > MAX_AUTHORIZED_DOCUMENTS
            || content.inputs.iter().collect::<HashSet<_>>().len() != content.inputs.len()
            || content.originals().count() > MAX_REFS
            || content.originals().next().is_none()
            || !content
                .inputs
                .iter()
                .all(|i| docs.get(&i.document_id, &i.hash).is_some())
        {
            return false;
        }
        content.originals().all(|source| {
            if !content.inputs.contains(&InputVersion::from(source))
                || source.start_line == 0
                || source.end_line < source.start_line
                || source.end_line - source.start_line >= 12
                || source.quote.trim().is_empty()
                || source.quote.chars().count() > 1200
            {
                return false;
            }
            let Some(d) = docs.get(&source.document_id, &source.hash) else {
                return false;
            };
            let len = source.end_line - source.start_line + 1;
            let lines: Vec<_> = d
                .raw
                .lines()
                .skip(source.start_line - 1)
                .take(len)
                .collect();
            if lines.len() != len {
                return false;
            }
            if let Some(first) = source.start_char {
                first > 0
                    && len == 1
                    && lines[0]
                        .chars()
                        .skip(first - 1)
                        .take(source.quote.chars().count())
                        .eq(source.quote.chars())
            } else {
                lines.join("\n") == source.quote
            }
        })
    }
    fn remap(mut self, docs: &Docs) -> Result<Content, String> {
        for input in &mut self.content.inputs {
            let doc = docs.get(&input.document_id, &input.hash).ok_or(INVALID)?;
            input.document_id = doc.id.clone();
            input.title = doc.title.clone();
            input.path = doc.path.clone();
        }
        for source in self.content.sections.iter_mut().flat_map(|s| &mut s.refs) {
            let doc = docs.get(&source.document_id, &source.hash).ok_or(INVALID)?;
            source.document_id = doc.id.clone();
            source.title = doc.title.clone();
            source.path = doc.path.clone();
        }
        Ok(self.content)
    }
}

pub(crate) fn merge(
    c: &Connection,
    p: &str,
    topics: Vec<Topic>,
    docs: &Docs,
    write: bool,
    r: &mut Stats,
) -> Result<(), String> {
    if topics.len() > 400 {
        return Err(INVALID.into());
    }
    let exists = present(c)?;
    let mut policy = if exists {
        store::policy(c, p)?
    } else {
        Policy::default()
    };
    let mut count = if exists {
        store::pending_count(c, p)?
    } else {
        0
    };
    let rev = policy.revision.checked_add(1).ok_or(INVALID)?;
    let mut occupied = HashSet::new();
    for topic in topics {
        if !topic.available(docs) {
            r.missing += 1;
            continue;
        }
        let content = topic.remap(docs)?;
        let key = store::title_key(&content.title);
        let id = format!(
            "transfer-{}",
            files::hash(serde_json::to_vec(&content).map_err(error)?)
        );
        if exists {
            if let Some((page, version)) = store::find(c, p, &key)? {
                if store::revision(c, p, &page, version)? == content {
                    r.same += 1
                } else {
                    r.conflict(&content.title)
                }
                continue;
            }
            if let Some(ch) = store::pending_title(c, p, &key)? {
                if ch.content == content {
                    r.same += 1
                } else {
                    r.conflict(&content.title)
                }
                continue;
            }
            if c.query_row(
                "SELECT EXISTS(SELECT 1 FROM portable_wiki.changes WHERE space=? AND id=?)",
                params![p, id],
                |row| row.get::<_, bool>(0),
            )
            .map_err(error)?
            {
                r.conflict(&content.title);
                continue;
            }
        }
        if policy.paused
            || (!policy.enabled && policy.revision != 0)
            || count >= 200
            || !occupied.insert(key.clone())
            || serde_json::to_vec(&content).map_err(error)?.len() > 300000
        {
            r.conflict(&content.title);
            continue;
        }
        let mut ids = policy.document_ids.clone();
        ids.extend(content.inputs.iter().map(|i| i.document_id.clone()));
        ids.sort();
        ids.dedup();
        if ids.len() > MAX_AUTHORIZED_DOCUMENTS {
            r.conflict(&content.title);
            continue;
        }
        if policy.revision == 0 && r.ready == 0 {
            policy.enabled = true;
            policy.topic = content.title.clone();
        }
        // Missing maintenance_ids in legacy policies is never a permission.
        policy.maintenance_ids.get_or_insert_with(Vec::new);
        policy.document_ids = ids;
        r.ready += 1;
        count += 1;
        if write {
            let change = store::Change {
                id,
                page_id: format!("transfer-{}", files::hash(key)),
                base: 0,
                result: 0,
                policy_revision: rev,
                status: "pending".into(),
                reason: "迁入 · 待核对 / Imported for review".into(),
                created: store::now(),
                content,
            };
            store::save_change(c, p, &change)?;
        }
    }
    if write && r.ready > 0 {
        policy.revision = rev;
        store::save_policy(c, p, &policy)?
    }
    Ok(())
}

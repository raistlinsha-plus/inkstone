//! Save reviewed excerpts as local proposals, never as published pages.
//! The catalog transaction owns the attached wiki DB for apply and undo.
use super::*;
use crate::organize::engine::{Doc, Topic};
const STALE: &str = "专题或核验范围已变化，请重新核对。 / Recheck the changed topic.";
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub(crate) struct Undo {
    previous: Policy,
    revision: i64,
    proposals: Vec<String>,
    replaced: Vec<String>,
    changes: i64,
}
impl Undo {
    pub(crate) fn changed(&self) -> bool {
        !self.proposals.is_empty()
    }
}

pub(crate) fn revision(data: &Path, p: &str) -> Result<i64, String> {
    if !store::exists(data)? {
        return Ok(0);
    }
    Ok(store::policy(&store::read(data)?, p)?.revision)
}
pub(crate) fn current(c: &Connection, p: &str) -> Result<i64, String> {
    Ok(store::policy(c, p)?.revision)
}
pub(crate) fn attach(c: &Connection, data: &Path) -> Result<(), String> {
    drop(store::write(data)?);
    for table in ["changes", "policies", "pages", "revisions"] {
        if c.table_exists(None, table).map_err(error)? {
            return Err(STALE.into());
        }
    }
    c.execute(
        "ATTACH DATABASE ? AS organized_wiki",
        [data.join("wiki.sqlite3").to_str().ok_or(STALE)?],
    )
    .map_err(error)?;
    c.execute_batch("PRAGMA organized_wiki.secure_delete=ON")
        .map_err(error)
}
fn watermark(c: &Connection, p: &str) -> Result<i64, String> {
    c.query_row(
        "SELECT coalesce(max(rowid),0) FROM changes WHERE space=?",
        [p],
        |r| r.get(0),
    )
    .map_err(error)
}
pub(crate) fn apply(
    c: &Connection,
    ws: &Workspace,
    p: &str,
    topics: &[&Topic],
    batch: &[Doc],
    notes: &mut Vec<String>,
) -> Result<Undo, String> {
    let mut policy = store::policy(c, p)?;
    if policy.paused || (!policy.enabled && policy.revision != 0) {
        return Err("请先在知识专题恢复此空间的使用权限。 / Resume topics first.".into());
    }
    let mut undo = Undo {
        previous: policy.clone(),
        revision: policy.revision,
        proposals: vec![],
        replaced: vec![],
        changes: 0,
    };
    let next = policy.revision.checked_add(1).ok_or(STALE)?;
    // Keep only requested original lines, even for a long file contributing
    // to multiple drafts. Revalidate the batch again at commit time.
    let mut originals = std::collections::HashMap::new();
    for doc in batch {
        let requested: std::collections::HashSet<_> = topics
            .iter()
            .flat_map(|t| &t.sections)
            .filter(|s| s.doc == doc.id)
            .map(|s| s.line)
            .collect();
        if requested.is_empty() {
            continue;
        }
        let (rec, raw) = read_source_document(c, ws, p, &doc.id)?;
        if files::hash(&raw) != doc.hash {
            return Err(STALE.into());
        }
        let mut lines = std::collections::HashMap::new();
        for (n, quote) in raw.lines().enumerate() {
            let line = n + 1;
            if !requested.contains(&line) {
                continue;
            }
            if quote.trim().is_empty() || quote.chars().count() > 4096 {
                return Err(STALE.into());
            }
            lines.insert(
                line,
                Original {
                    document_id: doc.id.clone(),
                    title: rec.title.clone(),
                    path: rec.path.clone(),
                    start_line: line,
                    end_line: line,
                    start_char: None,
                    quote: quote.to_owned(),
                    hash: doc.hash.clone(),
                },
            );
            if lines.len() == requested.len() {
                break;
            }
        }
        originals.insert(&doc.id, lines);
    }
    for topic in topics {
        let key = store::title_key(&topic.title);
        if key.is_empty()
            || topic.title.chars().count() > 120
            || topic.sections.len() > MAX_SECTIONS
            || topic.sections.is_empty()
        {
            return Err(STALE.into());
        }
        let page = format!("organize-{}", files::hash(&key));
        let mut content = Content {
            title: topic.title.clone(),
            summary: String::new(),
            sections: vec![],
            inputs: vec![],
            aliases: vec![],
            related: vec![],
        };
        for section in &topic.sections {
            let source = originals
                .get(&section.doc)
                .and_then(|lines| lines.get(&section.line))
                .filter(|s| s.quote.trim() == section.quote.trim())
                .cloned()
                .ok_or(STALE)?;
            if !content.inputs.iter().any(|i| i.document_id == section.doc) {
                content.inputs.push(InputVersion::from(&source))
            }
            content.sections.push(Section {
                heading: section.heading.clone(),
                refs: vec![source],
            });
        }
        let covered = |previous: &Content| {
            previous.inputs.iter().all(|i| {
                content
                    .inputs
                    .iter()
                    .any(|n| n.document_id == i.document_id)
            })
        };
        let base = if let Some((id, version)) = store::find(c, p, &key)? {
            if id != page {
                notes.push("wikiSkipped".into());
                continue;
            }
            let published = store::revision(c, p, &id, version)?;
            if published == content || !covered(&published) {
                notes.push("wikiSkipped".into());
                continue;
            }
            version
        } else {
            0
        };
        if let Some(previous) = store::pending_title(c, p, &key)? {
            if previous.page_id != page
                || !previous.id.starts_with("organize-")
                || previous.content == content
                || !covered(&previous.content)
            {
                notes.push("wikiSkipped".into());
                continue;
            }
            store::supersede(c, p, &previous.id)?;
            undo.replaced.push(previous.id);
        }
        if policy.revision == 0 {
            policy.enabled = true;
            policy.topic = topic.title.clone();
            policy.maintenance_ids = Some(vec![]);
        }
        for input in &content.inputs {
            if !policy.document_ids.contains(&input.document_id) {
                policy.document_ids.push(input.document_id.clone())
            }
        }
        if policy.document_ids.len() > MAX_AUTHORIZED_DOCUMENTS {
            return Err(STALE.into());
        }
        let id = format!("organize-{}", uuid::Uuid::new_v4());
        let change = store::Change {
            id: id.clone(),
            page_id: page,
            base,
            result: 0,
            policy_revision: next,
            status: "pending".into(),
            reason: "自动整理 · 原文摘录，待核对 / Organized excerpts for review".into(),
            created: store::now(),
            content,
        };
        store::save_change(c, p, &change)?;
        undo.proposals.push(id);
    }
    if !undo.proposals.is_empty() {
        policy.revision = next;
        policy.document_ids.sort();
        store::save_policy(c, p, &policy)?;
        undo.revision = next;
        undo.changes = watermark(c, p)?;
    }
    Ok(undo)
}

pub(crate) fn revert(c: &Connection, p: &str, u: &Undo) -> Result<(), String> {
    if u.proposals.is_empty() {
        return Ok(());
    }
    if store::policy(c, p)?.revision != u.revision || watermark(c, p)? != u.changes {
        return Err(STALE.into());
    }
    for id in &u.proposals {
        if c.execute(
            "DELETE FROM changes WHERE space=? AND id=? AND status='pending'",
            params![p, id],
        )
        .map_err(error)?
            != 1
        {
            return Err(STALE.into());
        }
    }
    for id in &u.replaced {
        if c.execute(
            "UPDATE changes SET status='pending' WHERE space=? AND id=? AND status='superseded'",
            params![p, id],
        )
        .map_err(error)?
            != 1
        {
            return Err(STALE.into());
        }
    }
    let mut old = u.previous.clone();
    if old.revision == 0 {
        c.execute("DELETE FROM policies WHERE space=?", [p])
            .map_err(error)?;
    } else {
        old.revision = u.revision.checked_add(1).ok_or(STALE)?;
        store::save_policy(c, p, &old)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_wiki_is_publishable_not_a_model_grant_and_cannot_overwrite_newer_work() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let text="# 项目：北岸阅读计划\n负责人：许青（P-07）\n预算：1200元\n支持理由：借阅方便\n反对意见：雨天缺少场地";
        let d = crate::library::create_document(data, "inbox", "北岸阅读计划.md", text).unwrap();
        crate::documents::refresh_project(data, "inbox").unwrap();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let docs = [Doc {
            id: d.id.clone(),
            title: d.title,
            hash: files::hash(text),
            text: text.into(),
            partial: false,
        }];
        let draft = crate::organize::engine::generate(&docs, &Default::default(), &["wiki".into()]);
        let topics: Vec<_> = draft.topics.iter().collect();
        let mut catalog = crate::library::conn(data).unwrap();
        attach(&catalog, data).unwrap();
        let tx = catalog.transaction().unwrap();
        let undo = apply(&tx, &ws, "inbox", &topics, &docs, &mut vec![]).unwrap();
        tx.commit().unwrap();
        let mut db = store::write(data).unwrap();
        let policy = store::policy(&db, "inbox").unwrap();
        assert_eq!(policy.maintenance_ids, Some(Vec::new()));
        assert!(!policy.automatic && !policy.auto_draft);
        assert!(policy.provider_fingerprint.is_empty());
        assert!(store::pages(&db, "inbox").unwrap().is_empty());
        assert!(!undo.proposals.is_empty());
        let tx = db.transaction().unwrap();
        for id in &undo.proposals {
            super::super::apply_review(&tx, data, &ws, "inbox", id, "publish").unwrap();
        }
        tx.commit().unwrap();
        let pages = store::pages(&db, "inbox").unwrap();
        assert!(pages
            .iter()
            .any(|p| p.2.originals().any(|s| s.quote.contains("1200元"))));
        let tx = catalog.transaction().unwrap();
        assert!(revert(&tx, "inbox", &undo).is_err());
        assert!(!apply(&tx, &ws, "inbox", &topics, &docs, &mut vec![])
            .unwrap()
            .changed());
    }
}

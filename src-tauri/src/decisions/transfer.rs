use super::*;
use crate::knowledge_transfer::{Docs, Stats, INVALID as BAD};

#[derive(Serialize, Deserialize)]
pub(crate) struct History(Vec<Saved>);
pub(crate) fn prepare(data: &Path) -> Result<(), String> {
    drop(store(data)?);
    Ok(())
}
fn present(c: &Connection) -> Result<bool, String> {
    c.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_list WHERE schema='portable_decisions' AND name='decision_versions')",[],|r|r.get(0)).map_err(err)
}

pub(crate) fn read(c: &Connection, p: &str) -> Result<Vec<History>, String> {
    if !present(c)? {
        return Ok(vec![]);
    }
    let mut q=c.prepare("SELECT entry FROM portable_decisions.decision_versions WHERE project=? ORDER BY id,revision").map_err(err)?;
    let mut histories = std::collections::BTreeMap::<String, History>::new();
    let mut size = 0;
    for record in q.query_map([p], |r| r.get::<_, String>(0)).map_err(err)? {
        let raw = record.map_err(err)?;
        size += raw.len();
        if size > 48 * 1024 * 1024 {
            return Err(BAD.into());
        }
        let mut saved: Saved = serde_json::from_str(&raw).map_err(err)?;
        // Watching and generated comparison snapshots stay in the original space.
        saved.draft.tracking = false;
        saved.snapshot.clear();
        saved.draft.comparison = false;
        histories
            .entry(saved.draft.id.clone())
            .or_insert(History(vec![]))
            .0
            .push(saved);
    }
    Ok(histories.into_values().collect())
}
impl History {
    pub(crate) fn sources(&self) -> impl Iterator<Item = String> + '_ {
        self.0
            .iter()
            .flat_map(|s| s.draft.anchors.iter().map(|a| a.document_id.clone()))
    }
    pub(crate) fn available(&mut self, docs: &Docs) -> bool {
        // Do not resurrect an obsolete revision as the current decision.
        let Some(last) = self.0.last() else {
            return false;
        };
        let current = last.draft.revision;
        self.0.retain(|s| {
            check(&s.draft).is_ok()
                && s.draft.revision > 0
                && !s.draft.comparison
                && !s.draft.tracking
                && s.snapshot.is_empty()
                && s.quotes.len() == s.draft.anchors.len()
                && s.draft.anchors.iter().zip(&s.quotes).all(|(a, q)| {
                    docs.get(&a.document_id, &a.hash).is_some_and(|d| {
                        if !d.indexed || q.trim().is_empty() || q.chars().count() > 4096 {
                            return false;
                        }
                        let count = a.end_line - a.start_line + 1;
                        let lines = d
                            .body
                            .lines()
                            .skip(a.start_line - 1)
                            .take(count)
                            .collect::<Vec<_>>();
                        lines.len() == count && lines.join("\n") == *q
                    })
                })
        });
        self.0.last().is_some_and(|s| s.draft.revision == current)
    }
}
pub(crate) fn merge(
    c: &Connection,
    p: &str,
    histories: Vec<History>,
    docs: &Docs,
    write: bool,
    r: &mut Stats,
) -> Result<(), String> {
    let exists = present(c)?;
    let mut seen = std::collections::HashSet::new();
    for mut h in histories {
        if !h.available(docs) {
            r.missing += 1;
            continue;
        }
        let id = h.0[0].draft.id.clone();
        if !seen.insert(id.clone()) {
            return Err(BAD.into());
        }
        let mut prev = 0;
        for s in &mut h.0 {
            if s.draft.id != id || s.draft.revision <= prev {
                return Err(BAD.into());
            }
            prev = s.draft.revision;
            for a in &mut s.draft.anchors {
                a.document_id = docs.get(&a.document_id, &a.hash).ok_or(BAD)?.id.clone()
            }
            check(&s.draft)?;
        }
        if exists && latest(c, p, &id)? > 0 {
            let mut q=c.prepare("SELECT entry FROM portable_decisions.decision_versions WHERE project=? AND id=? ORDER BY revision").map_err(err)?;
            let saved = q
                .query_map(params![p, id], |r| r.get::<_, String>(0))
                .map_err(err)?
                .map(|raw| serde_json::from_str::<Saved>(&raw.map_err(err)?).map_err(err))
                .collect::<Result<Vec<_>, _>>()?;
            if serde_json::to_vec(&saved).map_err(err)? == serde_json::to_vec(&h).map_err(err)? {
                r.same += 1
            } else {
                r.conflict(&h.0.last().ok_or(BAD)?.draft.question)
            }
            continue;
        }
        r.ready += 1;
        if write {
            for s in h.0 {
                c.execute("INSERT INTO portable_decisions.decision_versions(project,id,revision,entry) VALUES(?,?,?,?)",params![p,id,s.draft.revision,serde_json::to_string(&s).map_err(err)?]).map_err(err)?;
            }
        }
    }
    Ok(())
}

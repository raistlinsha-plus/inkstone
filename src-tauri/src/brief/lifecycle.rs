//! Stored excerpts belong to the original managed documents. A permanent
//! deletion retires the plan. Other documents may still need an undo receipt.
use super::{err, store, write, Connection, Job};
use rusqlite::{params, TransactionBehavior};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

fn table(c: &Connection, name: &str) -> Result<bool, String> {
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?)",
        [name],
        |r| r.get(0),
    )
    .map_err(err)
}

// A WebView can stay closed for any length of time. The catalog stores no
// purge timestamps, so use completed tombstones, never a guessed lookback
// window or an absent list entry. Return only stable document IDs.
#[tauri::command]
pub(crate) fn brief_purged_documents(
    state: tauri::State<'_, crate::AppState>,
    project_id: String,
) -> Result<Vec<String>, String> {
    purged_ids(&state.data_dir, &project_id)
}

fn purged_ids(data: &Path, project: &str) -> Result<Vec<String>, String> {
    if project != "inbox" && !uuid(project) {
        return Err("空间标识无效。".into());
    }
    let c = crate::maintenance::open_snapshot_db(&data.join("library/catalog.sqlite3"))?;
    let mut stmt = c
        .prepare(
            "SELECT DISTINCT p.document FROM document_purges p
         JOIN projects s ON s.id=p.project
         WHERE p.project=?1 AND p.phase='completed'
           AND NOT EXISTS (SELECT 1 FROM documents d WHERE d.id=p.document)
         ORDER BY p.document",
        )
        .map_err(err)?;
    let ids = stmt
        .query_map([project], |row| row.get::<_, String>(0))
        .map_err(err)?
        .collect::<rusqlite::Result<Vec<_>>>()
        .map_err(err)?;
    if !ids.iter().all(|id| uuid(id)) {
        return Err("文档清理记录无效。".into());
    }
    Ok(ids)
}

pub(crate) fn purge_documents(data: &Path, deleted: &[(String, String)]) -> Result<(), String> {
    if deleted.is_empty() {
        return Ok(());
    }
    let path = data.join("assistant.sqlite3");
    // Recovery can run on pre-brief libraries. Never initialize or migrate an
    // unrelated store just to check for old deleted documents.
    if !path.try_exists().map_err(err)?
        || !table(&crate::maintenance::open_snapshot_db(&path)?, "brief_jobs")?
    {
        return Ok(());
    }
    let mut removed = HashMap::<&str, HashSet<&str>>::new();
    for (project, doc) in deleted {
        removed.entry(project).or_default().insert(doc);
    }
    let mut c = store(data)?;
    c.pragma_update(None, "secure_delete", "ON").map_err(err)?;
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    for (project, ids) in removed {
        let mut stmt = tx
            .prepare("SELECT id,job FROM brief_jobs WHERE project=?")
            .map_err(err)?;
        let mut rows = stmt.query([project]).map_err(err)?;
        let mut updates = vec![];
        while let Some(row) = rows.next().map_err(err)? {
            let id: String = row.get(0).map_err(err)?;
            let raw: String = row.get(1).map_err(err)?;
            let job: Job =
                serde_json::from_str(&raw).map_err(|_| "简报记录损坏，未完成资料清理。")?;
            let target_gone = ids.contains(job.target_id.as_str());
            let retired = target_gone
                || job.stale_sources
                || job
                    .reports
                    .iter()
                    .any(|r| ids.contains(r.document_id.as_str()));
            let mut active = 0;
            let mut drop_receipts = vec![];
            let mut receipts=tx.prepare_cached(
                "SELECT id,json_extract(entry,'$.receipt.documentId'),json_extract(entry,'$.receipt.status')
                 FROM brief_writes WHERE job=?"
            ).map_err(err)?;
            let mut receipt_rows = receipts.query([&id]).map_err(err)?;
            while let Some(r) = receipt_rows.next().map_err(err)? {
                let doc: String = r.get(1).map_err(err)?;
                let status: String = r.get(2).map_err(err)?;
                if ids.contains(doc.as_str()) || (retired && status == "undone") {
                    drop_receipts.push(r.get::<_, String>(0).map_err(err)?);
                } else {
                    active += 1;
                }
            }
            if !retired && drop_receipts.is_empty() {
                continue;
            }
            // Keep just the identity needed to reopen surviving receipts. Even
            // the user's free-form instructions can quote the removed document.
            let minimal = if retired && active > 0 {
                let target_title = if target_gone {
                    if job.english {
                        "Deleted brief"
                    } else {
                        "已删除的简报"
                    }
                    .to_string()
                } else {
                    job.target_title
                };
                let retired_job = Job {
                    id: id.clone(),
                    project_id: project.into(),
                    target_id: job.target_id,
                    target_title,
                    status: "review".into(),
                    stale_sources: true,
                    english: job.english,
                    ..Default::default()
                };
                let json = serde_json::to_string(&retired_job).map_err(err)?;
                if raw == json && drop_receipts.is_empty() {
                    continue;
                }
                Some(json)
            } else {
                None
            };
            updates.push((id, retired, minimal, drop_receipts));
        }
        drop(rows);
        drop(stmt);
        for (id, retired, minimal, drop_receipts) in updates {
            for receipt in drop_receipts {
                tx.execute("DELETE FROM brief_writes WHERE id=?", [receipt])
                    .map_err(err)?;
            }
            if let Some(raw) = minimal {
                tx.execute("UPDATE brief_jobs SET job=? WHERE id=?", params![raw, id])
                    .map_err(err)?;
            } else if retired {
                tx.execute("DELETE FROM brief_jobs WHERE id=?", [id])
                    .map_err(err)?;
            }
        }
    }
    tx.commit().map_err(err)
}

fn uuid(s: &str) -> bool {
    uuid::Uuid::parse_str(s).is_ok()
}
pub(super) fn digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

fn valid_job(job: &Job) -> bool {
    if !uuid(&job.id)
        || !uuid(&job.target_id)
        || (job.project_id != "inbox" && !uuid(&job.project_id))
        || job.target_title.trim().is_empty()
    {
        return false;
    }
    if job.stale_sources {
        return job.status == "review"
            && job.request_id.is_none()
            && job.paragraphs.is_empty()
            && job.reports.is_empty()
            && job.suggestions.is_empty()
            && job.unresolved.is_empty()
            && job.brief.is_empty()
            && job.topic.is_none()
            && job.topic_title.is_none();
    }
    let mut seen = HashSet::new();
    matches!(
        job.status.as_str(),
        "ready" | "running" | "review" | "failed" | "stopped" | "interrupted"
    ) && (job.status == "running") == job.request_id.is_some()
        && job.request_id.as_deref().is_none_or(uuid)
        && digest(&job.target_hash)
        && (1..=20).contains(&job.paragraphs.len())
        && (1..=5).contains(&job.reports.len())
        && job.paragraphs.iter().all(|p| {
            !p.id.is_empty()
                && seen.insert(&p.id)
                && p.start_line > 0
                && p.end_line >= p.start_line
                && !p.text.trim().is_empty()
        })
        && job.reports.iter().all(|r| {
            uuid(&r.document_id)
                && r.document_id != job.target_id
                && digest(&r.hash)
                && r.start_line > 0
                && r.start_line <= r.end_line
                && r.end_line <= r.line_count
        })
        && job.suggestions.iter().all(|s| {
            seen.contains(&s.paragraph_id)
                && !s.evidence.is_empty()
                && s.evidence.iter().all(|e| {
                    job.reports.iter().any(|r| {
                        r.document_id == e.document_id
                            && r.hash == e.hash
                            && e.start_line >= r.start_line
                            && e.end_line == e.start_line
                            && e.end_line <= r.end_line
                            && r.text.lines().nth(e.start_line - r.start_line)
                                == Some(e.quote.as_str())
                    })
                })
        })
}

// Version 5 assistant databases predate these optional tables. Validation is
// read-only, and compares the stored identities, never a later note revision.
pub(crate) fn validate_snapshot(c: &Connection) -> Result<(), String> {
    let writes = table(c, "brief_writes")?;
    if !table(c, "brief_jobs")? {
        return if writes {
            Err("简报备份缺少任务表。".into())
        } else {
            Ok(())
        };
    }
    let mut stmt = c
        .prepare("SELECT id,project,job FROM brief_jobs")
        .map_err(err)?;
    let mut rows = stmt.query([]).map_err(err)?;
    while let Some(row) = rows.next().map_err(err)? {
        let raw: String = row.get(2).map_err(err)?;
        let job: Job = serde_json::from_str(&raw).map_err(|_| "简报备份记录无法读取。")?;
        if row.get::<_, String>(0).map_err(err)? != job.id
            || row.get::<_, String>(1).map_err(err)? != job.project_id
            || !valid_job(&job)
        {
            return Err("简报备份的身份、状态或引文不一致。".into());
        }
    }
    if writes {
        write::validate_entries(c)?;
    }
    Ok(())
}

#[cfg(test)]
pub(crate) mod tests;

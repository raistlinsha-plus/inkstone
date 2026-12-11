//! A file and SQLite cannot share a transaction. Commit an intent first, then
//! use the document writer's compare-and-save, then commit the receipt. A
//! reopened job reconciles pending intents by hash and never replays a write.
use super::{read_note, Anchor, BriefPatch, FileData, Job, WriteReceipt};
use crate::{brief::store, documents, files};
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Mutex};

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Entry {
    pub receipt: WriteReceipt,
    pub key: String,
    pub project: String,
    pub target: String,
    pub anchors: Vec<Anchor>,
    pub applied_hash: String,
    pub pending: Option<Intent>,
}

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Intent {
    pub before: String,
    pub after: String,
    pub undo: bool,
    pub warning: Option<String>,
}

impl Entry {
    pub fn new(
        job: &Job,
        document_id: &str,
        title: &str,
        kind: &str,
        key: String,
        changes: Vec<BriefPatch>,
    ) -> Self {
        Self {
            receipt: WriteReceipt {
                id: uuid::Uuid::new_v4().to_string(),
                job_id: job.id.clone(),
                document_id: document_id.to_owned(),
                document_title: title.to_owned(),
                kind: kind.to_owned(),
                status: "pending".into(),
                changes,
                warning: None,
            },
            project: job.project_id.clone(),
            target: job.target_id.clone(),
            key,
            anchors: vec![],
            applied_hash: String::new(),
            pending: None,
        }
    }

    fn complete(&mut self, intent: Intent, warning: Option<String>) {
        self.pending = None;
        self.receipt.status = if intent.undo { "undone" } else { "applied" }.into();
        if !intent.undo {
            self.applied_hash = intent.after;
        }
        self.receipt.warning = match (intent.warning, warning) {
            (Some(a), Some(b)) => Some(format!("{a} {b}")),
            (a, b) => a.or(b),
        };
    }
}

// Covers the idempotence lookup, the user-confirmed write and its journal.
// Ordinary editor saves are independently serialized by save_if_clean.
pub(super) fn transact<T>(
    data: &Path,
    work: impl FnOnce(&Path) -> Result<T, String>,
) -> Result<T, String> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _permit = crate::maintenance::mutation(data)?;
    let _guard = LOCK.lock().map_err(|_| "简报写入状态不可用")?;
    work(data)
}

fn db(data: &Path) -> Result<Connection, String> {
    let conn = store(data)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS brief_writes(
            id TEXT PRIMARY KEY, job TEXT NOT NULL, target TEXT NOT NULL,
            confirmation TEXT NOT NULL UNIQUE, entry TEXT NOT NULL
         );
         CREATE INDEX IF NOT EXISTS brief_write_job ON brief_writes(job);
         CREATE INDEX IF NOT EXISTS brief_write_target ON brief_writes(target);",
    )
    .map_err(|e| e.to_string())?;
    Ok(conn)
}

pub(super) fn put(data: &Path, entry: &Entry) -> Result<(), String> {
    let json = serde_json::to_string(entry).map_err(|e| e.to_string())?;
    let n = db(data)?
        .execute(
            "INSERT INTO brief_writes(id,job,target,confirmation,entry)
         SELECT ?1,?2,?3,?4,?5 WHERE EXISTS(SELECT 1 FROM brief_jobs WHERE id=?2 AND project=?6)
         ON CONFLICT(id) DO UPDATE SET entry=excluded.entry",
            params![
                entry.receipt.id,
                entry.receipt.job_id,
                entry.target,
                entry.key,
                json,
                entry.project
            ],
        )
        .map_err(|e| e.to_string())?;
    if n == 0 {
        return Err("简报记录已经清除。".into());
    }
    Ok(())
}

pub(super) fn owner(data: &Path, receipt_id: &str) -> Result<String, String> {
    db(data)?
        .query_row(
            "SELECT job FROM brief_writes WHERE id=?1",
            [receipt_id],
            |r| r.get(0),
        )
        .map_err(|_| "未找到简报回执。".into())
}

pub(super) fn forget(data: &Path, job_id: &str) -> Result<(), String> {
    let mut conn = db(data)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM brief_writes WHERE job=?1", [job_id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM brief_jobs WHERE id=?1", [job_id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())
}

fn cancel(data: &Path, mut entry: Entry, undo: bool) -> Result<Option<Entry>, String> {
    if undo {
        entry.pending = None;
        put(data, &entry)?;
        return Ok(Some(entry));
    }
    db(data)?
        .execute("DELETE FROM brief_writes WHERE id=?1", [&entry.receipt.id])
        .map_err(|e| e.to_string())?;
    Ok(None)
}

fn reconcile(data: &Path, mut entry: Entry) -> Result<Option<Entry>, String> {
    let Some(intent) = entry.pending.take() else {
        return Ok(Some(entry));
    };
    let disk = read_note(data, &entry.project, &entry.receipt.document_id)
        .ok()
        .map(|f| f.hash);
    if disk.as_ref() == Some(&intent.before) {
        return cancel(data, entry, intent.undo);
    }
    if disk.as_ref() == Some(&intent.after) {
        entry.complete(
            intent,
            Some("已根据磁盘内容补记回执，请刷新文档和日历。".into()),
        );
        put(data, &entry)?;
    } else {
        // Keep the original intent on disk. A later restore of the file may
        // make it possible to resolve the ambiguity without writing anything.
        entry.receipt.status = "uncertain".into();
        entry.receipt.warning = Some("无法确认上次写入结果，请先打开原笔记核对当前内容。".into());
    }
    Ok(Some(entry))
}

pub(super) fn history(data: &Path, job_id: &str) -> Result<Vec<Entry>, String> {
    let conn = db(data)?;
    let mut stmt = conn
        .prepare("SELECT entry FROM brief_writes WHERE job=?1 ORDER BY rowid")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([job_id], |r| r.get::<_, String>(0))
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    drop(stmt);
    let mut entries = vec![];
    for row in rows {
        let entry =
            serde_json::from_str(&row).map_err(|_| "本机简报回执无法读取，请先核对笔记。")?;
        if let Some(entry) = reconcile(data, entry)? {
            entries.push(entry);
        }
    }
    Ok(entries)
}

pub(super) fn record(
    data: &Path,
    mut entry: Entry,
    file: &FileData,
    content: &str,
    warning: Option<String>,
) -> Result<WriteReceipt, String> {
    let ws = documents::library_workspace(data, &entry.project)?;
    let intent = Intent {
        before: file.hash.clone(),
        after: files::hash(content),
        undo: entry.receipt.status == "applied",
        warning,
    };
    if intent.before == intent.after {
        return Err("没有实际变化，请重新核对。".into());
    }
    entry.pending = Some(intent.clone());
    put(data, &entry)?;
    match documents::save_if_clean(&ws, data, &file.path, content, &intent.before) {
        Ok(saved) => entry.complete(intent, saved.warning),
        Err(error) => {
            // A confirmed precondition failure means the writer did not touch
            // the file. For I/O failures, check disk before permitting retry.
            if error.starts_with("CONFLICT:") || error.contains("草稿") {
                cancel(data, entry, intent.undo)?;
            } else if let Some(found) = reconcile(data, entry)? {
                if found.receipt.status == "uncertain"
                    || (found.receipt.status == "undone") == intent.undo
                {
                    return Ok(found.receipt);
                }
            }
            return Err(error);
        }
    }
    put(data, &entry).map_err(|_| "文件已保存，回执尚未更新。请重新打开简报记录核对。")?;
    Ok(entry.receipt)
}

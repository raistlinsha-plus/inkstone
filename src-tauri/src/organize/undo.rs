//! One device-local rollback slot per space. Unlike the job ledger this database
//! is never part of portable backups. No paths, raw source documents, model
//! replies or tool grants are serialized. A changed or missing slot fails closed.
use super::*;
use std::path::{Path, PathBuf};

const DB: &str = "organize-undo.sqlite3";
const LIMIT: usize = 64 * 1024 * 1024;

fn path(data: &Path, create: bool) -> Res<PathBuf> {
    let file = data.join(DB);
    match file.symlink_metadata() {
        Ok(meta) if meta.is_file() => {}
        Err(e) if create && e.kind() == std::io::ErrorKind::NotFound => {
            let mut options = std::fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            options.open(&file).map_err(err)?;
        }
        _ => return Err(CHANGED.into()),
    }
    Ok(file)
}
pub(super) fn attach(c: &Connection, data: &Path) -> Res<()> {
    c.execute(
        "ATTACH DATABASE ? AS organizer_undo",
        [path(data, true)?.to_str().ok_or(CHANGED)?],
    )
    .map_err(err)?;
    c.execute_batch(
        "PRAGMA organizer_undo.secure_delete=ON;
        CREATE TABLE IF NOT EXISTS organizer_undo.slots(
            project TEXT PRIMARY KEY, digest TEXT NOT NULL, payload BLOB NOT NULL
        )",
    )
    .map_err(err)
}
pub(super) fn save(tx: &Connection, p: &str, j: &mut Job, undo: &apply::Undo) -> Res<()> {
    let bytes = serde_json::to_vec(undo).map_err(err)?;
    clear(tx, p)?;
    if bytes.len() > LIMIT {
        j.undo_digest.clear();
        // The original same-session undo remains available.
        j.notes.push("sessionUndo".into());
        return Ok(());
    }
    j.undo_digest = files::hash(&bytes);
    tx.execute(
        "INSERT INTO organizer_undo.slots(project,digest,payload) VALUES(?,?,?)",
        params![p, j.undo_digest, bytes],
    )
    .map_err(err)?;
    Ok(())
}
pub(super) fn clear(c: &Connection, p: &str) -> Res<()> {
    c.execute("DELETE FROM organizer_undo.slots WHERE project=?", [p])
        .map_err(err)?;
    Ok(())
}
fn read_only(data: &Path) -> Res<Connection> {
    Connection::open_with_flags(
        path(data, false)?,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .map_err(err)
}
pub(super) fn available(data: &Path, p: &str, j: &Job) -> bool {
    j.applied
        && !j.undo_digest.is_empty()
        && read_only(data).is_ok_and(|c| {
            c.query_row(
                "SELECT 1 FROM slots WHERE project=? AND digest=? AND length(payload)<=?",
                params![p, j.undo_digest, LIMIT],
                |_| Ok(()),
            )
            .is_ok()
        })
}
pub(super) fn resume(state: &AppState, p: &str, j: &Job, ws: &Workspace) -> Res<apply::Undo> {
    if j.undo_digest.is_empty() || !j.applied {
        return Err(CHANGED.into());
    }
    let bytes: Vec<u8> = read_only(&state.data_dir)?
        .query_row(
            "SELECT payload FROM slots WHERE project=? AND digest=? AND length(payload)<=?",
            params![p, j.undo_digest, LIMIT],
            |r| r.get(0),
        )
        .map_err(|_| CHANGED)?;
    if files::hash(&bytes) != j.undo_digest {
        return Err(CHANGED.into());
    }
    let mut undo: apply::Undo = serde_json::from_slice(&bytes).map_err(|_| CHANGED)?;
    // Pause / resume rotate the public token without changing the payload.
    undo.token = j.token.clone();
    undo.bind(ws);
    Ok(undo)
}

// Losing an old preview should also remove its obsolete undo payload.
pub(super) fn replace(state: &AppState, p: &str, j: &Job) -> Res<()> {
    let mut c = library::conn(&state.data_dir)?;
    if !state.data_dir.join(DB).exists() {
        return store(&c, p, j);
    }
    attach(&c, &state.data_dir)?;
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    clear(&tx, p)?;
    store(&tx, p, j)?;
    tx.commit().map_err(err)
}

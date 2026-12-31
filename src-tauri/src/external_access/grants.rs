use crate::{files, library, AppState};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::Serialize;
use std::path::Path;
use tauri::State;

const STORE: &str = "external-connections.sqlite3";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Grant {
    pub id: String,
    pub name: String,
    pub space: String,
    pub work: bool,
}

impl Grant {
    pub(crate) fn label(&self, data: &Path) -> Result<String, super::AccessError> {
        // Do not open the desktop catalog for writing or invoke migrations in a CLI.
        let catalog = super::open_readonly(&library::base(data).join("catalog.sqlite3"), 4)?;
        let title: String = catalog
            .query_row(
                "SELECT title FROM projects WHERE id=?",
                [&self.space],
                |r| r.get(0),
            )
            .optional()?
            .ok_or(super::AccessError::Denied)?;
        Ok(format!("{:.8} · {} · {}", self.id, title, self.name))
    }
}

fn write_store(data: &Path) -> Result<Connection, String> {
    let c = Connection::open(data.join(STORE)).map_err(|_| "无法打开本机连接设置")?;
    c.execute_batch("CREATE TABLE IF NOT EXISTS work_permissions(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, name TEXT NOT NULL, space TEXT NOT NULL, digest TEXT UNIQUE NOT NULL)").map_err(|_| "无法保存本机连接设置")?;
    Ok(c)
}

pub(super) fn authorize(data: &Path, token: &str, space: &str) -> Result<(), super::AccessError> {
    if uuid::Uuid::parse_str(token).is_err() {
        return Err(super::AccessError::Denied);
    }
    let c = Connection::open_with_flags(data.join(STORE), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| super::AccessError::Denied)?;
    let found: Option<i64> = c
        .query_row(
            "SELECT 1 FROM grants WHERE digest=? AND space=?",
            params![files::hash(token), space],
            |r| r.get(0),
        )
        .optional()?;
    found.map(|_| ()).ok_or(super::AccessError::Denied)
}

#[cfg(test)]
pub(super) fn create(data: &Path, space: &str, name: &str) -> Result<String, String> {
    create_scoped(data, space, name, false)
}
pub(super) fn create_scoped(
    data: &Path,
    space: &str,
    name: &str,
    work: bool,
) -> Result<String, String> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err("请输入 1～60 字的连接名称".into());
    }
    library::project_title(data, space)?;
    let token = uuid::Uuid::new_v4().to_string();
    let mut db = write_store(data)?;
    let id = uuid::Uuid::new_v4().to_string();
    let tx = db.transaction().map_err(|_| "连接设置忙")?;
    tx.execute(
        "INSERT INTO grants(id,name,space,digest) VALUES(?,?,?,?)",
        params![id, name, space, files::hash(&token)],
    )
    .map_err(|_| "创建连接失败")?;
    if work {
        tx.execute("INSERT INTO work_permissions VALUES(?)", [id])
            .map_err(|_| "保存工作权限失败")?;
    }
    tx.commit().map_err(|_| "授权失败")?;
    Ok(token)
}

#[tauri::command]
pub(crate) fn external_grant_create(
    state: State<'_, AppState>,
    space: String,
    name: String,
    work: Option<bool>,
) -> Result<String, String> {
    create_scoped(&state.data_dir, &space, &name, work.unwrap_or(false))
}

pub(super) fn list(data: &Path) -> Result<Vec<Grant>, String> {
    if !data.join(STORE).exists() {
        return Ok(vec![]);
    }
    let c = Connection::open_with_flags(data.join(STORE), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| "无法读取连接列表")?;
    let mut stmt = c
        .prepare("SELECT id,name,space FROM grants ORDER BY rowid")
        .map_err(|_| "无法读取连接列表")?;
    let rows = stmt
        .query_map([], |r| {
            Ok(Grant {
                id: r.get(0)?,
                name: r.get(1)?,
                space: r.get(2)?,
                work: allows(&c, &r.get::<_, String>(0)?),
            })
        })
        .map_err(|_| "无法读取连接列表")?;
    rows.collect::<Result<Vec<_>, _>>()
        .map_err(|_| "无法读取连接列表".into())
}

#[tauri::command]
pub(crate) fn external_grants(state: State<'_, AppState>) -> Result<Vec<Grant>, String> {
    list(&state.data_dir)
}

pub(super) fn revoke(data: &Path, id: &str) -> Result<(), String> {
    write_store(data)?
        .execute("DELETE FROM grants WHERE id=?", [id])
        .map_err(|_| "撤销连接失败")?;
    write_store(data)?
        .execute("DELETE FROM work_permissions WHERE id=?", [id])
        .map_err(|_| "无法清理权限")?;
    crate::work::revoke_owner(data, id);
    Ok(())
}

#[tauri::command]
pub(crate) fn external_grant_revoke(state: State<'_, AppState>, id: String) -> Result<(), String> {
    revoke(&state.data_dir, &id)
}

fn allows(c: &Connection, id: &str) -> bool {
    c.query_row(
        "SELECT 1 FROM work_permissions JOIN grants USING(id) WHERE id=?",
        [id],
        |_| Ok(()),
    )
    .is_ok()
}
pub(crate) fn active(data: &Path, id: &str) -> Result<(), String> {
    let c = Connection::open_with_flags(data.join(STORE), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| "连接已失效")?;
    if !allows(&c, id) {
        return Err("外部工作授权已撤销".into());
    }
    Ok(())
}
pub(super) fn identity(data: &Path, token: &str, space: &str) -> Result<Grant, super::AccessError> {
    authorize(data, token, space)?;
    let c = Connection::open_with_flags(data.join(STORE), OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let (id, name): (String, String) = c
        .query_row(
            "SELECT id,name FROM grants WHERE digest=? AND space=?",
            params![files::hash(token), space],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| super::AccessError::Denied)?;
    Ok(Grant {
        work: allows(&c, &id),
        id,
        name,
        space: space.into(),
    })
}

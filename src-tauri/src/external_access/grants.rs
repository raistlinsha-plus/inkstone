use crate::{files, library, AppState};
use rusqlite::{params, Connection, OpenFlags, OptionalExtension};
use serde::{Deserialize, Serialize};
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
    #[serde(flatten)]
    pub scope: Scope,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub(crate) struct Scope {
    pub documents: Option<Vec<String>>,
    pub expires: Option<i64>,
}
impl Scope {
    pub(super) fn permits(&self, doc: &str) -> bool {
        self.documents
            .as_ref()
            .is_none_or(|ids| ids.iter().any(|v| v == doc))
    }
    fn valid(&self) -> bool {
        self.expires.is_none_or(|when| {
            when > std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|v| v.as_millis() as i64)
                .unwrap_or(i64::MAX)
        })
    }
}
// Older clients require a UUID. A restricted credential must never fall back
// to an unrestricted grant when the user opens an older desktop build.
fn scope(c: &Connection, id: &str) -> Result<Scope, super::AccessError> {
    if !id.starts_with("v2-") {
        return Ok(Scope::default());
    }
    let raw: String = c
        .query_row(
            "SELECT policy FROM connection_policy WHERE id=?",
            [id],
            |r| r.get(0),
        )
        .map_err(|_| super::AccessError::Denied)?;
    serde_json::from_str(&raw).map_err(|_| super::AccessError::Denied)
}
#[tauri::command]
pub(crate) fn external_document_choices(
    state: State<'_, AppState>,
    space: String,
) -> Result<Vec<(String, String)>, String> {
    choices(&state.data_dir, &space)
}
fn choices(data: &Path, space: &str) -> Result<Vec<(String, String)>, String> {
    let msg = "无法读取空间目录";
    let c =
        super::open_readonly(&library::base(data).join("catalog.sqlite3"), 4).map_err(|_| msg)?;
    let mut q = c
        .prepare("SELECT id,path FROM documents WHERE project=? AND status='ready' ORDER BY path")
        .map_err(|_| msg)?;
    let rows = q
        .query_map([space], |r| Ok((r.get(0)?, r.get(1)?)))
        .map_err(|_| msg)?;
    rows.collect::<Result<Vec<_>, _>>().map_err(|_| msg.into())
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
    c.execute_batch("CREATE TABLE IF NOT EXISTS connection_policy(id TEXT PRIMARY KEY, policy TEXT NOT NULL); CREATE TABLE IF NOT EXISTS work_permissions(id TEXT PRIMARY KEY); CREATE TABLE IF NOT EXISTS grants(id TEXT PRIMARY KEY, name TEXT NOT NULL, space TEXT NOT NULL, digest TEXT UNIQUE NOT NULL)").map_err(|_| "无法保存本机连接设置")?;
    Ok(c)
}

pub(super) fn authorize(data: &Path, token: &str, space: &str) -> Result<(), super::AccessError> {
    if uuid::Uuid::parse_str(token.strip_prefix("v2-").unwrap_or(token)).is_err() {
        return Err(super::AccessError::Denied);
    }
    let c = Connection::open_with_flags(data.join(STORE), OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|_| super::AccessError::Denied)?;
    let found: Option<String> = c
        .query_row(
            "SELECT id FROM grants WHERE digest=? AND space=?",
            params![files::hash(token), space],
            |r| r.get(0),
        )
        .optional()?;
    let id = found.ok_or(super::AccessError::Denied)?;
    if !scope(&c, &id)?.valid() {
        return Err(super::AccessError::Denied);
    }
    Ok(())
}

#[cfg(test)]
pub(super) fn create(data: &Path, space: &str, name: &str) -> Result<String, String> {
    create_scoped(data, space, name, false)
}
#[cfg(test)]
pub(super) fn create_scoped(
    data: &Path,
    space: &str,
    name: &str,
    work: bool,
) -> Result<String, String> {
    create_limited(data, space, name, work, Scope::default())
}
pub(super) fn create_limited(
    data: &Path,
    space: &str,
    name: &str,
    work: bool,
    policy: Scope,
) -> Result<String, String> {
    let restricted = policy.documents.is_some() || policy.expires.is_some();
    if !policy.valid() {
        return Err("请设置将来的到期时间".into());
    }
    if let Some(docs) = &policy.documents {
        let allowed = choices(data, space)?;
        if docs.is_empty()
            || docs.len() > 100
            || docs.iter().any(|id| !allowed.iter().any(|(v, _)| v == id))
        {
            return Err("请选择当前空间中 1 至 100 篇可用文档".into());
        }
    }
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 60 || name.chars().any(char::is_control) {
        return Err("请输入 1～60 字的连接名称".into());
    }
    library::project_title(data, space)?;
    let prefix = if restricted { "v2-" } else { "" };
    let token = format!("{prefix}{}", uuid::Uuid::new_v4());
    let mut db = write_store(data)?;
    let id = format!("{prefix}{}", uuid::Uuid::new_v4());
    let tx = db.transaction().map_err(|_| "连接设置忙")?;
    tx.execute(
        "INSERT INTO grants(id,name,space,digest) VALUES(?,?,?,?)",
        params![id, name, space, files::hash(&token)],
    )
    .map_err(|_| "创建连接失败")?;
    if restricted {
        tx.execute(
            "INSERT INTO connection_policy VALUES(?,?)",
            params![
                id,
                serde_json::to_string(&policy).map_err(|_| "请检查范围")?
            ],
        )
        .map_err(|_| "保存范围失败")?;
    }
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
    policy: Option<Scope>,
) -> Result<String, String> {
    create_limited(
        &state.data_dir,
        &space,
        &name,
        work.unwrap_or(false),
        policy.unwrap_or_default(),
    )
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
                scope: scope(&c, &r.get::<_, String>(0)?)
                    .map_err(|_| rusqlite::Error::InvalidQuery)?,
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
    let mut c = write_store(data)?;
    let tx = c.transaction().map_err(|_| "连接设置忙")?;
    for table in ["grants", "work_permissions", "connection_policy"] {
        tx.execute(&format!("DELETE FROM {table} WHERE id=?"), [id])
            .map_err(|_| "撤销连接失败")?;
    }
    tx.commit().map_err(|_| "撤销连接失败")?;
    crate::work::revoke_owner(data, id);
    Ok(())
}

#[tauri::command]
pub(crate) fn external_grant_revoke(state: State<'_, AppState>, id: String) -> Result<(), String> {
    revoke(&state.data_dir, &id)
}

fn allows(c: &Connection, id: &str) -> bool {
    if !scope(c, id).is_ok_and(|s| s.valid()) {
        return false;
    }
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
        scope: scope(&c, &id)?,
        id,
        name,
        space: space.into(),
    })
}

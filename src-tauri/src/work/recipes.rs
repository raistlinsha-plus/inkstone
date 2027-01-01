//! User-authored playbooks. Do not persist a run, its sources or permission set here.
use super::*;
use rusqlite::OptionalExtension;

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Recipe {
    id: String,
    name: String,
    steps: String,
    format: String,
    remind_at: Option<u64>,
    #[serde(default)]
    share: Vec<String>,
}
impl Recipe {
    fn valid(&self) -> bool {
        uuid::Uuid::parse_str(&self.id).is_ok()
            && [(&self.name, 60), (&self.steps, 2400), (&self.format, 500)]
                .iter()
                .all(|(s, max)| {
                    !s.trim().is_empty() && s.chars().count() <= *max && !s.contains('\0')
                })
            && self.share.len() <= 50
            && self.share.iter().all(|s| s.len() <= 80)
            && self.remind_at.is_none_or(|t| t < 253402300800000)
    }
    fn command(&self) -> String {
        format!("{}\n\n{}", &self.steps, &self.format)
    }
}
fn storage(data: &Path) -> Res<Connection> {
    let c = db(data)?;
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS work_recipes(id TEXT PRIMARY KEY, recipe TEXT NOT NULL)",
    )
    .map_err(|_| BUSY)?;
    Ok(c)
}
fn all(c: &Connection) -> Res<Vec<Recipe>> {
    let mut q = c
        .prepare("SELECT recipe FROM work_recipes ORDER BY rowid DESC")
        .map_err(|_| BUSY)?;
    let values = q
        .query_map([], |r| r.get::<_, String>(0))
        .map_err(|_| BUSY)?;
    values
        .map(|raw| serde_json::from_str::<Recipe>(&raw.map_err(|_| BUSY)?).map_err(|_| BUSY.into()))
        .collect()
}
#[tauri::command]
pub(crate) fn work_recipes(
    state: State<'_, AppState>,
    save: Option<Recipe>,
    remove: Option<String>,
    dismiss: Option<(String, u64)>,
) -> Res<Vec<Recipe>> {
    let mut c = storage(&state.data_dir)?;
    if let Some((id, at)) = dismiss {
        if save.is_some() || remove.is_some() {
            return Err(CHANGED.into());
        }
        c.execute("UPDATE work_recipes SET recipe=json_set(recipe,'$.remindAt',NULL) WHERE id=? AND json_extract(recipe,'$.remindAt')=?",params![id,at]).map_err(|_|BUSY)?;
        return all(&c);
    }
    if let Some(recipe) = save {
        if !recipe.valid() || remove.is_some() {
            return Err("请检查模板名称、步骤和输出格式。".into());
        }
        let tx = c
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| BUSY)?;
        let n: i64 = tx
            .query_row(
                "SELECT count(*) FROM work_recipes WHERE id<>?",
                [&recipe.id],
                |r| r.get(0),
            )
            .map_err(|_| BUSY)?;
        if n >= 100 {
            return Err("最多保存 100 个工作模板。".into());
        }
        tx.execute(
            "INSERT OR REPLACE INTO work_recipes(id,recipe) VALUES(?,?)",
            params![recipe.id, serde_json::to_string(&recipe).map_err(|_| BUSY)?],
        )
        .map_err(|_| BUSY)?;
        tx.commit().map_err(|_| BUSY)?;
    } else if let Some(id) = remove {
        c.execute("DELETE FROM work_recipes WHERE id=?", [id])
            .map_err(|_| BUSY)?;
    }
    all(&c)
}

pub(crate) fn shared(data: &Path, grant: &str) -> Res<Vec<(String, String, String)>> {
    let mut out = vec![
        (
            "compare".into(),
            "比较资料".into(),
            "比较所选材料。区分不同版本和证据范围，逐项注明原文、差异和待核实之处。".into(),
        ),
        (
            "check".into(),
            "只读核对".into(),
            "核对日期、版本和结论。列出依据、冲突与缺口。".into(),
        ),
        (
            "minutes".into(),
            "整理会议纪要".into(),
            "根据材料整理会议纪要，分列决定、负责人、时间和仍待确认的问题。".into(),
        ),
    ];
    let path = data.join("work-runs.sqlite3");
    if path.is_file() {
        let c = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .map_err(|_| BUSY)?;
        if c.query_row(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='work_recipes'",
            [],
            |_| Ok(()),
        )
        .optional()
        .map_err(|_| BUSY)?
        .is_some()
        {
            for r in all(&c)? {
                if r.valid() && r.share.iter().any(|v| v == grant) {
                    out.push((r.id.clone(), r.name.clone(), r.command()));
                }
            }
        }
    }
    Ok(out)
}

// The same transaction owns the request key and the run, even for two CLI processes.
pub(super) fn submit(
    data: &Path,
    record: &Record,
    key: &str,
    payload: &str,
) -> Result<Run, crate::external_access::AccessError> {
    use crate::external_access::AccessError::*;
    if key.is_empty() {
        insert(data, record).map_err(|_| TemporarilyBusy)?;
        return Ok(record.run.clone());
    }
    let mut c = db(data).map_err(|_| StorageUnavailable)?;
    let tx = c.transaction_with_behavior(TransactionBehavior::Immediate)?;
    tx.execute_batch("CREATE TABLE IF NOT EXISTS work_requests(owner TEXT, request TEXT, payload TEXT NOT NULL, run TEXT NOT NULL, PRIMARY KEY(owner,request))")?;
    let prev = tx
        .query_row(
            "SELECT payload,run FROM work_requests WHERE owner=? AND request=?",
            params![record.grant, key],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    if let Some((hash, id)) = prev {
        if hash != payload {
            return Err(RequestConflict);
        }
        let found = get(&tx, &id).map_err(|_| ReferenceUnavailable)?;
        if found.grant != record.grant {
            return Err(Denied);
        }
        return Ok(found.run);
    }
    tx.execute(
        "INSERT INTO work_requests VALUES(?,?,?,?)",
        params![record.grant, key, payload, record.run.id],
    )?;
    insert_with(&tx, record).map_err(|_| TemporarilyBusy)?;
    tx.commit()?;
    Ok(record.run.clone())
}

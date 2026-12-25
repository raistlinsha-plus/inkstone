//! Per-space check-ins. Only the explicit watch term and document fingerprints
//! survive a restart. Acknowledgement refers to the precise versions displayed.
use super::*;
use rusqlite::OptionalExtension;
use serde::Deserialize;
use serde_json::{json, Value};

type ResultOf<T> = Result<T, String>;
const STALE: &str = "简报已变化，请刷新。 / Changes detected. Refresh the briefing.";
#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub(crate) struct Request {
    project: String,
    action: String,
    watch: String,
    token: String,
    seen: BTreeMap<String, String>,
}
#[derive(Default, Serialize, Deserialize)]
struct Baseline {
    watch: String,
    seen: BTreeMap<String, String>,
}
pub(super) fn tracked(
    db: &rusqlite::Connection,
    space: &str,
    hashes: &HashMap<String, String>,
    changes: &mut BTreeMap<String, Affected>,
) -> ResultOf<()> {
    if !db.table_exists(None, "decision_versions").map_err(err)? {
        return Ok(());
    }
    let mut q=db.prepare("SELECT entry FROM decision_versions a WHERE project=? AND revision=(SELECT MAX(revision) FROM decision_versions b WHERE a.id=b.id AND a.project=b.project)").map_err(err)?;
    let rows = q
        .query_map([space], |r| r.get::<_, String>(0))
        .map_err(err)?;
    for row in rows {
        let v: Value = serde_json::from_str(&row.map_err(err)?).map_err(err)?;
        let draft = &v["draft"];
        if draft["tracking"] != true
            || draft["expires"]
                .as_i64()
                .is_some_and(|t| t > 0 && t <= crate::decisions::now())
        {
            continue;
        }
        if let Some(anchors) = draft["anchors"].as_array() {
            for a in anchors {
                let Some(id) = a["documentId"].as_str() else {
                    continue;
                };
                if hashes
                    .get(id)
                    .is_some_and(|h| a["hash"].as_str() != Some(h.as_str()))
                {
                    if let Some(text) = draft["question"].as_str() {
                        changes
                            .entry(id.to_owned())
                            .or_default()
                            .decisions
                            .insert(text.to_owned());
                    }
                }
            }
        }
    }
    Ok(())
}
fn run(data: &Path, ws: &Workspace, r: Request) -> ResultOf<Value> {
    let p = &r.project;
    if library::project_at_root(data, &ws.root).as_deref() != Some(p)
        || crate::organization::is_archived(data, p)?
    {
        return Err(STALE.into());
    }
    let key = format!("desk.checkin.v1:{p}");
    let c = library::conn(data)?;
    let old: Option<String> = c
        .query_row("SELECT value FROM preferences WHERE key=?", [&key], |row| {
            row.get(0)
        })
        .optional()
        .map_err(err)?;
    let token = files::hash(old.as_deref().unwrap_or(""));
    let disabled = json!({"enabled":false,"token":files::hash("")});
    if r.action == "read" && old.is_none() {
        return Ok(disabled);
    }
    if r.action != "read"
        && (r.token != token
            || r.watch.chars().count() > 80
            || r.watch.chars().any(char::is_control))
    {
        return Err(STALE.into());
    }
    if r.action == "disable" {
        let _permit = crate::maintenance::mutation(data)?;
        if c.execute(
            "DELETE FROM preferences WHERE key=? AND value=?",
            rusqlite::params![key, old],
        )
        .map_err(err)?
            != 1
        {
            return Err(STALE.into());
        }
        return Ok(disabled);
    }
    let mut base: Baseline = old
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(err)?
        .unwrap_or_default();
    if r.action == "watch" {
        base.watch = r.watch.trim().to_string()
    }
    let report = scan_for(data, ws, p, Some(&base.watch.to_lowercase()))?;
    let mut token = token;
    match (r.action.as_str(), old.is_some()) {
        ("watch", false) => base.seen.extend(report.hashes.clone()),
        ("watch" | "read", true) => (),
        ("seen", true) => {
            for (id, hash) in r.seen {
                if report.hashes.get(&id) != Some(&hash) {
                    return Err(STALE.into());
                }
                base.seen.insert(id, hash);
            }
        }
        _ => return Err(STALE.into()),
    }
    if r.action != "read" {
        base.seen.retain(|id, _| report.hashes.contains_key(id));
        let _permit = crate::maintenance::mutation(data)?;
        let t = serde_json::to_string(&base).map_err(err)?;
        let n = if let Some(prev) = old {
            c.execute(
                "UPDATE preferences SET value=? WHERE key=? AND value=?",
                rusqlite::params![t, key, prev],
            )
        } else {
            c.execute(
                "INSERT OR IGNORE INTO preferences(key,value) VALUES(?,?)",
                [&key, &t],
            )
        }
        .map_err(err)?;
        if n != 1 {
            return Err(STALE.into());
        }
        token = files::hash(&t);
    }
    let rows = report
        .hashes
        .iter()
        .filter(|(id, h)| base.seen.get(*id) != Some(*h))
        .map(|(id, h)| {
            json!({
                "id":id,"hash":h,"new":!base.seen.contains_key(id),
                "impact":report.changes.get(id),"match":report.hits.contains(id)
            })
        })
        .collect::<Vec<_>>();
    Ok(
        json!({"enabled":true,"watch":base.watch,"rows":rows,"token":token,"checked":report.checked,"skipped":report.skipped}),
    )
}
#[tauri::command]
pub(crate) async fn space_digest(
    state: tauri::State<'_, AppState>,
    request: Request,
) -> ResultOf<Value> {
    let generation = state.workspace_generation.load(Ordering::Acquire);
    let data = state.data_dir.clone();
    let ws = crate::workspace(&state)?;
    let value = tauri::async_runtime::spawn_blocking(move || run(&data, &ws, request))
        .await
        .map_err(err)??;
    if generation != state.workspace_generation.load(Ordering::Acquire) {
        return Err(STALE.into());
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tracked_decisions_only_latest_active_in_this_space() {
        let db = rusqlite::Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE decision_versions(project,id,revision,entry)")
            .unwrap();
        for (p, id, v, expires, active) in [
            ("inbox", "a", 1, 0, true),
            ("inbox", "a", 2, 0, false),
            ("inbox", "b", 1, 1, true),
            ("other", "c", 1, 0, true),
            ("inbox", "d", 1, 0, true),
        ] {
            let body = json!({"draft":{"question":id,"tracking":active,"expires":expires,"anchors":[{"documentId":"x","hash":"old"}]}});
            db.execute(
                "INSERT INTO decision_versions VALUES(?,?,?,?)",
                rusqlite::params![p, id, v, body.to_string()],
            )
            .unwrap();
        }
        let mut out = BTreeMap::new();
        tracked(
            &db,
            "inbox",
            &HashMap::from([("x".into(), "new".into())]),
            &mut out,
        )
        .unwrap();
        assert_eq!(out["x"].decisions, BTreeSet::from(["d".into()]));
    }
    #[test]
    fn checkin_opt_in_revisions_new_documents_conflicts_and_forget() {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let a = library::create_document(data, "inbox", "original.md", "plan").unwrap();
        let req = |action: &str, v: &Value| Request {
            project: "inbox".into(),
            action: action.into(),
            token: v["token"].as_str().unwrap_or_default().into(),
            watch: "rain".into(),
            ..Default::default()
        };
        let read = || run(data, &ws, req("read", &Value::Null)).unwrap();
        let disabled = read();
        assert_eq!(disabled["enabled"], false);
        let active = run(data, &ws, req("watch", &disabled)).unwrap();
        assert_eq!(active["rows"], json!([]));
        assert!(run(data, &ws, req("watch", &disabled)).is_err());
        let path = ws.root.join(a.path);
        std::fs::write(&path, "Rain plan").unwrap();
        let before = read();
        let mark = |v: &Value| {
            let mut r = req("seen", v);
            r.seen
                .insert(a.id.clone(), v["rows"][0]["hash"].as_str().unwrap().into());
            r
        };
        assert_eq!(before["rows"][0]["match"], true);
        std::fs::write(&path, "Rain review").unwrap();
        assert!(run(data, &ws, mark(&before)).is_err());
        run(data, &ws, mark(&read())).unwrap();
        assert_eq!(read()["rows"], json!([]));
        library::create_document(data, "inbox", "new.md", "other").unwrap();
        let current = read();
        assert_eq!(current["rows"][0]["new"], true);
        assert_eq!(current["rows"][0]["match"], false);
        assert!(!current.to_string().contains("Rain review"));
        run(data, &ws, req("disable", &current)).unwrap();
        assert_eq!(read(), disabled);
        assert!(run(data, &ws, mark(&before)).is_err());
    }
}

//! A running extraction is not a saved graph or a confirmed property.
//! Keep its plan separate, persist just the candidate result after each note,
//! and never expose a cached result without checking the current source.
use crate::{attributes, files, library, AppState};
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashSet;

const CHANGED: &str = "提取进度已变化，请重新打开此空间。Extraction changed. Reopen this space.";
fn err(e: impl ToString) -> String {
    e.to_string()
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub(crate) enum Action {
    Begin {
        docs: Vec<String>,
        schema: String,
        revision: String,
        remote: bool,
    },
    Step {
        token: String,
        doc: String,
        hash: String,
        result: Option<Value>,
    },
    Review {
        schema: String,
        revision: String,
    },
    Reuse {
        token: String,
        doc: String,
        hash: String,
    },
    Clear {
        token: String,
    },
}

fn prepare(c: &Connection) -> Result<(), String> {
    c.execute_batch(
        "CREATE TABLE IF NOT EXISTS extraction_batches_v1(
          space TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          tool TEXT NOT NULL, token TEXT UNIQUE NOT NULL,
          definition TEXT NOT NULL, revision TEXT NOT NULL, remote INTEGER NOT NULL,
          total INTEGER NOT NULL, PRIMARY KEY (space,tool));
         CREATE TABLE IF NOT EXISTS extraction_notes_v1(
          token TEXT NOT NULL REFERENCES extraction_batches_v1(token) ON DELETE CASCADE,
          doc TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
          position INTEGER NOT NULL, hash TEXT, candidate TEXT, PRIMARY KEY(token,doc));",
    )
    .map_err(err)
}

pub(crate) fn exists(c: &Connection, space: &str, tool: &str) -> Result<bool, String> {
    if !c.table_exists(None, "extraction_batches_v1").map_err(err)? {
        return Ok(false);
    }
    c.query_row(
        "SELECT EXISTS(SELECT 1 FROM extraction_batches_v1 WHERE space=? AND tool=?)",
        params![space, tool],
        |r| r.get(0),
    )
    .map_err(err)
}

fn apply(
    c: &mut Connection,
    space: &str,
    tool: &str,
    action: Action,
    read: impl Fn(&str) -> Option<String>,
) -> Result<Value, String> {
    let graph = match tool {
        "graph" => true,
        "properties" => false,
        _ => return Err(CHANGED.into()),
    };
    prepare(c)?;
    // Revalidate outside any write transaction. A batch of hundreds of notes
    // must not keep the library locked while reading files and chunk grants.
    match &action {
        Action::Review { schema, revision } => {
            let Some((token, definition, original, remote, total))=c.query_row(
                "SELECT token,definition,revision,remote,total FROM extraction_batches_v1 WHERE space=? AND tool=?",
                params![space,tool], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,bool>(3)?,r.get::<_,usize>(4)?))
            ).optional().map_err(err)? else {return Ok(Value::Null)};
            let conflict = files::hash(schema) != definition || revision != &original;
            let notes=c.prepare("SELECT doc,hash,candidate IS NOT NULL FROM extraction_notes_v1 WHERE token=? ORDER BY position")
                .map_err(err)?.query_map([&token], |r| Ok((r.get::<_,String>(0)?,r.get::<_,Option<String>>(1)?,r.get::<_,bool>(2)?)))
                .map_err(err)?.collect::<Result<Vec<_>,_>>().map_err(err)?;
            let mut hidden = total.saturating_sub(notes.len());
            let mut items = Vec::new();
            let mut expire = Vec::new();
            for (doc, hash, done) in notes {
                let Some(current) = read(&doc) else {
                    hidden += 1;
                    expire.push(doc);
                    continue;
                };
                let state = match hash {
                    None => "pending",
                    Some(_) if remote && !done => "unknown",
                    Some(previous) if previous != current => {
                        expire.push(doc.clone());
                        "changed"
                    }
                    Some(_) if done => "ready",
                    Some(_) => "changed",
                };
                items.push(json!({"id":doc,"state":state}));
            }
            if !expire.is_empty() {
                let tx = c.transaction().map_err(err)?;
                for doc in expire {
                    tx.execute(
                        "UPDATE extraction_notes_v1 SET candidate=NULL WHERE token=? AND doc=?",
                        params![token, doc],
                    )
                    .map_err(err)?;
                }
                tx.commit().map_err(err)?;
            }
            return Ok(
                json!({"token":token,"items":items,"hidden":hidden,"conflict":conflict,"remote":remote}),
            );
        }
        Action::Reuse { token, doc, hash } => {
            if read(doc).as_ref() != Some(hash) {
                return Err(CHANGED.into());
            }
            let candidate: String = c.query_row(
                "SELECT n.candidate FROM extraction_notes_v1 n JOIN extraction_batches_v1 b USING(token)
                 WHERE b.space=? AND b.tool=? AND n.token=? AND n.doc=? AND n.hash=? AND n.candidate IS NOT NULL",
                params![space,tool,token,doc,hash], |r|r.get(0)
            ).map_err(|_|CHANGED)?;
            return serde_json::from_str(&candidate).map_err(err);
        }
        _ => {}
    }
    let tx = c
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(err)?;
    let result = match action {
        Action::Begin {
            docs,
            schema,
            revision,
            remote,
        } => {
            let max = match (graph, remote) {
                (true, true) => 1,
                (false, true) => 10,
                (false, false) => 200,
                (true, false) => 1000,
            };
            if docs.is_empty()
                || docs.len() > max
                || docs.iter().collect::<HashSet<_>>().len() != docs.len()
                || revision.len() > 256
                || schema.len() > 2 * 1024 * 1024
                || exists(&tx, space, tool)?
            {
                return Err(CHANGED.into());
            }
            let token = uuid::Uuid::new_v4().to_string();
            tx.execute("INSERT INTO extraction_batches_v1(space,tool,token,definition,revision,remote,total) VALUES(?,?,?,?,?,?,?)",
                params![space,tool,token,files::hash(schema),revision,remote,docs.len()]).map_err(err)?;
            for (i, doc) in docs.iter().enumerate() {
                if tx.execute(
                   "INSERT INTO extraction_notes_v1(token,doc,position) SELECT ?,id,? FROM documents WHERE id=? AND project=? AND status='ready'",
                    params![token,i,doc,space]).map_err(err)? != 1 {return Err(CHANGED.into())}
            }
            json!(token)
        }
        Action::Step {
            token,
            doc,
            hash,
            result,
        } => {
            let payload = result.as_ref().map(Value::to_string);
            if hash.len() > 128
                || hash.is_empty()
                || payload.as_ref().is_some_and(|s| s.len() > 8 * 1024 * 1024)
                || result.as_ref().is_some_and(|v| {
                    !(if graph {
                        v["facts"].is_array() && v["entities"].is_array()
                    } else {
                        v["cells"].is_object() && v["hash"].as_str() == Some(hash.as_str())
                    })
                })
            {
                return Err("候选格式无效或超过 8 MiB。Invalid candidate or over 8 MiB.".into());
            }
            // A missing payload reserves a remote send. No second reservation,
            // overwrite of a completed result, or use of an old token is valid.
            let changed = tx.execute(
                "UPDATE extraction_notes_v1 SET hash=?1,candidate=?2
                 WHERE token=?3 AND doc=?4 AND candidate IS NULL
                   AND EXISTS(SELECT 1 FROM extraction_batches_v1 b
                     WHERE b.token=?3 AND b.space=?5 AND b.tool=?6 AND
                       ((b.remote=0 AND ?2 IS NOT NULL) OR
                        (b.remote=1 AND ((?2 IS NULL AND hash IS NULL) OR (?2 IS NOT NULL AND hash=?1)))))",
                params![hash,payload,token,doc,space,tool]).map_err(err)?;
            if changed != 1 {
                return Err(CHANGED.into());
            }
            Value::Null
        }
        Action::Clear { token } => {
            if tx
                .execute(
                    "DELETE FROM extraction_batches_v1 WHERE token=? AND space=? AND tool=?",
                    params![token, space, tool],
                )
                .map_err(err)?
                != 1
            {
                return Err(CHANGED.into());
            }
            Value::Null
        }
        _ => unreachable!(),
    };
    tx.commit().map_err(err)?;
    Ok(result)
}

#[tauri::command]
pub(crate) async fn extraction_session(
    state: tauri::State<'_, AppState>,
    project_id: String,
    tool: String,
    request: Action,
) -> Result<Value, String> {
    let _permit = crate::maintenance::mutation(&state.data_dir)?;
    let verify = || -> Result<(), String> {
        let ws = crate::workspace(&state)?;
        if library::project_at_root(&state.data_dir, &ws.root).as_deref() != Some(&project_id)
            || crate::organization::is_archived(&state.data_dir, &project_id)?
        {
            return Err(CHANGED.into());
        }
        Ok(())
    };
    verify()?;
    let provider = crate::settings(&state)?.chat;
    let result = apply(
        &mut library::conn(&state.data_dir)?,
        &project_id,
        &tool,
        request,
        |doc| {
            attributes::read(&state, &project_id, doc, &provider, false)
                .ok()
                .map(|s| s.hash)
        },
    )?;
    verify()?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn setup(c: &Connection) {
        c.execute_batch(
            "PRAGMA foreign_keys=ON;
            CREATE TABLE projects(id TEXT PRIMARY KEY);
            INSERT INTO projects VALUES('A'),('B');
            CREATE TABLE documents(id TEXT PRIMARY KEY,project TEXT,status TEXT);
            WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
            INSERT INTO documents SELECT CAST(i AS TEXT),'A','ready' FROM n;
            INSERT INTO documents VALUES('other','B','ready');",
        )
        .unwrap();
    }
    fn begin(remote: bool, n: usize) -> Action {
        Action::Begin {
            docs: (1..=n).map(|i| i.to_string()).collect(),
            schema: "name".into(),
            revision: "v1".into(),
            remote,
        }
    }
    fn review() -> Action {
        Action::Review {
            schema: "name".into(),
            revision: "v1".into(),
        }
    }
    fn step(token: &str, doc: &str, result: Option<Value>) -> Action {
        Action::Step {
            token: token.into(),
            doc: doc.into(),
            hash: "original".into(),
            result,
        }
    }
    fn reuse(token: &str, doc: &str) -> Action {
        Action::Reuse {
            token: token.into(),
            doc: doc.into(),
            hash: "original".into(),
        }
    }
    fn clear(token: &str) -> Action {
        Action::Clear {
            token: token.into(),
        }
    }
    fn valid(_: &str) -> Option<String> {
        Some("original".into())
    }
    #[test]
    fn restart_after_37_documents_rechecks_access_and_does_not_return_stale_candidates() {
        for tool in ["graph", "properties"] {
            let tmp = tempfile::tempdir().unwrap();
            let path = tmp.path().join("progress.sqlite3");
            let mut c = Connection::open(&path).unwrap();
            setup(&c);
            let token = apply(&mut c, "A", tool, begin(false, 100), valid).unwrap();
            let token = token.as_str().unwrap();
            for i in 1..=37 {
                let result = if tool == "graph" {
                    json!({"facts":[{"quote":"original quote"}],"entities":[]})
                } else {
                    json!({"hash":"original","cells":{"id":"original quote"}})
                };
                apply(
                    &mut c,
                    "A",
                    tool,
                    step(token, &i.to_string(), Some(result)),
                    valid,
                )
                .unwrap();
            }
            drop(c);
            let mut c = Connection::open(&path).unwrap();
            c.execute_batch("PRAGMA foreign_keys=ON").unwrap();
            let recovered = apply(&mut c, "A", tool, review(), |id| match id {
                "5" => Some("edited".into()),
                "9" => None,
                _ => valid(id),
            })
            .unwrap();
            let items = recovered["items"].as_array().unwrap();
            let count = |state: &str| items.iter().filter(|i| i["state"] == state).count();
            assert_eq!(
                (count("ready"), count("changed"), count("pending")),
                (35, 1, 63)
            );
            assert_eq!(recovered["hidden"], 1);
            assert!(items.iter().all(|it| it["id"] != "9"));
            assert!(!recovered.to_string().contains("original quote"));
            for id in ["5", "9"] {
                assert!(apply(&mut c, "A", tool, reuse(token, id), valid).is_err());
            }
            assert!(apply(&mut c, "A", tool, reuse(token, "1"), |_| None).is_err());
            assert!(apply(&mut c, "A", tool, reuse(token, "1"), valid).is_ok());
            assert!(apply(&mut c, "B", tool, reuse(token, "1"), valid).is_err());
            assert!(apply(&mut c, "B", tool, clear(token), valid).is_err());
            c.execute("DELETE FROM documents WHERE id='1'", []).unwrap();
            assert!(apply(&mut c, "A", tool, reuse(token, "1"), valid).is_err());
            apply(&mut c, "A", tool, clear(token), valid).unwrap();
            assert!(!exists(&c, "A", tool).unwrap());
            assert_eq!(
                c.query_row("SELECT COUNT(*) FROM extraction_notes_v1", [], |r| r
                    .get::<_, usize>(0))
                    .unwrap(),
                0
            );
        }
    }
    #[test]
    fn unknown_requests_require_new_consent_and_tasks_cannot_cross_contexts() {
        let mut c = Connection::open_in_memory().unwrap();
        setup(&c);
        assert!(apply(&mut c, "B", "graph", begin(true, 1), valid).is_err());
        assert!(!exists(&c, "B", "graph").unwrap());
        let token = apply(&mut c, "A", "graph", begin(true, 1), valid).unwrap();
        let token = token.as_str().unwrap();
        let mut action = |request| apply(&mut c, "A", "graph", request, valid);
        assert!(action(begin(false, 2)).is_err());
        action(step(token, "1", None)).unwrap();
        assert!(action(step(token, "1", None)).is_err());
        assert_eq!(action(review()).unwrap()["items"][0]["state"], "unknown");
        for (schema, revision) in [("renamed", "v1"), ("name", "v2")] {
            assert_eq!(
                action(Action::Review {
                    schema: schema.into(),
                    revision: revision.into()
                })
                .unwrap()["conflict"],
                true
            );
        }
        let value = json!({"facts":[],"entities":[]});
        action(step(token, "1", Some(value.clone()))).unwrap();
        assert_eq!(action(reuse(token, "1")).unwrap(), value);
        assert!(action(step(token, "1", Some(value))).is_err());
        assert!(apply(&mut c, "A", "properties", clear(token), valid).is_err());
        apply(&mut c, "A", "graph", clear(token), valid).unwrap();
        assert!(apply(&mut c, "A", "graph", step(token, "1", None), valid).is_err());
    }
}

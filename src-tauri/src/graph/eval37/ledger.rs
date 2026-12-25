//! Durable per-request reservation. A crash after reserve is a spent request.
//! An interrupted or failed POST is never sent again. The database contains
//! only synthetic structured outputs, numeric counters and input hashes.
use super::*;
use std::time::Duration;
pub(super) struct Ledger {
    db: Connection,
    limit: usize,
    last: tokio::sync::Mutex<Option<Instant>>,
    _lock: std::fs::File,
}
impl Ledger {
    pub(super) fn open(path: &Path, batch: &Workload, settings: &Settings) -> Self {
        let lock = std::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path.with_extension("lock"))
            .unwrap();
        lock.try_lock().expect("evaluation already active");
        let db = Connection::open(path).unwrap();
        db.execute_batch("PRAGMA synchronous=FULL;
    CREATE TABLE IF NOT EXISTS meta(version TEXT UNIQUE);
    CREATE TABLE IF NOT EXISTS calls(slot TEXT PRIMARY KEY,digest TEXT NOT NULL,result TEXT,ms INTEGER,code INTEGER);
    CREATE TABLE IF NOT EXISTS rows(id TEXT PRIMARY KEY,row TEXT);").unwrap();
        let version = files::hash(
            json!([
                files::hash(batch.fixture),
                batch.n,
                settings.chat.model,
                settings.rerank.model,
                settings.chat.base_url,
                settings.rerank.endpoint,
                TOP,
                ANSWER,
                AGENT
            ])
            .to_string(),
        );
        db.execute(
            "INSERT INTO meta SELECT ?1 WHERE NOT EXISTS(SELECT 1 FROM meta)",
            [&version],
        )
        .unwrap();
        let stored: String = db
            .query_row("SELECT version FROM meta", [], |r| r.get(0))
            .unwrap();
        assert_eq!(stored, version, "different workload or service");
        Self {
            db,
            limit: batch.budget,
            last: tokio::sync::Mutex::new(None),
            _lock: lock,
        }
    }
    // Include earlier schema probes when reusing a pilot journal. Never
    // resubmit those slots, even if their output failed validation.
    pub(super) fn probes(&self) -> Meter {
        let mut out = Meter::default();
        let mut stmt = self
            .db
            .prepare("SELECT result,ms FROM calls WHERE slot LIKE 'wiki-%'")
            .unwrap();
        let rows = stmt
            .query_map([], |r| {
                Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<u64>>(1)?))
            })
            .unwrap();
        for row in rows {
            let (payload, ms) = row.unwrap();
            let value: Value =
                serde_json::from_str(&payload.unwrap_or_default()).unwrap_or(Value::Null);
            out.chat += 1;
            out.service_ms += ms.unwrap_or(0);
            out.output_chars += value["data"]["chars"].as_u64().unwrap_or(0) as usize;
            if let (Some(i), Some(o)) = (value["in"].as_u64(), value["out"].as_u64()) {
                out.prompt_tokens += i;
                out.completion_tokens += o;
                out.usage_reported += 1;
            }
        }
        out
    }
    pub(super) fn spent(&self) -> usize {
        self.db
            .query_row("SELECT count(*) FROM calls", [], |r| r.get(0))
            .unwrap()
    }
    pub(super) fn cached(&self, key: &str) -> Option<Value> {
        self.db
            .query_row("SELECT row FROM rows WHERE id=?", [key], |r| {
                r.get::<_, String>(0)
            })
            .optional()
            .unwrap()
            .map(|s| serde_json::from_str(&s).unwrap())
    }
    pub(super) fn store(&self, key: &str, result: &Value) {
        self.db
            .execute(
                "INSERT INTO rows VALUES(?,?)",
                params![key, result.to_string()],
            )
            .unwrap();
    }
    fn reserve(&self, key: &str, digest: &str) -> Result<Option<(Value, u64)>, &'static str> {
        let prior = self
            .db
            .query_row(
                "SELECT digest,result,ms FROM calls WHERE slot=?",
                [key],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, Option<String>>(1)?,
                        row.get::<_, Option<u64>>(2)?,
                    ))
                },
            )
            .optional()
            .unwrap();
        if let Some((hash, result, ms)) = prior {
            if hash != digest {
                return Err("context changed after interruption");
            }
            let value: Value = serde_json::from_str(&result.ok_or("interrupted request")?)
                .map_err(|_| "journal result")?;
            return Ok(Some((value, ms.unwrap_or(0))));
        }
        if self.spent() >= self.limit {
            return Err("request budget reached");
        }
        self.db
            .execute(
                "INSERT INTO calls(slot,digest) VALUES(?,?)",
                params![key, digest],
            )
            .unwrap();
        Ok(None)
    }
    fn complete(&self, key: &str, result: &Value, ms: u64, status: u16) {
        self.db
            .execute(
                "UPDATE calls SET result=?,ms=?,code=? WHERE slot=?",
                params![result.to_string(), ms, status, key],
            )
            .unwrap();
    }
}

impl Live<'_> {
    pub(super) async fn post(
        &self,
        meter: &mut Meter,
        body: Value,
        rank: bool,
    ) -> Result<Value, &'static str> {
        let kind = if rank { "rerank" } else { "chat" };
        let key = format!(
            "{}-{kind}-{}",
            meter.id,
            if rank { meter.rerank } else { meter.chat }
        );
        let digest = files::hash(body.to_string());
        let (stored, ms) = if let Some(saved) = self.ledger.reserve(&key, &digest)? {
            saved
        } else {
            let mut last = self.ledger.last.lock().await;
            if let Some(t) = *last {
                tokio::time::sleep(Duration::from_millis(300).saturating_sub(t.elapsed())).await;
            }
            *last = Some(Instant::now());
            drop(last);
            let (endpoint, secret) = if rank {
                (self.settings.rerank.endpoint.clone(), &self.rank_key)
            } else {
                (
                    format!(
                        "{}/chat/completions",
                        self.settings.chat.base_url.trim_end_matches('/')
                    ),
                    &self.chat_key,
                )
            };
            let start = Instant::now();
            let trace = eval_trace::begin(kind).map_err(|_| "request limit")?;
            let reply = self
                .state
                .client
                .post(endpoint)
                .json(&body)
                .bearer_auth(secret)
                .send()
                .await;
            let mut code = 0;
            let mut saved = Value::Null;
            if let Ok(response) = reply {
                let status = response.status();
                code = status.as_u16();
                if let Some(trace) = trace {
                    trace.response(code);
                }
                if status.is_success() {
                    if let Ok(envelope) =
                        providers::bounded_json(response, 512 * 1024, &AtomicBool::new(false)).await
                    {
                        let data = if rank {
                            let rows=envelope["results"].as_array().into_iter().flatten().map(|r|json!({"index":r["index"].as_u64(),"relevance_score":r["relevance_score"].as_f64()})).collect::<Vec<_>>();
                            json!({"results":rows})
                        } else {
                            let text = providers::completion_text(&envelope).unwrap_or_default();
                            let raw = text.trim();
                            let raw = raw
                                .strip_prefix("```json")
                                .or_else(|| raw.strip_prefix("```"))
                                .and_then(|s| s.strip_suffix("```"))
                                .unwrap_or(raw);
                            let parsed =
                                serde_json::from_str::<Value>(raw.trim()).unwrap_or(Value::Null);
                            json!({"refs":parsed["refs"],"values":parsed["values"],"heading":parsed["heading"],"query":parsed["query"],"chars":text.chars().count()})
                        };
                        saved = json!({"data":data,"in":envelope["usage"]["prompt_tokens"].as_u64(),"out":envelope["usage"]["completion_tokens"].as_u64()});
                    }
                }
            }
            let ms = start.elapsed().as_millis() as u64;
            self.ledger.complete(&key, &saved, ms, code);
            if saved.is_null() {
                eprintln!("E37_TRANSPORT {kind} status={code}");
                if code == 429 {
                    tokio::time::sleep(Duration::from_secs(10)).await;
                }
            }
            (saved, ms)
        };
        meter.service_ms += ms;
        if stored.is_null() {
            return Err("transport failure");
        }
        if let (Some(input), Some(output)) = (stored["in"].as_u64(), stored["out"].as_u64()) {
            meter.prompt_tokens += input;
            meter.completion_tokens += output;
            meter.usage_reported += 1;
        }
        Ok(stored["data"].clone())
    }
}

#[test]
fn charged_before_sending_and_never_retried() {
    let data = tempfile::tempdir().unwrap();
    let file = data.path().join("ledger.sqlite");
    let settings = Settings::default();
    {
        let db = Ledger::open(&file, &Workload::new(12, false), &settings);
        assert!(db.reserve("a", "input").unwrap().is_none());
        db.complete("a", &json!({"test":true}), 200, 200);
        assert!(db.reserve("b", "input").unwrap().is_none());
        db.store("row", &json!(1));
    }
    let db = Ledger::open(&file, &Workload::new(12, false), &settings);
    assert_eq!(db.spent(), 2);
    assert_eq!(db.cached("row"), Some(json!(1)));
    assert_eq!(db.reserve("a", "input").unwrap().unwrap().0["test"], true);
    assert!(db.reserve("a", "changed").is_err());
    assert!(db.reserve("b", "input").is_err());
    for i in 2..130 {
        db.reserve(&format!("row-{i}"), "input").unwrap();
    }
    assert!(db.reserve("overflow", "input").is_err());
    assert_eq!(db.spent(), 130);
}

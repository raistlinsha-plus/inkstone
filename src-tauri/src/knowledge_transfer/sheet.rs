use super::*;
use serde_json::{json, Value};

#[derive(Serialize, Deserialize)]
pub(super) struct Sheet {
    fields: Vec<Field>,
    pub rows: BTreeMap<String, Row>,
}
#[derive(Serialize, Deserialize)]
struct Field {
    id: String,
    name: String,
    kind: String,
    hint: String,
    options: String,
}
#[derive(Serialize, Deserialize)]
pub(super) struct Row {
    hash: String,
    partial: bool,
    schema: String,
    cells: BTreeMap<String, Cell>,
}
#[derive(Serialize, Deserialize)]
struct Cell {
    hash: String,
    hits: Vec<Hit>,
    origin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    accepted: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    entity: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    locked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    rejected: Option<bool>,
}
#[derive(Serialize, Deserialize)]
struct Hit {
    value: String,
    field: String,
    line: usize,
}
pub(super) fn read(c: &Connection, p: &str) -> Result<Option<Sheet>, String> {
    let sheet: Sheet = serde_json::from_str(&attributes::read_sheet(c, p)?).map_err(err)?;
    Ok((!sheet.fields.is_empty()).then_some(sheet))
}
impl Row {
    fn valid(&self, id: &str, docs: &Docs, fields: &HashSet<&str>) -> bool {
        let Some(doc) = docs.get(id, &self.hash) else {
            return false;
        };
        let lines: Vec<_> = doc.body.lines().collect();
        self.cells.iter().all(|(key, cell)| {
            fields.contains(key.as_str())
                && cell.hash == self.hash
                && matches!(cell.origin.as_str(), "local" | "ai" | "manual")
                && cell.hits.len() <= 20
                && cell.hits.iter().all(|h| {
                    h.field == *key
                        && !h.value.trim().is_empty()
                        && h.line > 0
                        && lines.get(h.line - 1).is_some_and(|l| l.contains(&h.value))
                })
                && (cell.origin == "manual"
                    || cell.accepted.as_ref().is_none_or(|v| {
                        !cell.hits.is_empty()
                            && *v
                                == cell
                                    .hits
                                    .iter()
                                    .map(|h| h.value.as_str())
                                    .collect::<Vec<_>>()
                                    .join("、")
                    }))
        })
    }
}

impl Sheet {
    pub(super) fn filter(&mut self, docs: &Docs, r: &mut Stats) -> Result<(), String> {
        let mut ids = HashSet::new();
        let mut names = HashSet::new();
        if self.fields.len() > 40
            || self.fields.is_empty()
            || self.fields.iter().any(|f| {
                f.name.trim().is_empty()
                    || f.id.is_empty()
                    || matches!(f.id.as_str(), "__proto__" | "constructor" | "prototype")
                    || !ids.insert(f.id.as_str())
                    || !names.insert(f.name.trim().to_lowercase())
                    || !matches!(
                        f.kind.as_str(),
                        "text" | "number" | "date" | "select" | "boolean" | "entity" | "multi"
                    )
            })
        {
            return Err(INVALID.into());
        }
        let total = self.rows.len();
        self.rows.retain(|id, row| row.valid(id, docs, &ids));
        r.missing = total - self.rows.len();
        r.ready = if total == 0 { 1 } else { self.rows.len() };
        Ok(())
    }

    pub(super) fn merge(
        mut self,
        c: &Connection,
        p: &str,
        docs: &Docs,
        write: bool,
        r: &mut Stats,
    ) -> Result<(), String> {
        let total = self.rows.len();
        self.filter(docs, r)?;
        r.ready = 0;
        r.missing = total - self.rows.len();
        if total != 0 && self.rows.is_empty() {
            return Ok(());
        }
        let mut local: Value = serde_json::from_str(&attributes::read_sheet(c, p)?).map_err(err)?;
        let fields = local["fields"].as_array_mut().ok_or(INVALID)?;
        let mut changed = false;
        for f in self.fields {
            let incoming = json!(f);
            if fields.contains(&incoming) {
                continue;
            }
            if fields.len() >= 40
                || fields.iter().any(|v| {
                    v["id"] == f.id
                        || v["name"].as_str().is_some_and(|s| {
                            s.trim().to_lowercase() == f.name.trim().to_lowercase()
                        })
                })
            {
                r.conflict(&f.name);
                return Ok(());
            }
            fields.push(incoming);
            changed = true;
        }
        let rows = local["rows"].as_object_mut().ok_or(INVALID)?;
        if self.rows.is_empty() {
            if changed {
                r.ready = 1
            } else {
                r.same = 1
            }
        }
        for (old, row) in self.rows {
            let doc = docs.get(&old, &row.hash).ok_or(INVALID)?;
            if let Some(current) = rows.get(&doc.id) {
                let normalized: Row = serde_json::from_value(current.clone()).map_err(err)?;
                if json!(normalized) == json!(row) {
                    r.same += 1
                } else {
                    r.conflict(&doc.title)
                }
            } else {
                r.ready += 1;
                rows.insert(doc.id.clone(), json!(row));
            }
        }
        let encoded = local.to_string();
        if encoded.len() > 32 * 1024 * 1024 {
            return Err(LIMIT.into());
        }
        if write && r.ready > 0 {
            c.execute(
                "INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)",
                [format!("inkstone.attributes.v1:{p}"), encoded],
            )
            .map_err(err)?;
        }
        Ok(())
    }
}

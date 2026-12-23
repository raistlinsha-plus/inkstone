//! Consent applies to one exact field definition in this space, never to
//! entity merges. All evidence below is reconstructed on the native side.
use super::*;
use serde_json::{json, Value};

const RETRY: &str =
    "字段、属性或依据已变化，请重新预览。Fields, properties or evidence changed. Preview again.";

pub(super) fn binding(
    space: &str,
    sheet: &Value,
    schema: &Schema,
    field: &str,
    target: &str,
) -> Option<Binding> {
    let mut columns = sheet["fields"]
        .as_array()?
        .iter()
        .filter(|p| p["id"] == field);
    let p = columns.next()?;
    let f = schema.fields.iter().find(|f| f.id == target)?;
    if columns.next().is_some()
        || f.many
        || f.identity
        || f.temporal
        || !matches!(f.kind.as_str(), "number" | "date" | "text")
        || !(p["kind"] == f.kind || p["kind"] == "text")
        || p["name"].as_str()?.trim().is_empty()
        || (f.kind == "number" && f.unit.is_empty())
    {
        return None;
    }
    let keys: Vec<_> = schema
        .fields
        .iter()
        .filter(|k| k.from == f.from && k.identity)
        .collect();
    let digest = files::hash(
        serde_json::to_vec(&(
            "v1",
            space,
            field,
            &p["name"],
            &p["kind"],
            &p["hint"],
            &p["options"],
            f,
            keys,
        ))
        .ok()?,
    );
    Some(Binding {
        field: field.into(),
        target: target.into(),
        digest,
    })
}

fn exact(g: &Graph, sheet: &Value, space: &str, b: &Binding) -> bool {
    binding(space, sheet, &g.schema, &b.field, &b.target).as_ref() == Some(b)
}

// Return a complete identity only for a unique, unaliased subject. Initial
// mapping can use local key lines. After a change require previously reviewed
// keys, or an explicit project code at the end of an unchanged typed name.
pub(super) fn anchor(g: &Graph, f: &Fact, proposal: bool) -> Option<(String, Vec<String>)> {
    let e = g.entities.iter().find(|e| e.id == f.subject)?;
    if !e.aliases.is_empty() || !f.date.is_empty() || !f.object.is_empty() {
        return None;
    }
    let mut parts = vec![];
    for k in g
        .schema
        .fields
        .iter()
        .filter(|p| p.from == e.kind && p.identity)
    {
        let mut keys = g
            .facts
            .iter()
            .filter(|a| a.doc == f.doc && a.subject == f.subject && a.predicate == k.id);
        let Some(a) = keys.next() else {
            if k.id == "domain-pid" && e.kind == "项目" && heading_code(&e.name).is_some() {
                continue;
            }
            return None;
        };
        if keys.next().is_some()
            || !(a.status == "accepted" || proposal && a.method == "local" && a.status == "pending")
            || !matches!(a.method.as_str(), "local" | "sheet")
            || a.value.trim().is_empty()
            || !a.date.is_empty()
            || a.hash != f.hash
            || g.facts.iter().any(|b| {
                b.id != a.id
                    && b.predicate == a.predicate
                    && b.value == a.value
                    && b.subject != a.subject
            })
        {
            return None;
        }
        parts.push(a.value.clone());
    }
    if parts.is_empty() {
        if e.kind != "项目" {
            return None;
        }
        let id = heading_code(&e.name)?;
        if g.entities.iter().any(|other| {
            other.id != e.id && other.kind == e.kind && heading_code(&other.name) == Some(id)
        }) {
            return None;
        }
        parts.push(id.into());
    }
    Some((e.name.clone(), parts))
}
fn heading_code(name: &str) -> Option<&str> {
    let raw = name.strip_suffix([')', '）'])?;
    let (_, id) = raw.rsplit_once(['(', '（'])?;
    (id.len() <= 48
        && id.contains('-')
        && id.chars().any(|c| c.is_ascii_alphabetic())
        && id.chars().any(|c| c.is_ascii_digit())
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
    .then_some(id)
}

pub(super) fn single(g: &Graph, f: &Fact, input: &Input) -> bool {
    !input.partial
        && input.text.lines().filter(|l| *l == f.quote).count() == 1
        && g.facts
            .iter()
            .filter(|b| b.doc == f.doc && b.predicate == f.predicate)
            .count()
            == 1
        && g.facts
            .iter()
            .all(|b| b.subject != f.subject || b.predicate != f.predicate || b.id == f.id)
        && validate::supported(g, f, input)
}
fn raw_value<'a>(sheet: &Value, b: &Binding, f: &'a Fact) -> Option<&'a str> {
    let p = sheet["fields"]
        .as_array()?
        .iter()
        .find(|p| p["id"] == b.field)?;
    let (key, value) = f.quote.trim().split_once([':', '：'])?;
    let key = key
        .trim()
        .trim_start_matches(
            ["- ", "+ ", "* "]
                .iter()
                .find(|s| key.starts_with(**s))
                .copied()
                .unwrap_or(""),
        )
        .trim_matches('*')
        .trim();
    let value = value.trim().trim_matches('*').trim();
    (!value.is_empty()
        && value.chars().count() <= 256
        && key.eq_ignore_ascii_case(p["name"].as_str()?))
    .then_some(value)
}
fn row_matches(sheet: &Value, doc: &str) -> bool {
    let row = &sheet["rows"][doc];
    let Some(fields) = sheet["fields"].as_array() else {
        return false;
    };
    let signature: Vec<_> = fields
        .iter()
        .map(|p| json!([p["id"], p["kind"], p["options"], p["hint"]]))
        .collect();
    row["partial"] == false
        && row["schema"]
            .as_str()
            .and_then(|s| serde_json::from_str::<Value>(s).ok())
            == Some(Value::Array(signature))
}
pub(super) fn cell_matches(sheet: &Value, b: &Binding, f: &Fact) -> bool {
    let row = &sheet["rows"][&f.doc];
    let cell = &row["cells"][&b.field];
    row_matches(sheet, &f.doc)
        && row["hash"] == f.hash
        && cell["hash"] == f.hash
        && cell["origin"] == "local"
        && mapping::locked_hits(cell, &b.field).is_some_and(|hits| {
            hits.len() == 1
                && hits[0]["line"] == f.line
                && raw_value(sheet, b, f).is_some_and(|v| hits[0]["value"] == v)
        })
}

pub(super) fn verify_mapping(
    state: &AppState,
    c: &Connection,
    space: &str,
    revision: Option<&str>,
    g: &Graph,
    reused: &[String],
) -> Result<(), String> {
    if g.schema.bindings.is_empty() && reused.is_empty() {
        return Ok(());
    }
    let old = store::read(c, space)?.1;
    let added: Vec<_> = g
        .schema
        .bindings
        .iter()
        .filter(|b| !old.schema.bindings.contains(b))
        .collect();
    if added.is_empty() && reused.is_empty() {
        return Ok(());
    }
    let sheet: Value =
        serde_json::from_str(&mapping::verify_revision(c, space, revision.ok_or(RETRY)?)?)
            .map_err(err)?;
    if added.into_iter().any(|b| !exact(g, &sheet, space, b)) || reused.len() > 3000 {
        return Err(RETRY.into());
    }
    let requested: HashSet<_> = reused.iter().collect();
    let mut groups: HashMap<&str, Vec<&Fact>> = HashMap::new();
    for f in g.facts.iter().filter(|f| requested.contains(&f.id)) {
        groups.entry(&f.doc).or_default().push(f);
    }
    if groups.values().map(Vec::len).sum::<usize>() != reused.len() {
        return Err(RETRY.into());
    }
    let rules: Vec<_> = g
        .schema
        .bindings
        .iter()
        .filter(|b| exact(g, &sheet, space, b))
        .map(|b| mapping::Rule {
            field: b.field.clone(),
            target: b.target.clone(),
        })
        .collect();
    for (doc, facts) in groups {
        let input = service::read_input(state, space, doc, true)?;
        let candidates = mapping::rows(g, &input, &sheet["rows"][doc], &rules);
        for f in facts {
            if !candidates.iter().any(|p| p.matches(f))
                || !single(g, f, &input)
                || !g
                    .schema
                    .bindings
                    .iter()
                    .any(|b| b.target == f.predicate && cell_matches(&sheet, b, f))
                || old.facts.iter().any(|o| o.id == f.id)
                || g.entities
                    .iter()
                    .any(|e| e.id == f.subject && !e.aliases.is_empty())
            {
                return Err(RETRY.into());
            }
        }
    }
    Ok(())
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(deny_unknown_fields)]
pub(crate) struct Updates {
    revision: String,
    pub(super) ids: Vec<String>,
}
impl Updates {
    pub(super) fn visible(mut self, ids: &HashSet<&String>) -> Option<Self> {
        self.ids.retain(|id| ids.contains(id));
        (!self.ids.is_empty()).then_some(self)
    }
}

fn next_value<'a>(g: &Graph, sheet: &Value, b: &Binding, f: &'a Fact) -> Option<&'a str> {
    let field = g.schema.fields.iter().find(|p| p.id == b.target)?;
    let value = raw_value(sheet, b, f)?;
    (extract::normalized(field, value, None).as_deref() == Some(f.value.as_str())
        && (field.kind != "number" || value.ends_with(&field.unit)))
    .then_some(value)
}

fn same_identity(
    old: &Graph,
    previous: &Fact,
    scan: &Graph,
    current: &Fact,
    input: &Input,
) -> bool {
    let Some(proposed) = anchor(scan, current, true) else {
        return false;
    };
    if let Some(prior) = anchor(old, previous, false) {
        return proposed == prior;
    }
    // A mapping may contain only a budget column. If the old graph has no
    // identity column, prove the current key was already in that source by
    // reproducing its exact original digest with the one old line restored.
    if previous.method != "sheet"
        || current.line != previous.line
        || previous.doc != current.doc
        || !old
            .entities
            .iter()
            .any(|e| e.id == previous.subject && e.name == proposed.0 && e.aliases.is_empty())
        || old.facts.iter().any(|f| {
            f.doc == previous.doc
                && f.subject == previous.subject
                && old
                    .schema
                    .fields
                    .iter()
                    .any(|k| k.identity && k.id == f.predicate)
        })
    {
        return false;
    }
    let mut lines: Vec<_> = input.text.split('\n').collect();
    let Some(line) = lines.get_mut(current.line.wrapping_sub(1)) else {
        return false;
    };
    if *line != current.quote {
        return false;
    }
    *line = &previous.quote;
    files::hash(lines.join("\n")) == previous.hash
}

pub(super) fn updates<'a>(
    state: &AppState,
    c: &Connection,
    space: &str,
    old: &Graph,
    scans: impl Iterator<Item = (&'a String, &'a Graph)>,
) -> Result<Option<Updates>, String> {
    if old.schema.bindings.is_empty() {
        return Ok(None);
    }
    let encoded = crate::attributes::read_sheet(c, space)?;
    let sheet: Value = serde_json::from_str(&encoded).map_err(err)?;
    let valid: Vec<_> = old
        .schema
        .bindings
        .iter()
        .filter(|b| exact(old, &sheet, space, b))
        .collect();
    let mut ids = vec![];
    for (doc, scan) in scans {
        if valid.is_empty() {
            break;
        }
        let input = service::read_input(state, space, doc, true)?;
        for b in &valid {
            let mut before = old
                .facts
                .iter()
                .filter(|f| &f.doc == doc && f.predicate == b.target);
            let Some(prev) = before.next() else {
                continue;
            };
            if before.next().is_some()
                || prev.status != "accepted"
                || !matches!(prev.method.as_str(), "sheet" | "local")
                || !cell_matches(&sheet, b, prev)
                || next_value(old, &sheet, b, prev).is_none()
                || old.facts.iter().any(|f| {
                    f.id != prev.id && f.subject == prev.subject && f.predicate == prev.predicate
                })
            {
                continue;
            }

            let Some(next) = scan.facts.iter().find(|f| f.predicate == b.target) else {
                continue;
            };
            if !matches!(next.status.as_str(), "pending" | "accepted")
                || next.hash != input.hash
                || next.method != "local"
                || !same_identity(old, prev, scan, next, &input)
                || next_value(scan, &sheet, b, next).is_none()
                || !single(scan, next, &input)
            {
                continue;
            }
            ids.push(next.id.clone());
        }
    }
    Ok((!ids.is_empty()).then(|| Updates {
        revision: files::hash(&encoded),
        ids,
    }))
}

// The undo token is scoped to the current project, exact post-save revisions
// and app process. No unredacted previous evidence is sent to the renderer or
// persisted in an extra table. A second edit invalidates the token.
struct Undo {
    data: std::path::PathBuf,
    space: String,
    graph_rev: String,
    sheet_rev: String,
    prior: Graph,
    sheet: String,
    docs: Vec<String>,
    saved_at: std::time::Instant,
}
static LAST: std::sync::Mutex<Option<Undo>> = std::sync::Mutex::new(None);

#[allow(clippy::too_many_arguments)]
pub(super) fn commit(
    state: &AppState,
    c: &mut Connection,
    space: &str,
    rev: &str,
    g: &Graph,
    docs: &[String],
    request: &Updates,
    approved: Option<Updates>,
) -> Result<String, String> {
    let approved = approved.ok_or(RETRY)?;
    let wanted: HashSet<_> = request.ids.iter().collect();
    if request.revision != approved.revision
        || wanted.is_empty()
        || wanted.len() != request.ids.len()
        || wanted.iter().any(|id| !approved.ids.contains(id))
    {
        return Err(RETRY.into());
    }
    let before = mapping::verify_revision(c, space, &request.revision)?;
    let mut sheet: Value = serde_json::from_str(&before).map_err(err)?;
    let (old_rev, prior) = store::read(c, space)?;
    if old_rev != rev {
        return Err(RETRY.into());
    }
    for id in wanted {
        let f = g
            .facts
            .iter()
            .find(|f| &f.id == id && f.status == "accepted")
            .ok_or(RETRY)?;
        let b = g
            .schema
            .bindings
            .iter()
            .find(|b| b.target == f.predicate)
            .ok_or(RETRY)?;
        let input = service::read_input(state, space, &f.doc, true)?;
        let old = prior
            .facts
            .iter()
            .find(|o| o.doc == f.doc && o.predicate == f.predicate)
            .ok_or(RETRY)?;
        if !exact(g, &sheet, space, b)
            || !single(g, f, &input)
            || input.hash != f.hash
            || !docs.contains(&f.doc)
            || !same_identity(&prior, old, g, f, &input)
        {
            return Err(RETRY.into());
        }
        let value = next_value(g, &sheet, b, f).ok_or(RETRY)?;
        let row = &mut sheet["rows"][&f.doc];
        row["hash"] = json!(&f.hash);
        let cell = &mut row["cells"][&b.field];
        cell["accepted"] = json!(value);
        cell["hits"] = json!([{"field":b.field,"line":f.line,"value":value}]);
        cell["hash"] = json!(&f.hash);
    }
    let mut log = sheet["changes"].as_array().cloned().unwrap_or_default();
    log.insert(
        0,
        json!(format!(
            "图谱联动核对 · {} · {}",
            request.ids.len(),
            chrono::DateTime::<chrono::Utc>::from_timestamp_millis(
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_millis() as i64
            )
            .unwrap_or_default()
            .to_rfc3339()
        )),
    );
    log.truncate(50);
    sheet["changes"] = Value::Array(log);
    let after = sheet.to_string();
    service::current(state, space)?;
    let mut last = LAST.lock().map_err(err)?;
    let new_rev = store::write_transaction(
        c,
        space,
        rev,
        g,
        None,
        Some(docs),
        Some((&request.revision, &after)),
    )?;
    *last = Some(Undo {
        data: state.data_dir.clone(),
        space: space.into(),
        graph_rev: new_rev.clone(),
        sheet_rev: files::hash(&after),
        prior,
        sheet: before,
        docs: docs.to_vec(),
        saved_at: std::time::Instant::now(),
    });
    // Drop the in-memory snapshot even when the window has been closed.
    if let Ok(handle) = tokio::runtime::Handle::try_current() {
        let saved = new_rev.clone();
        handle.spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(600)).await;
            if let Ok(mut slot) = LAST.lock() {
                if slot.as_ref().is_some_and(|u| u.graph_rev == saved) {
                    *slot = None;
                }
            }
        });
    }
    Ok(new_rev)
}

pub(super) fn undo(
    state: &AppState,
    c: &mut Connection,
    space: &str,
    expected: &str,
) -> Result<(), String> {
    let mut last = LAST.lock().map_err(err)?;
    let u = last.as_ref().ok_or(RETRY)?;
    if u.space != space || state.data_dir != u.data || u.saved_at.elapsed().as_secs() > 600 {
        return Err(RETRY.into());
    }
    let ws = service::current(state, space)?;
    let (rev, current) = store::read(c, space)?;
    // A partial refresh may leave other stale sources hidden in the client's
    // projection. Validate both the raw write and the visible revision.
    if rev != u.graph_rev || service::availability(c, &ws, space, &rev, &current)?.0 != expected {
        return Err(RETRY.into());
    }
    for doc in &u.docs {
        let input = service::read_input(state, space, doc, true)?;
        if !current
            .sources
            .iter()
            .any(|s| s.doc == *doc && s.hash == input.hash)
        {
            return Err(RETRY.into());
        }
    }
    // Returning the original stale graph also restores its original hashes.
    // The normal projection will exclude it until a new refresh is accepted.
    store::write_transaction(
        c,
        space,
        &rev,
        &u.prior,
        None,
        Some(&u.docs),
        Some((&u.sheet_rev, &u.sheet)),
    )?;
    *last = None;
    Ok(())
}

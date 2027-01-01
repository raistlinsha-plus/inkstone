//! Portable Work is an inert projection, never a copy of the executable journal.
//! Exclude external requests, connection data, model configuration, command logs,
//! action tokens, filesystem handles, queues, reminders and template shares.
use super::*;
use std::collections::BTreeMap;

pub(super) const ENTRY: &str = "work-archive.v1.json";
const LIVE: &str = "work-runs.sqlite3";
const INVALID: &str = "工作存档格式无效，请重新检查备份。";
const LARGE: &str = "工作存档超过 128 MiB，请先取消勾选工作记录。";

#[derive(Default, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Options {
    pub history: bool,
    pub templates: bool,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Archive {
    history: Option<Vec<Turn>>,
    templates: Option<Vec<Template>>,
}

// These narrow types project local JSON directly. Future additions to the live
// schema do not appear here. When reading a portable archive, compare canonical
// bytes as well, to reject unrecognised or injected fields at every depth.
#[derive(Serialize, Deserialize)]
struct Template {
    name: String,
    steps: String,
    format: String,
}
#[derive(Deserialize)]
struct LocalRecord {
    run: Turn,
    grant: String,
    #[serde(default)]
    changes: Changes,
}
#[derive(Default, Deserialize)]
struct Changes {
    latest: BTreeMap<String, Edit>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Turn {
    created: u64,
    goal: String,
    answer: String,
    status: String,
    #[serde(default, skip_serializing)]
    outcome: String,
    #[serde(default, skip_serializing)]
    error: String,
    #[serde(default)]
    items: Vec<Action>,
    #[serde(default)]
    evidence: Vec<Source>,
    #[serde(default)]
    receipts: Vec<Receipt>,
    #[serde(default)]
    edits: Vec<Edit>,
    #[serde(default, skip_serializing)]
    external: String,
}
#[derive(Serialize, Deserialize)]
struct Action {
    kind: String,
    #[serde(flatten)]
    fields: Fields,
    state: String,
    #[serde(default)]
    references: Vec<usize>,
}
#[derive(Serialize, Deserialize)]
struct Receipt {
    tool: String,
    state: String,
}
#[derive(Serialize, Deserialize)]
struct Edit {
    before: Fields,
    after: Fields,
    reversal: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    basis: Option<SourceReceipt>,
}
#[derive(Serialize, Deserialize)]
struct SourceReceipt {
    label: String,
    version: String,
    #[serde(default)]
    quote: String,
}
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Fields {
    title: String,
    body: String,
    start: String,
    end: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Source {
    id: usize,
    label: String,
    #[serde(default)]
    document_id: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    quotes: Vec<Quote>,
}
#[derive(Serialize, Deserialize)]
struct Quote {
    line: usize,
    text: String,
}

fn private_bytes(data: &Path) -> Result<Option<Vec<u8>>, String> {
    let file = data.join(ENTRY);
    match file.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Ok(m) if m.is_file() && m.len() <= MAX_FILE => (),
        _ => return Err(INVALID.into()),
    }
    let mut bytes = Vec::new();
    File::open(file)
        .map_err(err)?
        .take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    Ok(Some(bytes))
}
fn encode(work: &Archive) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(work).map_err(err)?;
    if bytes.len() as u64 > MAX_FILE {
        return Err(LARGE.into());
    }
    Ok(bytes)
}
fn decode(bytes: &[u8]) -> Result<Archive, String> {
    if bytes.len() as u64 > MAX_FILE {
        return Err(LARGE.into());
    }
    let work: Archive = serde_json::from_slice(bytes).map_err(|_| INVALID)?;
    if work.history.is_none() && work.templates.is_none() || encode(&work)? != bytes {
        return Err(INVALID.into());
    }
    for t in work.templates.iter().flatten() {
        if [(&t.name, 60), (&t.steps, 2400), (&t.format, 500)]
            .iter()
            .any(|(s, max)| s.trim().is_empty() || s.contains('\0') || s.chars().count() > *max)
        {
            return Err(INVALID.into());
        }
    }
    for h in work.history.iter().flatten() {
        if h.created >= 253402300800000
            || h.goal.trim().is_empty()
            || h.goal.chars().count() > 8000
            || h.status.len() > 64
            || h.edits
                .iter()
                .filter_map(|e| e.basis.as_ref())
                .any(|b| b.quote.chars().count() > 400 || b.version.len() > 128)
            || h.evidence
                .iter()
                .any(|s| s.document_id.len() > 128 || s.version.len() > 128)
        {
            return Err(INVALID.into());
        }
    }
    Ok(work)
}

fn read_rows<T: for<'a> Deserialize<'a>>(
    c: &Connection,
    sql: &str,
    mut add: impl FnMut(T) -> Result<(), String>,
) -> Result<(), String> {
    let mut q = c.prepare(sql).map_err(err)?;
    let mut rows = q.query([]).map_err(err)?;
    while let Some(row) = rows.next().map_err(err)? {
        let raw = row.get_ref(0).map_err(err)?.as_str().map_err(err)?;
        if raw.len() as u64 > MAX_FILE {
            return Err(LARGE.into());
        }
        let parsed = serde_json::from_str(raw)
            .map_err(|_| "工作记录暂时无法读取。请先核对原记录，或取消勾选工作存档。")?;
        add(parsed)?;
    }
    Ok(())
}

pub(super) fn export(data: &Path, options: Options) -> Result<Option<Vec<u8>>, String> {
    if !options.history && !options.templates {
        return Ok(None);
    }
    // A restored archive can itself be backed up, even before a new local
    // journal exists. Never reactivate its records or insert them into runs.
    let restored = private_bytes(data)?
        .map(|b| decode(&b))
        .transpose()?
        .unwrap_or_default();
    let mut work = Archive {
        history: options
            .history
            .then(|| restored.history.unwrap_or_default()),
        templates: options
            .templates
            .then(|| restored.templates.unwrap_or_default()),
    };
    let path = data.join(LIVE);
    match path.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return encode(&work).map(Some),
        Ok(m) if m.is_file() => (),
        _ => return Err("工作记录库必须是普通文件。".into()),
    }
    let mut db = open_snapshot_db(&path)?;
    let tx = db.transaction().map_err(err)?;
    let mut size = encode(&work)?.len() as u64;
    if let Some(turns) = &mut work.history {
        read_rows(
            &tx,
            "SELECT record FROM runs WHERE owner='' ORDER BY updated,id",
            |rec: LocalRecord| {
                let mut turn = rec.run;
                if rec.grant.is_empty() && turn.external.is_empty() {
                    // A finished model call is not proof that work was done.
                    if turn.status == "done" {
                        turn.status = match turn.outcome.as_str() {
                            "partial" => "partial",
                            "stopped" => "stopped",
                            "verified" | "answered" | "executed" if turn.error.is_empty() => {
                                &turn.outcome
                            }
                            _ => "unverified",
                        }
                        .to_owned();
                    }
                    for item in &mut turn.items {
                        if !matches!(item.kind.as_str(), "task" | "event" | "report") {
                            item.fields.body.clear();
                        }
                    }
                    turn.edits = rec.changes.latest.into_values().collect();
                    size += serde_json::to_vec(&turn).map_err(err)?.len() as u64;
                    if size > MAX_FILE {
                        return Err(LARGE.into());
                    }
                    turns.push(turn);
                }
                Ok(())
            },
        )?;
        turns.sort_by_key(|r| std::cmp::Reverse(r.created));
    }
    if let Some(templates) = &mut work.templates {
        let available: bool = tx
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='work_recipes')",
                [],
                |row|row.get(0),
            )
            .map_err(err)?;
        if available {
            read_rows(
                &tx,
                "SELECT recipe FROM work_recipes ORDER BY id",
                |t: Template| {
                    size += serde_json::to_vec(&t).map_err(err)?.len() as u64;
                    if size > MAX_FILE {
                        return Err(LARGE.into());
                    }
                    templates.push(t);
                    Ok(())
                },
            )?;
        }
    }
    encode(&work).map(Some)
}

pub(super) fn counts(data: &Path, m: &Manifest) -> Result<(Option<usize>, Option<usize>), String> {
    if !m.files.iter().any(|e| e.path == ENTRY) {
        return Ok((None, None));
    }
    let bytes = private_bytes(data)?.ok_or(INVALID)?;
    let a = decode(&bytes)?;
    Ok((a.history.map(|v| v.len()), a.templates.map(|v| v.len())))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Location {
    path: String,
    manifest_hash: String,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    runs: usize,
    templates: usize,
    turn: Option<Turn>,
    template: Option<Template>,
    origins: Vec<&'static str>,
}
fn from_zip(location: &Location) -> Result<(Archive, Manifest), String> {
    let mut zip = ZipArchive::new(File::open(&location.path).map_err(err)?).map_err(err)?;
    let (m, raw) = read_manifest(&mut zip)?;
    if files::hash(&raw) != location.manifest_hash || m.format != 5 {
        return Err("备份已更换，请重新校验。".into());
    }
    // The complete package was already validated. Revalidate this exact
    // manifest and entry on each page, without re-extracting the whole library.
    let expected = m.files.iter().find(|e| e.path == ENTRY).ok_or(INVALID)?;
    let mut bytes = Vec::new();
    zip.by_name(ENTRY)
        .map_err(err)?
        .take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(err)?;
    if bytes.len() as u64 != expected.size || files::hash(&bytes) != expected.sha256 {
        return Err("工作存档已变化，请重新校验。".into());
    }
    Ok((decode(&bytes)?, m))
}
fn view(
    data: &Path,
    location: Option<Location>,
    templates: bool,
    index: usize,
) -> Result<Page, String> {
    let (archive, manifest) = if let Some(l) = location {
        let (a, m) = from_zip(&l)?;
        (a, Some(m))
    } else {
        let bytes = private_bytes(data)?
            .ok_or("当前资料库没有已恢复的工作存档。可在下方选择备份包并校验。")?;
        (decode(&bytes)?, None)
    };
    let turns = archive.history.unwrap_or_default();
    let recipes = archive.templates.unwrap_or_default();
    let mut page = Page {
        runs: turns.len(),
        templates: recipes.len(),
        turn: None,
        template: None,
        origins: Vec::new(),
    };
    if templates || turns.is_empty() {
        page.template = recipes.into_iter().nth(index);
    } else {
        page.turn = turns.into_iter().nth(index);
    }
    if let Some(turn) = &page.turn {
        // Never link by title. These labels refer to the archived version only,
        // not to today's status of an external site or an edited document.
        let by_id: HashMap<_, _> = manifest
            .iter()
            .flat_map(|m| m.files.iter())
            .filter_map(|entry| {
                let path = entry.path.strip_prefix("library/projects/")?;
                let mut parts = path.split('/');
                let _project = parts.next()?;
                if parts.next()? != "documents" {
                    return None;
                }
                let id = parts.next()?;
                let _file = parts.next()?;
                parts.next().is_none().then_some((id, &entry.sha256))
            })
            .collect();
        let catalog = if manifest.is_none() && !turn.evidence.is_empty() {
            open_snapshot_db(&data.join("library/catalog.sqlite3")).ok()
        } else {
            None
        };
        for s in &turn.evidence {
            let state = if s.document_id.is_empty() || s.version.is_empty() {
                "excerpt"
            } else if manifest.is_some() {
                match by_id.get(s.document_id.as_str()) {
                    Some(hash) if **hash == s.version => "match",
                    Some(_) => "changed",
                    None => "missing",
                }
            } else {
                match catalog.as_ref().and_then(|c| {
                    let doc = library::get_with_connection(c, &s.document_id).ok()?;
                    if doc.status != "ready" {
                        return None;
                    }
                    let root = library::existing_project_root(c, data, &doc.project_id).ok()?;
                    let path = files::resolve(&root, &doc.path, false).ok()?;
                    files::read_text(&path).ok()
                }) {
                    Some(text) if files::hash(&text) == s.version => "match",
                    Some(_) => "changed",
                    None => "missing",
                }
            };
            page.origins.push(state);
        }
    }
    Ok(page)
}

#[tauri::command]
pub async fn library_backup_work(
    state: tauri::State<'_, crate::AppState>,
    archive: Option<Location>,
    templates: bool,
    index: usize,
) -> Result<Page, String> {
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || view(&data, archive, templates, index))
        .await
        .map_err(err)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;
    fn fixture(data: &Path) -> Connection {
        let doc = library::create_document(data, "inbox", "new.md", "改期到周四").unwrap();
        let c = Connection::open(data.join(LIVE)).unwrap();
        c.execute_batch(
            "CREATE TABLE runs(id TEXT PRIMARY KEY, updated INTEGER,owner TEXT,record TEXT);
        CREATE TABLE work_recipes(id TEXT PRIMARY KEY,recipe TEXT);",
        )
        .unwrap();
        let record = json!({
            "run":{"goal":"报名安排","answer":"改期到周四","created":1720000000000u64,"status":"applying",
                "auto":["task"],"full":true,"log":["DO-NOT-CARRY"],"destination":{"binding":"SENSITIVE"},
                "items":[{"kind":"task","state":"done","title":"通知","body":"逐项确认","receipt":"DO-NOT-CARRY"},
                    {"kind":"desktop","state":"pending","title":"起草","body":"DO-NOT-CARRY"}],
                "receipts":[{"tool":"move","state":"verified","target":"DO-NOT-CARRY","actionId":"SENSITIVE"}],
                "evidence":[{"id":1,"label":"确认函","documentId":doc.id,"version":files::hash("改期到周四"),
                    "root":"DO-NOT-CARRY","path":"DO-NOT-CARRY","quotes":[{"line":1,"text":"改期到周四"}]},
                    {"id":2,"label":"已移除","documentId":"missing","version":"v2"}]
            },
            "changes":{"latest":{"SENSITIVE":{"before":{"title":"旧"},"after":{"title":"新"},"restore":"DO-NOT-CARRY","reversal":false,
                "basis":{"label":"原件","version":"v1","quote":"改期到周四","path":"DO-NOT-CARRY"}}}},
            "session":"DO-NOT-CARRY","grant":"","pending_action":"DO-NOT-CARRY"
        });
        c.execute(
            "INSERT INTO runs VALUES('1',10,'',?1)",
            [record.to_string()],
        )
        .unwrap();
        c.execute(
            "INSERT INTO runs VALUES('2',11,'connection',?1)",
            [json!({"run":{"goal":"DO-NOT-CARRY"}}).to_string()],
        )
        .unwrap();
        c.execute("INSERT INTO work_recipes VALUES('1',?1)",[json!({"name":"每周例会","steps":"核实时间","format":"清单","remindAt":110,"share":["DO-NOT-CARRY"]}).to_string()]).unwrap();
        c
    }
    #[test]
    fn four_scopes_restore_read_only_and_preserve_evidence_without_grants() {
        let data = tempdir().unwrap();
        let out = tempdir().unwrap();
        let _c = fixture(data.path());
        for (i, (history, templates)) in
            [(false, false), (true, false), (false, true), (true, true)]
                .into_iter()
                .enumerate()
        {
            let target = out.path().join(format!("backup-{i}.zip"));
            let restored = out.path().join(format!("restore-{i}"));
            let report =
                create_backup_with_options(data.path(), &target, Options { history, templates })
                    .unwrap();
            let checked = validate_backup(&target).unwrap();
            assert!(checked.valid);
            let expected = serde_json::to_value(&checked).unwrap();
            assert_eq!(
                expected["coverage"]["workRuns"],
                json!(history.then_some(1))
            );
            assert_eq!(
                expected["coverage"]["workTemplates"],
                json!(templates.then_some(1))
            );
            restore_verified_backup(&target, &restored, data.path(), &report.manifest_hash)
                .unwrap();
            assert!(!restored.join(LIVE).exists());
            if !history && !templates {
                assert!(!restored.join(ENTRY).exists());
                continue;
            }
            let raw = fs::read_to_string(restored.join(ENTRY)).unwrap();
            assert!(!raw.contains("DO-NOT-CARRY") && !raw.contains("SENSITIVE"));
            assert_eq!(raw.contains("报名安排"), history);
            assert_eq!(raw.contains("每周例会"), templates);
            assert_eq!(
                export(&restored, Options { history, templates })
                    .unwrap()
                    .unwrap(),
                raw.as_bytes()
            );
            let from = view(
                data.path(),
                Some(Location {
                    path: target.display().to_string(),
                    manifest_hash: report.manifest_hash,
                }),
                false,
                0,
            )
            .unwrap();
            let local = view(&restored, None, false, 0).unwrap();
            assert_eq!(from.origins, local.origins);
            if history {
                assert_eq!(from.origins, vec!["match", "missing"]);
                let turn = local.turn.unwrap();
                assert_eq!(turn.edits[0].after.title, "新");
                assert_eq!(turn.edits[0].basis.as_ref().unwrap().quote, "改期到周四");
                assert_eq!(turn.items[0].fields.body, "逐项确认");
                assert!(turn.items[1].fields.body.is_empty());
            }
            if templates {
                assert_eq!(
                    view(&restored, None, true, 0)
                        .unwrap()
                        .template
                        .unwrap()
                        .steps,
                    "核实时间"
                );
            }
            assert!(!restored.join(LIVE).exists());
        }
    }

    #[test]
    fn archived_turns_preserve_uncertainty() {
        let data = tempdir().unwrap();
        let c = fixture(data.path());
        for (outcome, expected) in [
            ("partial", "partial"),
            ("", "unverified"),
            ("verified", "verified"),
        ] {
            c.execute(
                "UPDATE runs SET record=json_set(record, '$.run.status','done', '$.run.outcome',?) WHERE id='1'",
                [outcome],
            ).unwrap();
            let bytes = export(
                data.path(),
                Options {
                    history: true,
                    templates: false,
                },
            )
            .unwrap()
            .unwrap();
            let archive = decode(&bytes).unwrap();
            assert_eq!(archive.history.unwrap()[0].status, expected);
        }
    }

    #[test]
    fn detects_journal_changes_and_forged_or_replaced_archives() {
        let data = tempdir().unwrap();
        let out = tempdir().unwrap();
        let c = fixture(data.path());
        let dst = out.path().join("backup.zip");
        let options = Options {
            history: true,
            templates: true,
        };
        let changed = snapshot(data.path(), &dst, options, |p| {
            if p.file_name().unwrap() == ENTRY {
                c.execute("DELETE FROM work_recipes", []).unwrap();
            }
            Ok(())
        });
        assert!(changed.is_err() && !dst.exists());
        let mut doc: serde_json::Value =
            serde_json::from_slice(&export(data.path(), options).unwrap().unwrap()).unwrap();
        doc["history"][0]["auto"] = json!(["move"]);
        assert!(decode(&serde_json::to_vec(&doc).unwrap()).is_err());
        create_backup_with_options(data.path(), &dst, options).unwrap();
        assert!(view(
            data.path(),
            Some(Location {
                path: dst.display().to_string(),
                manifest_hash: "replaced".into()
            }),
            false,
            0
        )
        .is_err());
    }
}

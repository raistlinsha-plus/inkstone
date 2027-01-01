//! Resolve only receipt-bound or explicitly linked identities. Never look up a target by its title.
use super::*;
use crate::{calendar::global, documents, library, personal_tasks};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde_json::{value::RawValue, Value};
use std::collections::BTreeMap;

pub(super) const STALE: &str = "原件已更改，请重新对照。";
pub(super) const MAX_NOTE_BYTES: usize = 2 * 1024 * 1024;
const NOTE_ERR: &str = "请在原空间选取一行普通正文，先保存未完成的编辑。";
const EVENT_ERR: &str = "日程已移除、已结束或包含重复规则，请到日历核对。";
const TASK_ERR: &str = "任务已移除、已完成或包含重复规则，请到任务核对。";

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Doc {
    project: String,
    pub doc: String,
    pub path: String,
}
impl Doc {
    pub fn from_path(ctx: &Context, path: String) -> Res<Self> {
        let ws = ctx.ws.as_ref().ok_or(NOTE_ERR)?;
        let project = library::project_at_root(ctx.data, &ws.root).ok_or(NOTE_ERR)?;
        let (doc, _) = library::title_for(ctx.data, &ws.root, &path).ok_or(NOTE_ERR)?;
        Ok(Self { project, doc, path })
    }
    pub fn read(&self, ctx: &Context) -> Res<String> {
        let ws = ctx.ws.as_ref().ok_or(NOTE_ERR)?;
        let doc = library::get(ctx.data, &self.doc)?;
        if doc.status != "ready"
            || doc.path != self.path
            || doc.project_id != self.project
            || library::project_at_root(ctx.data, &ws.root).as_ref() != Some(&self.project)
            || crate::organization::is_archived(ctx.data, &self.project)?
        {
            return Err(NOTE_ERR.into());
        }
        let full = files::resolve(&ws.root, &self.path, false)?;
        if full != ws.root.join(&self.path)
            || full.metadata().map_err(|_| NOTE_ERR)?.len() > MAX_NOTE_BYTES as u64
        {
            return Err("请选择 2 MiB 以内的受管原文。".into());
        }
        let data = documents::read(ws, ctx.data, &self.path)?;
        if data.draft.is_some() || data.missing {
            return Err(NOTE_ERR.into());
        }
        Ok(data.content)
    }
}
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Note {
    pub doc: Doc,
    pub line: usize,
    pub hash: String,
    pub id: String,
}
impl Note {
    pub fn link(ctx: &Context, path: String, line: usize, hash: String) -> Res<Self> {
        let leaf = path.to_lowercase();
        if ![".md", ".txt", ".markdown"]
            .iter()
            .any(|e| leaf.ends_with(e))
            || [".board.md", ".mindmap.md"]
                .iter()
                .any(|e| leaf.ends_with(e))
        {
            return Err(NOTE_ERR.into());
        }
        let note = Self {
            doc: Doc::from_path(ctx, path)?,
            line,
            hash,
            id: uid(),
        };
        let text = note.doc.read(ctx)?;
        if files::hash(&text) != note.hash {
            return Err(STALE.into());
        }
        note.range(&text)?;
        Ok(note)
    }
    fn range(&self, text: &str) -> Res<std::ops::Range<usize>> {
        let start = if self.line == 1 {
            0
        } else {
            text.match_indices('\n')
                .nth(self.line.checked_sub(2).ok_or(NOTE_ERR)?)
                .ok_or(NOTE_ERR)?
                .0
                + 1
        };
        let line = text[start..].lines().next().ok_or(NOTE_ERR)?;
        let end = start + line.len();
        // Restrict both before and after to plain paragraphs. Reject metadata,
        // structural lines, code, tables and tasks rather than rewriting them.
        if line.trim().is_empty()
            || line.chars().count() > 3000
            || line.contains("<!--")
            || line.chars().any(|c| c.is_control() && c != '\t')
        {
            return Err(NOTE_ERR.into());
        }
        if !self.doc.path.to_lowercase().ends_with(".txt") {
            let mut para = false;
            let mut depth = 0;
            let mut inside = false;
            for (event, r) in Parser::new_ext(
                text,
                Options::ENABLE_TABLES
                    | Options::ENABLE_TASKLISTS
                    | Options::ENABLE_YAML_STYLE_METADATA_BLOCKS,
            )
            .into_offset_iter()
            {
                if r.start > end {
                    break;
                }
                match event {
                    Event::Start(Tag::Paragraph)
                        if depth == 0 && r.start <= start && r.end >= end =>
                    {
                        inside = true;
                        depth += 1;
                    }
                    Event::Start(_) => depth += 1,
                    Event::End(TagEnd::Paragraph) => {
                        inside = false;
                        depth -= 1;
                    }
                    Event::End(_) => depth -= 1,
                    Event::Text(_) if inside && r.start <= start && r.end >= end => para = true,
                    _ => {}
                }
            }
            if !para {
                return Err(NOTE_ERR.into());
            }
        }
        Ok(start..end)
    }
}

#[derive(Deserialize)]
struct EventBlock<'a> {
    #[serde(borrow)]
    events: Vec<&'a RawValue>,
}
fn events(text: &str) -> Res<Vec<&RawValue>> {
    let raw = text
        .strip_prefix("~~~calendar\n")
        .and_then(|s| s.strip_suffix("\n~~~\n"))
        .ok_or(EVENT_ERR)?;
    let block: EventBlock = serde_json::from_str(raw).map_err(|_| EVENT_ERR)?;
    Ok(block.events)
}
#[derive(Deserialize)]
struct Identity {
    id: String,
}
fn locate_event<'a>(text: &'a str, id: &str) -> Res<&'a str> {
    let mut found = None;
    for e in events(text)? {
        let ident: Identity = serde_json::from_str(e.get()).map_err(|_| EVENT_ERR)?;
        if ident.id == id && found.replace(e.get()).is_some() {
            return Err(EVENT_ERR.into());
        }
    }
    found.ok_or(EVENT_ERR.into())
}

pub(super) struct Live {
    pub fields: Fields,
    pub hash: String,
    pub previous: String,
    pub baseline: String,
    pub label: String,
    pub zone: String,
    object: Object,
}
enum Object {
    Task(String),
    Event(String),
    Paragraph(Note, String),
}
fn content_for_task(data: &Path, id: &str) -> Res<String> {
    let _guard = crate::maintenance::mutation(data)?;
    library::conn(data)?
        .query_row(
            "SELECT content FROM personal_tasks_v1 WHERE id=?1",
            [id],
            |row| row.get(0),
        )
        .map_err(|_| TASK_ERR.into())
}
fn event_map(raw: &str) -> Res<BTreeMap<String, Box<RawValue>>> {
    serde_json::from_str(raw).map_err(|_| EVENT_ERR.into())
}
fn canonical_event(raw: &str) -> Res<String> {
    serde_json::to_string(&event_map(raw)?).map_err(|_| EVENT_ERR.into())
}
fn event_key(raw: &str) -> Res<String> {
    Ok(files::hash(canonical_event(raw)?))
}
impl Live {
    pub fn read(ctx: &Context, r: &Record, key: &str) -> Res<Self> {
        if let Some(note) = r.changes.notes().find(|n| n.id == key) {
            let text = note.doc.read(ctx)?;
            let body = text[note.range(&text)?].to_string();
            return Ok(Self {
                fields: Fields {
                    body: body.clone(),
                    ..Default::default()
                },
                hash: files::hash(&text),
                previous: body,
                baseline: note.hash.clone(),
                label: format!("{} · L{}", note.doc.path, note.line),
                zone: String::new(),
                object: Object::Paragraph(note.clone(), text),
            });
        }
        if let Some(link) = r.changes.bindings.iter().find(|l| l.key == key) {
            let mut live = Self::personal(ctx, key)?;
            live.baseline = link.hash.clone();
            return Ok(live);
        }
        let n = r.ops.iter().position(|op| op == key).ok_or(CHANGED)?;
        let item = r
            .run
            .items
            .get(n)
            .filter(|it| it.state == "done")
            .ok_or(CHANGED)?;
        let mut live = Self::personal(ctx, &format!("{}:{key}", item.kind))?;
        live.baseline = match item.kind.as_str() {
            "task" => files::hash(effects::task(item, key)),
            "event" => event_key(&effects::event(item, key, &r.zone)?.to_string())?,
            _ => return Err(CHANGED.into()),
        };
        Ok(live)
    }
    pub(super) fn personal(ctx: &Context, key: &str) -> Res<Self> {
        let (kind, id) = key.split_once(':').ok_or(CHANGED)?;
        if uuid::Uuid::parse_str(id).is_err() {
            return Err(CHANGED.into());
        }
        match kind {
            "task" => Self::task(id.to_string(), content_for_task(ctx.data, id)?),
            "event" => {
                let doc = global::personal_calendar(ctx.data)?;
                Self::event(id.to_string(), locate_event(&doc.content, id)?)
            }
            _ => Err(CHANGED.into()),
        }
    }
    fn task(id: String, raw: String) -> Res<Self> {
        let rows = crate::calendar::tasks::rows(&raw);
        let row = rows.first().ok_or(TASK_ERR)?;
        if rows.len() != 1
            || row.id() != id
            || row.line_number() != 1
            || row.duplicate()
            || row.is_done()
            || !raw.starts_with("- [ ] ")
            || raw.contains("<!--inkstone-series:")
            || raw.contains("<!--inkstone-repeat")
            || raw.contains("<!--inkstone-recur")
        {
            return Err(TASK_ERR.into());
        }
        Ok(Self {
            fields: Fields {
                title: row.title().into(),
                start: row.date_field("due").unwrap_or_default().into(),
                ..Default::default()
            },
            label: row.title().into(),
            zone: String::new(),
            hash: files::hash(&raw),
            previous: raw,
            baseline: String::new(),
            object: Object::Task(id),
        })
    }
    fn event(id: String, raw: &str) -> Res<Self> {
        let e: Value = serde_json::from_str(raw).map_err(|_| EVENT_ERR)?;
        let all_day = e["allDay"].as_bool().ok_or(EVENT_ERR)?;
        if e["id"] != id
            || e["status"] != "planned"
            || e.as_object().is_none_or(|m| {
                m.keys().any(|k| {
                    let k = k.to_ascii_lowercase();
                    ["recurr", "repeat", "series", "rrule"]
                        .iter()
                        .any(|prefix| k.contains(prefix))
                })
            })
        {
            return Err(EVENT_ERR.into());
        }
        let zone = e["timeZone"]
            .as_str()
            .ok_or(EVENT_ERR)?
            .parse::<chrono_tz::Tz>()
            .map_err(|_| EVENT_ERR)?;
        let local = |k: &str| -> Res<String> {
            if all_day {
                return Ok(e[k].as_str().ok_or(EVENT_ERR)?.to_string());
            }
            let date = chrono::DateTime::parse_from_rfc3339(e[k].as_str().ok_or(EVENT_ERR)?)
                .map_err(|_| EVENT_ERR)?;
            let text = date
                .with_timezone(&zone)
                .format("%Y-%m-%dT%H:%M")
                .to_string();
            if effects::instant(&text, zone.name())? != date {
                return Err(EVENT_ERR.into());
            }
            Ok(text)
        };
        Ok(Self {
            fields: Fields {
                title: e["title"].as_str().ok_or(EVENT_ERR)?.into(),
                body: e["notes"].as_str().ok_or(EVENT_ERR)?.into(),
                start: local("start")?,
                end: local("end")?,
            },
            label: e["title"].as_str().ok_or(EVENT_ERR)?.into(),
            zone: zone.name().into(),
            hash: event_key(raw)?,
            previous: raw.into(),
            baseline: String::new(),
            object: Object::Event(id),
        })
    }
    pub fn unique_paragraph(&self) -> bool {
        matches!(&self.object, Object::Paragraph(_, text)
            if text.lines().filter(|line| *line == self.fields.body).take(2).count() == 1)
    }
    pub fn all_day(&self) -> bool {
        self.kind() == "event" && self.fields.start.len() == 10
    }
    pub(super) fn discover(ctx: &Context, r: &Record) -> Res<Vec<Candidate>> {
        let mut out = vec![];
        let mut collect = |id: &str, live: Self| {
            let kind = live.kind();
            if r.ops
                .iter()
                .zip(&r.run.items)
                .any(|(op, it)| op == id && it.kind == kind && it.state == "done")
            {
                return;
            }
            let key = format!("{kind}:{id}");
            if live.previous.len() > 65536 || r.changes.bindings.iter().any(|l| l.key == key) {
                return;
            }
            out.push(Candidate {
                key,
                kind: kind.into(),
                hash: live.hash,
                title: live.fields.title,
                start: live.fields.start,
                zone: live.zone,
            });
        };
        for t in personal_tasks::list(ctx.data)?.into_iter().rev() {
            if let Ok(live) = Self::task(t.id.clone(), t.content) {
                collect(&t.id, live);
            }
        }
        let calendar = global::personal_calendar(ctx.data)?;
        for raw in events(&calendar.content)?.into_iter().rev() {
            let identity: Identity = serde_json::from_str(raw.get()).map_err(|_| EVENT_ERR)?;
            if let Ok(live) = Self::event(identity.id.clone(), raw.get()) {
                collect(&identity.id, live);
            }
        }
        Ok(out)
    }
    pub fn kind(&self) -> &'static str {
        match &self.object {
            Object::Task(_) => "task",
            Object::Event(_) => "event",
            Object::Paragraph(..) => "note",
        }
    }
    pub fn encode(&self, f: &Fields, restore: Option<&str>) -> Res<(String, String)> {
        let raw = if let Some(content) = restore {
            content.to_string()
        } else {
            match &self.object {
                Object::Paragraph(_, _) => {
                    if !f.title.is_empty()
                        || !f.start.is_empty()
                        || !f.end.is_empty()
                        || f.body.contains(['\n', '\r'])
                    {
                        return Err(NOTE_ERR.into());
                    }
                    f.body.clone()
                }
                Object::Task(id) => {
                    let candidate = Item {
                        kind: "task".into(),
                        title: f.title.clone(),
                        body: f.body.clone(),
                        start: f.start.clone(),
                        end: f.end.clone(),
                        ..Default::default()
                    };
                    effects::validate(&[candidate], "UTC")?;
                    let (first, tail) = self
                        .previous
                        .split_once('\n')
                        .map_or((self.previous.as_str(), ""), |(a, b)| {
                            (a, &self.previous[self.previous.len() - b.len() - 1..])
                        });
                    let (_, metadata) =
                        first.rsplit_once("<!--inkstone-task:v1 ").ok_or(TASK_ERR)?;
                    let (json, rest) = metadata.split_once("-->").ok_or(TASK_ERR)?;
                    let mut meta: Value = serde_json::from_str(json).map_err(|_| TASK_ERR)?;
                    if meta["id"] != *id {
                        return Err(TASK_ERR.into());
                    }
                    if f.start.is_empty() {
                        meta.as_object_mut().ok_or(TASK_ERR)?.remove("due");
                    } else {
                        meta["due"] = f.start.clone().into();
                    }
                    let content = format!(
                        "- [ ] {} <!--inkstone-task:v1 {meta}-->{rest}{tail}",
                        f.title.trim()
                    );
                    let parsed = crate::calendar::tasks::rows(&content);
                    if parsed.len() != 1
                        || parsed[0].id() != id
                        || parsed[0].title() != f.title.trim()
                    {
                        return Err(TASK_ERR.into());
                    }
                    content
                }
                Object::Event(_) => {
                    let candidate = Item {
                        kind: "event".into(),
                        title: f.title.clone(),
                        body: f.body.clone(),
                        start: f.start.clone(),
                        end: f.end.clone(),
                        ..Default::default()
                    };
                    let mut e = event_map(&self.previous)?;
                    if self.all_day() {
                        let date = |s: &str| {
                            chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                                .ok()
                                .filter(|d| d.to_string() == s && !s.starts_with("0000"))
                                .ok_or(EVENT_ERR)
                        };
                        if date(&f.start)? >= date(&f.end)?
                            || f.title.trim().is_empty()
                            || f.title.chars().count() > 120
                            || f.title.chars().any(char::is_control)
                            || f.title.contains("<!--")
                            || f.body.chars().count() > 2000
                            || f.body.contains('\0')
                        {
                            return Err("请检查标题和日期。全天日程的结束日应晚于开始日。".into());
                        }
                    } else {
                        effects::validate(&[candidate], &self.zone)?;
                    }
                    // Keep all unrelated extension fields and exact original offsets.
                    for (k, before, after) in [
                        ("title", &self.fields.title, &f.title),
                        ("notes", &self.fields.body, &f.body),
                        ("start", &self.fields.start, &f.start),
                        ("end", &self.fields.end, &f.end),
                    ] {
                        if before == after {
                            continue;
                        }
                        let text = if matches!(k, "start" | "end") && !self.all_day() {
                            effects::instant(after, &self.zone)?.to_rfc3339()
                        } else {
                            after.to_owned()
                        };
                        e.insert(
                            k.into(),
                            serde_json::value::to_raw_value(&text).map_err(|_| EVENT_ERR)?,
                        );
                    }
                    serde_json::to_string(&e).map_err(|_| EVENT_ERR)?
                }
            }
        };
        match &self.object {
            Object::Paragraph(note, text) => {
                let mut next = text.clone();
                next.replace_range(note.range(text)?, &raw);
                // The resulting note must remain readable for verification and undo.
                if next.len() > MAX_NOTE_BYTES {
                    return Err("修改后文档将超过 2 MiB，请缩短这段文字。".into());
                }
                if next[note.range(&next)?] != raw {
                    return Err(NOTE_ERR.into());
                }
                Ok((files::hash(&next), next))
            }
            Object::Task(_) => Ok((files::hash(&raw), raw)),
            Object::Event(_) => Ok((event_key(&raw)?, raw)),
        }
    }
    pub fn write(&self, ctx: &Context, raw: String) -> Res<()> {
        match &self.object {
            Object::Paragraph(note, _) => {
                documents::save_if_clean(
                    ctx.ws.as_ref().ok_or(NOTE_ERR)?,
                    ctx.data,
                    &note.doc.path,
                    &raw,
                    &self.hash,
                )?;
            }
            Object::Task(id) => {
                personal_tasks::batch(
                    ctx.data,
                    &[personal_tasks::Change {
                        id: id.clone(),
                        expected_hash: self.hash.clone(),
                        content: raw,
                    }],
                )?;
            }
            Object::Event(id) => {
                let mut doc = global::personal_calendar(ctx.data)?;
                let current = locate_event(&doc.content, id)?;
                if event_key(current)? != self.hash {
                    return Err(STALE.into());
                }
                let start = current.as_ptr() as usize - doc.content.as_ptr() as usize;
                let range = start..start + current.len();
                doc.content.replace_range(range, &raw);
                global::update_personal(ctx.data, &doc.hash, &doc.content)?;
            }
        }
        Ok(())
    }
}

//! Resolve only receipt-bound identities. Never look up a target by its title.
use super::*;
use crate::{calendar::global, documents, library, personal_tasks};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde_json::{value::RawValue, Value};
use std::collections::BTreeMap;

pub(super) const STALE: &str = "原件已更改，请重新对照。";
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
            || full.metadata().map_err(|_| NOTE_ERR)?.len() > 2 * 1024 * 1024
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
fn locate_event<'a>(text: &'a str, id: &str) -> Res<&'a str> {
    let raw = text
        .strip_prefix("~~~calendar\n")
        .and_then(|s| s.strip_suffix("\n~~~\n"))
        .ok_or(EVENT_ERR)?;
    let block: EventBlock = serde_json::from_str(raw).map_err(|_| EVENT_ERR)?;
    #[derive(Deserialize)]
    struct Identity {
        id: String,
    }
    let mut found = None;
    for e in block.events {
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
        if let Some(note) = r.changes.note.as_ref().filter(|n| n.id == key) {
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
        let n = r.ops.iter().position(|op| op == key).ok_or(CHANGED)?;
        let item = r
            .run
            .items
            .get(n)
            .filter(|it| it.state == "done")
            .ok_or(CHANGED)?;
        let id = key.to_string();
        match item.kind.as_str() {
            "task" => {
                let raw = content_for_task(ctx.data, &id)?;
                let rows = crate::calendar::tasks::rows(&raw);
                let row = rows.first().ok_or(TASK_ERR)?;
                if rows.len() != 1
                    || row.id() != id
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
                    label: item.title.clone(),
                    zone: String::new(),
                    hash: files::hash(&raw),
                    previous: raw,
                    baseline: files::hash(effects::task(item, &id)),
                    object: Object::Task(id),
                })
            }
            "event" => {
                let doc = global::personal_calendar(ctx.data)?;
                let raw = locate_event(&doc.content, &id)?;
                let e: Value = serde_json::from_str(raw).map_err(|_| EVENT_ERR)?;
                if e["allDay"] != false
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
                    let date =
                        chrono::DateTime::parse_from_rfc3339(e[k].as_str().ok_or(EVENT_ERR)?)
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
                    label: item.title.clone(),
                    zone: zone.name().into(),
                    hash: event_key(raw)?,
                    previous: raw.into(),
                    baseline: event_key(&effects::event(item, &id, &r.zone)?.to_string())?,
                    object: Object::Event(id),
                })
            }
            _ => Err(CHANGED.into()),
        }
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
                        first.split_once("<!--inkstone-task:v1 ").ok_or(TASK_ERR)?;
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
                    effects::validate(&[candidate], &self.zone)?;
                    let mut e = event_map(&self.previous)?;
                    for (k, s) in [
                        ("title", f.title.clone()),
                        ("notes", f.body.clone()),
                        (
                            "start",
                            effects::instant(&f.start, &self.zone)?.to_rfc3339(),
                        ),
                        ("end", effects::instant(&f.end, &self.zone)?.to_rfc3339()),
                    ] {
                        e.insert(
                            k.into(),
                            serde_json::value::to_raw_value(&s).map_err(|_| EVENT_ERR)?,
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

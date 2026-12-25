//! Build review-only proposals from a single immutable text preview.
//! A repeated run has stable local identifiers. Names alone are not identity keys.
use super::{Entity, Fact, Field, Graph, Input, Proposed};
use chrono::NaiveDate;
use std::collections::{HashMap, HashSet};

mod rules;
pub(super) use rules::{aliases, dated_line, kind_alias};
#[cfg(test)]
mod tests;

pub(super) fn local(g: &Graph, input: &Input) -> Proposed {
    let mut draft = Draft::new(g, input, "local");
    rules::scan(&mut draft);
    draft.finish()
}

pub(crate) fn eligible_lines(text: &str) -> impl Iterator<Item = (usize, &str)> {
    let mut fence = None;
    text.lines().enumerate().filter_map(move |(i, raw)| {
        let body = raw.trim();
        if let Some((ch, n)) = fence {
            if body.chars().take_while(|&c| c == ch).count() >= n
                && body.trim_matches(ch).is_empty()
            {
                fence = None;
            }
            return None;
        }
        if body.starts_with("```") || body.starts_with("~~~") {
            let ch = body.chars().next()?;
            fence = Some((ch, body.chars().take_while(|&c| c == ch).count()));
            return None;
        }
        (!body.is_empty()
            && !body.starts_with(['>', '<'])
            && !raw.starts_with("    ")
            && raw.chars().count() <= 1024)
            .then_some((i + 1, raw))
    })
}

/// Do not turn uncertainty, withdrawal, negation or alternative proposals into positive edges.
pub(crate) fn uncertain(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    [
        "拟",
        "可能",
        "或许",
        "猜测",
        "建议",
        "备选",
        "候选",
        "预计",
        "计划由",
        "若由",
        "不是",
        "未曾",
        "没有",
        "不再",
        "不任职",
        "未任职",
        "曾经",
        "已卸任",
        "不属",
        "不应",
        "未获",
        "从未",
        "并不",
        "未担任",
        "否认",
        "推测",
        "有望",
        "无权",
        "或由",
        "考虑由",
        "并非",
        "不负责",
        "不担任",
        "不由",
        "尚未",
        "未定",
        "待定",
        "待通知",
        "另行通知",
        "待确认",
        "待核",
        "未负责",
        "将负责",
        "曾负责",
        "不再任职",
        "或将",
        "拟由",
        "计划负责",
        "未确认",
        "未落实",
        "未提及",
        "未知",
        "暂定",
        "原先",
        "曾任",
        "传闻",
        "据说",
        "辞任",
        "已离职",
        "作废",
        "取消任命",
        "撤销",
        "撤回",
        "不确定",
        "假设",
        "假如",
        "如果",
        "是否",
        "？",
        "?",
        "n/a",
        "don't",
        "doesn't",
        "isn't",
        "won't",
    ]
    .iter()
    .any(|mark| lower.contains(mark))
        || lower.split(|c: char| !c.is_ascii_alphabetic()).any(|word| {
            matches!(
                word,
                "not"
                    | "never"
                    | "former"
                    | "unconfirmed"
                    | "possibly"
                    | "pending"
                    | "proposed"
                    | "may"
                    | "might"
                    | "if"
                    | "unknown"
                    | "tentative"
                    | "tbd"
            )
        })
}

pub(crate) fn calendar_day(raw: &str, year: Option<i32>) -> Option<String> {
    let date = raw
        .replace(char::is_whitespace, "")
        .replace(['年', '月', '/'], "-");
    let parts: Vec<&str> = date.trim_end_matches('日').split('-').collect();
    if parts
        .iter()
        .any(|s| s.is_empty() || !s.chars().all(|c| c.is_ascii_digit()))
    {
        return None;
    }
    let (y, m, d) = match parts.as_slice() {
        [y, m, d] if y.len() == 4 => (y.parse::<i32>().ok()?, m, d),
        [m, d] => (year?, m, d),
        _ => return None,
    };
    if y == 0 || m.len() > 2 || d.len() > 2 {
        return None;
    }
    NaiveDate::from_ymd_opt(y, m.parse().ok()?, d.parse().ok()?).map(|v| v.to_string())
}

fn clean_atom(s: &str) -> bool {
    !s.is_empty()
        && s.chars().count() <= 256
        && !s.chars().any(char::is_control)
        && !s.contains(['|', '<', '>', '`', '。', '；', ';', '？', '?'])
        && !matches!(s, "无" | "–" | "—" | "-" | "暂无" | "不详" | "无记录")
}

/// Parse clear decimal notation only. A comma groups exactly three digits,
/// never starts a fractional part or a list of unrelated values.
pub(crate) fn decimal(s: &str) -> Option<String> {
    let unsigned = s.strip_prefix('-').unwrap_or(s);
    let (whole, frac) = unsigned
        .split_once('.')
        .map_or((unsigned, None), |(a, b)| (a, Some(b)));
    let digits = |part: &str| !part.is_empty() && part.bytes().all(|x| x.is_ascii_digit());
    let mut groups = whole.split(',');
    let first = groups.next()?;
    if !digits(first)
        || (whole.contains(',') && (first.len() > 3 || first.starts_with('0')))
        || groups.any(|part| part.len() != 3 || !digits(part))
        || frac.is_some_and(|v| !digits(v) || v.len() > 6)
    {
        return None;
    }
    Some(s.replace(',', ""))
}

pub(super) fn normalized(field: &Field, raw: &str, year: Option<i32>) -> Option<String> {
    if !clean_atom(raw) || uncertain(raw) {
        return None;
    }
    match field.kind.as_str() {
        "number" => {
            if field.unit == "元" && super::notation::explicit(raw, "元") {
                let n = super::notation::fen(raw)?;
                // Keep the spelling of existing yuan facts and their stable IDs.
                if raw.ends_with("万元") || raw.starts_with("CNY ") {
                    return Some(super::notation::yuan(n));
                }
            }
            let count = matches!(field.id.as_str(), "registered" | "capacity");
            let raw = if count && field.unit == "人" {
                raw.strip_suffix("人次").unwrap_or(raw)
            } else {
                raw
            };
            let value = decimal(raw.strip_suffix(&field.unit).unwrap_or(raw).trim())?;
            if count && value.parse::<u32>().is_err() {
                return None;
            }
            super::query::valid_number(&value, field).then_some(value)
        }
        "date" => calendar_day(raw, year),
        "relation"
            if raw.contains(['，', ',', '、', '或', '/'])
                || raw.starts_with(['不', '未', '非']) =>
        {
            None
        }
        "relation"
            if raw.eq_ignore_ascii_case("none") || raw.to_ascii_lowercase().contains(" or ") =>
        {
            None
        }
        "relation" | "text" => Some(raw.into()),
        _ => None,
    }
}

/// Only an unambiguous room with an explicit qualified name can join a duty sheet.
fn room_key(name: &str) -> String {
    if (name.contains("分馆") || name.contains("楼")) && name.ends_with('室') {
        name.replace(char::is_whitespace, "")
    } else {
        name.to_owned()
    }
}

pub(super) struct Draft<'a> {
    pub(super) input: &'a Input,
    pub(super) graph: &'a Graph,
    method: &'static str,
    entities: HashMap<String, Entity>,
    rooms: HashMap<String, Option<String>>,
    ids: HashSet<String>,
    facts: Vec<Fact>,
    issues: Vec<String>,
    omitted: usize,
}

impl<'a> Draft<'a> {
    pub(super) fn new(graph: &'a Graph, input: &'a Input, method: &'static str) -> Self {
        let linked: HashSet<&str> = graph
            .facts
            .iter()
            .filter(|f| f.status == "accepted")
            .filter_map(|f| match f.predicate.as_str() {
                "venue" => Some(f.object.as_str()),
                "duty" => Some(f.subject.as_str()),
                _ => None,
            })
            .collect();
        let mut rooms = HashMap::new();
        for entity in graph.entities.iter().filter(|e| e.kind == "场地") {
            let key = room_key(&entity.name);
            let approved = linked
                .contains(entity.id.as_str())
                .then(|| entity.id.clone());
            rooms
                .entry(key)
                .and_modify(|e| *e = None)
                .or_insert(approved);
        }
        Self {
            input,
            graph,
            method,
            rooms,
            entities: HashMap::new(),
            ids: HashSet::new(),
            facts: vec![],
            issues: vec![],
            omitted: 0,
        }
    }

    fn issue(&mut self, line: usize, label: &str, reason: &str) {
        // Never copy a row or cell value into diagnostics. These can survive
        // in an extraction summary after the source is no longer available.
        if self.issues.len() < 100 {
            self.issues
                .push(format!("第 {line} 行 · {label} · {reason}"));
        } else {
            self.omitted += 1;
        }
    }

    fn entity(&mut self, kind: &str, name: &str, line: usize, role: &str) -> String {
        let mut name = name.to_owned();
        if kind == "场地" {
            name = room_key(&name);
            if name.ends_with("室")
                && (name.contains("分馆") || name.contains("楼"))
                && name.chars().any(|c| c.is_ascii_digit())
            {
                if let Some(Some(id)) = self.rooms.get(&name) {
                    return id.clone();
                }
            }
        }
        let id = crate::files::hash(format!(
            "entity\0{}\0{}\0{kind}\0{line}\0{role}\0{name}",
            self.input.doc, self.input.hash
        ));
        self.entities.entry(id.clone()).or_insert_with(|| Entity {
            id: id.clone(),
            kind: kind.into(),
            name,
            aliases: vec![],
        });
        id
    }

    pub(super) fn push(
        &mut self,
        subject: &str,
        anchor: usize,
        field: &Field,
        raw: &str,
        evidence: (usize, &str),
        year: Option<i32>,
        date: &str,
    ) -> bool {
        let (line, quote) = evidence;
        if !clean_atom(subject)
            || uncertain(subject)
            || ((field.temporal || field.id == "duty") && date.is_empty())
            || (!date.is_empty() && calendar_day(date, None).as_deref() != Some(date))
        {
            return false;
        }
        let Some(mut value) = normalized(field, raw.trim(), year) else {
            return false;
        };
        if field.kind == "number"
            && (!super::validate::number_in(quote, &value, field)
                || (self.method == "local"
                    && !field.unit.is_empty()
                    && !matches!(field.id.as_str(), "registered" | "capacity")
                    && !super::notation::explicit(raw, &field.unit)))
        {
            return false;
        }
        let subject = self.entity(&field.from, subject, anchor, "subject");
        let object = if field.kind == "relation" {
            let id = self.entity(&field.to, &value, line, &subject);
            value.clear();
            id
        } else {
            String::new()
        };
        let id = crate::files::hash(format!(
            "fact\0{subject}\0{}\0{}\0{}\0{line}\0{value}\0{object}\0{date}",
            self.input.doc, self.input.hash, field.id
        ));
        if self.ids.insert(id.clone()) {
            self.facts.push(Fact {
                id,
                subject,
                predicate: field.id.clone(),
                value,
                object,
                date: date.into(),
                doc: self.input.doc.clone(),
                hash: self.input.hash.clone(),
                line,
                quote: quote.into(),
                status: "pending".into(),
                method: self.method.into(),
            });
        }
        true
    }

    pub(super) fn finish(mut self) -> Proposed {
        if self.omitted > 0 {
            self.issues
                .push(format!("另有 {} 项未识别，请分批检查", self.omitted));
        }
        let used: HashSet<_> = self
            .facts
            .iter()
            .flat_map(|f| [&f.subject, &f.object])
            .collect();
        let mut entities: Vec<_> = self
            .entities
            .into_values()
            .filter(|e| used.contains(&e.id))
            .collect();
        entities.sort_by(|a, b| a.id.cmp(&b.id));
        Proposed {
            entities,
            facts: self.facts,
            issues: self.issues,
        }
    }
}

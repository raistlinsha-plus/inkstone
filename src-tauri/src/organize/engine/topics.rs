//! A wiki draft is an ordered reading guide. Source IDs do not come from models.
//! Only a unique, explicitly labelled record ID can group different source notes.
use super::*;
#[derive(Default)]
pub(super) struct Builder {
    groups: BTreeMap<String, Topic>,
    reviews: HashMap<String, (String, String)>,
    limited: bool,
}

fn heading(line: &str, role: &str) -> &'static str {
    if conditional(line)
        || [
            "待办",
            "待确认",
            "未决定",
            "下一步",
            "未解决",
            "后续安排",
            "todo",
        ]
        .iter()
        .any(|v| line.contains(v))
    {
        return "待确认";
    }
    if [
        "反对",
        "异议",
        "风险",
        "隐患",
        "质疑",
        "objection",
        "against",
    ]
    .iter()
    .any(|v| line.contains(v))
    {
        return "反对意见";
    }
    if [
        "支持",
        "赞成",
        "采用",
        "采纳",
        "选用理由",
        "通过理由",
        "support",
    ]
    .iter()
    .any(|v| line.contains(v))
    {
        return "支持理由";
    }
    match role {
        "overview" => "概览",
        "todo" => "待确认",
        _ => "要点",
    }
}
fn record_id(line: &str) -> Option<(&'static str, &str)> {
    let (kind, value) = discover::pair(discover::clean(line))?;
    let role = match kind {
        "会议编号" | "Meeting ID" => "会议记录",
        "评审编号" | "Review ID" => "评审记录",
        "项目编号" | "Project ID" => "项目记录",
        "活动编号" | "Event ID" => "活动记录",
        _ => return None,
    };
    Some((role, value))
}
fn review(doc: &Doc) -> Option<(String, Option<String>)> {
    if doc.partial {
        return None;
    }
    let mut ids = BTreeSet::new();
    let mut subjects = BTreeSet::new();
    for (_, s) in eligible_lines(&doc.text) {
        if let Some((kind, name)) = discover::header(s) {
            subjects.insert(format!("{kind} · {name}"));
        }
        if let Some((role, v)) = record_id(s) {
            if v.len() <= 48
                && v.bytes().any(|x| x.is_ascii_digit())
                && v.bytes().any(|x| x.is_ascii_alphabetic())
                && v.bytes().all(|x| x.is_ascii_alphanumeric() || x == b'-')
            {
                ids.insert(format!("{role} · {v}"));
            } else {
                return None;
            }
        }
    }
    if ids.len() != 1 || subjects.len() > 1 {
        return None;
    }
    let id = ids.pop_first()?;
    let subject = subjects.pop_first();
    // Project and event identifiers often occur as references. Require an
    // explicit matching record type before treating one as the subject.
    for name in ["项目", "活动"] {
        if id.starts_with(name) && !subject.as_ref().is_some_and(|s| s.starts_with(name)) {
            return None;
        }
    }
    Some((id, subject))
}

impl Builder {
    pub(super) fn prepare(&mut self, docs: &[Doc]) {
        let mut counts = HashMap::new();
        let mut titles = BTreeMap::<String, BTreeSet<String>>::new();
        for doc in docs {
            if let Some((id, name)) = review(doc) {
                *counts.entry(id.clone()).or_insert(0usize) += 1;
                titles.entry(id.clone()).or_default().extend(name);
                self.reviews.insert(doc.id.clone(), (id.clone(), id));
            }
        }
        // Reused meeting numbers cannot justify joining two unrelated projects.
        self.reviews.retain(|_, (id, title)| {
            let names = &titles[id.as_str()];
            if names.len() > 1 || counts[id.as_str()] > 10 {
                return false;
            }
            if let Some(name) = names.first() {
                let full = format!("{name} · {id}");
                if valid(&full, 120) {
                    *title = full;
                }
            }
            true
        });
    }
    pub(super) fn add(&mut self, doc: &Doc, choices: &[model::Choice]) {
        let review = self.reviews.get(&doc.id);
        let mut title = discover::title(doc);
        let mut rows = Vec::new();
        for (n, line) in eligible_lines(&doc.text) {
            if let Some((_, subject)) = discover::header(line) {
                title = subject;
                continue;
            }
            if line.trim().starts_with('#') {
                let header = discover::clean(line);
                if valid(header, 80) {
                    title = header
                }
                continue;
            }
            if !line.chars().any(char::is_alphanumeric) || line.contains(['<', '>', '`']) {
                continue;
            }
            let choice = choices.iter().position(|s| s.line == n);
            let label = heading(line, choice.map_or("", |i| choices[i].role.as_str()));
            let priority = if review.is_some() && record_id(line).is_some() {
                3
            } else if matches!(label, "反对意见" | "支持理由" | "待确认") {
                0
            } else if choice.is_some() {
                1
            } else {
                2
            };
            let picked = choice.map_or(title, |i| choices[i].topic.as_str());
            if !valid(picked, 100) {
                continue;
            }
            rows.push((
                priority,
                choice.unwrap_or(usize::MAX),
                picked,
                n,
                line,
                label,
            ));
        }
        rows.sort_by_key(|r| (r.0, r.1, r.3));
        for (_, _, picked, n, line, label) in rows {
            let (key, name) = if let Some((id, title)) = review {
                (format!("review:{id}"), title.clone())
            } else {
                (format!("{}:{picked}", doc.id), picked.to_string())
            };
            let id = crate::files::hash(key);
            if self.groups.len() >= 40 && !self.groups.contains_key(&id) {
                self.limited = true;
                continue;
            }
            let topic = self.groups.entry(id.clone()).or_insert_with(|| Topic {
                id,
                title: name,
                ..Default::default()
            });
            let sections = &mut topic.sections;
            if sections.len() >= 10 {
                self.limited = true;
                let new_source = !sections.iter().any(|s| s.doc == doc.id);
                let new_stance = !matches!(label, "要点" | "概览")
                    && !sections.iter().any(|s| s.heading == label);
                if !new_source && !new_stance {
                    continue;
                }
                // Keep both a voice for each source and every precious dissent.
                let Some((pos, _)) = sections
                    .iter()
                    .enumerate()
                    .rev()
                    .filter(|(_, s)| sections.iter().filter(|t| t.doc == s.doc).count() > 1)
                    .map(|(i, s)| {
                        (
                            i,
                            if record_id(&s.quote).is_some() {
                                0
                            } else if matches!(s.heading.as_str(), "要点" | "概览") {
                                1
                            } else if sections.iter().filter(|t| t.heading == s.heading).count() > 1
                            {
                                2
                            } else {
                                3
                            },
                        )
                    })
                    .min_by_key(|(_, score)| *score)
                    .filter(|(_, score)| *score < 3 || new_source)
                else {
                    continue;
                };
                sections.remove(pos);
            }
            sections.push(Section {
                heading: label.into(),
                text: line.trim().into(),
                doc: doc.id.clone(),
                line: n,
                quote: line.into(),
            });
        }
    }
    pub(super) fn finish(self, docs: &[Doc]) -> (Vec<Topic>, bool) {
        let mut result: Vec<_> = self.groups.into_values().collect();
        // The wiki store matches titles after case folding and whitespace
        // normalization. Never let same-name sources replace each other.
        let key = |value: &str| {
            value
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ")
                .to_lowercase()
        };
        let mut frequency = HashMap::new();
        for t in &result {
            *frequency.entry(key(&t.title)).or_insert(0usize) += 1;
        }
        let mut reserved: HashSet<_> = frequency
            .iter()
            .filter(|(_, n)| **n == 1)
            .map(|(k, _)| k.clone())
            .collect();
        for topic in &mut result {
            if frequency[&key(&topic.title)] > 1 {
                let source = docs
                    .iter()
                    .find(|d| d.id == topic.sections[0].doc)
                    .map(discover::title)
                    .filter(|s| valid(s, 60) && key(s) != key(&topic.title));
                let base = source.map_or_else(
                    || topic.title.clone(),
                    |name| format!("{} · {name}", topic.title),
                );
                let brief = base.chars().take(110).collect::<String>();
                for n in 1.. {
                    let title = if n == 1 && source.is_some() {
                        brief.clone()
                    } else {
                        format!("{brief} · {n}")
                    };
                    if reserved.insert(key(&title)) {
                        topic.title = title;
                        break;
                    }
                }
            }
            topic.sections.sort_by_key(|s| match s.heading.as_str() {
                "概览" => 0,
                "要点" => 1,
                "支持理由" => 2,
                "反对意见" => 3,
                _ => 4,
            });
            let docs = topic
                .sections
                .iter()
                .map(|s| &s.doc)
                .collect::<HashSet<_>>();
            // A removed source or an altered title requires a fresh review even
            // when a surviving note has the same review number.
            topic.id = crate::files::hash(json!([topic.title, topic.sections]).to_string());
            topic.summary = format!("{} 篇来源 · {} 处原文", docs.len(), topic.sections.len());
        }
        result.sort_by(|a, b| a.title.cmp(&b.title));
        (result, self.limited)
    }
}

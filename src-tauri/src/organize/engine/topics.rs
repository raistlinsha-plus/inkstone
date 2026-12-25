//! A wiki draft is an ordered reading guide. Source IDs do not come from models.
//! Only a unique, explicitly labelled review ID can group different source notes.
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
        if let Some((kind @ ("评审编号" | "会议编号" | "Review ID"), v)) =
            discover::pair(discover::clean(s))
        {
            if v.len() <= 48
                && v.bytes().any(|x| x.is_ascii_digit())
                && v.bytes().any(|x| x.is_ascii_alphabetic())
                && v.bytes().all(|x| x.is_ascii_alphanumeric() || x == b'-')
            {
                let role = if kind == "会议编号" {
                    "会议记录"
                } else {
                    "评审记录"
                };
                ids.insert(format!("{role} · {v}"));
            } else {
                return None;
            }
        }
    }
    if ids.len() != 1 || subjects.len() > 1 {
        return None;
    }
    Some((ids.pop_first()?, subjects.pop_first()))
}

impl Builder {
    pub(super) fn prepare(&mut self, docs: &[Doc]) {
        let mut titles = BTreeMap::<String, BTreeSet<String>>::new();
        for doc in docs {
            if let Some((id, name)) = review(doc) {
                titles.entry(id.clone()).or_default().extend(name);
                self.reviews.insert(doc.id.clone(), (id.clone(), id));
            }
        }
        // Reused meeting numbers cannot justify joining two unrelated projects.
        self.reviews.retain(|_, (id, title)| {
            let names = &titles[id.as_str()];
            if names.len() > 1 {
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
            let priority = if matches!(label, "反对意见" | "支持理由" | "待确认") {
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
                if matches!(label, "要点" | "概览") || sections.iter().any(|s| s.heading == label)
                {
                    continue;
                }
                // Keep at least one counterexample even if ten earlier rows
                // all supported the proposal (or the opposite).
                let Some(pos) = sections
                    .iter()
                    .rposition(|s| matches!(s.heading.as_str(), "要点" | "概览"))
                    .or_else(|| {
                        sections.iter().rposition(|s| {
                            sections.iter().filter(|t| t.heading == s.heading).count() > 1
                        })
                    })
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

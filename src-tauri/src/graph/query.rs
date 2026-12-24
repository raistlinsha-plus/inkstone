//! Bounded, deterministic questions over the current authorized projection.
//! A path is only a lookup plan. Its edges and all operands must still have
//! reviewed originals. No evidence is reconstructed from a previous answer.
use super::{notation, Entity, Fact, Field, Graph, Reply};
use std::collections::{HashMap, HashSet};

mod expansion;
mod identity;

pub(super) fn expansion(g: &Graph, q: &str) -> Vec<String> {
    expansion::select(g, q)
}

mod numbers;
mod path;
mod terms;
#[cfg(test)]
mod tests;

#[derive(Default)]
struct Evidence<'a> {
    seen: HashSet<&'a str>,
    ids: Vec<String>,
}
impl<'a> Evidence<'a> {
    fn add(&mut self, fact: &'a Fact) {
        if matches!(fact.status.as_str(), "accepted" | "history") && self.seen.insert(&fact.id) {
            self.ids.push(fact.id.clone());
        }
    }
    fn reply(self, text: impl Into<String>) -> Reply {
        self.outcome(text, "full")
    }
    fn outcome(self, text: impl Into<String>, status: &str) -> Reply {
        Reply {
            status: status.into(),
            text: text.into(),
            ids: self.ids,
            ..Default::default()
        }
    }
}

struct Index<'a> {
    g: &'a Graph,
    entities: HashMap<&'a str, &'a Entity>,
    out: HashMap<&'a str, Vec<&'a Fact>>,
    incoming: HashMap<&'a str, Vec<&'a Fact>>,
    fields: HashMap<&'a str, &'a Field>,
    key_fields: HashMap<&'a str, Vec<&'a Field>>,
    incomplete: bool,
    en: bool,
}
impl<'a> Index<'a> {
    fn new(g: &'a Graph, en: bool) -> Self {
        let sources = g
            .sources
            .iter()
            .map(|s| (s.doc.as_str(), s.hash.as_str()))
            .collect::<HashMap<_, _>>();
        let mut key_fields = HashMap::<&str, Vec<&Field>>::new();
        for f in g.schema.fields.iter().filter(|f| f.identity) {
            key_fields.entry(&f.from).or_default().push(f);
        }
        let mut db = Self {
            key_fields,
            g,
            en,
            entities: g.entities.iter().map(|e| (e.id.as_str(), e)).collect(),
            fields: g.schema.fields.iter().map(|f| (f.id.as_str(), f)).collect(),
            out: HashMap::new(),
            incoming: HashMap::new(),
            incomplete: sources.is_empty()
                || g.sources.iter().any(|s| s.partial || !s.issues.is_empty()),
        };
        let mut covered = HashSet::new();
        for f in &g.facts {
            if !matches!(f.status.as_str(), "accepted" | "pending" | "history") {
                continue;
            }
            let Some(field) = db.fields.get(f.predicate.as_str()) else {
                db.incomplete = true;
                continue;
            };
            if f.line == 0
                || f.quote.trim().is_empty()
                || sources.get(f.doc.as_str()).copied() != Some(f.hash.as_str())
                || db.entity(&f.subject).is_none_or(|e| e.kind != field.from)
                || if field.kind == "relation" {
                    db.entity(&f.object).is_none_or(|e| e.kind != field.to)
                } else {
                    f.value.trim().is_empty() || !f.object.is_empty()
                }
            {
                db.incomplete = true;
                continue;
            }
            if f.status == "accepted" {
                covered.insert(f.doc.as_str());
            }
            db.out.entry(&f.subject).or_default().push(f);
            if !f.object.is_empty() {
                db.incoming.entry(&f.object).or_default().push(f);
            }
        }
        db.incomplete |= covered.len() != sources.len();
        db
    }

    fn entity(&self, id: &str) -> Option<&'a Entity> {
        self.entities.get(id).copied()
    }

    fn tr<'s>(&self, zh: &'s str, en: &'s str) -> &'s str {
        if self.en {
            en
        } else {
            zh
        }
    }

    fn rows(&self, id: &str, inverse: bool) -> &[&'a Fact] {
        let m = if inverse { &self.incoming } else { &self.out };
        m.get(id).map_or(&[], Vec::as_slice)
    }

    fn active(&self, id: &str) -> bool {
        self.rows(id, false)
            .iter()
            .chain(self.rows(id, true))
            .any(|f| matches!(f.status.as_str(), "accepted" | "pending"))
    }

    // Missing, unresolved or conflicting singletons are unusable for filters and arithmetic.
    fn one(&self, id: &str, pred: &str) -> Option<&'a Fact> {
        let mut answer: Option<&Fact> = None;
        for &f in self.rows(id, false) {
            if f.predicate != pred || f.status == "history" {
                continue;
            }
            if f.status != "accepted"
                || answer.is_some_and(|x| {
                    !terms::same_value(x, f) || x.object != f.object || x.date != f.date
                })
            {
                return None;
            }
            answer = Some(f);
        }
        answer
    }

    // A user-defined compound key is usable only when every component has
    // exactly one confirmed value for this entity. Missing components never
    // cause two independently sourced records to be silently identified.
    fn key(&self, e: &Entity) -> Option<Vec<&'a Fact>> {
        let mut parts = Vec::new();
        for f in self.key_fields.get(e.kind.as_str())? {
            let row = self.one(&e.id, &f.id)?;
            if f.kind != "text"
                || f.many
                || f.temporal
                || !row.date.is_empty()
                || row.value.trim().is_empty()
            {
                return None;
            }
            parts.push(row);
        }
        (!parts.is_empty()).then_some(parts)
    }

    // For an existing graph the project code can live in the typed title.
    // Treat it as a read-only lookup aid, never as an implicit entity merge.
    fn inline_project(&self, e: &'a Entity) -> Option<(&'a str, &'a str)> {
        let parts = notation::project(e)?;
        if let Some(keys) = self.key_fields.get(e.kind.as_str()) {
            let [field] = keys.as_slice() else {
                return None;
            };
            if field.id != "domain-pid" && field.name != "项目编号" {
                return None;
            }
        }
        Some(parts)
    }

    fn mismatched_project(&self, e: &Entity) -> bool {
        let Some((_, id)) = notation::project(e) else {
            return false;
        };
        self.rows(&e.id, false).iter().any(|r| {
            r.status != "history"
                && (r.predicate == "domain-pid"
                    || self
                        .fields
                        .get(r.predicate.as_str())
                        .is_some_and(|p| p.name == "项目编号"))
                && (r.status != "accepted" || !r.value.trim().eq_ignore_ascii_case(id))
        })
    }

    fn key_hit(&self, e: &Entity, q: &str) -> Option<(usize, usize)> {
        let parts = self.key(e)?;
        let mut hits = Vec::new();
        for f in parts {
            let v = f.value.trim();
            if v.chars().count() < 2 {
                return None;
            }
            let (a, b) = locate(q, v)?;
            if hits.iter().any(|&(x, y)| a < y && x < b) {
                return None;
            }
            hits.push((a, b));
        }
        hits.into_iter().max_by_key(|(a, b)| b - a)
    }

    fn identity(&self, e: &Entity, ev: &mut Evidence<'a>) {
        if let Some(parts) = self.key(e) {
            for f in parts {
                ev.add(f);
            }
        }
        if e.kind == "活动" {
            for p in ["code", "year", "branch", "season"] {
                if let Some(f) = self.one(&e.id, p) {
                    ev.add(f);
                }
            }
        }
    }
    fn value(&self, f: &Fact) -> String {
        if let Some(e) = self.entity(&f.object) {
            return e.name.clone();
        }
        let mut v = f.value.clone();
        if let Some(field) = self.fields.get(f.predicate.as_str()) {
            if field.kind == "number" && !v.ends_with(&field.unit) {
                v.push_str(&field.unit);
            }
        }
        v
    }
    fn ambiguous(&self) -> Reply {
        Reply {
            status: "ambiguous".into(),
            text: self
                .tr(
                    "匹配到多个主体或关系。请补充完整名称、编号、年份或更具体的关系。",
                    "More than one possible match. Specify a name, full ID, year or relation.",
                )
                .into(),
            ..Default::default()
        }
    }
}

// A hyphen or suffix belongs to the same identifier, even beside Chinese text.
fn locate(q: &str, name: &str) -> Option<(usize, usize)> {
    let name = name.trim().to_ascii_lowercase();
    if name.is_empty() {
        return None;
    }
    let word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '-' | '_');
    for (i, s) in q.match_indices(&name) {
        let end = i + s.len();
        if name.starts_with(word) && q[..i].ends_with(word)
            || name.ends_with(word) && q[end..].starts_with(word)
        {
            continue;
        }
        return Some((i, end));
    }
    None
}

fn has(q: &str, terms: &[&str]) -> bool {
    terms.iter().any(|p| q.contains(p))
}

fn year(q: &str) -> Option<&str> {
    q.split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '_' | '-'))
        .find(|w| w.len() == 4 && w.bytes().all(|c| c.is_ascii_digit()))
}

fn words(field: &Field) -> &'static [&'static str] {
    match field.id.as_str() {
        "code" => &["编号", "event id", "event code"],
        "state" => &["status"],
        "year" => &["year"],
        "branch" => &["branch"],
        "season" => &["season"],
        "day" => &["日期", "改到哪天", "几月几日", "哪天", "event date", "when"],
        "registered" => &[
            "登记人次",
            "registration count",
            "registrations",
            "registered attendees",
        ],
        "capacity" => &["名额", "capacity", "quota"],
        "host" => &["host code"],
        "venue" => &[
            "地点",
            "场地",
            "哪里举行",
            "在哪里举办",
            "在哪里举行",
            "在哪举办",
            "在哪举行",
            "在哪儿举办",
            "教室",
            "在哪",
            "venue",
            "where",
            "held at",
            "location",
        ],
        "leader" => &["领读", "reading leader", "reader", "led by"],
        "owner" => &["谁负责", "负责人", "owner", "owns", "in charge of"],
        "duty" => &["值班", "on duty", "staffed by"],
        "employer" => &[
            "就职",
            "任职",
            "雇主",
            "employer",
            "works for",
            "work for",
            "employed by",
        ],
        "author" | "domain-by" if field.name == "作者" => {
            &["谁写", "谁撰写", "作者", "author", "wrote"]
        }
        "domain-claim" if field.name == "提出观点" => {
            &["提出了什么观点", "提出了哪些观点", "提出的观点"]
        }
        "domain-decision" if field.name == "采纳决策" => {
            &["采纳了什么决策", "采纳了哪些决策", "采纳的决策"]
        }
        "domain-phase" if field.name == "进度" => &["进展到哪一步了", "进展到哪一步", "进展"],
        "about" => &["discusses"],
        _ => &[],
    }
}

fn label<'a>(f: &'a Field, en: bool) -> &'a str {
    if !en {
        return &f.name;
    }
    match f.name.as_str() {
        "活动编号" => "Event ID",
        "年份" => "Year",
        "分馆" => "Branch",
        "季节" => "Season",
        "状态" => "Status",
        "登记人数" => "Registrations",
        "报名名额" => "Capacity",
        "活动日期" => "Event date",
        "举办于" => "Held at",
        "主持人代号" => "Host code",
        "领读人" => "Reader",
        "值班人" => "On duty",
        "负责人" => "Owner",
        "任职于" => "Employed by",
        "作者" => "Author",
        "讨论" => "Discusses",
        _ => &f.name,
    }
}

fn named(q: &str, field: &Field) -> bool {
    std::iter::once(field.name.as_str())
        .chain(field.aliases.iter().map(String::as_str))
        .chain(words(field).iter().copied())
        .any(|name| locate(q, name).is_some())
}

/// Entry points for the hybrid retriever. Exact names, aliases and complete
/// IDs only. A short inferred title is useful in the local inspection UI,
/// but must never silently expand the scope of an open-ended prompt.
pub(super) fn seeds(g: &Graph, q: &str) -> Vec<String> {
    let q = q.trim().to_ascii_lowercase();
    if q.is_empty() || q.len() > 8192 || g.facts.is_empty() {
        return vec![];
    }
    let db = Index::new(g, false);
    let mut found = Vec::new();
    let mut end = 0;
    for root in path::roots(&db, &q) {
        let e = root.entity;
        let exact = std::iter::once(&e.name).chain(e.aliases.iter()).any(|s| {
            (s.chars().count() > 1 || q.eq_ignore_ascii_case(s))
                && locate(&q, s) == Some(root.range)
        }) || db.inline_project(e).is_some_and(|(name, key)| {
            [name, key]
                .iter()
                .any(|v| v.chars().count() > 1 && locate(&q, v) == Some(root.range))
        }) || db.key_hit(e, &q) == Some(root.range)
            || (e.kind == "活动"
                && db
                    .one(&e.id, "code")
                    .is_some_and(|f| locate(&q, &f.value) == Some(root.range)));
        if !exact {
            continue;
        }
        if db.mismatched_project(e) {
            return Vec::new();
        }
        if root.range.0 < end {
            return Vec::new();
        }
        end = root.range.1;
        if db
            .rows(&e.id, false)
            .iter()
            .chain(db.rows(&e.id, true))
            .any(|f| f.status == "accepted")
        {
            found.push(e.id.clone());
        }
    }
    found
}

/// Deliberately defer unsupported writing, compound or interpretive questions
/// to the ordinary retrieval and answer path.
pub(super) fn ask(g: &Graph, q: &str) -> Option<Reply> {
    evaluate(g, q, None)
}

// A choice is scoped to one exact question and the offered set of initial
// subjects. Do not filter the graph: conflicts, pending facts, duplicate events
// and every intermediate hop must still be evaluated on the full projection.
pub(super) fn clarify(g: &Graph, q: &str, key: &str) -> Option<Reply> {
    let offered = ask(g, q)?;
    let choice = offered.choices.iter().find(|c| c.key == key)?;
    evaluate(g, q, Some(&choice.entity_id))
}

fn evaluate(g: &Graph, q: &str, selected: Option<&str>) -> Option<Reply> {
    if g.facts.is_empty() || q.len() > 1536 {
        return None;
    }
    let raw = q.trim().to_ascii_lowercase();
    let q = raw
        .strip_suffix("请找出判断依据。")
        .or_else(|| raw.strip_suffix("请给出依据。"))
        .unwrap_or(&raw)
        .trim_end();
    if q.is_empty() {
        return None;
    }
    let en = q.starts_with("what ")
        || q.starts_with("who ")
        || q.starts_with("total ")
        || !q.chars().any(|c| ('\u{3400}'..='\u{9fff}').contains(&c));
    let db = Index::new(g, en);
    let q = terms::question(&db, q)?;
    if db.out.is_empty() {
        return None;
    }
    // Match a complete project title before inspecting intent verbs.
    // The path parser still consumes the original text, so unrelated
    // qualifiers and additional instructions cannot disappear.
    let roots = path::roots(&db, q);
    let mut intent = q.to_owned();
    for root in &roots {
        if root.entity.kind == "项目" {
            let (start, end) = root.range;
            // Keep byte offsets stable for overlapping titles.
            intent.replace_range(start..end, &" ".repeat(end - start));
        }
    }
    let intent = intent.as_str();
    if has(
        intent,
        &[
            "为什么",
            "原因",
            "如何",
            "建议",
            "评价",
            "概括",
            "总结",
            "整理",
            "生成",
            "写一",
            "帮我写",
            "翻译",
            "改写",
            "分析",
            "是否",
            "假设",
            "如果",
            "除了",
            "不含",
            "能否",
            "介绍",
            "怎么",
            "不是",
            "以外",
            "从未",
            "最近",
            "增长率",
            "未来",
            "请写",
            "预测",
            "推断",
            "包含哪些",
            "有哪些要求",
            "近期",
            "今天",
            "明天",
            "昨天",
            "上个月",
            "下个月",
            "下周",
            "上周",
            "去年",
            "今年",
            "tomorrow",
            "today",
            "yesterday",
            "this week",
            "last month",
            "presume",
            "could you write",
            "assume ",
            "how does",
            "list reasons",
            "can you explain",
            "哪些不是",
            "并非",
            "不负责",
            "不再",
            "最多",
            "最少",
            "中位数",
            "平均",
            "排名",
            "增长",
            "同比",
            "占比",
            "去重",
            "撰写",
            "why ",
            "how do ",
            "which of",
            "explain ",
            "summar",
            "draft ",
            "write ",
            "translate ",
            "average",
            "percentage",
            "unique people",
            "not ",
            "no longer",
        ],
    ) {
        return None;
    }
    if has(
        intent,
        &[
            "合计",
            "加起来",
            "加总",
            "总共",
            "一共",
            "总和",
            "求和",
            "总数",
            "总计",
            "共计",
            "总额",
            "共有",
            "多少场",
            "几场",
            "how many",
            "total",
            "sum of",
        ],
    ) {
        let mut reply = numbers::aggregate(&db, q)?;
        reply.aggregate = true;
        return Some(reply);
    }
    if has(
        intent,
        &[
            "比较",
            "差几",
            "差额",
            "多几人",
            "差了多少",
            "相差",
            "差多少",
            "哪一场",
            "哪个更多",
            "更多",
            "compare ",
            "difference",
            "higher",
            "more than",
        ],
    ) {
        return numbers::compare(&db, q, &roots);
    }
    path::answer(&db, q, &roots, selected)
}

pub(super) fn valid_number(s: &str, field: &Field) -> bool {
    numbers::amount(s, field).is_some()
}

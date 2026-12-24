//! Resolve a question's starting entity, then walk only requested, typed
//! predicates. A link does not imply an unasserted shortcut.
use super::*;

#[derive(Clone, Copy)]
pub(super) struct Root<'a> {
    pub(super) entity: &'a Entity,
    pub(super) range: (usize, usize),
}

fn event_scope(db: &Index<'_>, q: &str, e: &Entity) -> bool {
    if let Some(want) = year(q) {
        if db
            .one(&e.id, "year")
            .is_none_or(|f| terms::identity("year", &f.value) != want)
        {
            return false;
        }
    }
    if let Some(season) = ["春季", "夏季", "秋季", "冬季"]
        .iter()
        .find(|s| q.contains(**s))
    {
        if db.one(&e.id, "season").is_none_or(|f| f.value != *season) {
            return false;
        }
    }
    if q.contains("分馆") && !has(q, &["哪个分馆", "哪个 分馆", "的分馆", "分馆是"])
    {
        if db
            .one(&e.id, "branch")
            .is_none_or(|f| locate(q, &f.value).is_none())
        {
            return false;
        }
    }
    true
}

const HISTORY: &[&str] = &[
    "以前", "之前", "原来", "历史", "曾经", "previous", "former", "history",
];

pub(super) fn roots<'a>(db: &Index<'a>, q: &str) -> Vec<Root<'a>> {
    let mut found = Vec::new();
    let history = has(q, HISTORY);
    for e in &db.g.entities {
        if !db.active(&e.id)
            && !(history
                && db
                    .rows(&e.id, false)
                    .iter()
                    .chain(db.rows(&e.id, true))
                    .any(|r| r.status == "history"))
        {
            continue;
        }
        let mut best = std::iter::once(&e.name)
            .chain(e.aliases.iter())
            .filter_map(|s| locate(q, s))
            .max_by_key(|(a, b)| b - a);
        if let Some((title, code)) = db.inline_project(e) {
            for part in [title, code] {
                if let Some(hit) = locate(q, part) {
                    if best.is_none_or(|(a, b)| b - a < hit.1 - hit.0) {
                        best = Some(hit);
                    }
                }
            }
        }
        if let Some(hit) = db.key_hit(e, q) {
            if db.inline_project(e).is_none() || best.is_none_or(|(a, b)| b - a < hit.1 - hit.0) {
                best = Some(hit);
            }
        }
        if e.kind == "活动" {
            if !event_scope(db, q, e) {
                continue;
            }
            if let Some(code) = db.one(&e.id, "code") {
                if let Some(hit) = locate(q, &code.value) {
                    if best.is_none_or(|(a, b)| b - a < hit.1 - hit.0) {
                        best = Some(hit);
                    }
                } else if best.is_none() {
                    // Local register titles contain "season + name". Only
                    // infer that short title when anchored by its exact code.
                    let pieces = e.name.split_whitespace().collect::<Vec<_>>();
                    if let [_, _, title, key] = pieces.as_slice() {
                        if *key == code.value {
                            let brief = db
                                .one(&e.id, "season")
                                .and_then(|f| title.strip_prefix(&f.value));
                            best = locate(q, title).or_else(|| {
                                brief
                                    .filter(|s| s.chars().count() > 1)
                                    .and_then(|s| locate(q, s))
                            });
                        }
                    }
                }
            }
        }
        if let Some(range) = best {
            found.push(Root { entity: e, range });
        }
    }
    // Preserve same-length homonyms. Prefer a full title over one of its
    // constituent names. Do not resolve a tie by insertion/retrieval order.
    found.sort_by_key(|r| (r.range.0, std::cmp::Reverse(r.range.1)));
    let mut last = (0, 0);
    found.retain(|r| {
        if r.range != last && r.range.1 <= last.1 {
            return false;
        }
        last = r.range;
        true
    });
    found
}

#[derive(Clone, Copy)]
struct Step<'a> {
    f: &'a Field,
    inverse: bool,
}
impl<'a> Step<'a> {
    fn label(self) -> &'a str {
        if self.inverse {
            &self.f.inverse
        } else {
            &self.f.name
        }
    }
    fn target(self) -> &'a str {
        if self.inverse {
            &self.f.from
        } else {
            &self.f.to
        }
    }
}
fn inverse_alias(f: &Field) -> &'static [&'static str] {
    match f.id.as_str() {
        "owner" => &["owns", "own", "responsible for", "in charge of"],
        "author" => &["authored", "works", "写过"],
        "employer" => &["employees", "members", "员工"],
        "duty" => &["duty stations"],
        "venue" => &["events held"],
        "leader" => &["leads"],
        _ => &[],
    }
}

// These are complete questions about an employer. Do not infer a workplace
// address from an organization or treat an inverse membership as employment.
fn workplace_phrases(step: Step<'_>) -> &'static [&'static str] {
    let f = step.f;
    if !step.inverse
        && f.id == "employer"
        && f.kind == "relation"
        && f.name == "任职于"
        && f.from == "人物"
        && f.to == "组织"
    {
        &[
            "在哪家单位工作",
            "在哪个单位工作",
            "在哪家单位任职",
            "在哪个单位任职",
            "在哪家单位上班",
            "在哪个单位上班",
            "工作单位是什么",
            "工作单位是哪里",
            "任职于哪家单位",
        ]
    } else {
        &[]
    }
}

const WORKPLACE: &[&str] = &["在哪里工作", "在哪工作"];

fn step<'a>(
    db: &Index<'a>,
    kind: &str,
    q: &str,
    owner_chain: bool,
) -> Result<Option<(Step<'a>, (usize, usize))>, ()> {
    let mut matches = Vec::new();
    for field in &db.g.schema.fields {
        for inverse in [false, true] {
            if !inverse && field.from != kind
                || inverse
                    && (field.kind != "relation" || field.to != kind || field.inverse.is_empty())
            {
                continue;
            }
            let step = Step { f: field, inverse };
            let synonyms = if inverse {
                inverse_alias(field)
            } else if field.kind == "date" && locate(q, &field.name).is_some() {
                // In “活动日期是几月几日”, the field and interrogative
                // are equally long. Keep the actual field as the step.
                &[]
            } else {
                words(field)
            };
            let hit = std::iter::once(step.label())
                .chain(
                    field
                        .aliases
                        .iter()
                        .filter(|_| !inverse)
                        .map(String::as_str),
                )
                .chain(synonyms.iter().copied())
                .chain(workplace_phrases(step).iter().copied())
                .chain(
                    WORKPLACE
                        .iter()
                        .copied()
                        .filter(|_| owner_chain && !workplace_phrases(step).is_empty()),
                )
                .filter_map(|name| locate(q, name))
                .max_by_key(|(a, b)| b - a);
            if let Some(hit) = hit {
                matches.push((step, hit));
            }
        }
    }
    if matches.len() > 1 {
        // A longer property name can contain a shorter alias, e.g.
        // "主持人代号" and "主持人".
        matches.sort_by_key(|(_, (a, b))| std::cmp::Reverse(b - a));
        let (_, (a, b)) = matches[0];
        if matches
            .iter()
            .skip(1)
            .any(|(_, (x, y))| *x < a || *y > b || (*x == a && *y == b))
        {
            return Err(());
        }
    }
    Ok(matches.first().copied())
}

fn plan<'a>(db: &Index<'a>, kind: &str, q: &mut String) -> Result<Vec<Step<'a>>, ()> {
    let Some((first, (a, b))) = step(db, kind, q, false)? else {
        if kind == "活动"
            && (terms::consume(q, "值班人")
                || terms::consume(q, "值班")
                || terms::consume(q, "on duty"))
        {
            if let (Some(f), Some(next)) = (db.fields.get("venue"), db.fields.get("duty")) {
                if f.from == kind && f.to == next.from {
                    return Ok(vec![
                        Step { f, inverse: false },
                        Step {
                            f: next,
                            inverse: false,
                        },
                    ]);
                }
            }
        }
        return Ok(vec![]);
    };
    q.replace_range(a..b, " ");
    let mut path = vec![first];
    if first.f.kind == "relation" {
        let owner_chain =
            kind == "项目" && !first.inverse && first.f.id == "owner" && first.target() == "人物";
        if let Some((second, (c, d))) = step(db, first.target(), q, owner_chain)? {
            q.replace_range(c..d, " ");
            if second.f.kind == "relation" && step(db, second.target(), q, false)?.is_some() {
                return Err(());
            }
            path.push(second);
        }
    }
    Ok(path)
}

// Only accept a single date (or an event year already checked by event_scope)
// after removing entity, predicates and interrogative words. Leftover concepts
// such as "负责人电话" or an extra condition must fall back to normal retrieval.
fn qualifiers(
    db: &Index<'_>,
    entity: &Entity,
    path: &[Step],
    mut rest: String,
) -> Option<(bool, Option<String>)> {
    // Strip at most one request prefix, only after identifying the subject
    // and predicates. Keep negation, extra conditions and trailing requests.
    for prefix in ["请帮我查一下", "帮我查一下", "麻烦查一下", "请查一下"] {
        if rest.starts_with(prefix) {
            rest.replace_range(..prefix.len(), " ");
            break;
        }
    }
    let history = HISTORY.iter().any(|s| terms::consume(&mut rest, s));
    if history && path.len() != 1 {
        return None;
    }
    if let Some(step) = path.last().filter(|s| s.f.kind == "relation") {
        terms::consume(&mut rest, step.target());
    }
    let event = entity.kind == "活动";
    if event && path.iter().any(|s| s.f.id == "duty") {
        terms::strip(&mut rest, &["当天", "当日", "on the day of"]);
    }
    if let Some(step) = path.last() {
        let field = step.f;
        if field.kind == "number" {
            if !field.unit.is_empty() {
                terms::consume(&mut rest, &format!("多少{}", field.unit));
            }
            terms::strip(&mut rest, &["多少人", "多少", "几人"]);
        } else if field.kind == "date" {
            // E.g. the date field was already consumed in “活动日期是哪天”.
            terms::strip(&mut rest, &["哪一天", "哪天", "几月几日"]);
        } else if field.identity {
            terms::consume(&mut rest, "多少");
        }
    }
    terms::strip(
        &mut rest,
        &[
            "请问", "谁", "哪些", "哪个", "哪位", "什么", "哪里", "的", "是", "由", "有", "为",
            "呢", "who", "what", "where", "was", "is", "are", "the", "of", "'s", "’s", "at", "on",
            "does", "did",
        ],
    );
    if terms::empty(&rest) {
        return Some((history, None));
    }
    let date = rest
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>();
    let raw = date.trim_matches(['？', '?', '。', '，', ',', '.', ';', '；', '、', '：', ':']);
    let hint = if event {
        db.one(&entity.id, "year")
            .map(|f| terms::identity("year", &f.value))
    } else {
        None
    };
    if hint
        .as_ref()
        .is_some_and(|y| raw.strip_suffix('年').unwrap_or(raw) == y)
    {
        return Some((history, None));
    }
    let day = super::super::extract::calendar_day(raw, hint.and_then(|y| y.parse().ok()))?;
    Some((history, Some(day)))
}

// Current values only. For an inverse lookup, enforce uniqueness on the
// original edge's source, not on its target.
fn resolve<'a>(
    db: &Index<'a>,
    id: &str,
    step: Step,
    date: Option<&str>,
    history: bool,
    ev: &mut Evidence<'a>,
) -> Result<Vec<&'a Fact>, (&'static str, String)> {
    let f = step.f;
    let relevant = |r: &&Fact| {
        r.predicate == f.id
            && r.status == if history { "history" } else { "accepted" }
            && (date.is_none() || r.date.is_empty() || Some(r.date.as_str()) == date)
    };
    let rows = db.rows(id, step.inverse);
    if !history
        && rows.iter().any(|r| {
            r.predicate == f.id
                && r.status == "pending"
                && (date.is_none() || r.date.is_empty() || Some(r.date.as_str()) == date)
        })
    {
        return Err((
            "conflict",
            db.tr("有待核对的记录，请先核对。", "Pending review.")
                .into(),
        ));
    }
    if f.temporal && (date.is_none() || rows.iter().any(|r| relevant(r) && r.date.is_empty())) {
        return Err((
            "clarify",
            db.tr(
                "请指定此字段的适用日期，例如 2026-04-08。",
                "Specify the effective date for this field, e.g. 2026-04-08.",
            )
            .into(),
        ));
    }
    if f.id == "duty" && (date.is_none() || rows.iter().any(|r| relevant(r) && r.date.is_empty())) {
        return Err((
            "clarify",
            db.tr("缺少明确值班日期。", "A confirmed duty date is required.")
                .into(),
        ));
    }
    let mut matches = Vec::<&Fact>::new();
    let mut seen = HashSet::new();
    for &r in rows.iter().filter(|&r| relevant(r)) {
        let target = if step.inverse { &r.subject } else { &r.object };
        if !seen.insert((target, &r.value, &r.date)) {
            continue;
        }
        if !history && !f.many {
            let conflicts = db
                .rows(&r.subject, false)
                .iter()
                .filter(|other| {
                    other.predicate == f.id
                        && other.status != "history"
                        && (r.date.is_empty() || other.date.is_empty() || r.date == other.date)
                        && (other.status == "pending"
                            || r.object != other.object
                            || !terms::same_value(r, other))
                })
                .copied()
                .collect::<Vec<_>>();
            if !conflicts.is_empty() {
                ev.add(r);
                let mut values = vec![db.value(r)];
                for other in conflicts.iter().filter(|r| r.status == "accepted").take(7) {
                    ev.add(other);
                    values.push(db.value(other));
                }
                return Err((
                    "conflict",
                    format!(
                        "{} {}",
                        db.tr(
                            "存在冲突或待核项，请核对原文。",
                            "Unresolved conflict. Check the originals."
                        ),
                        values.join(" / ")
                    ),
                ));
            }
        }
        matches.push(r);
        if matches.len() > 24 {
            return Err((
                "clarify",
                db.tr(
                    "匹配过多，请缩小范围。",
                    "Too many matches. Narrow the scope.",
                )
                .into(),
            ));
        }
    }
    if matches.is_empty() {
        return Err((
            "missing",
            if history {
                db.tr("没有可核验的历史值。", "No verified previous value.")
                    .into()
            } else {
                db.tr("缺少已确认的原文。", "Missing confirmed evidence.")
                    .into()
            },
        ));
    }
    Ok(matches)
}

pub(super) fn answer<'a>(
    db: &Index<'a>,
    q: &str,
    roots: &[Root<'a>],
    selected: Option<&str>,
) -> Option<Reply> {
    if roots.len() > 64 {
        return None;
    }
    let mut options = Vec::new();
    for root in roots {
        let mut rest = q.to_owned();
        let (start, end) = root.range;
        let quoted = q[..start].ends_with('《') && q[end..].starts_with('》');
        if quoted {
            rest.replace_range(start - '《'.len_utf8()..end + '》'.len_utf8(), " ");
        } else {
            rest.replace_range(start..end, " ");
        }
        if db.key_hit(root.entity, q) == Some(root.range) {
            // Strip only the entity's own type when attached to its ID.
            let prefix = q[..start].trim_end();
            if let Some(lead) = prefix
                .strip_suffix(&root.entity.kind)
                .or_else(|| prefix.strip_suffix("编号为"))
            {
                rest.replace_range(lead.len()..start, " ");
                if prefix.ends_with("编号为") {
                    let suffix = rest[lead.len()..].trim_start().to_owned();
                    if suffix.starts_with(&format!("的{}", root.entity.kind)) {
                        rest.replace_range(lead.len().., " ");
                        rest.push_str(&suffix[("的".len() + root.entity.kind.len())..]);
                    }
                }
            }
            for part in db.key(root.entity)? {
                if locate(q, &part.value) != Some(root.range) {
                    terms::consume(&mut rest, part.value.trim());
                }
            }
        }
        if root.entity.kind == "活动" {
            for key in ["branch", "season"] {
                if let Some(f) = db.one(&root.entity.id, key) {
                    if f.value.chars().count() > 2 || key == "season" {
                        terms::consume(&mut rest, &f.value);
                    }
                }
            }
        }
        if let Ok(path) = plan(db, &root.entity.kind, &mut rest) {
            if !path.is_empty() {
                if let Some((history, date)) = qualifiers(db, root.entity, &path, rest) {
                    options.push((root, path, history, date));
                }
            }
        }
    }
    if let Some(entity) = selected {
        options.retain(|(root, ..)| root.entity.id == entity);
        if options.len() != 1 {
            return None;
        }
    }
    if options.len() > 1 {
        // Show reviewed originals for comparison, never a selected value or a
        // chain stitched across namesakes. Do not truncate one subject in a tie.
        let mut reply = db.ambiguous();
        if options.len() <= 8 {
            let mut candidates = Evidence::default();
            for (root, path, history, date) in options {
                let first = path[0];
                let e = root.entity;
                db.identity(e, &mut candidates);
                let mut relevant = None;
                for row in db.rows(&e.id, first.inverse) {
                    if row.predicate == first.f.id
                        && row.status == if history { "history" } else { "accepted" }
                        && date.as_ref().is_none_or(|d| *d == row.date)
                    {
                        candidates.add(row);
                        relevant.get_or_insert(*row);
                    }
                }
                // A namesake may only be mentioned as the target of another
                // relation. Offer its context without making that line evidence
                // for the requested property.
                let context = relevant.or_else(|| {
                    db.rows(&e.id, false)
                        .iter()
                        .chain(db.rows(&e.id, true))
                        .copied()
                        .find(|f| f.status == "accepted")
                });
                if let Some(f) = context {
                    reply.choices.push(crate::graph::GraphChoice {
                        entity_id: e.id.clone(),
                        fact_id: f.id.clone(),
                        relevant: relevant.is_some(),
                        key: crate::files::hash(format!("{q}\0{}\0{}", e.id, f.id)),
                    });
                }
            }
            if !candidates.ids.is_empty() && candidates.ids.len() <= 32 {
                reply.candidates = candidates.ids;
                reply.text.push_str(db.tr(
                    " 下列原句仅供区分候选，尚未确定对应主体。",
                    " Compare these possible matches. No entity has been selected.",
                ));
            }
        }
        if !reply.choices.is_empty() {
            reply.text = db.tr(
                "找到同名记录。请对照出处，选择这次要查的对象。",
                "Several matches found. Compare their sources and choose one for this question.",
            ).into();
        }
        return Some(reply);
    }
    let (root, path, history, mut date) = options.pop()?;
    let e = root.entity;
    let mut ev = Evidence::default();
    if db.mismatched_project(e) {
        return Some(ev.outcome(
            db.tr(
                "项目标题与编号记录不一致，请先核对项目编号。",
                "Review the project ID. The title and ID record do not agree.",
            ),
            "conflict",
        ));
    }
    let event = e.kind == "活动";
    db.identity(e, &mut ev);
    if !history
        && event
        && path.iter().any(|s| s.f.id == "registered")
        && identity::uncertain(db, &e.kind).contains(e.id.as_str())
    {
        return Some(ev.outcome(
            db.tr(
                "有可能对应同场的更正或重复记录，请先核对场次与人数。",
                "Check a possible correction or duplicate for this event before using the count.",
            ),
            "conflict",
        ));
    }
    if event && (date.is_some() || path.iter().any(|s| s.f.id == "duty")) {
        let Some(day) = db.one(&e.id, "day") else {
            let state = if db
                .rows(&e.id, false)
                .iter()
                .any(|f| f.predicate == "day" && f.status != "history")
            {
                "conflict"
            } else {
                "missing"
            };
            return Some(ev.outcome(
                db.tr("请先核对活动日期。", "Confirm the event date first."),
                state,
            ));
        };
        if date.as_ref().is_some_and(|d| *d != day.value) {
            return None;
        }
        ev.add(day);
        date = Some(day.value.clone());
    }
    let mut branches = vec![(e.id.as_str(), e.name.clone(), date.as_deref())];
    let mut lines = Vec::new();
    let mut status = "full";
    let mut completed = 0;
    for (i, s) in path.iter().enumerate() {
        let mut next = Vec::new();
        for (subject, prefix, effective_day) in branches {
            let work_question = i == 1 && s.f.id == "employer" && !s.inverse && has(q, WORKPLACE);
            if work_question
                && db.rows(subject, false).iter().any(|row| {
                    row.status != "history"
                        && db.fields.get(row.predicate.as_str()).is_some_and(|f| {
                            matches!(
                                f.name.as_str(),
                                "工作地点"
                                    | "工作地址"
                                    | "办公地点"
                                    | "办公地址"
                                    | "上班地点"
                                    | "Work location"
                                    | "Office address"
                            )
                        })
                })
            {
                return Some(ev.outcome(
                    db.tr(
                        "要查任职单位，还是办公地点？",
                        "Do you mean the employer or the office location?",
                    ),
                    "clarify",
                ));
            }
            let role = if work_question {
                db.tr("任职单位", "Employer")
            } else if s.inverse {
                s.label()
            } else {
                label(s.f, db.en)
            };
            let question = format!("{prefix} → {role}");
            let matches = match resolve(db, subject, *s, effective_day, history, &mut ev) {
                Ok(rows) => rows,
                Err((state, reason)) => {
                    if matches!(status, "full" | "missing") || state == "conflict" {
                        status = state;
                    }
                    lines.push(format!("{question} · {reason}"));
                    continue;
                }
            };
            if effective_day.is_some()
                && !(i == 0 && event)
                && matches.iter().any(|f| f.date.is_empty())
            {
                if status == "full" {
                    status = "missing";
                }
                lines.push(format!(
                    "{question} · {}",
                    db.tr("该关系缺少当日依据。", "Missing evidence for this date.")
                ));
                continue;
            }
            for fact in matches {
                let object = if s.inverse {
                    &fact.subject
                } else {
                    &fact.object
                };
                let value = if s.inverse {
                    db.entity(object)?.name.clone()
                } else {
                    db.value(fact)
                };
                let when = if fact.date.is_empty() {
                    String::new()
                } else {
                    format!(" ({})", fact.date)
                };
                let line = format!("{question} → {value}{when}");
                ev.add(fact);
                if i + 1 == path.len() {
                    completed += 1;
                    lines.push(line);
                } else {
                    let day = if fact.date.is_empty() {
                        effective_day
                    } else {
                        Some(fact.date.as_str())
                    };
                    next.push((object.as_str(), line, day));
                }
                if next.len() + lines.len() > 64 {
                    return Some(db.ambiguous());
                }
            }
        }
        branches = next;
    }
    if history {
        lines.insert(0, db.tr("历史记录", "Previous values").to_owned());
    }
    if completed > 0 && status == "missing" {
        status = "partial";
    }
    let mut reply = ev.outcome(lines.join("\n"), status);
    // Limit the next question to a unique, explicit identifier. Never base
    // the next subject on the last object visited, or on an inferred title.
    if selected.is_some() && status == "full" {
        // Include the selected subject's heading as evidence without creating
        // a persistent anchor for a later question.
        reply.subject = e.id.clone();
    }
    if status == "full" && roots.len() == 1 && !history {
        let anchor = if db.key_hit(e, q) == Some(root.range) {
            db.key(e)?
                .iter()
                .map(|f| f.value.as_str())
                .collect::<Vec<_>>()
                .join(" ")
        } else if let Some((_, code)) = db.inline_project(e) {
            code.to_owned()
        } else {
            std::iter::once(&e.name)
                .chain(e.aliases.iter())
                .chain(db.one(&e.id, "code").map(|f| &f.value))
                .find(|s| locate(q, s) == Some(root.range))
                .cloned()
                .unwrap_or_default()
        };
        let matches = self::roots(db, &anchor.to_ascii_lowercase());
        if matches.len() == 1 && matches[0].entity.id == e.id && anchor.chars().count() >= 2 {
            reply.subject = e.id.clone();
            reply.anchor = anchor;
        }
    }
    Some(reply)
}

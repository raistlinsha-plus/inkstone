use super::*;
use std::collections::BTreeMap;

// Six decimal places, exact add/subtract and checked overflow. Never coerce
// incompatible units, thousands separators, missing values or a guessed zero.
const SCALE: i128 = 1_000_000;
pub(super) fn amount(s: &str, f: &Field) -> Option<i128> {
    if f.unit == "元" && crate::graph::notation::explicit(s, "元") {
        return crate::graph::notation::fen(s)?.checked_mul(10_000);
    }
    let raw = s.trim().strip_suffix(&f.unit).unwrap_or(s).trim();
    let unsigned = raw.strip_prefix(['-', '+']).unwrap_or(raw);
    let (whole, part) = unsigned.split_once('.').unwrap_or((unsigned, ""));
    if whole.is_empty()
        || part.len() > 6
        || raw.ends_with('.')
        || !whole
            .bytes()
            .chain(part.bytes())
            .all(|b| b.is_ascii_digit())
    {
        return None;
    }
    let fraction = if part.is_empty() {
        0
    } else {
        part.parse::<i128>().ok()? * 10i128.pow(6 - part.len() as u32)
    };
    let n = whole
        .parse::<i128>()
        .ok()?
        .checked_mul(SCALE)?
        .checked_add(fraction)?;
    if matches!(f.id.as_str(), "registered" | "capacity") && (raw.starts_with('-') || fraction != 0)
    {
        return None;
    }
    Some(if raw.starts_with('-') { -n } else { n })
}
pub(super) fn show(n: i128) -> String {
    let abs = n.unsigned_abs();
    let sign = if n < 0 { "-" } else { "" };
    let scale = SCALE as u128;
    let s = format!("{sign}{}.{:06}", abs / scale, abs % scale);
    s.trim_end_matches('0').trim_end_matches('.').into()
}

fn metric<'a>(db: &Index<'a>, q: &str) -> Option<&'a Field> {
    let mut matches =
        db.g.schema
            .fields
            .iter()
            .filter(|f| f.kind == "number" && named(q, f));
    let f = matches.next()?;
    matches.next().is_none().then_some(f)
}

pub(super) fn compare<'a>(db: &Index<'a>, q: &str, roots: &[path::Root<'a>]) -> Option<Reply> {
    let field = metric(db, q)?;
    let [a, b] = roots else {
        return None;
    };
    if a.entity.kind != field.from || b.entity.kind != field.from {
        return None;
    }
    terms::comparison(q, field, a, b)?;
    let mut ev = Evidence::default();
    let unsure = identity::uncertain(db, &field.from);
    if [a, b].iter().any(|r| unsure.contains(r.entity.id.as_str())) {
        return Some(ev.outcome(
            db.tr(
                "可能包含重复主体或待核更正，请先核对。",
                "Check possible duplicates or corrections first.",
            ),
            "conflict",
        ));
    }
    let mut get = |e: &Entity| {
        let f = db.one(&e.id, &field.id)?;
        if !f.date.is_empty() {
            return None;
        }
        let v = amount(&f.value, field)?;
        db.identity(e, &mut ev);
        ev.add(f);
        Some(v)
    };
    let (Some(x), Some(y)) = (get(a.entity), get(b.entity)) else {
        let disputed = [a, b].iter().any(|r| {
            db.one(&r.entity.id, &field.id).is_none()
                && db
                    .rows(&r.entity.id, false)
                    .iter()
                    .any(|f| f.predicate == field.id && f.status != "history")
        });
        return Some(ev.outcome(
            db.tr(
                "两侧需要同口径且唯一的已确认数值，请先核对。",
                "Check that both values are confirmed and comparable.",
            ),
            if disputed { "conflict" } else { "missing" },
        ));
    };
    let diff = show(x.checked_sub(y)?.checked_abs()?);
    let (left, right) = (&a.entity.name, &b.entity.name);
    let unit = &field.unit;
    let winner = if x > y { left } else { right };
    let conclusion = if x == y {
        db.tr("相同", "Equal").to_owned()
    } else if db.en {
        format!("{winner} is higher by {diff}{unit}")
    } else {
        format!("{winner} 多{diff}{unit}")
    };
    Some(ev.reply(format!(
        "{conclusion}\n{} · {left} {}{unit} / {right} {}{unit}",
        field.name,
        show(x),
        show(y)
    )))
}

struct Scope<'a> {
    metric: Option<&'a Field>,
    kind: &'a str,
    filters: Vec<(&'a str, String)>,
    held: bool,
    date: Option<String>,
}

fn take_day(rest: &mut String) -> Option<String> {
    let mut start = None;
    let mut day = None;
    for (i, c) in rest
        .char_indices()
        .chain(std::iter::once((rest.len(), '!')))
    {
        if c.is_ascii_digit() {
            start.get_or_insert(i);
            continue;
        }
        if let Some(a) = start {
            if c.is_whitespace() || matches!(c, '-' | '/' | '年' | '月' | '日') {
                continue;
            }
            if let Some(d) = super::super::extract::calendar_day(rest[a..i].trim(), None) {
                day = Some((a, i, d));
                break;
            }
            start = None;
        }
    }
    let (a, b, d) = day?;
    rest.replace_range(a..b, " ");
    Some(d)
}
fn parse<'a>(db: &Index<'a>, q: &str) -> Option<Scope<'a>> {
    let field = metric(db, q);
    // Never reinterpret a missing headcount metric as a count of events.
    if field.is_none() && has(q, &["人数", "多少人", "人次", "people", "attendees"]) {
        return None;
    }
    let kind: &str = if let Some(f) = field {
        &f.from
    } else {
        if db
            .g
            .schema
            .fields
            .iter()
            .any(|f| f.kind == "number" && named(q, f))
        {
            return None;
        }
        let mut types = db.g.schema.types.iter().filter(|s| {
            locate(q, s).is_some()
                || s.as_str() == "活动" && has(q, &["events", "event ", "几场", "多少场"])
                || s.as_str() == "项目" && has(q, &["projects", "project "])
        });
        let ty = types.next()?;
        if types.next().is_some() {
            return None;
        }
        ty
    };
    let mut rest = q.to_owned();
    if let Some(f) = field {
        terms::strip_metric(&mut rest, f)?;
        if !f.unit.is_empty() {
            terms::consume(&mut rest, &format!("多少{}", f.unit));
        }
    }
    let date = if field.is_some_and(|f| f.temporal) {
        take_day(&mut rest)
    } else {
        None
    };
    let mut filters = Vec::new();
    let mut held = false;
    if kind == "活动" {
        if let Some(y) = year(&rest).map(str::to_owned) {
            filters.push(("year", y.to_owned()));
            terms::consume(&mut rest, &y);
        }
        for key in ["branch", "season"] {
            let values = db
                .out
                .values()
                .flatten()
                .filter(|f| {
                    f.predicate == key
                        && f.status == "accepted"
                        && (locate(q, &f.value).is_some()
                            || (key == "season"
                                && match f.value.as_str() {
                                    "春季" => locate(q, "spring").is_some(),
                                    "夏季" => locate(q, "summer").is_some(),
                                    "秋季" => locate(q, "autumn").is_some(),
                                    "冬季" => locate(q, "winter").is_some(),
                                    _ => false,
                                }))
                })
                .map(|f| terms::identity(key, &f.value))
                .collect::<HashSet<_>>();
            if values.len() > 1 {
                return None;
            }
            if let Some(value) = values.into_iter().next() {
                filters.push((key, value.clone()));
                terms::consume(&mut rest, &value);
                if key == "season" {
                    match value.as_str() {
                        "春季" => terms::strip(&mut rest, &["spring"]),
                        "夏季" => terms::strip(&mut rest, &["summer"]),
                        "秋季" => terms::strip(&mut rest, &["autumn"]),
                        "冬季" => terms::strip(&mut rest, &["winter"]),
                        _ => (),
                    }
                }
            }
        }
        // Consume complete, directional status phrases. "排除已举办" and
        // "已举办和取消" must not be interpreted as "only held events".
        held = [
            "实际举办",
            "已举办",
            "已举行",
            "held events",
            "events held",
            "排除取消和并场",
            "排除取消与并场",
            "排除取消、并场",
            "excluding canceled and merged",
            "excluding cancelled and merged",
            "exclude canceled and merged",
            "exclude cancelled and merged",
        ]
        .iter()
        .any(|phrase| terms::consume(&mut rest, phrase));
    }
    filters.extend(terms::attributes(db, kind, &mut rest)?);
    // Reject rather than silently ignore any other filters or subgroups.
    terms::consume(&mut rest, kind);
    match kind {
        "活动" => terms::strip(&mut rest, &["events", "event"]),
        "项目" => terms::strip(&mut rest, &["projects", "project"]),
        _ => (),
    }
    terms::strip(
        &mut rest,
        &[
            "how many",
            "what is",
            "what's",
            "the",
            "sum of",
            "total",
            "all",
            "for",
            "at",
            "in",
            "of",
            "各场",
            "记录",
            "统计",
            "合计",
            "加起来",
            "加总",
            "总共",
            "一共有",
            "把",
            "几个",
            "一共",
            "总和",
            "总额",
            "总计",
            "总数",
            "按场次",
            "共有",
            "共计",
            "求和",
            "几场",
            "多少",
            "请问",
            "图谱",
            "已核对",
            "所有",
            "全部",
            "个",
            "为",
            "是",
            "场",
            "的",
            "年",
            "人次",
            "人",
            "关于",
        ],
    );
    if !terms::empty(&rest) {
        return None;
    }
    Some(Scope {
        metric: field,
        kind,
        filters,
        held,
        date,
    })
}

enum Row {
    Outside,
    Pending,
    Exclude(String),
    Include(i128),
}

fn classify<'a>(
    db: &Index<'a>,
    spec: &Scope,
    e: &Entity,
    duplicate: bool,
    ev: &mut Evidence<'a>,
) -> Row {
    let mut unknown = duplicate;
    if e.kind == "活动"
        && ["code", "year", "branch"].iter().any(|&key| {
            db.rows(&e.id, false)
                .iter()
                .any(|f| f.predicate == key && f.status != "history")
                && db.one(&e.id, key).is_none()
        })
    {
        unknown = true;
    }
    for (key, want) in &spec.filters {
        if let Some(f) = db.one(&e.id, key) {
            if terms::identity(key, &f.value) != terms::identity(key, want) {
                return Row::Outside;
            }
        } else {
            unknown = true;
        }
    }
    let Some(&witness) = db
        .rows(&e.id, false)
        .iter()
        .chain(db.rows(&e.id, true))
        .find(|f| f.status == "accepted")
    else {
        return Row::Pending;
    };
    db.identity(e, ev);
    for (key, _) in &spec.filters {
        if let Some(f) = db.one(&e.id, key) {
            ev.add(f);
        }
    }
    if unknown {
        return Row::Pending;
    }
    if spec.held {
        let Some(f) = db.one(&e.id, "state") else {
            return Row::Pending;
        };
        ev.add(f);
        match f.value.as_str() {
            "已举办" | "已举行" | "held" => (),
            "取消" | "并场" | "已取消" | "cancelled" | "canceled" | "merged" => {
                return Row::Exclude(f.value.clone())
            }
            _ => return Row::Pending,
        }
    }
    if let Some(field) = spec.metric {
        let mut fact: Option<&Fact> = None;
        for &row in db.rows(&e.id, false) {
            if row.predicate != field.id || row.status == "history" {
                continue;
            }
            if let Some(date) = spec.date.as_deref() {
                if row.date.is_empty() {
                    return Row::Pending;
                }
                if row.date != date {
                    continue;
                }
            } else if !row.date.is_empty() {
                return Row::Pending;
            }
            if row.status != "accepted" || fact.is_some_and(|x| !terms::same_value(x, row)) {
                return Row::Pending;
            }
            fact = Some(row);
        }
        let Some(f) = fact else {
            return Row::Pending;
        };
        let Some(n) = amount(&f.value, field) else {
            return Row::Pending;
        };
        ev.add(f);
        Row::Include(n)
    } else {
        ev.add(witness);
        Row::Include(SCALE)
    }
}

pub(super) fn aggregate(db: &Index<'_>, q: &str) -> Option<Reply> {
    if has(
        q,
        &[
            "本次",
            "这次",
            "这个项目",
            "本项目",
            "该项目",
            "该活动",
            "这场",
            "刚才",
            "this event",
            "this project",
            "that event",
            "that project",
        ],
    ) {
        return Some(Evidence::default().outcome(
            db.tr(
                "请明确要统计的范围。输入项目名称、完整活动编号，或明确统计全部记录。",
                "Specify a project, full event ID, or explicitly ask for all records.",
            ),
            "clarify",
        ));
    }
    let spec = parse(db, q)?;
    if spec.metric.is_some_and(|f| f.temporal) && spec.date.is_none() {
        return Some(Evidence::default().outcome(
            db.tr(
                "该数值会随日期变化，请明确同一天再汇总。",
                "Specify one effective date to total these values.",
            ),
            "clarify",
        ));
    }
    if spec.metric.is_some_and(|f| f.id == "registered") && !spec.held {
        let tip = db.tr(
            "请明确是否仅统计已举办的场次。登记人数只能按场累加为人次。",
            "Specify whether to count held events only. Registrations do not identify unique people.",
        );
        return Some(Evidence::default().outcome(tip, "clarify"));
    }
    let mut ev = Evidence::default();
    let mut excluded = Vec::new();
    let mut values = Vec::new();
    let mut members = Vec::new();
    let mut unresolved = Vec::new();
    let mut total = 0i128;
    let mut items = BTreeMap::new();
    let unsure = identity::uncertain(db, spec.kind);
    for e in &db.g.entities {
        if e.kind != spec.kind || !db.active(&e.id) {
            continue;
        }
        let code = if e.kind == "活动" {
            db.one(&e.id, "code")
        } else {
            None
        };
        let key = code.map_or_else(
            || (false, terms::identity("name", &e.name)),
            |c| (true, terms::identity("code", &c.value)),
        );
        items.entry(key).or_insert_with(Vec::new).push(e);
    }
    if items.is_empty() {
        return None;
    }
    for ((coded, _), group) in &items {
        // Distinguish reused IDs only by complete year + branch keys.
        // An unscoped copy can overlap every other row with the same ID.
        let scope = |e: &Entity| {
            if !coded {
                return None;
            }
            let y = terms::identity("year", &db.one(&e.id, "year")?.value);
            let b = terms::identity("branch", &db.one(&e.id, "branch")?.value);
            (!y.is_empty() && !b.is_empty()).then_some((y, b))
        };
        let mut counts = HashMap::new();
        for e in group {
            *counts.entry(scope(e)).or_insert(0usize) += 1;
        }
        for e in group {
            let duplicate = unsure.contains(e.id.as_str())
                || *coded
                    && group.len() > 1
                    && (counts.contains_key(&None) || counts[&scope(e)] > 1);
            match classify(db, &spec, e, duplicate, &mut ev) {
                Row::Outside => (),
                Row::Pending => {
                    let reason = if duplicate {
                        db.tr("可能重复或有更正", "possible duplicate or correction")
                    } else {
                        db.tr("范围、状态或数值待确认", "check scope, status or amount")
                    };
                    unresolved.push(format!("{} ({reason})", e.name));
                }
                Row::Exclude(why) => excluded.push(format!("{} ({why})", e.name)),
                Row::Include(n) => {
                    let Some(next) = total.checked_add(n) else {
                        return Some(ev.outcome(
                            db.tr(
                                "超出计算范围，请缩小范围。",
                                "Number out of range. Narrow the scope.",
                            ),
                            "clarify",
                        ));
                    };
                    total = next;
                    values.push(show(n));
                    if members.len() < 12 {
                        members.push(if spec.metric.is_some() {
                            format!("{} ({})", e.name, show(n))
                        } else {
                            e.name.clone()
                        });
                    }
                }
            }
        }
    }
    // A non-empty graph may have no record at the intersection of the
    // requested filters. Leave document lookup available in that case.
    if values.is_empty() && excluded.is_empty() && unresolved.is_empty() {
        return Some(ev.outcome(
            db.tr(
                "没有已核实的记录同时符合这些条件。请核对筛选范围或查看原文。",
                "No reviewed record matches all filters. Check the scope or search the documents.",
            ),
            "missing",
        ));
    }
    let mut text = String::new();
    let pending = unresolved.len();
    let partial = pending > 0 || db.incomplete;
    if !partial && !values.is_empty() {
        text.push_str(db.tr("已核对的图谱记录合计", "Total for reviewed graph records"));
    } else if !values.is_empty() {
        text.push_str(db.tr("已核实小计", "Verified subtotal (partial)"));
    }
    if !values.is_empty() {
        let unit = match spec.metric {
            Some(f) if f.id == "registered" => db.tr("人次", " registrations"),
            Some(f) => &f.unit,
            None => "",
        };
        text.push_str(&format!(" {}{unit}\n", show(total)));
    } else {
        text.push_str(db.tr(
            "没有可计入的已核实记录。\n",
            "No verified records to include.\n",
        ));
    }
    let (count, skip) = (values.len(), excluded.len());
    let scope = spec
        .filters
        .iter()
        .map(|(_, v)| v.as_str())
        .chain(spec.date.as_deref())
        .collect::<Vec<_>>()
        .join(" ");
    let label = spec.metric.map_or(spec.kind, |f| label(f, db.en));
    text.push_str(&format!("{scope} {label} · "));
    text.push_str(&if db.en {
        format!("Included {count}, excluded {skip}, unresolved {pending}")
    } else {
        format!("计入 {count}，排除 {skip}，待核 {pending}")
    });
    if partial {
        text.push_str(db.tr(
            "。有未读、待核或不完整来源，不能确定完整结果。",
            ". Unread, partial or unresolved data prevents a complete result.",
        ));
    }
    if spec.metric.is_some() && !values.is_empty() && values.len() <= 30 {
        text.push_str(&format!("\n{} = {}", values.join(" + "), show(total)));
    }
    if !members.is_empty() {
        text.push_str(db.tr("\n计入项 · ", "\nIncluded · "));
        text.push_str(&members.join(" / "));
        if count > members.len() {
            text.push('…');
        }
    }
    if !excluded.is_empty() {
        text.push_str(db.tr("\n排除项 · ", "\nExcluded · "));
        text.push_str(&excluded[..excluded.len().min(16)].join(" / "));
        if skip > 16 {
            text.push('…');
        }
    }
    if pending > 0 {
        text.push_str(db.tr("\n待核对 · ", "\nTo review · "));
        text.push_str(&unresolved[..pending.min(12)].join(" / "));
        if pending > 12 {
            text.push('…');
        }
    }
    let gaps: Vec<_> =
        db.g.sources
            .iter()
            .enumerate()
            .filter(|(_, s)| s.partial || !s.issues.is_empty())
            .collect();
    if !gaps.is_empty() {
        text.push_str(db.tr("\n来源未完整核对 · ", "\nIncomplete sources · "));
        for (n, (i, s)) in gaps.iter().take(6).enumerate() {
            if n > 0 {
                text.push_str(" / ");
            }
            text.push_str(&format!("#{}", i + 1));
            if !s.issues.is_empty() {
                text.push_str(&if db.en {
                    format!(" ({} issues)", s.issues.len())
                } else {
                    format!(" ({} 项未识别)", s.issues.len())
                });
            }
        }
        if gaps.len() > 6 {
            text.push('…');
        }
    }
    Some(ev.outcome(text, if partial { "partial" } else { "full" }))
}

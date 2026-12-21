//! Attribute-filtered ID candidates for hybrid retrieval. No inferred facts,
//! no subtotal, no graph-generated evidence. Every operand must come from
//! a unique confirmed row; ambiguous clauses defer to document retrieval.
use super::*;

const LIMIT: usize = 32;

fn request_kind<'a>(db: &Index<'a>, q: &str) -> Option<&'a str> {
    let mut kinds = db.g.schema.types.iter().filter(|t| {
        locate(q, t).is_some()
            || match t.as_str() {
                "活动" => ["event", "events", "几场", "各场", "多少场"]
                    .iter()
                    .any(|word| locate(q, word).is_some()),
                "项目" => ["project", "projects"]
                    .iter()
                    .any(|word| locate(q, word).is_some()),
                _ => false,
            }
    });
    if let Some(kind) = kinds.next() {
        return kinds.next().is_none().then_some(kind.as_str());
    }
    let kinds: HashSet<_> =
        db.g.schema
            .fields
            .iter()
            .filter(|f| named(q, f))
            .map(|f| f.from.as_str())
            .collect();
    (kinds.len() == 1).then(|| *kinds.iter().next().unwrap())
}

// Keep the direction of explicit status filters. "Exclude held" or
// simultaneous inclusion of cancelled and held items has no safe default.
fn status(rest: &mut String) -> Option<Option<&'static str>> {
    let statuses = [
        (
            "held",
            &[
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
            ][..],
        ),
        ("cancelled", &["已取消", "取消", "cancelled", "canceled"]),
        ("merged", &["并场", "merged"]),
    ];
    let mut selection = None;
    for (key, terms) in statuses {
        if terms.iter().any(|name| terms::consume(rest, name)) && selection.replace(key).is_some() {
            return None;
        }
    }
    Some(selection)
}

fn state(v: &str) -> &str {
    match v {
        "已举办" | "已举行" | "held" => "held",
        "已取消" | "取消" | "cancelled" | "canceled" => "cancelled",
        "并场" | "merged" => "merged",
        other => other,
    }
}

fn event_filters<'a>(db: &Index<'a>, rest: &mut String) -> Option<Vec<(&'a str, String)>> {
    let mut filters = Vec::new();
    if let Some(value) = status(rest)? {
        filters.push(("state", value.into()));
    }
    if let Some(y) = year(rest).map(str::to_owned) {
        terms::consume(rest, &y);
        if year(rest).is_some() {
            return None;
        }
        filters.push(("year", y));
    }
    let mut season = None;
    for (name, en) in [
        ("春季", "spring"),
        ("夏季", "summer"),
        ("秋季", "autumn"),
        ("冬季", "winter"),
    ] {
        if (terms::consume(rest, name) || terms::consume(rest, en))
            && season.replace(name).is_some()
        {
            return None;
        }
    }
    if let Some(v) = season {
        filters.push(("season", v.into()));
    }
    let branches: HashSet<_> = db
        .out
        .values()
        .flatten()
        .filter(|f| {
            f.predicate == "branch"
                && f.status == "accepted"
                && f.value.trim().chars().count() > 1
                && locate(rest, &f.value).is_some()
        })
        .map(|f| terms::identity("branch", &f.value))
        .collect();
    if branches.len() > 1 {
        return None;
    }
    if let Some(b) = branches.into_iter().next() {
        terms::consume(rest, &b);
        filters.push(("branch", b));
    }
    if rest.contains("分馆") {
        return None;
    }
    Some(filters)
}

fn matches(db: &Index<'_>, e: &Entity, filters: &[(&str, String)]) -> bool {
    filters.iter().all(|(p, v)| {
        db.one(&e.id, p).is_some_and(|f| {
            let value = terms::identity(p, &f.value);
            f.date.is_empty()
                && if *p == "state" {
                    state(&value) == v
                } else {
                    value == *v
                }
        })
    })
}

fn cohort(g: &Graph, q: &str) -> Option<Vec<String>> {
    if q.trim().is_empty() || q.len() > 8192 || g.facts.is_empty() {
        return None;
    }
    let mut rest = q.trim().to_ascii_lowercase();
    let db = Index::new(g, false);
    // A failed explicit entity query must not expand to a broader cohort.
    if !path::roots(&db, &rest).is_empty() {
        return None;
    }
    let kind = request_kind(&db, &rest)?;
    let mut filters = if kind == "活动" {
        event_filters(&db, &mut rest)?
    } else {
        vec![]
    };
    if has(
        &rest,
        &[
            "排除",
            "不要",
            "未举办",
            "不含",
            "不包括",
            "除了",
            "并非",
            "不是",
            "以外",
            "本次",
            "这次",
            "那个",
            "这个",
            "本项目",
            "该项目",
            "该活动",
            "not ",
            "except ",
            "exclude",
            "excluding",
            "without ",
            "this project",
            "this event",
            "或",
            " or ",
        ],
    ) {
        return None;
    }
    filters.extend(terms::attributes(&db, kind, &mut rest)?);
    if filters.is_empty() {
        return None;
    }
    let unsure = identity::uncertain(&db, kind);
    let mut selected = vec![];
    for e in
        db.g.entities
            .iter()
            .filter(|e| e.kind == kind && !unsure.contains(e.id.as_str()))
    {
        if !matches(&db, e, &filters) {
            continue;
        }
        // A ranking limit must never silently select the first N subjects.
        if selected.len() >= LIMIT {
            return None;
        }
        selected.push(e.id.clone());
    }
    Some(selected)
}

pub(super) fn select(g: &Graph, q: &str) -> Vec<String> {
    cohort(g, q).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::super::super::{default_schema, extract, Input, Source};
    use super::*;

    fn append(g: &mut Graph, doc: &str, raw: &str) {
        let input = Input {
            doc: doc.into(),
            hash: crate::files::hash(raw),
            text: raw.into(),
            title: doc.into(),
            ..Default::default()
        };
        let p = extract::local(g, &input);
        g.sources.push(Source {
            doc: doc.into(),
            hash: input.hash,
            ..Default::default()
        });
        g.entities.extend(p.entities);
        g.facts.extend(p.facts.into_iter().map(|mut f| {
            f.status = "accepted".into();
            f
        }));
    }
    fn schema() -> Graph {
        Graph {
            schema: default_schema(),
            ..Default::default()
        }
    }
    #[test]
    fn narrows_to_confirmed_event_attributes() {
        let mut g = schema();
        let (packet, _) = crate::evaluation_v065::load("v3.1-rc", "local.json");
        for d in &packet.documents {
            append(&mut g, &d.path, &d.text);
        }
        let q = "2026年枫桥分馆春季活动登记人数合计多少？排除取消和并场记录。";
        assert!(seeds(&g, q).is_empty());
        let ids = super::super::expansion(&g, q);
        assert_eq!(ids.len(), 7);
        assert_eq!(select(&g, "汇总枫桥分馆春季各场活动的报名情况").len(), 9);
        assert_eq!(select(&g, "2026年枫桥分馆春季已取消的活动").len(), 1);
        for q in [
            "活动",
            "2026 年的活动",
            "排除已举办活动",
            "2026 年南亭分馆春季活动",
            "枫桥分馆春季和秋季活动",
            "枫桥分馆春季活动中除了已举办的",
            "本次枫桥分馆活动",
            "2026年枫桥分馆春季活动 YH-0505",
        ] {
            assert!(select(&g, q).is_empty(), "{q}");
        }
        let target = g
            .facts
            .iter_mut()
            .find(|r| r.subject == ids[0] && r.predicate == "branch")
            .unwrap();
        target.status = "pending".into();
        assert_eq!(select(&g, q).len(), 6);
    }

    #[test]
    fn custom_categories_use_confirmed_values_only() {
        let mut g = schema();
        g.schema.fields.push(Field {
            id: "region".into(),
            name: "地区".into(),
            kind: "text".into(),
            from: "项目".into(),
            ..Default::default()
        });
        append(
            &mut g,
            "A",
            "|项目|地区|\n|---|---|\n|远航|北区|\n|星河|南区|",
        );
        let q = "说明北区项目的负责人变更";
        let ids = super::super::expansion(&g, q);
        assert_eq!(ids.len(), 1);
        assert_eq!(
            ids[0],
            g.entities.iter().find(|e| e.name == "远航").unwrap().id
        );
        assert!(select(&g, "北区和南区项目").is_empty());
        assert!(select(&g, "排除北区的项目").is_empty());
        g.sources.clear();
        assert!(select(&g, q).is_empty());
    }
}

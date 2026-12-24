//! Conservative identity checks for arithmetic. Matching hints NEVER create
//! links. Two records suspected to refer to one item stay out until review.
use super::*;

fn key(raw: &str) -> String {
    raw.chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase()
}

fn labels(db: &Index<'_>, e: &Entity) -> HashSet<String> {
    let mut names: HashSet<_> = std::iter::once(&e.name)
        .chain(&e.aliases)
        .map(|v| key(v))
        .collect();
    if let Some((title, _)) = db.inline_project(e) {
        names.insert(key(title));
    }
    if e.kind == "活动" {
        // A managed register title includes its branch, year, season and ID.
        // A separately entered row may only name the event itself.
        let mut title = e.name.trim().to_owned();
        for p in ["year", "branch", "season", "code"] {
            if let Some(f) = db.one(&e.id, p) {
                if let Some((a, b)) = locate(&title.to_ascii_lowercase(), &f.value) {
                    title.replace_range(a..b, " ");
                }
            }
        }
        let short = key(&title);
        if short.chars().count() >= 2 {
            names.insert(short);
        }
    }
    names
}

fn value(db: &Index<'_>, e: &Entity, p: &str) -> Option<String> {
    db.one(&e.id, p).map(|f| terms::identity(p, &f.value))
}

fn parts<'a>(db: &Index<'a>, e: &'a Entity) -> Option<Vec<String>> {
    if db.mismatched_project(e) {
        return None;
    }
    if let Some(facts) = db.key(e) {
        return Some(facts.iter().map(|f| key(&f.value)).collect());
    }
    let (_, id) = db.inline_project(e)?;
    Some(vec![key(id)])
}

fn overlaps<'a>(db: &Index<'a>, a: &'a Entity, b: &'a Entity) -> bool {
    if let (Some(x), Some(y)) = (parts(db, a), parts(db, b)) {
        if x != y {
            return false;
        }
    }
    if a.kind != "活动" {
        return true;
    }
    // Complete codes are handled by the stricter scoped key check in numbers.
    if db.one(&a.id, "code").is_some() && db.one(&b.id, "code").is_some() {
        return false;
    }
    !["year", "branch", "day", "season"]
        .iter()
        .any(|p| matches!((value(db,a,p),value(db,b,p)),(Some(x),Some(y)) if x!=y))
}

fn pair<'a>(a: &'a str, b: &'a str) -> (&'a str, &'a str) {
    if a < b {
        (a, b)
    } else {
        (b, a)
    }
}

pub(super) fn uncertain<'a>(db: &Index<'a>, kind: &str) -> HashSet<&'a str> {
    let separate: HashSet<_> =
        db.g.schema
            .separate
            .iter()
            .filter_map(|p| match p.as_slice() {
                [a, b] => Some(pair(a, b)),
                _ => None,
            })
            .collect();
    let mut pending = HashSet::new();
    let mut buckets: HashMap<String, Vec<&Entity>> = HashMap::new();
    let mut rooms: HashMap<String, Vec<&Entity>> = HashMap::new();
    let mut codes: HashMap<String, Vec<&Entity>> = HashMap::new();
    let mut updates = Vec::new();
    let configured =
        db.g.schema
            .fields
            .iter()
            .any(|f| f.identity && f.from == kind);
    let mut keys: HashMap<Vec<String>, &str> = HashMap::new();
    for e in
        db.g.entities
            .iter()
            .filter(|e| e.kind == kind && db.active(&e.id))
    {
        if configured || db.inline_project(e).is_some() {
            if let Some(k) = parts(db, e) {
                if let Some(previous) = keys.insert(k, e.id.as_str()) {
                    pending.extend([previous, e.id.as_str()]);
                }
            } else {
                pending.insert(e.id.as_str());
            }
        }
        for label in labels(db, e) {
            buckets.entry(label).or_default().push(e);
        }
        if kind != "活动" {
            continue;
        }
        if let Some(code) = value(db, e, "code") {
            codes.entry(code).or_default().push(e);
        }
        if let Some(venue) = db.one(&e.id, "venue").and_then(|f| db.entity(&f.object)) {
            rooms.entry(key(&venue.name)).or_default().push(e);
        }
        for f in db.rows(&e.id, false).iter().filter(|f| {
            f.predicate == "registered"
                && f.status != "history"
                && has(&f.quote, &["更正为", "改为"])
        }) {
            updates.push((e, key(&f.quote)));
        }
    }
    for group in buckets.values().filter(|v| v.len() > 1) {
        let cross = kind == "活动" && group.iter().all(|e| db.one(&e.id, "code").is_some());
        if cross {
            continue;
        }
        // Do not enumerate a quadratic number of pairs for a common alias.
        if group.len() > 96 {
            pending.extend(group.iter().map(|e| e.id.as_str()));
            continue;
        }
        for (i, a) in group.iter().enumerate() {
            for b in &group[i + 1..] {
                if !separate.contains(&pair(&a.id, &b.id)) && overlaps(db, a, b) {
                    pending.extend([a.id.as_str(), b.id.as_str()]);
                }
            }
        }
    }
    // A standalone correction may not repeat the ID. A matching venue,
    // calendar day and event name are sufficient to BLOCK the old amount.
    // They are not sufficient to merge the two subjects automatically.
    for (e, quote) in updates {
        let mut block = |other: &'a Entity| {
            if e.id != other.id && !separate.contains(&pair(&e.id, &other.id)) {
                pending.extend([e.id.as_str(), other.id.as_str()]);
            }
        };
        for token in quote.split(|c: char| !c.is_ascii_alphanumeric() && !matches!(c, '-' | '_')) {
            if let Some(group) = codes.get(token) {
                for other in group {
                    block(other);
                }
            }
        }
        if let Some((room, _)) = quote.rsplit_once("室") {
            let room = room
                .rsplit(['，', ',', '。', '、', '；', ';'])
                .next()
                .unwrap_or("");
            let Some(group) = rooms.get(&format!("{room}室")) else {
                continue;
            };
            for other in group {
                let Some(day) = db.one(&other.id, "day") else {
                    continue;
                };
                let Ok(day) = chrono::NaiveDate::parse_from_str(&day.value, "%Y-%m-%d") else {
                    continue;
                };
                if [
                    day.format("%-m月%-d日").to_string(),
                    day.format("%m月%d日").to_string(),
                    day.to_string(),
                ]
                .iter()
                .any(|d| locate(&quote, d).is_some())
                    && labels(db, other)
                        .iter()
                        .any(|s| s.chars().count() >= 2 && quote.contains(s))
                {
                    block(other);
                }
            }
        }
    }
    pending
}

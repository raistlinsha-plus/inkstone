//! Rank source lines, never graph-generated text. The two-hop path is a
//! candidate unit: do not return a far end if its bridge won't fit.
use super::*;

const PER_DOCUMENT: usize = 3;
const TOTAL: usize = 12;

fn mention(q: &str, term: &str) -> bool {
    let word = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '-');
    let term = term.trim().to_ascii_lowercase();
    term.chars().count() >= 2
        && q.match_indices(&term).any(|(a, s)| {
            !(term.starts_with(word) && q[..a].ends_with(word)
                || term.ends_with(word) && q[a + s.len()..].starts_with(word))
        })
}

struct Group<'a> {
    priority: u8,
    bridge: Option<&'a Fact>,
    target: &'a Fact,
}

fn select<'a>(mut groups: Vec<Group<'a>>) -> Vec<&'a Fact> {
    groups.sort_by_key(|g| (g.priority, &g.target.doc, g.target.line));
    let mut picked: Vec<&Fact> = vec![];
    for g in groups {
        let before = picked.len();
        for f in g.bridge.into_iter().chain([g.target]) {
            if picked.iter().any(|r| r.doc == f.doc && r.line == f.line) {
                continue;
            }
            if picked.len() == TOTAL
                || picked.iter().filter(|r| r.doc == f.doc).count() >= PER_DOCUMENT
            {
                picked.truncate(before);
                break;
            }
            picked.push(f);
        }
        if picked.len() == TOTAL {
            break;
        }
    }
    picked
}

pub(super) fn ranked(s: &service::Snapshot, q: &str, scope: Option<&str>) -> Vec<SearchResult> {
    let scoped;
    let g = if let Some(path) = scope {
        // Resolve names, keys, filters and paths inside the same boundary.
        let mut graph = s.graph.clone();
        let keep = |doc: &String| s.paths.get(doc).is_some_and(|(p, _)| p == path);
        graph.facts.retain(|f| keep(&f.doc));
        graph.sources.retain(|source| keep(&source.doc));
        scoped = graph;
        &scoped
    } else {
        &s.graph
    };
    let q = q.to_ascii_lowercase();
    let mut seeds = query::seeds(g, &q);
    let cohort = seeds.is_empty();
    if cohort {
        seeds = query::expansion(g, &q);
    } else if seeds.len() > 8 {
        return vec![];
    }
    if seeds.is_empty() {
        return vec![];
    }
    let seeds: HashSet<_> = seeds.into_iter().collect();
    // Reuse the typed path resolver's exact fields, day and direction. Its
    // answer and computed totals are never passed to retrieval. A dated row
    // not proven relevant to this question cannot enter via a loose match.
    let precise: HashSet<_> = (!cohort)
        .then(|| query::ask(g, &q))
        .flatten()
        .filter(|reply| reply.status == "full")
        .map(|reply| reply.ids.into_iter().collect())
        .unwrap_or_default();
    let requested: HashSet<_> = g
        .schema
        .fields
        .iter()
        .filter(|field| {
            mention(&q, &field.name)
                || mention(&q, &field.inverse)
                || field.aliases.iter().any(|a| mention(&q, a))
                || extract::aliases(&field.id).iter().any(|a| mention(&q, a))
        })
        .map(|p| &p.id)
        .collect();
    let keys: HashSet<_> = g
        .schema
        .fields
        .iter()
        .filter(|p| p.identity || p.id == "code")
        .map(|p| &p.id)
        .collect();
    let approved = g.facts.iter().filter(|f| {
        f.status == "accepted"
            && (f.date.is_empty() || precise.contains(&f.id))
            && s.paths.contains_key(&f.doc)
    });
    let mut adjacent = HashMap::new();
    let mut groups = Vec::new();
    for f in approved.clone() {
        let from = seeds.contains(&f.subject);
        let to = !f.object.is_empty() && seeds.contains(&f.object);
        if !from && !to {
            continue;
        }
        let key = keys.contains(&f.predicate);
        let priority = if requested.contains(&f.predicate)
            || (precise.contains(&f.id)
                && !key
                && !matches!(f.predicate.as_str(), "year" | "branch" | "season"))
        {
            1
        } else if key && mention(&q, &f.value) {
            2
        } else if precise.contains(&f.id) || key || mention(&q, &f.value) {
            4
        } else if !f.object.is_empty() {
            5
        } else {
            6
        };
        if !f.object.is_empty() && from != to {
            let endpoint = if from { &f.object } else { &f.subject };
            if adjacent.len() < 32 || adjacent.contains_key(endpoint) {
                let best = adjacent.entry(endpoint).or_insert((priority, f));
                if priority < best.0 || precise.contains(&f.id) && !precise.contains(&best.1.id) {
                    *best = (priority, f);
                }
            }
        }
        groups.push(Group {
            priority,
            bridge: None,
            target: f,
        });
    }
    if !cohort && !adjacent.is_empty() {
        for f in approved {
            if seeds.contains(&f.subject)
                || seeds.contains(&f.object)
                || !(requested.contains(&f.predicate) || precise.contains(&f.id))
            {
                continue;
            }
            for endpoint in [&f.subject, &f.object] {
                let Some(&(_, bridge)) = adjacent.get(endpoint) else {
                    continue;
                };
                let exact = precise.contains(&bridge.id) && precise.contains(&f.id);
                if !exact
                    && (!precise.is_empty()
                        || bridge.predicate == f.predicate
                        || !bridge.date.is_empty()
                        || !f.date.is_empty())
                {
                    continue;
                }
                groups.push(Group {
                    priority: if exact || requested.contains(&bridge.predicate) {
                        0
                    } else {
                        3
                    },
                    bridge: Some(bridge),
                    target: f,
                });
            }
        }
    }
    select(groups)
        .into_iter()
        .enumerate()
        .filter_map(|(i, f)| item(s, f, i))
        .collect()
}

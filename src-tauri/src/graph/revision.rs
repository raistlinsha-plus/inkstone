//! Review continuity across edits. Only the current text may be displayed. A
//! unique quote and the same typed endpoints must both survive the new scan.
use super::*;
use serde_json::{json, Value};

#[derive(Default, Serialize)]
pub(super) struct Delta {
    kept: usize,
    changed: usize,
    added: usize,
    retired: usize,
    // Used only to reconnect proven identities during a controlled local
    // refresh. No IDs or decisions from a previous version go into the diff.
    #[serde(skip)]
    pub(super) links: HashMap<String, String>,
    #[serde(skip)]
    pub(super) carried: HashSet<String>,
}

fn label<'a>(map: &'a HashMap<&str, &'a Entity>, id: &str) -> &'a str {
    map.get(id).map_or("", |e| &e.name)
}
fn field_unchanged(old: &Graph, new: &Graph, p: &str) -> bool {
    let before = old.schema.fields.iter().find(|x| x.id == p);
    before.is_some() && before == new.schema.fields.iter().find(|x| x.id == p)
}
fn unique_lines(input: &Input) -> HashMap<&str, usize> {
    let mut lines = HashMap::new();
    for (i, s) in input.text.lines().enumerate() {
        lines.entry(s).and_modify(|n| *n = 0).or_insert(i + 1);
    }
    lines
}
// Entity IDs incorporate the source digest and line, so compare typed names
// and complete keys instead. A pending *local* key in the replacement scan
// can match a previously verified value; no other pending claim is proof.
type Key<'a> = Vec<(&'a str, &'a str)>;
fn anchors<'a>(
    g: &'a Graph,
    other: &Graph,
    doc: &str,
    proposed: bool,
) -> HashMap<&'a str, Key<'a>> {
    let mut required: HashMap<&str, Vec<&str>> = HashMap::new();
    let mut invalid = HashSet::new();
    for p in &g.schema.fields {
        if p.identity {
            required.entry(&p.from).or_default().push(&p.id);
            if !field_unchanged(g, other, &p.id) {
                invalid.insert(p.from.as_str());
            }
        }
    }
    let event = required.entry("活动").or_default();
    for p in ["code", "year", "branch"] {
        if !event.contains(&p) {
            event.push(p);
        }
        if !field_unchanged(g, other, p) {
            invalid.insert("活动");
        }
    }
    for ids in required.values_mut() {
        ids.sort_unstable();
    }
    let mut active = HashSet::new();
    let mut values = HashMap::new();
    for f in g.facts.iter().filter(|f| f.doc == doc) {
        active.insert(f.subject.as_str());
        active.insert(f.object.as_str());
        if !matches!(f.status.as_str(), "accepted" | "pending") {
            continue;
        }
        let usable = (f.status == "accepted" || proposed && f.method == "local")
            && f.date.is_empty()
            && !f.value.trim().is_empty();
        let value = usable.then_some(f.value.as_str());
        values
            .entry((f.subject.as_str(), f.predicate.as_str()))
            // Even identical duplicates cannot prove a unique identity line.
            .and_modify(|v| *v = None)
            .or_insert(value);
    }
    let mut unique = HashMap::new();
    for e in g.entities.iter().filter(|e| active.contains(e.id.as_str())) {
        if invalid.contains(e.kind.as_str()) {
            continue;
        }
        let keys = required.get(e.kind.as_str()).into_iter().flatten();
        let Some(parts) = keys
            .map(|&p| Some((p, values.get(&(e.id.as_str(), p)).copied().flatten()?)))
            .collect::<Option<Key>>()
        else {
            continue;
        };
        // In the absence of keys, names must be unique within the document.
        // A duplicated complete key is unsafe even if the labels differ.
        let name = if parts.is_empty() {
            e.name.as_str()
        } else {
            ""
        };
        unique
            .entry((&e.kind, name, parts))
            .and_modify(|id| *id = None)
            .or_insert(Some(e.id.as_str()));
    }
    unique
        .into_iter()
        .filter_map(|((_, _, keys), id)| Some((id?, keys)))
        .collect()
}
/// Never transfer a decision on the strength of a value alone. If a document
/// now contains two identical quotes, both require a fresh review.
pub(super) fn rebase(old: &Graph, g: &mut Graph, input: &Input) -> Delta {
    let mut delta = Delta::default();
    let mut positions = unique_lines(input);
    // Losing a duplicate row must not let its decision win by iteration order.
    // Multiple predicates citing the very same line are still unambiguous.
    let mut earlier = HashMap::new();
    let mut claims = HashSet::new();
    let mut ambiguous = HashSet::new();
    for f in old.facts.iter().filter(|f| f.doc == input.doc) {
        // Two decisions on the same source line must not be resolved by
        // whichever row happens to come first in the database.
        if !claims.insert((
            &f.quote,
            &f.predicate,
            &f.subject,
            &f.value,
            &f.object,
            &f.date,
        )) {
            ambiguous.insert((&f.quote, &f.predicate));
        }
        if earlier
            .insert(&f.quote, f.line)
            .is_some_and(|line| line != f.line)
        {
            positions.remove(f.quote.as_str());
        }
    }
    let before: HashMap<_, _> = old.entities.iter().map(|e| (e.id.as_str(), e)).collect();
    let after: HashMap<_, _> = g.entities.iter().map(|e| (e.id.as_str(), e)).collect();
    let prior = anchors(old, g, &input.doc, false);
    let current = anchors(g, old, &input.doc, true);
    let same_endpoint = |a: &str, b: &str| {
        if a.is_empty() || b.is_empty() {
            return a.is_empty() && b.is_empty();
        }
        before
            .get(a)
            .zip(after.get(b))
            .is_some_and(|(a, b)| a.kind == b.kind && a.name == b.name)
            && prior
                .get(a)
                .zip(current.get(b))
                .is_some_and(|(x, y)| x == y)
    };
    let mut matched = HashSet::new();
    let mut changed = Vec::new();
    let mut replacements = vec![];
    let mut attach = vec![];
    let mut missing = HashMap::new();
    let mut previously: HashMap<(&str, &str), Vec<usize>> = HashMap::new();
    for (i, n) in g
        .facts
        .iter()
        .enumerate()
        .filter(|(_, f)| f.doc == input.doc)
    {
        previously
            .entry((&n.predicate, label(&after, &n.subject)))
            .or_default()
            .push(i);
    }
    for f in old.facts.iter().filter(|f| f.doc == input.doc) {
        let same =
            field_unchanged(old, g, &f.predicate) && !ambiguous.contains(&(&f.quote, &f.predicate));
        let line = positions.get(f.quote.as_str()).copied().unwrap_or_default();
        let candidates = previously
            .get(&(f.predicate.as_str(), label(&before, &f.subject)))
            .map(Vec::as_slice)
            .unwrap_or_default();
        let mut identical = candidates.iter().copied().filter(|&i| {
            let n = &g.facts[i];
            n.quote == f.quote
                && n.date == f.date
                && n.value == f.value
                && n.line == line
                && same_endpoint(&f.subject, &n.subject)
                && same_endpoint(&f.object, &n.object)
        });
        if let Some(i) = identical
            .next()
            .filter(|_| line > 0 && same && identical.next().is_none())
        {
            let n = &g.facts[i];
            if !matched.insert(i) {
                delta.retired += 1;
                continue;
            }
            delta.carried.insert(n.id.clone());
            if f.status == "accepted" {
                for (from, to) in [(&n.subject, &f.subject), (&n.object, &f.object)] {
                    if !to.is_empty() && before[to.as_str()].aliases.is_empty() {
                        delta.links.insert(from.clone(), to.clone());
                    }
                }
            }
            if n.status == "pending" && f.status != "pending" {
                replacements.push((i, f.status.clone()));
            }
            delta.kept += 1;
        } else if !candidates.is_empty() {
            changed.push(candidates);
        } else if same
            && line > 0
            && matches!(f.method.as_str(), "manual" | "sheet" | "ai")
            && !g.facts.iter().any(|n| n.id == f.id)
            && validate::supported(old, &Fact { line, ..f.clone() }, input)
            && [&f.subject, &f.object]
                .iter()
                .filter(|s| !s.is_empty())
                .all(|s| {
                    let e = before[s.as_str()];
                    // Do not reintroduce a name or alias from any hidden source.
                    prior.get(s.as_str()).is_some_and(|keys| keys.is_empty())
                        && input.text.contains(&e.name)
                        && e.aliases.is_empty()
                        && after.get(s.as_str()).is_none_or(|n| *n == e)
                        && !g
                            .entities
                            .iter()
                            .any(|n| n.kind == e.kind && n.name == e.name && n.id != e.id)
                })
        {
            for id in [&f.subject, &f.object] {
                if !id.is_empty() && !after.contains_key(id.as_str()) {
                    missing.insert(id.clone(), before[id.as_str()].clone());
                }
            }
            delta.carried.insert(f.id.clone());
            for id in [&f.subject, &f.object] {
                if !id.is_empty() && f.status == "accepted" {
                    delta.links.insert(id.clone(), id.clone());
                }
            }
            attach.push(Fact {
                hash: input.hash.clone(),
                line,
                ..f.clone()
            });
            delta.kept += 1;
        } else {
            delta.retired += 1;
        }
    }
    // A changed value must not consume the match for a later exact row.
    for candidates in changed {
        if candidates.iter().any(|i| matched.insert(*i)) {
            delta.changed += 1;
        } else {
            delta.retired += 1;
        }
    }
    delta.added = g
        .facts
        .iter()
        .filter(|f| f.doc == input.doc)
        .count()
        .saturating_sub(matched.len());
    for (i, status) in replacements {
        g.facts[i].status = status;
    }
    let mut restored: Vec<_> = missing.into_values().collect();
    restored.sort_by(|a, b| a.id.cmp(&b.id));
    g.entities.extend(restored);
    g.facts.extend(attach);
    delta
}

#[tauri::command]
pub(crate) async fn graph_changes(
    state: tauri::State<'_, AppState>,
    project_id: String,
    id: String,
    hash: String,
    proposal: Proposed,
    expected: String,
) -> Result<Value, String> {
    let ws = service::current(&state, &project_id)?;
    let snap = service::snapshot(&state.data_dir, &ws, &project_id, false)?.ok_or("空间不可用")?;
    if expected != snap.rev {
        return Err("图谱或资料已变化，请重新打开".into());
    }
    let input = service::read_input(&state, &project_id, &id, true)?;
    if input.hash != hash
        || proposal.facts.iter().any(|f| f.doc != id || f.hash != hash)
        || proposal.facts.len() > 1000
    {
        return Err("来源已变化，请重新提取".into());
    }
    let c = library::conn(&state.data_dir)?;
    let (_, old) = store::read(&c, &project_id)?;
    let mut draft = snap.graph;
    draft.facts.retain(|f| f.doc != id);
    draft.facts.extend(proposal.facts);
    draft.entities.extend(proposal.entities);
    // Return counts only. Neither stale names nor previous text leave Rust.
    let delta = rebase(&old, &mut draft, &input);
    if service::snapshot(&state.data_dir, &ws, &project_id, false)?
        .is_none_or(|s| s.rev != expected)
    {
        return Err("图谱或资料已变化，请重新预览".into());
    }
    Ok(json!(delta))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keyed(raw: &str, accepted: bool) -> (Graph, Input) {
        let mut g = Graph {
            schema: default_schema(),
            ..Default::default()
        };
        for (id, name) in [("pid", "项目编号"), ("region", "地区")] {
            g.schema.fields.push(Field {
                id: id.into(),
                name: name.into(),
                from: "项目".into(),
                kind: "text".into(),
                identity: true,
                ..Default::default()
            });
        }
        let input = Input {
            doc: "one".into(),
            text: raw.into(),
            hash: files::hash(raw),
            ..Default::default()
        };
        let p = extract::local(&g, &input);
        g.entities = p.entities;
        g.facts = p.facts;
        if accepted {
            for f in &mut g.facts {
                f.status = "accepted".into();
            }
        }
        (g, input)
    }

    #[test]
    fn reanchor_requires_the_entire_key_on_both_sides() {
        let body = "# 项目：远航计划\n项目编号：PX-17\n地区：东岸\n负责人：许青";
        let (old, _) = keyed(body, true);
        assert_eq!(old.facts.len(), 3);
        for (text, expected) in [
            (format!("\n{body}"), "accepted"),
            (body.replace("PX-17", "PX-18"), "pending"),
            (body.replace("东岸", "南岸"), "pending"),
            (body.replace("地区：东岸", ""), "pending"),
            (
                body.replace("地区：东岸", "地区：东岸\n地区：东岸"),
                "pending",
            ),
            (
                body.replace("地区：东岸", "地区：东岸\n地区：南岸"),
                "pending",
            ),
            (
                format!("{body}\n# 项目：近岸\n项目编号：PX-17\n地区：东岸"),
                "pending",
            ),
        ] {
            let (mut new, input) = keyed(&text, false);
            rebase(&old, &mut new, &input);
            let owner = new.facts.iter().find(|f| f.predicate == "owner").unwrap();
            assert_eq!(owner.status, expected, "{text}");
        }
    }

    #[test]
    fn deleting_a_duplicate_quote_does_not_pick_one_prior_decision() {
        let text = "# 项目：远航计划\n项目编号：PX-17\n地区：东岸\n负责人：许青";
        let (mut old, _) = keyed(&format!("{text}\n负责人：许青"), true);
        old.facts.last_mut().unwrap().status = "rejected".into();
        // Both prior lines pointed at the very same reviewed person.
        let shared = old.facts[2].object.clone();
        old.facts[3].object = shared;
        let (mut new, input) = keyed(text, false);
        let delta = rebase(&old, &mut new, &input);
        assert_eq!(
            (delta.kept, delta.changed, delta.added, delta.retired),
            (2, 1, 0, 1)
        );
        assert_eq!(new.facts[2].status, "pending");
    }

    #[test]
    fn reanchor_checks_event_scope_and_the_other_end_of_a_relation() {
        let text = "# 活动：导览\n活动编号：YH-0505\n分馆：枫桥分馆\n年份：2026\n领读人：许青";
        let (old, _) = keyed(text, true);
        assert_eq!(old.facts.len(), 4);
        let (mut new, input) = keyed(&text.replace("2026", "2027"), false);
        rebase(&old, &mut new, &input);
        assert!(new.facts.iter().all(|f| f.status == "pending"));

        let mut old = old;
        old.schema.fields.push(Field {
            id: "person-key".into(),
            name: "工号".into(),
            from: "人物".into(),
            kind: "text".into(),
            identity: true,
            ..Default::default()
        });
        let (mut new, input) = keyed(&format!("\n{text}"), false);
        new.schema = old.schema.clone();
        rebase(&old, &mut new, &input);
        assert_eq!(
            new.facts
                .iter()
                .find(|f| f.predicate == "leader")
                .unwrap()
                .status,
            "pending"
        );
    }
}

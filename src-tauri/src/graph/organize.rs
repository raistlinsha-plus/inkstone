//! Project independently reviewed discovery results into the regular space graph.
//! The caller owns the catalog transaction, including the companion sheet writes.
use super::*;
use crate::organize::engine::Fact as Candidate;
use std::collections::BTreeMap;

const CHANGED: &str = "图谱或原文已更新，请重新整理。 / Graph or sources changed.";
#[derive(Clone, Default, Serialize, Deserialize)]
pub(crate) struct Undo {
    before: Option<Graph>,
    created: bool,
    revision: String,
    #[serde(skip)]
    workspace: Option<Workspace>,
    sources: Vec<Source>,
}
pub(crate) fn saved_revision(c: &Connection, space: &str) -> Result<String, String> {
    store::revision(c, space)
}
impl Undo {
    pub(crate) fn bind(&mut self, ws: &Workspace) {
        self.workspace = Some(ws.clone());
    }
    pub(crate) fn changed(&self) -> bool {
        self.before.is_some()
    }
}

fn field_for(schema: &Schema, c: &Candidate) -> Option<Field> {
    let kind = if c.kind == "entity" {
        "relation"
    } else {
        &c.kind
    };
    let mut matches = schema.fields.iter().filter(|p| {
        p.from == c.subject_type
            && (p.name.eq_ignore_ascii_case(&c.field)
                || p.aliases.iter().any(|a| a.eq_ignore_ascii_case(&c.field))
                || extract::aliases(&p.id)
                    .iter()
                    .any(|a| a.eq_ignore_ascii_case(&c.field)))
    });
    if let Some(f) = matches.next() {
        if matches.next().is_some()
            || f.kind != kind
            || f.to != c.target_type
            || f.identity
            || f.temporal
            || f.id == "duty"
            || (kind == "number" && f.unit != c.unit && !(f.unit == "元" && c.unit == "万元"))
        {
            return None;
        }
        return Some(f.clone());
    }
    Some(Field {
        id: format!(
            "auto-{}",
            files::hash(format!("{}\0{}", c.subject_type, c.field))
        ),
        from: c.subject_type.clone(),
        name: c.field.clone(),
        kind: kind.into(),
        to: c.target_type.clone(),
        unit: if c.unit == "万元" {
            "元".into()
        } else {
            c.unit.clone()
        },
        ..Default::default()
    })
}

fn entity(kind: &str, name: &str, doc: &str, role: &str) -> Entity {
    // Unnumbered relations get separate objects even if two names in the same
    // source match. Numbered joins require both the full name and exact code.
    let scope = if notation::identity(name).is_some_and(|(_, key)| key.is_some()) {
        String::from("numbered")
    } else {
        format!("local\0{doc}\0{role}")
    };
    Entity {
        id: format!("auto-{}", files::hash(format!("{kind}\0{name}\0{scope}"))),
        kind: kind.into(),
        name: name.into(),
        aliases: vec![],
    }
}

fn signature(g: &Graph, f: &Fact) -> Option<String> {
    // Do not replace a fact if the user changed a relation, a name, an alias,
    // a field definition, status, evidence or an inferred endpoint afterwards.
    let subject = g.entities.iter().find(|e| e.id == f.subject)?;
    let object = g.entities.iter().find(|e| e.id == f.object);
    let field = g.schema.fields.iter().find(|p| p.id == f.predicate)?;
    let mut body = f.clone();
    body.id.clear();
    let raw = serde_json::to_vec(&(subject, object, field, body)).ok()?;
    Some(format!("auto-{}", files::hash(raw)))
}

fn append(g: &mut Graph, input: &Input, row: &Candidate) -> Option<()> {
    if matches!(row.risk.as_str(), "uncertain" | "ambiguous" | "partial")
        || input.hash != row.hash
        || row.line == 0
        || input.text.lines().nth(row.line - 1) != Some(row.quote.as_str())
        || !row.quote.contains(&row.value)
        || extract::uncertain(&row.quote)
    {
        return None;
    }
    let p = field_for(&g.schema, row)?;
    let value = extract::normalized(&p, &row.value, None)?;
    let subject = entity(&row.subject_type, &row.subject, &row.doc, "subject");
    let object = (p.kind == "relation")
        .then(|| entity(&p.to, &value, &row.doc, &format!("{}:{}", row.line, p.id)));
    for e in std::iter::once(&subject).chain(object.as_ref()) {
        if g.entities
            .iter()
            .any(|existing| existing.id == e.id && existing != e)
        {
            return None;
        }
    }
    let mut proposal = Fact {
        doc: row.doc.clone(),
        hash: input.hash.clone(),
        subject: subject.id.clone(),
        predicate: p.id.clone(),
        object: object.as_ref().map(|o| o.id.clone()).unwrap_or_default(),
        value: if object.is_none() {
            value
        } else {
            String::new()
        },
        status: "accepted".into(),
        line: row.line,
        quote: row.quote.clone(),
        method: if row.method == "local" {
            "local".into()
        } else {
            "ai".into()
        },
        ..Default::default()
    };
    if g.facts.iter().any(|f| {
        f.subject == proposal.subject
            && f.predicate == proposal.predicate
            && (f.doc == proposal.doc
                || !p.many
                    && f.status == "accepted"
                    && (f.object != proposal.object || f.value != proposal.value))
    }) {
        return None;
    }
    let mut view = Graph {
        schema: g.schema.clone(),
        ..Default::default()
    };
    for e in std::iter::once(subject).chain(object) {
        if !view.schema.types.contains(&e.kind) {
            view.schema.types.push(e.kind.clone())
        }
        if !view.entities.contains(&e) {
            view.entities.push(e)
        }
    }
    if !view
        .schema
        .fields
        .iter()
        .any(|existing| existing.id == p.id)
    {
        view.schema.fields.push(p)
    }
    view.sources.push(Source {
        doc: row.doc.clone(),
        hash: row.hash.clone(),
        ..Default::default()
    });
    proposal.id = signature(&view, &proposal)?;
    view.facts.push(proposal.clone());
    validate::shape(&view).ok()?;
    if !validate::supported(&view, &proposal, input) {
        return None;
    }
    g.schema = view.schema;
    for e in view.entities {
        if !g.entities.iter().any(|old| old.id == e.id) {
            g.entities.push(e)
        }
    }
    g.facts.push(proposal);
    Some(())
}

fn update(g: &mut Graph, input: &Input, rows: &[&Candidate]) -> bool {
    let previous: Vec<_> = g
        .facts
        .iter()
        .filter(|f| f.doc == input.doc)
        .cloned()
        .collect();
    if let Some(src) = g.sources.iter().find(|s| s.doc == input.doc) {
        if src.partial
            || !src.issues.is_empty()
            || previous.is_empty()
            || previous
                .iter()
                .any(|f| signature(g, f).as_deref() != Some(f.id.as_str()))
        {
            return false;
        }
    }
    let previous_endpoints: HashSet<_> = previous
        .iter()
        .flat_map(|f| [f.subject.clone(), f.object.clone()])
        .collect();
    if g.schema
        .separate
        .iter()
        .flatten()
        .any(|id| previous_endpoints.contains(id))
    {
        return false;
    }
    let checkpoint = (
        g.entities.len(),
        g.schema.fields.len(),
        g.schema.types.len(),
    );
    g.facts.retain(|f| f.doc != input.doc);
    let first = g.facts.len();
    let mut skipped = false;
    for row in rows {
        if append(g, input, row).is_none() {
            skipped = true
        }
    }
    // Same snapshot: a user may accept only the easy facts now and come back
    // for the flagged ones later. Preserve the earlier decisions verbatim.
    // Across revisions every old slot must be backed by fresh evidence.
    if previous.first().is_some_and(|f| f.hash == input.hash) {
        for old in &previous {
            if let Some(current) = g.facts[first..]
                .iter_mut()
                .find(|f| f.subject == old.subject && f.predicate == old.predicate)
            {
                if current != old {
                    *current = old.clone();
                    skipped = true;
                }
            } else {
                g.facts.push(old.clone());
            }
        }
    }
    let next = &g.facts[first..];
    if next.is_empty()
        || previous.iter().any(|old| {
            !next
                .iter()
                .any(|new| new.subject == old.subject && new.predicate == old.predicate)
        })
    {
        g.entities.truncate(checkpoint.0);
        g.schema.fields.truncate(checkpoint.1);
        g.schema.types.truncate(checkpoint.2);
        g.facts.truncate(first);
        g.facts.extend(previous);
        return false;
    }
    if let Some(s) = g.sources.iter_mut().find(|s| s.doc == input.doc) {
        s.hash = input.hash.clone();
    } else {
        g.sources.push(Source {
            doc: input.doc.clone(),
            hash: input.hash.clone(),
            ..Default::default()
        })
    }
    let retained: HashSet<_> = g
        .facts
        .iter()
        .flat_map(|f| [&f.subject, &f.object])
        .collect();
    let mut i = 0;
    g.entities.retain(|e| {
        let preexisting = i < checkpoint.0;
        i += 1;
        (preexisting && !previous_endpoints.contains(&e.id)) || retained.contains(&e.id)
    });
    !skipped
}

pub(crate) fn apply(
    c: &Connection,
    ws: &Workspace,
    space: &str,
    facts: &[Candidate],
    notes: &mut Vec<String>,
) -> Result<Undo, String> {
    if facts.is_empty() {
        return Ok(Undo::default());
    }
    let (prior, old) = store::read(c, space)?;
    let mut g = old.clone();
    let mut rows: BTreeMap<&str, Vec<&Candidate>> = BTreeMap::new();
    for f in facts {
        rows.entry(&f.doc).or_default().push(f)
    }
    let requested = Graph {
        sources: rows
            .iter()
            .map(|(id, rows)| Source {
                doc: (*id).to_string(),
                hash: rows[0].hash.clone(),
                ..Default::default()
            })
            .collect(),
        ..Default::default()
    };
    let (inputs, _) = service::inputs(c, ws, space, &requested)?;
    let mut skipped = false;
    for (id, group) in &rows {
        let input = inputs.get(*id).ok_or(CHANGED)?;
        if !update(&mut g, input, group) {
            skipped = true
        }
    }
    if skipped {
        notes.push("graphSkipped".into())
    }
    // Order does not matter. Failed replacements must not bump the revision.
    if g.sources == old.sources && g.entities == old.entities && g.facts.len() == old.facts.len() {
        let previous: HashSet<_> = old.facts.iter().map(|f| &f.id).collect();
        if g.facts.iter().all(|f| previous.contains(&f.id)) {
            return Ok(Undo::default());
        }
    }
    validate::shape(&g)?;
    let mut changed = Graph {
        schema: g.schema.clone(),
        entities: g.entities.clone(),
        ..Default::default()
    };
    changed.facts = g
        .facts
        .iter()
        .filter(|f| inputs.get(&f.doc).is_some_and(|i| i.hash == f.hash))
        .cloned()
        .collect();
    validate::evidence(&changed, &inputs)?;
    let revision = uuid::Uuid::new_v4().to_string();
    store::replace_in(c, space, &revision, &g)?;
    Ok(Undo {
        before: Some(old),
        created: prior.is_empty(),
        workspace: Some(ws.clone()),
        sources: requested.sources,
        revision,
    })
}
pub(crate) fn revert(c: &Connection, space: &str, undo: &Undo) -> Result<(), String> {
    let Some(old) = &undo.before else {
        return Ok(());
    };
    if store::revision(c, space)? != undo.revision {
        return Err(CHANGED.into());
    }
    let ws = undo.workspace.as_ref().ok_or(CHANGED)?;
    let check = Graph {
        sources: undo.sources.clone(),
        ..Default::default()
    };
    if service::inputs(c, ws, space, &check)?.0.len() != check.sources.len() {
        return Err(CHANGED.into());
    }
    if undo.created {
        c.execute("DELETE FROM knowledge_space_v1 WHERE project=?", [space])
            .map_err(err)?;
    } else {
        validate::shape(old)?;
        store::replace_in(c, space, &uuid::Uuid::new_v4().to_string(), old)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::organize::engine::{generate, Doc};
    const PLAN: &str = "# 项目：北岸阅读计划\n负责人：许青（P-07）\n预算：1200元";
    fn create(d: &Path, title: &str, text: &str) -> Doc {
        let doc = library::create_document(d, "inbox", title, text).unwrap();
        Doc {
            id: doc.id,
            title: title.into(),
            text: text.into(),
            hash: files::hash(text),
            partial: false,
        }
    }
    fn facts(docs: &[Doc]) -> Vec<Candidate> {
        generate(docs, &HashMap::new(), &["graph".into()]).facts
    }
    #[test]
    fn numbered_people_connect_and_unrelated_names_stay_independent() {
        let temp = tempfile::tempdir().unwrap();
        let d = temp.path();
        let docs = [
            create(d, "01.md", PLAN),
            create(d, "02.md", "# 人物：许青（P-07）\n任职于：白鹭社"),
            create(d, "03.md", "# 人物：许青（W-07）\n任职于：学社"),
        ];
        let ws = crate::documents::library_workspace(d, "inbox").unwrap();
        let mut conn = library::conn(d).unwrap();
        let tx = conn.transaction().unwrap();
        let mut notes = vec![];
        let undo = apply(&tx, &ws, "inbox", &facts(&docs), &mut notes).unwrap();
        assert!(notes.is_empty(), "{notes:?}");
        let graph = service::load(&tx, &ws, "inbox").unwrap().graph;
        assert!(!graph.enabled);
        assert_eq!(graph.facts.len(), 4);
        let owner = graph.facts.iter().find(|f| f.predicate == "owner").unwrap();
        let employer = graph
            .facts
            .iter()
            .find(|f| f.predicate == "employer" && f.doc == docs[1].id)
            .unwrap();
        assert_eq!(owner.object, employer.subject);
        let answer = query::ask(&graph, "北岸阅读计划的负责人任职于哪里？").unwrap();
        assert!(
            answer.text.contains("白鹭社") && !answer.text.contains("学社"),
            "{answer:?}"
        );
        assert_eq!(answer.ids.len(), 2);
        assert!(graph
            .facts
            .iter()
            .all(|f| f.doc != docs[2].id || f.subject != owner.object));
        let idempotent = apply(&tx, &ws, "inbox", &facts(&docs), &mut notes).unwrap();
        assert!(idempotent.before.is_none());
        revert(&tx, "inbox", &undo).unwrap();
        assert!(store::revision(&tx, "inbox").unwrap().is_empty());
    }
    #[test]
    fn changed_sources_cannot_undo_and_manual_edits_are_not_replaced() {
        let temp = tempfile::tempdir().unwrap();
        let d = temp.path();
        let mut plan = create(d, "plan.md", PLAN);
        let ws = crate::documents::library_workspace(d, "inbox").unwrap();
        let path = ws.root.join(library::get(d, &plan.id).unwrap().path);
        let mut conn = library::conn(d).unwrap();
        let tx = conn.transaction().unwrap();
        let mut notes = vec![];
        let add = apply(&tx, &ws, "inbox", &facts(&[plan.clone()]), &mut notes).unwrap();
        plan.text = PLAN.replace("1200", "1600");
        files::write_atomic(&path, plan.text.as_bytes()).unwrap();
        plan.hash = files::hash(&plan.text);
        assert!(revert(&tx, "inbox", &add).is_err());
        let stale = service::load(&tx, &ws, "inbox").unwrap();
        assert!(stale.graph.facts.is_empty());
        assert_eq!(stale.stale, vec![plan.id.clone()]);
        let change = apply(&tx, &ws, "inbox", &facts(&[plan.clone()]), &mut notes).unwrap();
        let (_, mut graph) = store::read(&tx, "inbox").unwrap();
        assert!(graph.facts.iter().any(|f| f.value == "1600"));
        assert!(graph.facts.iter().all(|f| f.value != "1200"));
        let answer = query::ask(&graph, "北岸阅读计划预算是多少？").unwrap();
        assert!(
            answer.text.contains("1600") && !answer.text.contains("1200"),
            "{answer:?}"
        );
        // Undo restores the old graph, never the old source. The read
        // projection must keep those obsolete facts out of all answers.
        revert(&tx, "inbox", &change).unwrap();
        let rolled_back = service::load(&tx, &ws, "inbox").unwrap();
        assert!(rolled_back.graph.facts.is_empty());
        assert!(query::ask(&rolled_back.graph, "北岸阅读计划预算是多少？").is_none());
        let change = apply(
            &tx,
            &ws,
            "inbox",
            &facts(std::slice::from_ref(&plan)),
            &mut notes,
        )
        .unwrap();
        graph.facts[0].status = "rejected".into();
        graph.enabled = true;
        store::replace_in(&tx, "inbox", "manual", &graph).unwrap();
        assert!(revert(&tx, "inbox", &change).is_err());
        let skipped = apply(&tx, &ws, "inbox", &facts(&[plan]), &mut notes).unwrap();
        assert!(skipped.before.is_none());
        assert_eq!(notes, vec!["graphSkipped"]);
        assert_eq!(store::read(&tx, "inbox").unwrap().1, graph);
    }
    #[test]
    fn unnumbered_people_do_not_join_by_name() {
        let temp = tempfile::tempdir().unwrap();
        let d = temp.path();
        let docs = [
            create(d, "project.md", "# 项目：测试\n负责人：许青"),
            create(d, "staff.md", "# 人物：许青\n任职于：白鹭社"),
        ];
        let ws = crate::documents::library_workspace(d, "inbox").unwrap();
        let mut conn = library::conn(d).unwrap();
        let tx = conn.transaction().unwrap();
        let mut notes = vec![];
        apply(&tx, &ws, "inbox", &facts(&docs), &mut notes).unwrap();
        assert!(notes.is_empty());
        let (_, g) = store::read(&tx, "inbox").unwrap();
        assert_eq!(g.entities.iter().filter(|e| e.name == "许青").count(), 2);
    }
    #[test]
    fn staged_acceptance_preserves_previous_facts_and_graph_preference() {
        let temp = tempfile::tempdir().unwrap();
        let d = temp.path();
        let plan = create(d, "plan.md", PLAN);
        let docs = [plan];
        let candidates = facts(&docs);
        let ws = crate::documents::library_workspace(d, "inbox").unwrap();
        let mut conn = library::conn(d).unwrap();
        let tx = conn.transaction().unwrap();
        let mut notes = vec![];
        apply(&tx, &ws, "inbox", &candidates[..1], &mut notes).unwrap();
        let (_, mut graph) = store::read(&tx, "inbox").unwrap();
        graph.enabled = true;
        store::replace_in(&tx, "inbox", "manual", &graph).unwrap();
        let later = apply(&tx, &ws, "inbox", &candidates[1..], &mut notes).unwrap();
        let next = service::load(&tx, &ws, "inbox").unwrap().graph;
        assert!(next.enabled && notes.is_empty());
        assert_eq!(next.facts.len(), 2);
        assert!(next.facts.contains(&graph.facts[0]));
        revert(&tx, "inbox", &later).unwrap();
        assert_eq!(store::read(&tx, "inbox").unwrap().1, graph);
        assert!(revert(&tx, "inbox", &later).is_err());
    }
    #[test]
    fn literal_value_alone_cannot_establish_subject_or_relation() {
        let temp = tempfile::tempdir().unwrap();
        let d = temp.path();
        let docs = [
            create(d, "project.md", "# 项目：北岸\n负责人：许青"),
            create(d, "南岸.md", "负责人：许青"),
        ];
        let mut candidates = facts(&docs);
        assert_eq!(candidates.len(), 2);
        candidates[0].subject = "西岸".into();
        let ws = crate::documents::library_workspace(d, "inbox").unwrap();
        let mut conn = library::conn(d).unwrap();
        let tx = conn.transaction().unwrap();
        let mut notes = vec![];
        let undo = apply(&tx, &ws, "inbox", &candidates, &mut notes).unwrap();
        assert!(undo.before.is_none());
        assert_eq!(notes, vec!["graphSkipped"]);
        assert!(store::revision(&tx, "inbox").unwrap().is_empty());
        assert!(store::read(&tx, "inbox").unwrap().1.entities.is_empty());
    }
}

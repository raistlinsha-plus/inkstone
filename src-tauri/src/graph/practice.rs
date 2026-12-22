//! A read-only walkthrough over two embedded notes. No workspace, IPC text,
//! saved graph, credentials or model clients enter this exercise.
use super::*;
use serde_json::{json, Value};

#[tauri::command]
pub(crate) fn graph_practice(employer: bool) -> Result<Value, String> {
    let mut graph = Graph {
        schema: default_schema(),
        ..Default::default()
    };
    let packs: Vec<Schema> =
        serde_json::from_str(include_str!("../../../src/knowledge/graph/domains.json"))
            .map_err(err)?;
    let pack = packs.into_iter().next().ok_or("Missing sample schema")?;
    for kind in pack.types {
        if !graph.schema.types.contains(&kind) {
            graph.schema.types.push(kind);
        }
    }
    graph.schema.fields.extend(pack.fields);
    let notes = [
        (
            "项目计划.md",
            include_str!("../../../examples/knowledge/项目计划.md"),
        ),
        (
            "成员资料.md",
            include_str!("../../../examples/knowledge/成员资料.md"),
        ),
    ];
    for (title, text) in notes {
        let input = Input {
            doc: title.into(),
            title: title.into(),
            text: text.into(),
            hash: files::hash(text),
            ..Default::default()
        };
        let proposal = extract::local(&graph, &input);
        if !proposal.issues.is_empty() {
            return Err("Sample extraction incomplete".into());
        }
        graph.sources.push(Source {
            doc: title.into(),
            hash: input.hash,
            ..Default::default()
        });
        graph.entities.extend(proposal.entities);
        graph.facts.extend(proposal.facts.into_iter().map(|mut f| {
            f.status = "accepted".into();
            f
        }));
    }
    // The exercise author has explicitly verified this one identity. Never use
    // this fixture-specific binding on user-supplied documents.
    let owner = graph
        .facts
        .iter()
        .find(|f| f.predicate == "owner" && f.doc == notes[0].0)
        .ok_or("Missing owner")?
        .object
        .clone();
    let member = graph
        .facts
        .iter_mut()
        .find(|f| f.predicate == "employer" && f.doc == notes[1].0)
        .ok_or("Missing employer")?;
    if member.subject != owner {
        graph.entities.retain(|e| e.id != member.subject);
        member.subject = owner;
    }
    let q = if employer {
        "北岸阅读计划的负责人任职于哪里？"
    } else {
        "北岸阅读计划的预算是多少？"
    };
    let reply = query::ask(&graph, q)
        .filter(|r| r.status == "full")
        .ok_or("No verified example")?;
    let mut evidence = Vec::new();
    for id in reply.ids {
        let f = graph
            .facts
            .iter()
            .find(|f| f.id == id)
            .ok_or("Missing example source")?;
        evidence.push(json!({"title":f.doc,"line":f.line,"quote":f.quote}));
    }
    Ok(json!({"answer":reply.text,"evidence":evidence}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn offline_example_queries_real_extracted_facts() {
        let budget = graph_practice(false).unwrap();
        assert!(budget["answer"].as_str().unwrap().contains("1200"));
        assert_eq!(budget["evidence"][0]["line"], 3);
        let link = graph_practice(true).unwrap();
        assert!(link["answer"].as_str().unwrap().contains("白鹭社"));
        let rows = link["evidence"].as_array().unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|f| f["line"] == 2));
        assert_ne!(rows[0]["title"], rows[1]["title"]);
    }
}

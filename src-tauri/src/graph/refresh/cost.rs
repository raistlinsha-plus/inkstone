//! Cost sample, isolated managed notes only. No model, no network, and no
//! estimate of human reading time. Compare current evidence to a full scan.
use super::*;
use std::time::Instant;

fn note(i: usize, revision: usize) -> String {
    format!(
        "# 项目：资料{i:04}\n负责人：老师{i:04}\n预算：{}元",
        1200 + revision
    )
}

fn create(
    count: usize,
    state: &AppState,
    c: &mut Connection,
    ws: &Workspace,
) -> Vec<(String, String)> {
    let mut g = Graph {
        schema: default_schema(),
        enabled: true,
        ..Default::default()
    };
    g.schema.fields.push(Field {
        id: "budget".into(),
        from: "项目".into(),
        name: "预算".into(),
        kind: "number".into(),
        unit: "元".into(),
        ..Default::default()
    });
    let mut docs = vec![];
    for i in 0..count {
        let text = note(i, 0);
        let doc =
            library::create_document(&state.data_dir, "inbox", &format!("{i}.md"), &text).unwrap();
        let input = Input {
            doc: doc.id.clone(),
            hash: files::hash(&text),
            text,
            ..Default::default()
        };
        let p = extract::local(&g, &input);
        assert_eq!(p.facts.len(), 2);
        g.entities.extend(p.entities);
        g.facts.extend(p.facts.into_iter().map(|mut f| {
            f.status = "accepted".into();
            f
        }));
        g.sources.push(Source {
            doc: doc.id.clone(),
            hash: input.hash,
            ..Default::default()
        });
        docs.push((doc.id, doc.path));
    }
    service::save(c, ws, "inbox", "", &g).unwrap();
    docs
}

fn evidence(g: &Graph) -> Vec<(String, String, String, String, usize, String, String)> {
    let entities: HashMap<_, _> = g.entities.iter().map(|e| (&e.id, &e.name)).collect();
    let mut rows: Vec<_> = g
        .facts
        .iter()
        .map(|f| {
            let value = if f.object.is_empty() {
                f.value.clone()
            } else {
                entities[&f.object].clone()
            };
            (
                f.doc.clone(),
                entities[&f.subject].clone(),
                f.predicate.clone(),
                value,
                f.line,
                f.quote.clone(),
                f.hash.clone(),
            )
        })
        .collect();
    rows.sort();
    rows
}

fn compare(ws: &Workspace, docs: &[(String, String)], g: &Graph) {
    let mut fresh = Graph {
        schema: g.schema.clone(),
        ..Default::default()
    };
    for (id, path) in docs {
        let text = std::fs::read_to_string(ws.root.join(path)).unwrap();
        let input = Input {
            doc: id.clone(),
            hash: files::hash(&text),
            text,
            ..Default::default()
        };
        let p = extract::local(&fresh, &input);
        fresh.entities.extend(p.entities);
        fresh.facts.extend(p.facts);
    }
    assert!(g.facts.iter().all(|f| f.status == "accepted"));
    assert_eq!(evidence(g), evidence(&fresh));
}

#[test]
#[ignore = "100 and 1,000 managed notes with 1, 10 and 100 edits"]
fn local_update_cost() {
    for count in [100, 1000] {
        let root = tempfile::tempdir().unwrap();
        let data = root.path();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let state =
            crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
                .unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        let mut c = library::conn(data).unwrap();
        let docs = create(count, &state, &mut c, &ws);
        for changed in [1, 10, 100] {
            for (i, (_, path)) in docs.iter().take(changed).enumerate() {
                std::fs::write(ws.root.join(path), note(i, changed)).unwrap();
            }
            let mut preview_ms = 0;
            let mut stage_ms = 0;
            let mut check_ms = 0;
            let mut full_bytes = 0;
            let mut summary_bytes = 0;
            let mut save_ms = 0;
            let mut reviewed = 0;
            let start = c.total_changes();
            for batch in docs[..changed].chunks(20) {
                let t = Instant::now();
                let snap = service::load(&c, &ws, "inbox").unwrap();
                check_ms += t.elapsed().as_millis();
                let ids: Vec<_> = batch.iter().map(|(id, _)| id.clone()).collect();
                let t = Instant::now();
                let p = prepare(&state, &mut c, &ws, "inbox", &snap.rev, &ids)
                    .unwrap()
                    .preview;
                let summary = serde_json::to_vec(&p.summarize()).unwrap();
                preview_ms += t.elapsed().as_millis();
                let t = Instant::now();
                let p = prepare(&state, &mut c, &ws, "inbox", &snap.rev, &ids)
                    .unwrap()
                    .preview;
                let bytes = serde_json::to_vec(&p).unwrap().len();
                stage_ms += t.elapsed().as_millis();
                assert!(summary.len() < bytes);
                full_bytes += bytes;
                summary_bytes += summary.len();
                let mut g = p.value;
                let pending: HashSet<_> = p.changes.iter().flat_map(|d| d.pending.iter()).collect();
                assert_eq!(pending.len(), ids.len());
                reviewed += pending.len();
                for f in &mut g.facts {
                    if pending.contains(&f.id) {
                        assert_eq!(f.predicate, "budget");
                        f.status = "accepted".into();
                    }
                }
                let t = Instant::now();
                save(&state, &mut c, &ws, "inbox", &snap.rev, &ids, &g).unwrap();
                save_ms += t.elapsed().as_millis();
            }
            let writes = c.total_changes() - start;
            let snap = service::load(&c, &ws, "inbox").unwrap();
            assert!(snap.stale.is_empty());
            assert_eq!(reviewed, changed);
            compare(&ws, &docs, &snap.graph);
            println!("REFRESH37 docs={count} changed={changed} batches={} check_ms={check_ms} preview_ms={preview_ms} stage_ms={stage_ms} save_ms={save_ms} summary_bytes={summary_bytes} full_bytes={full_bytes} writes={writes} reviewed={reviewed}",changed.div_ceil(20));
        }
    }
}

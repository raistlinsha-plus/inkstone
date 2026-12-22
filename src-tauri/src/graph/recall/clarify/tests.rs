use super::*;

fn insert(data: &Path, g: &mut Graph, title: &str, text: &str) -> String {
    let note = library::create_document(data, "inbox", title, text).unwrap();
    let input = Input {
        doc: note.id.clone(),
        hash: files::hash(text),
        text: text.into(),
        title: note.title,
        ..Default::default()
    };
    let draft = extract::local(g, &input);
    g.sources.push(Source {
        doc: note.id,
        hash: input.hash,
        partial: draft.facts.is_empty() || !draft.issues.is_empty(),
        issues: draft.issues,
    });
    g.entities.extend(draft.entities);
    g.facts.extend(draft.facts.into_iter().map(|mut f| {
        f.status = "accepted".into();
        f
    }));
    note.path
}

// Compare the new assisted result separately from the first direct answer.
// Select by the source document alone, before checking the value and lines.
#[test]
fn six_frozen_namesakes_are_answerable_after_one_source_choice() {
    let (packet, _) = crate::evaluation_v065::load("v3.3", "new.json");
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let mut g = Graph {
        schema: default_schema(),
        enabled: true,
        ..Default::default()
    };
    let extra: Schema =
        serde_json::from_str(include_str!("../../../../../evals/v3.3/schema.json")).unwrap();
    g.schema.types.extend(extra.types);
    g.schema.fields.extend(extra.fields);
    let mut paths = HashMap::new();
    for doc in &packet.documents {
        paths.insert(doc.path.clone(), insert(data, &mut g, &doc.path, &doc.text));
    }
    let mut c = library::conn(data).unwrap();
    let rev = service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let snap = service::load(&c, &ws, "inbox").unwrap();
    let mut resolved = 0;
    for case in &packet.cases {
        if ![
            "决策-01",
            "决策-03",
            "决策-05",
            "决策-07",
            "研究-03",
            "研究-06",
        ]
        .contains(&case.id.as_str())
        {
            continue;
        }
        let q = &case.question;
        let initial = direct(data, &ws, q).unwrap().unwrap();
        assert_eq!(initial.finish_reason, "no_evidence");
        assert!(initial.sources.iter().all(|r| !r.evidence));
        let req = Request {
            question: q.clone(),
            project: "inbox".into(),
            stamp: initial.trace.unwrap().graph_revision.unwrap(),
        };
        let options = resolve(data, &req, None).unwrap();
        let rows = options["choices"].as_array().unwrap();
        assert!(rows.len() >= 2, "{}: {options}", case.id);
        let target = &case.gold_sources[0].path;
        let chosen = rows
            .iter()
            .find(|row| row["title"] == *target)
            .unwrap_or_else(|| panic!("{}: {target} {options}", case.id));
        let key = chosen["key"].as_str().unwrap();
        let result = query::clarify(&snap.graph, q, key).unwrap();
        assert_eq!(result.status, "full");
        assert!(result.anchor.is_empty());
        let chat = resolve(data, &req, Some(key)).unwrap();
        let answer = &chat["answer"];
        assert_eq!(answer["finishReason"], "stop");
        let first = answer["text"].as_str().unwrap().lines().next().unwrap();
        assert_eq!(
            first.rsplit_once(" → ").unwrap().1,
            case.rubric.as_str().unwrap()
        );
        let sources = answer["sources"].as_array().unwrap();
        for gold in &case.gold_sources {
            assert!(sources
                .iter()
                .any(|source| source["path"] == paths[&gold.path]
                    && source["startLine"] == gold.line
                    && source["text"] == gold.quote
                    && source["evidence"] == true));
        }
        assert!(sources.iter().all(|s| s["path"] == paths[target]));
        assert_eq!(query::ask(&snap.graph, q).unwrap().status, "ambiguous");
        resolved += 1;
    }
    assert_eq!(resolved, 6);
    assert_eq!(service::load(&c, &ws, "inbox").unwrap().rev, rev);
}

#[test]
fn chat_choice_is_transient_and_bound_to_current_turn_scope_and_sources() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let state =
        crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
            .unwrap();
    *state.workspace.lock().unwrap() = Some(ws.clone());
    let mut g = Graph {
        schema: default_schema(),
        enabled: true,
        ..Default::default()
    };
    let path = insert(data, &mut g, "甲.md", "# 人物：许青\n任职于：白鹭社");
    insert(data, &mut g, "乙.md", "# 人物：许青\n任职于：山丘社");
    let mut c = library::conn(data).unwrap();
    let rev = service::save(&mut c, &ws, "inbox", "", &g).unwrap();
    let question = "许青任职于哪里？";
    let mut last = None;
    for general in [false, true] {
        let owner = if general {
            assistant::GENERAL_OWNER
        } else {
            "managed:inbox"
        };
        let convo = assistant::create(data, owner, None, "space".into(), None).unwrap();
        let selection = general.then(|| crate::assistant_sources::Selection {
            project_id: Some("inbox".into()),
            ..Default::default()
        });
        let started = assistant::begin_with_sources(
            data,
            owner,
            &convo.id,
            convo.revision,
            question,
            None,
            None,
            &format!("ask-{general}"),
            "hybrid",
            selection,
            None,
        )
        .unwrap();
        let initial = direct(data, &ws, question).unwrap().unwrap();
        let saved = assistant::finish(data, owner, &started, Ok(&initial), false).unwrap();
        let candidate = &started.candidate_id;
        let ask = |choice| lookup(&state, &convo.id, candidate, general, choice);
        let list = ask(None).unwrap();
        let choices = list["choices"].as_array().unwrap();
        assert_eq!(choices.len(), 2);
        for row in choices {
            let key = row["key"].as_str().unwrap();
            let resolved = ask(Some(key)).unwrap();
            assert_eq!(resolved["answer"]["finishReason"], "stop");
            let answer = resolved["answer"]["text"].as_str().unwrap();
            assert_eq!(answer.contains("白鹭社"), row["title"] == "甲.md");
            assert_eq!(answer.contains("山丘社"), row["title"] == "乙.md");
            assert!(query::clarify(&g, "另一个问题", key).is_none());
        }
        assert!(ask(Some("other")).is_err());
        assert!(lookup(&state, &convo.id, candidate, !general, None).is_err());
        assert_eq!(
            saved.revision,
            assistant::get(data, owner, &convo.id).unwrap().revision
        );
        if general {
            last = Some((
                convo.id,
                started.candidate_id,
                choices[0]["key"].as_str().unwrap().to_owned(),
            ));
        } else {
            let _ = assistant::begin_with_mode(
                data,
                owner,
                &convo.id,
                saved.revision,
                "新问题",
                Some(&started.turn_id),
                None,
                "next",
                "hybrid",
            )
            .unwrap();
            assert!(ask(None).is_err());
        }
    }
    let (id, candidate, key) = last.unwrap();
    let ask = || lookup(&state, &id, &candidate, true, Some(&key));
    let file = ws.root.join(&path);
    let original = std::fs::read(&file).unwrap();
    std::fs::write(&file, "已更改").unwrap();
    assert!(ask().is_err());
    std::fs::write(&file, &original).unwrap();
    assert!(ask().is_ok());
    let mut db = crate::db::open(&ws.db).unwrap();
    let body = String::from_utf8(original).unwrap();
    let chunks = crate::db::local_chunks(&body, &path, 1200);
    crate::db::index_text(&mut db, &path, &files::hash(&body), &chunks).unwrap();
    let mut part = json!(chunks[0]);
    part["excluded"] = true.into();
    let layout = json!({"strategy":"manual","maxChars":1200,"parts":[part]});
    db.execute(
        "INSERT OR REPLACE INTO slice_layout(path,layout,excluded) VALUES(?,?,1)",
        params![path, layout.to_string()],
    )
    .unwrap();
    assert!(ask().is_err());
    db.execute("DELETE FROM slice_layout WHERE path=?", params![path])
        .unwrap();
    assert!(ask().is_ok());
    g.enabled = false;
    service::save(&mut c, &ws, "inbox", &rev, &g).unwrap();
    assert!(ask().is_err());
}

#[test]
fn incomplete_multihop_choice_never_sends_uncited_intermediate_values_to_chat() {
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let mut graph = Graph {
        schema: default_schema(),
        enabled: true,
        ..Default::default()
    };
    insert(data, &mut graph, "甲.md", "# 项目：远航计划\n负责人：许青");
    insert(data, &mut graph, "乙.md", "# 项目：远航计划\n负责人：周伟");
    let mut conn = library::conn(data).unwrap();
    service::save(&mut conn, &ws, "inbox", "", &graph).unwrap();
    let q = "远航计划的负责人任职于哪里？";
    let initial = direct(data, &ws, q).unwrap().unwrap();
    let req = Request {
        question: q.into(),
        project: "inbox".into(),
        stamp: initial.trace.unwrap().graph_revision.unwrap(),
    };
    let rows = resolve(data, &req, None).unwrap();
    let choices = rows["choices"].as_array().unwrap();
    assert_eq!(choices.len(), 2);
    for row in choices {
        let key = row["key"].as_str().unwrap();
        let incomplete = query::clarify(&graph, q, key).unwrap();
        assert_eq!(incomplete.status, "missing");
        assert!(incomplete.text.contains("许青") || incomplete.text.contains("周伟"));
        assert_eq!(
            resolve(data, &req, Some(key)).unwrap(),
            json!({"unresolved": "missing"})
        );
    }
}

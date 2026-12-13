// Isolated test-only driver attached to the archived release_panel_tests.rs.
// Only synthetic note bodies and questions are ever forwarded to run_ask.
#[tokio::test]
#[ignore = "Opt-in address-bound saved chat service with synthetic test materials"]
async fn qa204_synthetic_panel() {
    use crate::assistant_sources::{Selection, WebAccess};
    use std::collections::HashMap;
    assert_eq!(std::env::var("INKSTONE_QA204").as_deref(), Ok("live"));
    let fixture: Value =
        serde_json::from_slice(&std::fs::read(std::env::var("PANEL_FIXTURE").unwrap()).unwrap())
            .unwrap();
    let mut output = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(std::env::var("PANEL_REPORT").unwrap())
        .unwrap();
    let allowed = std::env::var("PANEL_ONLY").unwrap();
    let mut config = evaluation_v086::saved_settings().expect("configured model required");
    assert!(config.chat.enabled);
    let hybrid = std::env::var("PANEL_HYBRID").as_deref() == Ok("1");
    if hybrid {
        assert!(
            config.embedding.enabled && crate::providers::validate(&config.embedding).is_ok(),
            "the configured embedding service must already be enabled"
        );
    } else {
        config.embedding.enabled = false;
    }
    config.rerank.enabled = false;
    config.candidate_reading = false;
    let fingerprint = files::hash(&serde_json::to_string(&config.chat).unwrap());
    if let Ok(required) = std::env::var("PANEL_PROVIDER") {
        assert!(fingerprint == required, "configured model changed");
    }
    let home = std::env::var("PANEL_TMP").unwrap();
    let data = tempfile::tempdir_in(home).unwrap();
    let mut state =
        evaluation_v086::isolated_state(data.path(), config.clone(), Default::default()).unwrap();
    state.client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .unwrap();
    let mut projects = HashMap::new();
    let mut docs = HashMap::new();
    let mut by_id = HashMap::new();
    let mut embed_documents = Vec::new();
    let mut embed_inputs = Vec::new();
    let mut by_path = HashMap::new();
    for space in fixture["spaces"].as_array().unwrap() {
        let pid = library::create_project(data.path(), space["title"].as_str().unwrap())
            .unwrap()
            .id;
        let ws = documents::library_workspace(data.path(), &pid).unwrap();
        let mut conn = db::open(&ws.db).unwrap();
        // Leave the unselected scope-negative space entirely local.
        let selected_space = fixture["cases"]
            .as_array()
            .unwrap()
            .iter()
            .any(|case| case["space"] == space["id"] && case["entry"] == "space");
        for note in space["notes"].as_array().unwrap() {
            let name = note["title"].as_str().unwrap();
            let body = note["body"].as_str().unwrap();
            let key = note["id"].as_str().unwrap();
            let d = library::create_document(data.path(), &pid, name, body).unwrap();
            let chunks = db::local_chunks(body, &d.path, 1800);
            let hash = files::hash(body);
            let ids = db::index_text(&mut conn, &d.path, &hash, &chunks).unwrap();
            if hybrid && selected_space {
                let offset = embed_inputs.len();
                embed_inputs.extend(
                    chunks
                        .iter()
                        .map(|chunk| format!("{}\n\n{}", chunk.heading, chunk.text)),
                );
                embed_documents.push((
                    ws.db.clone(),
                    d.path.clone(),
                    hash,
                    ids,
                    offset..embed_inputs.len(),
                ));
            }
            db::update_title(&conn, &d.path, name).unwrap();
            by_id.insert(d.id.clone(), key);
            by_path.insert(d.path.clone(), key);
            docs.insert(key, d);
        }
        projects.insert(space["id"].as_str().unwrap(), (pid, ws));
    }
    let workload = async {
        let key = evaluation_v086::saved_key(&state, "chat", &config.chat.base_url)
            .await
            .expect("credential unavailable");
        assert!(!key.is_empty());
        if hybrid {
            assert!(!embed_inputs.is_empty());
            let provider = &config.embedding;
            let secret = evaluation_v086::saved_key(&state, "embedding", &provider.base_url)
                .await
                .expect("embedding credential unavailable");
            let vectors = crate::providers::embed(
                &state.client,
                provider,
                Some(&secret),
                &embed_inputs,
                &state.cancel_index,
            )
            .await
            .unwrap_or_else(|_| panic!("synthetic embedding request failed"));
            assert_eq!(vectors.len(), embed_inputs.len());
            let profile = crate::providers::fingerprint(provider);
            for (path, doc, hash, ids, span) in &embed_documents {
                let mut conn = db::open(path).unwrap();
                db::put_vectors_checked(
                    &mut conn,
                    doc,
                    hash,
                    &profile,
                    ids,
                    &vectors[span.clone()],
                )
                .unwrap();
                assert!(db::stats(&conn, &profile).embedding_ready);
            }
        }
        for case in fixture["cases"].as_array().unwrap() {
            let id = case["id"].as_str().unwrap();
            if !allowed.split(',').any(|x| x == id) {
                continue;
            }
            let (pid, ws) = &projects[case["space"].as_str().unwrap()];
            *state.workspace.lock().unwrap() = Some(ws.clone());
            let selected: Vec<_> = case["docs"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| &docs[v.as_str().unwrap()])
                .collect();
            assert!(selected.iter().all(|d| &d.project_id == pid));
            let general = case["entry"] != "sidebar";
            let owner = if general {
                assistant::GENERAL_OWNER.to_owned()
            } else {
                assistant::workspace_id(data.path(), ws)
            };
            let path = if general {
                None
            } else {
                assert_eq!(selected.len(), 1);
                Some(selected[0].path.clone())
            };
            let convo =
                assistant::create(data.path(), &owner, path, "独立合成试查".into(), None).unwrap();
            let input = Ask {
                conversation_id: convo.id,
                question: case["question"].as_str().unwrap().to_string(),
                expected_revision: convo.revision,
                parent_turn_id: convo.active_leaf_id,
                regenerate_turn_id: None,
                request_id: uuid::Uuid::new_v4().to_string(),
                semantic: Some(hybrid),
                retrieval_mode: Some(if hybrid { "hybrid" } else { "keyword" }.into()),
                memory_options: None,
                general: Some(general),
                sources: general.then(|| Selection {
                    project_id: Some(pid.clone()),
                    document_ids: selected.iter().map(|d| d.id.clone()).collect(),
                    ..Default::default()
                }),
                vision_consent: None,
                web_access: Some(WebAccess::LocalOnly),
            };
            let trace = eval_trace::Trace::new(6, 125);
            let started = Instant::now();
            let result = eval_trace::TRACE
                .scope(trace.clone(), Box::pin(run_ask(None, &state, input)))
                .await;
            let answer = result
                .as_ref()
                .ok()
                .and_then(|c| c.turns.last())
                .and_then(|t| t.candidates.last())
                .and_then(|c| c.response.as_ref());
            let mut row = json!({"id":id,"ms":started.elapsed().as_millis(),"fingerprint":fingerprint,"model":config.chat.model});
            if hybrid {
                let log = trace.snapshot();
                let statuses: Vec<_> = log["attempts"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|attempt| attempt["stage"] == "embeddings")
                    .map(|attempt| attempt["httpStatus"].clone())
                    .collect();
                row["hybrid"] = json!({"indexedDocuments":embed_documents.len(),"indexedChunks":embed_inputs.len(),
                    "queryEmbeddingStatus":statuses,"embeddingModel":config.embedding.model});
            }
            if let Some(a) = answer {
                row["text"] = a["text"].clone();
                row["route"] = a["trace"]["route"].clone();
                row["finish"] = a["finishReason"].clone();
                row["steps"] = a["trace"]["steps"].clone();
                row["mode"] = a["retrievalMode"].clone();
                row["answerModel"] = a["model"].clone();
                let mut evidence = Vec::new();
                for (n, h) in a["sources"].as_array().into_iter().flatten().enumerate() {
                    let doc = by_path
                        .get(h["path"].as_str().unwrap_or(""))
                        .or_else(|| by_id.get(h["documentId"].as_str().unwrap_or("")));
                    evidence.push(json!({"n":n+1,"doc":doc,"range":[h["startLine"],h["endLine"]],"quote":h["text"]}));
                }
                for h in a["externalSources"].as_array().into_iter().flatten() {
                    let doc = by_id.get(h["documentId"].as_str().unwrap_or(""));
                    evidence.push(json!({"n":h["citation"],"doc":doc,"label":h["label"],"quote":h["excerpt"]}));
                }
                row["evidence"] = json!(evidence);
            } else {
                row["error"] = json!("no response");
            }
            let raw = row
                .to_string()
                .replace(key.as_str(), "[redacted]")
                .replace(config.chat.base_url.as_str(), "[service]");
            writeln!(output, "{raw}").unwrap();
            output.flush().unwrap();
        }
    };
    evaluation_v086::CREDENTIAL_DIRECTORY
        .scope(
            evaluation_v086::saved_credential_directory().unwrap(),
            workload,
        )
        .await;
}

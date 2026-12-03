//! Exercise the explicit source picker: all notes, including unselected decoys,
//! exist in the same project. Only the selected document IDs reach the runtime.
use super::*;
use crate::{assistant_runtime, assistant_sources::Selection};

#[tokio::test]
#[ignore = "Six synthetic turns, explicit local model only"]
async fn explicit_notes() -> Result<(), &'static str> {
    const COLD: &str = include_str!("../../../evals/v1.6/multidoc/packet.json");
    const OLD: &str = include_str!("../../../evals/v1.6/beta2-blind/packet.json");
    let cold = match std::env::var("INKSTONE_MULTI_PACKET").as_deref() {
        Ok("cold") => true,
        Ok("known") => false,
        _ => return Err("choose cold or known"),
    };
    let packet = if cold { COLD } else { OLD };
    let hash = files::hash(packet);
    assert_eq!(
        hash,
        if cold {
            "ff9bb49f5759ca87065c7fa46677ba6641a5b29a133d56efd468c8603fa6168f"
        } else {
            "0f4b13b9fa1261fee417ca260167a73198bc0b9bb49c11714752bf87e8e1a831"
        }
    );
    let mut fixture: Fixture = serde_json::from_str(packet).map_err(|_| "invalid frozen packet")?;
    check_requirements(&fixture);
    fixture.cases.retain(|case| case.documents.len() > 1);
    assert_eq!(fixture.cases.len(), 6);
    let port: u16 = std::env::var("INKSTONE_BETA2_LOOPBACK_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .filter(|p| *p > 0)
        .ok_or("missing port")?;
    let model =
        std::env::var("INKSTONE_BETA2_LOOPBACK_MODEL").map_err(|_| "missing real local model")?;
    let config = Settings {
        chat: models::Provider {
            enabled: true,
            base_url: format!("http://127.0.0.1:{port}/v1"),
            model,
            ..Default::default()
        },
        ..Default::default()
    };
    let dest = PathBuf::from(std::env::var_os("INKSTONE_MULTI_REPORT").ok_or("missing report")?);
    if !dest.is_absolute() || dest.exists() {
        return Err("use a new absolute path");
    }
    let dir = tempfile::tempdir().map_err(|_| "tempdir failed")?;
    let state = isolated_state(
        dir.path(),
        config.clone(),
        crate::credentials::CredentialReader::default(),
    )?;
    crate::local_credentials::save(
        dir.path(),
        "chat",
        &config.chat.base_url,
        Some("fake-loopback-only"),
        false,
    )
    .map_err(|_| "temporary token failed")?;
    let mut ids = HashMap::new();
    let mut reverse = HashMap::new();
    for d in &fixture.documents {
        let doc = library::create_document(dir.path(), "inbox", &d.title, &d.text)
            .map_err(|_| "create synthetic note failed")?;
        ids.insert(d.id.clone(), doc.id.clone());
        reverse.insert(doc.id, d.id.clone());
    }
    let mut conversations = HashMap::new();
    let mut rows = Vec::new();
    let trace = eval_trace::Trace::new(6, 360);
    eval_trace::TRACE.scope(trace.clone(), async {
        for case in fixture.cases {
            let c=match conversations.remove(&case.conversation) {
                Some(c)=>c,None=>assistant::create(dir.path(),assistant::GENERAL_OWNER,None,"资料".into(),None).map_err(|_|"create conversation failed")?
            };
            let selection=Selection {project_id:Some("inbox".into()),document_ids:case.documents.iter().map(|id|ids[id].clone()).collect(),..Default::default()};
            let turn=assistant::begin_with_sources(dir.path(),assistant::GENERAL_OWNER,&c.id,c.revision,&case.question,c.active_leaf_id.as_deref(),None,&case.id,"keyword",Some(selection),Some(WebAccess::LocalOnly)).map_err(|_|"begin failed")?;
            let response=assistant_runtime::general(None,&state,&turn,&case.id,"keyword",&Default::default()).await.map_err(|_|"selected runtime failed")?;
            let mut sources=Vec::new(); let mut source_ids=Vec::new();
            for s in &response.external_sources {
                let real=s.document_id.as_ref().ok_or("unexpected source kind")?;
                let id=&reverse[real]; if !case.documents.contains(id){return Err("source outside selected IDs");}
                let (start,end)=s.id.strip_prefix(real).and_then(|v|v.strip_prefix(':')).and_then(|v|v.split_once('-')).ok_or("missing source range")?;
                let first:usize=start.parse().map_err(|_|"invalid first line")?;
                let last:usize=end.parse().map_err(|_|"invalid last line")?;
                let expected=&fixture.documents.iter().find(|d|d.id==*id).unwrap().text;
                let text=s.excerpt.as_deref().ok_or("missing current source")?;
                if s.content_hash.as_deref()!=Some(&files::hash(expected)) || expected.lines().skip(first-1).take(last-first+1).collect::<Vec<_>>().join("\n")!=text.trim_end_matches('\n'){return Err("source/version mismatch");}
                sources.push(json!({"text":text,"startLine":first,"endLine":last}));source_ids.push(id.clone());
            }
            let covered:Vec<_>=case.required.iter().map(|f|sources.iter().zip(&source_ids).any(|(s,id)| id==&f.document && s["text"].as_str().unwrap().contains(&f.quote))).collect();
            let next=assistant::finish(dir.path(),assistant::GENERAL_OWNER,&turn,Ok(&response),false).map_err(|_|"finish failed")?;
            conversations.insert(case.conversation,next);
            rows.push(json!({"id":case.id,"question":case.question,"expected":case.expected,"selectedDocuments":case.documents,"sourceDocuments":source_ids,
                "expectedEvidenceInContext":covered,"outOfScopePath":false,"failure":null,"response":{"text":response.text,"finishReason":response.finish_reason,"sources":sources}}));
        }
        Ok(())
    }).await?;
    save_report(
        &dest,
        &json!({"suite":if cold {"selected-cold"}else{"selected-known"},"fixtureSha256":hash,"status":"complete","syntheticOnly":true,"live":true,"mode":"keyword","candidateReadingEnabled":false,
        "chatProfileSha256":files::hash(serde_json::to_vec(&config.chat).unwrap()),"models":{"chat":config.chat.model},"usage":trace.snapshot(),"records":rows}),
        &[],
    )
}

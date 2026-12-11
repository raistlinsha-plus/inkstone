//! Manually invoked release comparison. Both corpora are frozen synthetic fixtures.
use super::*;
use std::io::Write;

#[tokio::test]
#[ignore = "Configured service: 24 synthetic QA turns, optionally 16 brief baseline turns"]
async fn paired_acceptance() {
    let path = std::env::var("INKSTONE_PAIRED_RECEIPT").expect("fresh output file");
    let mut out = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .unwrap();
    let mut cases: Vec<Value> = serde_json::from_str(include_str!("qa-cases.json")).unwrap();
    if std::env::var("INKSTONE_PAIRED_BASELINE").as_deref() == Ok("1") {
        let mut briefs: Vec<Value> =
            serde_json::from_str(include_str!("brief-cases.json")).unwrap();
        for item in &mut briefs {
            item["questions"] = json!([format!(
                "{}\n\n原稿：\n{}\n\n请给出供我手工替换的两段正文，附上原文引用。",
                item["goal"].as_str().unwrap(),
                item["target"].as_str().unwrap()
            )]);
        }
        cases.extend(briefs);
    }
    let mut config = evaluation_v086::saved_settings().unwrap();
    assert!(config.chat.enabled);
    config.candidate_reading = false;
    config.embedding.enabled = false;
    config.rerank.enabled = false;
    let root = tempfile::tempdir().unwrap();
    let data = root.path();
    let state = evaluation_v086::isolated_state(
        data,
        config.clone(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    evaluation_v086::CREDENTIAL_DIRECTORY.scope(evaluation_v086::saved_credential_directory().unwrap(),async{
        for case in cases {
            let id=case["id"].as_str().unwrap();
            let mut convo=assistant::create(data,assistant::GENERAL_OWNER,None,format!("合成验收 {id}"),None).unwrap();
            let ids=case["notes"].as_array().unwrap().iter().enumerate().map(|(i,n)|{
                let name=if i==0 {"实施周报"}else{"产品周报"};
                library::create_document(data,"inbox",&format!("{id}-{name}.md"),n.as_str().unwrap()).unwrap().id
            }).collect::<Vec<_>>();
            let scope=(!ids.is_empty()).then(||Selection{project_id:Some("inbox".into()),document_ids:ids,..Default::default()});
            for (i, q) in case["questions"].as_array().unwrap().iter().enumerate() {
                let request=uuid::Uuid::new_v4().to_string();
                let started=assistant::begin_with_sources(data,assistant::GENERAL_OWNER,&convo.id,convo.revision,q.as_str().unwrap(),convo.active_leaf_id.as_deref(),None,&request,"keyword",scope.clone(),Some(WebAccess::LocalOnly)).unwrap();
                let trace=eval_trace::Trace::new(1,60);
                let result=eval_trace::TRACE.scope(trace.clone(),assistant_runtime::general(None,&state,&started,&request,"keyword",&Default::default())).await;
                let mut row=json!({"id":id,"turn":i+1,"ok":result.is_ok(),"model":config.chat.model,"attempts":trace.snapshot()["httpAttempts"],"transport":trace.snapshot()});
                if let Ok(r)=&result {
                    row["text"]=json!(r.text);
                    row["citations"]=json!(r.external_sources.iter().map(|s| (&s.citation,&s.excerpt)).collect::<Vec<_>>());
                }
                writeln!(out,"{row}").unwrap();
                convo=assistant::finish(data,assistant::GENERAL_OWNER,&started,result.as_ref().map_err(String::as_str),false).unwrap();
            }
        }
    }).await;
}

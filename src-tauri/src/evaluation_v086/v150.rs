//! The opt-in live check runs the desktop document Q&A pipeline in a temporary library.
use super::*;

const SUITE: Suite = Suite {
    id: "v150-unseen",
    env_prefix: "INKSTONE_150",
    fixture: include_str!("../../../evals/v1.5/packet.json"),
    rubric: include_str!("../../../evals/v1.5/rubric.md"),
    hashes: include_str!("../../../evals/v1.5/SHA256SUMS"),
    max_requests: 8,
    max_seconds: 480,
};

#[test]
fn frozen_packet() {
    let f = fixture(&SUITE);
    check_requirements(&f);
    assert_eq!(f.cases.len(), 8);
}

#[tokio::test]
#[ignore = "Requires explicit consent for up to eight provider requests using synthetic documents"]
async fn live_followups() -> Result<(), &'static str> {
    if std::env::var("INKSTONE_150_LIVE").as_deref() != Ok("1") || cfg!(feature = "desktop-e2e") {
        return Err("requires explicit live acceptance on the standard build");
    }
    let mut config = saved_settings()?;
    config.candidate_reading = false;
    CREDENTIAL_DIRECTORY
        .scope(
            saved_credential_directory()?,
            grounded_holdout(&SUITE, "keyword", config, true),
        )
        .await
}

pub(super) struct RecordedHistory {
    pub first_turns: HashMap<String, Value>,
    pub report_hash: String,
}

// The fixture creates different document UUIDs each time. Use only the sources
// found in the new library, in the original citation order, after checking the
// document identity, original file hash, quoted lines and text for each one.
pub(super) fn rebind(
    row: &Value,
    case: &Case,
    paths: &HashMap<String, String>,
    mut current: models::ChatResponse,
) -> Result<models::ChatResponse, &'static str> {
    let prior = &row["response"];
    let sources = prior["sources"].as_array().ok_or("missing-seed-sources")?;
    let doc_ids = row["sourceDocuments"]
        .as_array()
        .ok_or("missing-seed-documents")?;
    if row["question"] != case.question
        || prior["finishReason"] != "stop"
        || current.sources.is_empty()
        || current.sources.len() != sources.len()
        || sources.len() != doc_ids.len()
    {
        return Err("seed-question-or-source-count-changed");
    }
    for ((new, old), id) in current.sources.iter().zip(sources).zip(doc_ids) {
        let id = id.as_str().ok_or("missing-seed-document")?;
        if paths.get(id) != Some(&new.path)
            || row["workspaceDocuments"][id] != old["path"]
            || old["hash"] != new.hash
            || old["startLine"] != new.start_line
            || old["endLine"] != new.end_line
            || old["text"] != new.text
        {
            return Err("seed-evidence-changed");
        }
    }
    current.text = prior["text"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("missing-seed-answer")?
        .into();
    current.model = prior["model"].as_str().ok_or("missing-seed-model")?.into();
    current.finish_reason = "stop".into();
    Ok(current)
}

async fn retry_two_followups(live: bool) -> Result<(), &'static str> {
    let seed_path =
        std::env::var_os("INKSTONE_150_PRIOR_REPORT").ok_or("prior report path required")?;
    let bytes = fs::read_to_string(seed_path).map_err(|_| "cannot read prior report")?;
    let prior: Value = serde_json::from_str(&bytes).map_err(|_| "invalid prior report")?;
    if prior["status"] != "complete"
        || prior["suite"] != SUITE.id
        || prior["live"] != true
        || prior["mode"] != "keyword"
        || prior["syntheticOnly"] != true
        || prior["fixtureSha256"] != files::hash(SUITE.fixture)
        || prior["rubricSha256"] != files::hash(SUITE.rubric)
    {
        return Err("expected completed live report from the same frozen packet");
    }
    let rows = prior["records"].as_array().ok_or("missing prior records")?;
    let mut history = RecordedHistory {
        first_turns: HashMap::new(),
        report_hash: files::hash(&bytes),
    };
    for id in ["2-1", "4-1"] {
        let mut matches = rows.iter().filter(|r| r["id"] == id);
        let row = matches.next().ok_or("missing prior turn")?;
        if matches.next().is_some()
            || row["response"]["model"] != prior["models"]["chat"]
            || row["httpAttempts"] != 1
            || row["outOfScopePath"] != false
            || !row["failure"].is_null()
        {
            return Err("ambiguous or incomplete prior turn");
        }
        history.first_turns.insert(id.into(), row.clone());
    }
    let mut config = if live {
        saved_settings()?
    } else {
        Settings::default()
    };
    if live && prior["models"]["chat"] != config.chat.model {
        return Err("chat model changed");
    }
    config.candidate_reading = false;
    config.embedding.enabled = false;
    config.rerank.enabled = false;
    let mut packet = checked_fixture(&SUITE)?;
    packet
        .cases
        .retain(|c| matches!(c.id.as_str(), "2-1" | "2-2" | "4-1" | "4-2"));
    let suite = Suite {
        id: "v150-two-followup-replay",
        env_prefix: "INKSTONE_150_RETRY",
        max_requests: 2,
        max_seconds: 150,
        ..SUITE
    };
    let fixture_hash = files::hash(SUITE.fixture);
    let rubric_hash = files::hash(SUITE.rubric);
    let run = run_fixture_with_history(
        &suite,
        "keyword",
        config,
        live.then(crate::credentials::CredentialReader::default),
        packet,
        ReportTarget {
            path: report_path(&suite)?,
            fixture_hash: &fixture_hash,
            rubric_hash: Some(&rubric_hash),
        },
        Some(&history),
    );
    if live {
        CREDENTIAL_DIRECTORY
            .scope(saved_credential_directory()?, run)
            .await
    } else {
        run.await
    }
}

#[tokio::test]
#[ignore = "Requires completed seed report and a new report path; no HTTP"]
async fn offline_two_recorded_followups() -> Result<(), &'static str> {
    retry_two_followups(false).await
}

#[tokio::test]
#[ignore = "Requires explicit consent for up to two chat requests on recorded synthetic conversations"]
async fn live_two_recorded_followups() -> Result<(), &'static str> {
    if std::env::var("INKSTONE_150_RETRY_LIVE").as_deref() != Ok("1")
        || cfg!(feature = "desktop-e2e")
    {
        return Err("requires explicit two-request acceptance on the standard build");
    }
    retry_two_followups(true).await
}

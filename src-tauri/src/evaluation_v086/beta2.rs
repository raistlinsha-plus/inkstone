//! Identical adapter on both builds. Packet/rubric hashes are verified before creating the fixture.
use super::*;

const SUITE: Suite = Suite {
    id: "beta2-blind",
    env_prefix: "INKSTONE_BETA2_BLIND",
    fixture: include_str!("../../../evals/v1.6/beta2-blind/packet.json"),
    rubric: include_str!("../../../evals/v1.6/beta2-blind/rubric.md"),
    hashes: include_str!("../../../evals/v1.6/beta2-blind/SHA256SUMS"),
    max_requests: 24,
    max_seconds: 1200,
};

#[test]
fn sealed_packet() {
    let f = fixture(&SUITE);
    check_requirements(&f);
    let mut dialogues = HashMap::new();
    for case in &f.cases {
        *dialogues.entry(&case.conversation).or_insert(0) += 1;
        if case.documents.len() > 1 {
            let all: HashSet<_> = f.spaces[case.space.as_ref().unwrap()].iter().collect();
            assert_eq!(all, case.documents.iter().collect());
        }
    }
    assert_eq!(dialogues.len(), 12);
    assert!(dialogues.values().all(|turns| *turns == 2));
    assert_eq!(
        files::hash(SUITE.fixture),
        "0f4b13b9fa1261fee417ca260167a73198bc0b9bb49c11714752bf87e8e1a831"
    );
    assert_eq!(
        files::hash(SUITE.rubric),
        "1d9c3dda3f782690034faa14e9474d55def8d2767b9ebb421d188eae95fba598"
    );
}

#[tokio::test]
#[ignore = "Explicit report path for the sealed questionnaire, offline only"]
async fn offline() -> Result<(), &'static str> {
    grounded_holdout(&SUITE, "keyword", Settings::default(), false).await
}

#[tokio::test]
#[ignore = "Explicit authorization for up to 24 provider attempts on synthetic notes"]
async fn live() -> Result<(), &'static str> {
    if std::env::var("INKSTONE_BETA2_BLIND_LIVE").as_deref() != Ok("1")
        || cfg!(feature = "desktop-e2e")
    {
        return Err("requires explicit live acceptance on standard build");
    }
    let mut config = saved_settings()?;
    config.candidate_reading = false;
    config.embedding.enabled = false;
    config.rerank.enabled = false;
    CREDENTIAL_DIRECTORY
        .scope(
            saved_credential_directory()?,
            grounded_holdout(&SUITE, "keyword", config, true),
        )
        .await
}

#[tokio::test]
#[ignore = "Explicit offline report path for the independent eight-turn RC packet"]
async fn offline_rc_followups() -> Result<(), &'static str> {
    const PACKET: &str = include_str!("../../../evals/v1.6/rc-grounding/packet.json");
    let hash = files::hash(PACKET);
    assert_eq!(
        hash,
        "e76275a37cc9b2294a830d4ae8ca9299b5739eaf4c2f1dd0ee7120b7eb9d4cb7"
    );
    let f: Fixture = serde_json::from_str(PACKET).map_err(|_| "invalid frozen RC packet")?;
    check_requirements(&f);
    let suite = Suite {
        id: "rc-grounding",
        env_prefix: "INKSTONE_RC_GROUNDING",
        max_requests: 0,
        max_seconds: 120,
        ..SUITE
    };
    run_fixture(
        &suite,
        "keyword",
        Settings::default(),
        None,
        f,
        ReportTarget {
            path: report_path(&suite)?,
            fixture_hash: &hash,
            rubric_hash: None,
        },
    )
    .await
}

const FULLREAD: Suite = Suite {
    id: "fullread-cold",
    env_prefix: "INKSTONE_FULLREAD",
    fixture: include_str!("../../../evals/v1.6/fullread/packet.json"),
    rubric: include_str!("../../../evals/v1.6/fullread/rubric.md"),
    hashes: include_str!("../../../evals/v1.6/fullread/SHA256SUMS"),
    max_requests: 6,
    max_seconds: 300,
};

/// Real inference using an isolated local OpenAI-compatible server only.
/// No saved settings, system keychain or everyday credential store is opened.
#[tokio::test]
#[ignore = "Requires an explicitly configured loopback port and model"]
async fn loopback() -> Result<(), &'static str> {
    let suite = match std::env::var("INKSTONE_LOOPBACK_PACKET").as_deref() {
        Ok("fullread-cold") => &FULLREAD,
        Err(_) | Ok("beta2-blind") => &SUITE,
        _ => return Err("unknown sealed suite"),
    };
    let port: u16 = std::env::var("INKSTONE_BETA2_LOOPBACK_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .filter(|p| *p > 0)
        .ok_or("set an explicit localhost port")?;
    let model = std::env::var("INKSTONE_BETA2_LOOPBACK_MODEL")
        .map_err(|_| "set an explicit local model alias")?;
    if model.trim().is_empty() {
        return Err("empty local model alias");
    }
    let config = Settings {
        chat: models::Provider {
            enabled: true,
            model,
            base_url: format!("http://127.0.0.1:{port}/v1"),
            ..Default::default()
        },
        ..Default::default()
    };
    let temp = tempfile::tempdir().map_err(|_| "temporary credentials directory unavailable")?;
    crate::local_credentials::save(
        temp.path(),
        "chat",
        &config.chat.base_url,
        Some("synthetic-loopback-test-token"),
        false,
    )
    .map_err(|_| "temporary synthetic token unavailable")?;
    CREDENTIAL_DIRECTORY
        .scope(
            temp.path().to_path_buf(),
            grounded_holdout(suite, "keyword", config, true),
        )
        .await
}

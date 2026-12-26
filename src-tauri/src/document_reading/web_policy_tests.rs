//! Only local counters stand in for both services. No credential or web call.
use super::*;
use crate::{assistant::web_policy::WebScope, assistant_runtime::dispatch_web, space_rules, web_retrieval};
use std::cell::Cell;

const QUESTION: &str = "概括最新新闻。";
const SPACE: &str = "managed:inbox";

fn permission(f: &Fixture, allow: bool) {
    let data = f.data.path();
    let mut snapshot = space_rules::settings_snapshot(data, SPACE).unwrap();
    snapshot.rules.allow_web = allow;
    space_rules::save(data, SPACE, snapshot.revision, snapshot.rules).unwrap();
}

fn begin(
    f: &Fixture, retry: Option<&str>, access: Option<WebAccess>, switch_model: bool,
) -> assistant::Started {
    let c = assistant::get(f.data.path(), &f.owner, &f.conversation.id).unwrap();
    let mut options = Options {
        reading_mode: retry.is_none().then_some(ReadingMode::General),
        retry_model: switch_model.then(|| format!("ink:model:legacy-chat.{}", "a".repeat(64))),
        ..Default::default()
    };
    let selection = (f.general && retry.is_none()).then(|| Selection {
        project_id: Some("inbox".into()), document_ids: vec![f.doc.id.clone()], ..Default::default()
    });
    let started = assistant::begin_with_reading(
        f.data.path(), &f.owner, &c.id, c.revision, QUESTION, None, retry,
        &uuid::Uuid::new_v4().to_string(), "keyword", selection, access, &mut options,
    ).unwrap();
    assert_eq!(options.reading_mode, Some(ReadingMode::General));
    if switch_model {
        assert!(options.model.unwrap().starts_with("ink:model:legacy-chat."));
    }
    started
}

fn finish(f: &Fixture, turn: &assistant::Started) {
    let saved = assistant::finish(f.data.path(), &f.owner, turn, Err("fixture"), false).unwrap();
    assert_eq!(saved.turns.last().unwrap().web_access, WebAccess::LocalOnly);
}

async fn counts(f: &Fixture, turn: &assistant::Started, revoke_during_plan: bool) -> (usize, usize) {
    fs::write(f.data.path().join("web-search.json"), r#"{"enabled":true}"#).unwrap();
    let scope = WebScope::for_turn(&f.owner, Some(turn), Some(ReadingMode::General));
    let planning = Cell::new(0);
    let search = Cell::new(0);
    dispatch_web(None, &f.state, QUESTION, "fixture", turn.web_access, &scope, async {
        planning.set(planning.get() + 1);
        if revoke_during_plan { permission(f, false); }
        Ok(json!({"search":true, "query":"最新新闻"}))
    }, |_| async {
        search.set(search.get() + 1);
        Ok(web_retrieval::WebResults { evidence: vec![], searched: 0, discarded: 0 })
    }).await;
    (planning.get(), search.get())
}

#[tokio::test]
async fn automatic_chat_web_limit_survives_regeneration_and_model_switch() {
    for general in [false, true] {
        let f = Fixture::new(general, SAMPLE, false, 16000);
        assert_eq!(preview(&f.state, QUESTION, &f.doc.path, None, None).unwrap(), "chat");
        assert!(!generic(QUESTION) && !plain_followup(QUESTION));
        permission(&f, false);
        // Simulate the historical wire format that omitted webAccess entirely.
        let first = begin(&f, None, None, false);
        assert_eq!(counts(&f, &first, false).await, (0, 0));
        finish(&f, &first);
        permission(&f, true);
        for switch in [false, true] {
            let retry = begin(&f, Some(&first.turn_id), Some(WebAccess::Auto), switch);
            assert_eq!(counts(&f, &retry, false).await, (0, 0));
            finish(&f, &retry);
        }
    }
}

#[tokio::test]
async fn web_limit_rechecks_queued_turn_and_each_transport() {
    for (before_plan, during_plan, expected) in [
        (false, false, (1, 1)), (true, false, (0, 0)), (false, true, (1, 0)),
    ] {
        let f = Fixture::new(false, SAMPLE, false, 16000);
        let turn = begin(&f, None, Some(WebAccess::Auto), false);
        assert_eq!(turn.web_access, WebAccess::Auto);
        if before_plan { permission(&f, false); }
        assert_eq!(counts(&f, &turn, during_plan).await, expected);
        if before_plan || during_plan {
            permission(&f, true);
            finish(&f, &turn);
            let retry = begin(&f, Some(&turn.turn_id), Some(WebAccess::Auto), true);
            assert_eq!(counts(&f, &retry, false).await, (0, 0));
        }
    }
}

#[tokio::test]
async fn explicit_off_and_tightened_rules_override_retry() {
    let f = Fixture::new(false, SAMPLE, false, 16000);
    let off = begin(&f, None, Some(WebAccess::LocalOnly), false);
    assert_eq!(counts(&f, &off, false).await, (0, 0));
    finish(&f, &off);
    let first = begin(&f, None, Some(WebAccess::Auto), false);
    assert_eq!(counts(&f, &first, false).await, (1, 1));
    assistant::finish(f.data.path(), &f.owner, &first, Err("fixture"), false).unwrap();
    permission(&f, false);
    let retry = begin(&f, Some(&first.turn_id), None, true);
    assert_eq!(counts(&f, &retry, false).await, (0, 0));
    finish(&f, &retry);
}

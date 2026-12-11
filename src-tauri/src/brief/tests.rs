use super::*;
use crate::{credentials, evaluation_v086};
use serde_json::json;

fn input(data: &Path, target: &str, reports: &[&str], goal: &str) -> Input {
    let create = |name: &str, text: &str| {
        let id = library::create_document(data, "inbox", name, text)
            .unwrap()
            .id;
        document(data, "inbox", &id).unwrap()
    };
    let t = create("待更新简报.md", target);
    let documents = reports
        .iter()
        .enumerate()
        .map(|(i, body)| {
            let d = create(&format!("周报{}.md", i + 1), body);
            Selected {
                document_id: d.document_id,
                hash: d.hash,
                excerpt_id: d.excerpts.last().unwrap().id.clone(),
            }
        })
        .collect();
    Input {
        project_id: "inbox".into(),
        target_id: t.document_id,
        target_hash: t.hash,
        paragraph_ids: t.paragraphs.into_iter().map(|p| p.id).collect(),
        documents,
        topic: None,
        brief: goal.into(),
        english: false,
    }
}

#[test]
fn sending_only_the_confirmed_excerpt_and_paragraphs_is_local_and_scope_bound() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let report = format!(
        "不发送这段话\n{}\n## 最新\n验收改至 12 月 11 日。",
        "前文\n".repeat(1100)
    );
    let mut i = input(
        data,
        "选择这段。\n\n不发送原稿其他段。",
        &[&report],
        "核对验收",
    );
    library::create_document(data, "inbox", "同名诱饵.md", "其他项目周五已上线。").unwrap();
    i.paragraph_ids.truncate(1);
    let p = Provider::default();
    let j = plan(data, i, &p).unwrap();
    let body = payload(&j, &p).unwrap();
    for s in ["选择这段", "验收改至 12 月 11 日"] {
        assert!(body.contains(s));
    }
    for s in ["不发送", "周五已上线", "前文"] {
        assert!(!body.contains(s));
    }
    assert_eq!(j.attempts, 0);
    assert!(current_sources(data, &j).is_ok());
    assert_eq!(get(data, &j.id).unwrap().reports, j.reports);
    assert!(payload(
        &j,
        &Provider {
            context_chars: 100,
            ..p
        }
    )
    .is_err());
    let other = library::create_project(data, "其他空间").unwrap();
    assert!(document(data, &other.id, &j.target_id).is_err());
}

#[test]
fn self_reference_missing_evidence_duplicate_selection_and_stale_hash_block_planning() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let mut i = input(data, "目标。", &["资料。"], "更新");
    i.documents[0].hash = "outdated".into();
    assert!(plan(data, i, &Provider::default()).is_err());
    let mut i = input(data, "目标。", &["资料。"], "更新");
    i.documents[0].document_id = i.target_id.clone();
    i.documents[0].hash = i.target_hash.clone();
    assert!(plan(data, i, &Provider::default()).is_err());
    let mut i = input(data, "目标。", &["资料。"], "更新");
    i.paragraph_ids.push(i.paragraph_ids[0].clone());
    assert!(plan(data, i, &Provider::default()).is_err());
    let i = input(data, "目标。", &[], "更新");
    assert!(plan(data, i, &Provider::default()).is_err());
}

#[tokio::test]
async fn recovery_marks_abandoned_requests_and_redacts_changed_sources_without_an_api_call() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let state = evaluation_v086::isolated_state(
        data,
        Default::default(),
        credentials::CredentialReader::default(),
    )
    .unwrap();
    let mut j = plan(
        data,
        input(data, "原文。", &["当时的资料。"], "更新"),
        &crate::settings(&state).unwrap().chat,
    )
    .unwrap();
    j.status = "running".into();
    j.request_id = Some(uuid::Uuid::new_v4().to_string());
    j.suggestions.push(Suggestion::default());
    j.unresolved.push("当时的问题".into());
    store(data)
        .unwrap()
        .execute(
            "UPDATE brief_jobs SET job=?1 WHERE id=?2",
            params![serde_json::to_string(&j).unwrap(), j.id],
        )
        .unwrap();
    assert_eq!(restored(&state, &j.id).unwrap().status, "interrupted");
    let path = library::get(data, &j.reports[0].document_id).unwrap().path;
    std::fs::write(
        library::project_root(data, "inbox").unwrap().join(path),
        "已修订",
    )
    .unwrap();
    let stale = restored(&state, &j.id).unwrap();
    assert!(
        stale.stale_sources
            && stale.reports.is_empty()
            && stale.suggestions.is_empty()
            && stale.unresolved.is_empty()
    );
    assert!(model::run(&state, &j.id, &uuid::Uuid::new_v4().to_string())
        .await
        .is_err());
    let failed = get(data, &j.id).unwrap();
    assert_eq!(failed.status, "failed");
    assert_eq!(failed.attempts, 0);
}

#[derive(Deserialize)]
struct Case {
    id: String,
    target: String,
    notes: [String; 2],
    goal: String,
    must: Vec<String>,
}

// Exercise the very same write/receipt/undo code used by the commands. The
// fixture is an isolated temporary library; no configured user note is opened.
fn accept_first_reopen_undo(
    data: &Path,
    j: &Job,
    before: &FileData,
) -> Result<serde_json::Value, String> {
    let chosen = j.suggestions.first().ok_or("no verified suggestion")?;
    let old = j
        .paragraphs
        .iter()
        .find(|p| p.id == chosen.paragraph_id)
        .ok_or("missing paragraph")?;
    let apply = || {
        write::apply(
            data,
            &j.id,
            &before.hash,
            vec![write::Edit {
                paragraph_id: chosen.paragraph_id.clone(),
                replacement: chosen.replacement.clone(),
            }],
        )
    };
    let saved = apply()?;
    let after = read_note(data, &j.project_id, &j.target_id)?;
    let only_selected = after.content == before.content.replacen(&old.text, &chosen.replacement, 1)
        && saved.status == "applied"
        && saved.changes.len() == 1
        && saved.changes[0].before == old.text
        && saved.changes[0].after == chosen.replacement;
    let idempotent = apply()?.id == saved.id;
    let reopened = evaluation_v086::isolated_state(
        data,
        Default::default(),
        credentials::CredentialReader::default(),
    )
    .map_err(err)?;
    let again = restored(&reopened, &j.id)?;
    let receipts = write::receipts(data, &j.id)?;
    let status = || {
        summaries(&reopened, &j.project_id).map(|v| {
            v.into_iter()
                .find(|s| s.id == j.id)
                .and_then(|s| s.note_status)
        })
    };
    let persisted = again.suggestions == j.suggestions
        && receipts.len() == 1
        && receipts[0].id == saved.id
        && status()?.as_deref() == Some("applied");
    let undone = write::undo(data, &saved.id, false)?;
    let reversed = undone.status == "undone"
        && status()?.as_deref() == Some("undone")
        && read_note(data, &j.project_id, &j.target_id)?.content == before.content;
    Ok(
        json!({"paragraphId":chosen.paragraph_id,"onlySelected":only_selected,"idempotent":idempotent,
        "reopened":persisted,"restored":reversed,"passed":only_selected && idempotent && persisted && reversed}),
    )
}

#[test]
fn accepted_first_change_reopens_with_its_receipt_then_undo_restores_all_bytes() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let mut j = plan(
        data,
        input(
            data,
            "验收暂定 12 月 10 日。\n\n原封不动的第二段。",
            &["验收改到 12 月 11 日。"],
            "更新验收",
        ),
        &Provider::default(),
    )
    .unwrap();
    let before = read_note(data, &j.project_id, &j.target_id).unwrap();
    j.status = "review".into();
    model::review(&mut j,json!({"suggestions":[{"paragraphId":"p1","replacement":"验收改至 12 月 11 日。","evidence":[{"source":1,"line":1,"quote":"验收改到 12 月 11 日。"}]}],"unresolved":[]})).unwrap();
    store(data)
        .unwrap()
        .execute(
            "UPDATE brief_jobs SET job=?1 WHERE id=?2",
            params![serde_json::to_string(&j).unwrap(), j.id],
        )
        .unwrap();
    let report = accept_first_reopen_undo(data, &j, &before).unwrap();
    assert_eq!(report["passed"], true, "{report}");
}

#[tokio::test]
#[ignore = "Explicit opt-in only: synthetic cases with one configured text request each"]
async fn live_synthetic_briefs() {
    assert_eq!(std::env::var("INKSTONE_BRIEF_LIVE").as_deref(), Ok("1"));
    let dir = std::path::PathBuf::from(std::env::var("INKSTONE_BRIEF_FIXTURES").unwrap());
    let cases: Vec<Case> =
        serde_json::from_slice(&std::fs::read(dir.join("brief-cases.json")).unwrap()).unwrap();
    let path = dir.join(std::env::var("INKSTONE_BRIEF_REPORT").unwrap());
    let limit: usize = std::env::var("INKSTONE_BRIEF_LIMIT")
        .unwrap()
        .parse()
        .unwrap();
    let skip: usize = std::env::var("INKSTONE_BRIEF_SKIP")
        .unwrap_or_default()
        .parse()
        .unwrap_or(0);
    assert!((1..=16).contains(&limit) && skip + limit <= cases.len());
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .unwrap();
    let config = evaluation_v086::saved_settings().unwrap();
    assert!(config.chat.enabled);
    let mut rows = Vec::new();
    for case in cases.into_iter().skip(skip).take(limit) {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let state = evaluation_v086::isolated_state(
            data,
            config.clone(),
            credentials::CredentialReader::default(),
        )
        .unwrap();
        let i = input(
            data,
            &case.target,
            &[&case.notes[0], &case.notes[1]],
            &case.goal,
        );
        let job = plan(data, i, &config.chat).unwrap();
        let before = read_note(data, "inbox", &job.target_id).unwrap();
        let trace = crate::eval_trace::Trace::new(1, 80);
        let result = evaluation_v086::CREDENTIAL_DIRECTORY
            .scope(
                evaluation_v086::saved_credential_directory().unwrap(),
                crate::eval_trace::TRACE.scope(
                    trace.clone(),
                    model::run(&state, &job.id, &uuid::Uuid::new_v4().to_string()),
                ),
            )
            .await;
        let j = restored(&state, &job.id).unwrap();
        let normalize = |s: &str| s.chars().filter(|c| !c.is_whitespace()).collect::<String>();
        let text = normalize(
            &j.suggestions
                .iter()
                .map(|s| s.replacement.as_str())
                .chain(j.unresolved.iter().map(String::as_str))
                .collect::<String>(),
        );
        let missing: Vec<_> = case
            .must
            .iter()
            .filter(|s| !text.contains(&normalize(s)))
            .collect();
        let unchanged = before.content == read_note(data, "inbox", &job.target_id).unwrap().content;
        let write_check = if result.is_ok() && !j.suggestions.is_empty() {
            accept_first_reopen_undo(data, &j, &before).unwrap_or_else(|_| json!({"passed":false}))
        } else {
            serde_json::Value::Null
        };
        let success = result.is_ok()
            && j.status == "review"
            && j.attempts == 1
            && unchanged
            && write_check["passed"] == true;
        let row = json!({"id":case.id,"success":success,"model":j.model,"status":j.status,
            "suggestions":j.suggestions,"unresolved":j.unresolved,"attempts":j.attempts,
            "transport":trace.snapshot(),"missing":missing,"unchanged":unchanged,"writeCheck":write_check});
        eprintln!(
            "{}: {} suggestions, {} unresolved, {} literal misses, status {}",
            case.id,
            j.suggestions.len(),
            j.unresolved.len(),
            missing.len(),
            j.status
        );
        rows.push(row);
        std::fs::write(&path, serde_json::to_vec_pretty(&rows).unwrap()).unwrap();
        if trace.provider_denied() {
            break;
        }
    }
    assert_eq!(rows.len(), limit);
    assert!(rows.iter().all(|r| r["success"] == true));
}

fn proposal(quote: &str, replacement: &str) -> serde_json::Value {
    json!({"paragraphId":"p1","replacement":replacement,"evidence":[{"source":1,"line":1,"quote":quote}]})
}

#[test]
fn mismatched_quotes_changed_events_dates_and_negation_are_not_selectable() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let source = "验收改到 12 月 11 日，清单提交期限为 12 月 16 日。项目尚未上线。";
    let mut j = plan(
        data,
        input(data, "验收时间待确认，上线待确认。", &[source], "更新验收"),
        &Provider::default(),
    )
    .unwrap();
    for false_claim in [
        "验收改到 12 月 16 日。",
        "上线改到 12 月 11 日。",
        "项目已上线。",
        "项目上线。",
        "许澄负责汇总遗留问题。",
        "- [ ] 验收改到 12 月 11 日。",
    ] {
        model::review(
            &mut j,
            json!({"suggestions":[proposal(source,false_claim)],"unresolved":[]}),
        )
        .unwrap();
        assert!(j.suggestions.is_empty(), "{false_claim}");
        assert_eq!(j.unresolved.len(), 1);
    }
    for key in ["source", "line", "quote"] {
        let mut p = proposal(source, "验收改到 12 月 11 日。");
        p["evidence"][0][key] = if key == "quote" {
            json!("上线。")
        } else {
            json!(5)
        };
        model::review(&mut j, json!({"suggestions":[p],"unresolved":[]})).unwrap();
        assert!(j.suggestions.is_empty());
    }
    let ok = proposal(
        "验收改到 12 月 11 日，清单提交期限为 12 月 16 日。",
        "验收改到 12 月 11 日。",
    );
    model::review(
        &mut j,
        json!({"suggestions":[ok],"unresolved":["未确定负责人。"]}),
    )
    .unwrap();
    let s = &j.suggestions[0];
    assert_eq!(s.evidence[0].quote, source);
    assert!(validate_edit(s, "验收改至 12月11日。").is_ok());
    assert!(validate_edit(s, "验收改至 12月16日。").is_err());
    assert!(validate_edit(s, "验收改至 12月11日，项目已上线。").is_err());
    model::review(&mut j, json!({"suggestions":[ok,ok],"unresolved":[]})).unwrap();
    assert!(j.suggestions.is_empty());
}

#[test]
fn uncited_conflicting_report_blocks_only_that_paragraph_and_shows_both_versions() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    for (fact, conflict) in [
        ("验收改到 12 月 11 日。", "验收改至 12 月 12 日。"),
        ("演示环境已完成。", "演示环境尚未完成。"),
    ] {
        let source = format!("{fact}\n\n资料已汇总。");
        let mut j = plan(
            data,
            input(
                data,
                "进展待确认。\n\n正在汇总资料。",
                &[&source, conflict],
                "更新",
            ),
            &Provider::default(),
        )
        .unwrap();
        let valid = json!({"paragraphId":"p3","replacement":"资料已汇总。","evidence":[{"source":1,"line":3,"quote":"资料已汇总。"}]});
        model::review(
            &mut j,
            json!({"suggestions":[proposal(fact,fact),valid],"unresolved":[]}),
        )
        .unwrap();
        assert_eq!(j.suggestions.len(), 1, "{j:?}");
        assert_eq!(j.suggestions[0].paragraph_id, "p3");
        assert!(j.unresolved[0].contains("周报1") && j.unresolved[0].contains("周报2"));
    }
}

#[tokio::test]
async fn late_answers_do_not_escape_cancellation_source_changes_or_broken_json() {
    use tauri::Manager;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };
    for operation in ["stop", "changed", "bad-json"] {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let server = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mut config = crate::models::Settings::default();
        config.chat = Provider {
            enabled: true,
            model: "synthetic".into(),
            base_url: format!("http://{}/v1", server.local_addr().unwrap()),
            ..Provider::default()
        };
        let j = plan(
            data,
            input(data, "验收待定。", &["验收改到 12 月 11 日。"], "更新日期"),
            &config.chat,
        )
        .unwrap();
        let mut state =
            evaluation_v086::isolated_state(data, config, credentials::CredentialReader::default())
                .unwrap();
        state.client = reqwest::Client::builder().no_proxy().build().unwrap();
        let app = tauri::test::mock_builder()
            .manage(state)
            .build(tauri::test::mock_context(tauri::test::noop_assets()))
            .unwrap();
        let state = app.state::<AppState>();
        let id = uuid::Uuid::new_v4().to_string();
        let server = async {
            let (mut socket, _) = server.accept().await.unwrap();
            let mut chunk = [0; 8192];
            assert!(socket.read(&mut chunk).await.unwrap() > 0);
            assert!(is_running(&state, &get(data, &j.id).unwrap()));
            if operation == "stop" {
                crate::cancel_chat(app.state(), Some(uuid::Uuid::new_v4().to_string()));
                assert!(!state.cancel_chat.load(Ordering::SeqCst));
                crate::cancel_chat(app.state(), Some(id.clone()));
            } else if operation == "changed" {
                let path = library::get(data, &j.reports[0].document_id).unwrap().path;
                std::fs::write(
                    library::project_root(data, "inbox").unwrap().join(path),
                    "资料已更新。",
                )
                .unwrap();
            }
            let answer = if operation == "bad-json" {
                "not a valid result".to_string()
            } else {
                json!({"suggestions":[proposal("验收改到 12 月 11 日。","验收改到 12 月 11 日。")],"unresolved":[]}).to_string()
            };
            let body = json!({"choices":[{"message":{"content":answer}}]}).to_string();
            let response=format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
            let _ = socket.write_all(response.as_bytes()).await;
        };
        let (outcome, _) = tokio::time::timeout(std::time::Duration::from_secs(10), async {
            tokio::join!(model::run(&state, &j.id, &id), server)
        })
        .await
        .unwrap();
        assert!(outcome.is_err());
        let seen = restored(&state, &j.id).unwrap();
        assert!(seen.suggestions.is_empty() && seen.request_id.is_none());
        assert_eq!(
            seen.status,
            if operation == "stop" {
                "stopped"
            } else {
                "failed"
            }
        );
        assert_eq!(seen.stale_sources, operation == "changed");
        assert_eq!(seen.attempts, 1);
        assert_eq!(seen.brief, "更新日期");
        assert_eq!(
            read_note(data, "inbox", &j.target_id).unwrap().content,
            "验收待定。"
        );
    }
}

#[test]
fn abbreviated_proposals_restore_the_exact_cited_clause_only_for_the_same_fact() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let source = "图册交付日期同步改为 2026 年 12 月 19 日。";
    let mut j = plan(
        data,
        input(
            data,
            "图册交付日期为 2026 年 12 月 17 日。",
            &[source],
            "核对交付信息",
        ),
        &Provider::default(),
    )
    .unwrap();
    let good = proposal(source, "图册交付日期为 2026年12月19日。");
    model::review(&mut j, json!({"suggestions":[good],"unresolved":[]})).unwrap();
    assert_eq!(j.suggestions[0].replacement, source);
    for claim in [
        "发布日为 2026年12月19日。",
        "图册交付日期为 2026年12月17日。",
        "图册交付日期为 2026年12月18日。",
        "图册交付日期尚未改为 2026年12月19日。",
    ] {
        model::review(
            &mut j,
            json!({"suggestions":[proposal(source,claim)],"unresolved":[]}),
        )
        .unwrap();
        assert!(j.suggestions.is_empty(), "{claim}");
    }
    let a = "溪林项目复核已完成。";
    let b = "溪林项目供货时间取决于运输排期，目前待确认。";
    let c = "松港项目供货时间取决于运输排期，目前待确认。";
    let mut j = plan(
        data,
        input(
            data,
            "溪林项目等待复核，供货时间待确认。",
            &[a, b, c],
            "核对进度",
        ),
        &Provider::default(),
    )
    .unwrap();
    let mut p = proposal(
        a,
        "溪林项目复核已完成。供货时间取决于运输排期，目前待确认。",
    );
    p["evidence"]
        .as_array_mut()
        .unwrap()
        .push(json!({"source":2,"line":1,"quote":b}));
    model::review(&mut j, json!({"suggestions":[p],"unresolved":[]})).unwrap();
    assert_eq!(j.suggestions[0].replacement, format!("{a}{b}"));
    for wrong in [
        "溪林项目复核已完成。供货时间不取决于运输排期，目前待确认。",
        "溪林项目复核已完成。供货时间取决于运输排期，目前已确认。",
    ] {
        let mut q = p.clone();
        q["replacement"] = json!(wrong);
        model::review(&mut j, json!({"suggestions":[q],"unresolved":[]})).unwrap();
        assert!(j.suggestions.is_empty());
    }
    p["evidence"][1] = json!({"source":3,"line":1,"quote":c});
    model::review(&mut j, json!({"suggestions":[p],"unresolved":[]})).unwrap();
    assert!(
        j.suggestions.is_empty(),
        "do not borrow another project's subject"
    );
}

#[test]
fn qualifiers_and_negations_do_not_become_confirmed_dates() {
    let tmp = tempfile::tempdir().unwrap();
    let data = tmp.path();
    let reports = [
        "图册交付日期预计改为 12 月 19 日。",
        "图册交付日期尚未改为 12 月 19 日。",
        "图册交付日期改为 12 月 19 日前后。",
    ];
    for line in reports {
        let mut j = plan(
            data,
            input(data, "图册交付日期待确认。", &[line], "核对日期"),
            &Provider::default(),
        )
        .unwrap();
        model::review(
            &mut j,
            json!({"suggestions":[proposal(line,"图册交付日期为 12 月 19 日。")],"unresolved":[]}),
        )
        .unwrap();
        assert!(j.suggestions.is_empty());
    }
}

#[test]
fn changed_modality_is_review_only_and_malformed_pending_is_not_no_change() {
    let dir = tempfile::tempdir().unwrap();
    let source = "验收改到 12 月 11 日。";
    let mut j = plan(
        dir.path(),
        input(dir.path(), "验收待定。", &[source], "核对验收"),
        &Provider::default(),
    )
    .unwrap();
    model::review(
        &mut j,
        json!({"suggestions":[proposal(source,"验收暂定 12 月 11 日。")],"unresolved":[]}),
    )
    .unwrap();
    assert!(j.suggestions.is_empty());
    assert!(j.unresolved[0].contains(source) && j.unresolved[0].contains("暂定"));
    assert!(model::review(&mut j, json!({"suggestions":[],"unresolved":[null]})).is_err());
}

#[test]
fn local_coverage_is_bound_to_job_type_delivery_state_and_exact_version() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let report = format!(
        "## 背景\n{}\n## 决定\n验收改到 12 月 11 日。",
        "本段不外发。\n".repeat(610)
    );
    let selection = input(d, "验收暂定 12 月 8 日。", &[&report], "核对日期");
    let id = selection.documents[0].document_id.clone();
    let doc = document(d, "inbox", &id).unwrap();
    let mut j = plan(d, selection, &Provider::default()).unwrap();
    let last = &j.reports[0];
    assert_eq!(last.text, "## 决定\n验收改到 12 月 11 日。");
    let k = last.id.clone();
    let line = last.end_line;
    let read = || reading::progress(d, "inbox", &doc, false).unwrap();
    let update = |j: &Job| {
        store(d)
            .unwrap()
            .execute(
                "UPDATE brief_jobs SET job=?1 WHERE id=?2",
                params![serde_json::to_string(j).unwrap(), j.id],
            )
            .unwrap();
    };
    assert!(read().sent.is_empty());
    j.status = "failed".into();
    j.attempts = 1;
    update(&j);
    assert!(read().unknown.contains(&k) && read().sent.is_empty());
    let mut change = proposal("验收改到 12 月 11 日。", "验收改到 12 月 11 日。");
    change["evidence"][0]["line"] = json!(line);
    model::review(&mut j, json!({"suggestions":[change],"unresolved":[]})).unwrap();
    j.status = "review".into();
    update(&j);
    assert_eq!(read().sent.len(), 1);
    assert!(read().cited.contains(&k) && read().unknown.is_empty());
    assert!(reading::progress(d, "inbox", &doc, true)
        .unwrap()
        .sent
        .is_empty());
    let note = read_note(d, "inbox", &id).unwrap();
    let ws = documents::library_workspace(d, "inbox").unwrap();
    documents::save(&ws, d, &note.path, "验收改到 12 月 12 日。", &note.hash).unwrap();
    let latest = document(d, "inbox", &id).unwrap();
    let next = reading::progress(d, "inbox", &latest, false).unwrap();
    assert!(next.stale && next.sent.is_empty() && next.cited.is_empty());
    assert!(current_sources(d, &j).is_err());
}

#[test]
fn three_thousand_character_boundary_and_single_line_offsets_preserve_qualifiers() {
    let body = format!(
        "{}验收日期暂定 12 月 17 日，仍待复核。",
        "先读。".repeat(999)
    );
    let (_, ranges) = ranges::ranges(&body);
    assert_eq!(ranges.len(), 2);
    assert_eq!(ranges[1].start_char, Some(2998));
    assert_eq!(ranges[1].text, "验收日期暂定 12 月 17 日，仍待复核。");
    let (_, sections) = ranges::ranges("# 不发送\n预算 500 元。\n## 会议意见\n日期未定。");
    assert_eq!(sections[0].id, "s1");
    assert_eq!(sections.last().unwrap().text, "## 会议意见\n日期未定。");
}

#[test]
fn full_delivery_includes_chapters_without_inventing_citations() {
    let dir = tempfile::tempdir().unwrap();
    let d = dir.path();
    let mut i = input(
        d,
        "核对日期。",
        &["# 一\n背景。\n## 二\n结论。"],
        "核对日期",
    );
    i.documents[0].excerpt_id = "s1".into();
    let doc = document(d, "inbox", &i.documents[0].document_id).unwrap();
    let mut j = plan(d, i, &Provider::default()).unwrap();
    j.status = "review".into();
    store(d)
        .unwrap()
        .execute(
            "UPDATE brief_jobs SET job=?1 WHERE id=?2",
            params![serde_json::to_string(&j).unwrap(), j.id],
        )
        .unwrap();
    let progress = reading::progress(d, "inbox", &doc, false).unwrap();
    assert_eq!(progress.sent.len(), 3);
    assert!(progress.cited.is_empty());
}

#[test]
fn four_brief_boundaries_keep_the_exact_last_words_after_reopen() {
    let quote = "清单暂定 12 月 14 日提交，未决定上线日期。";
    for (body, expected) in [
        (
            format!("{}## 末节\n{quote}", "过往记录。\n".repeat(700)),
            format!("## 末节\n{quote}"),
        ),
        (
            format!("{}{quote}", "背景。".repeat(1000)),
            quote.to_string(),
        ),
        (
            format!(
                "{}\n成本为 1,208.50 元。\n\n仅为报价，尚未签字。{quote}",
                "背景。".repeat(1000)
            ),
            format!("成本为 1,208.50 元。\n\n仅为报价，尚未签字。{quote}"),
        ),
        (
            format!("{}\n{quote}", "附录。".repeat(1540)),
            quote.to_string(),
        ),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        let i = input(d, "上线待定。", &[&body], "核对日期");
        let id = i.documents[0].document_id.clone();
        let j = plan(d, i, &Provider::default()).unwrap();
        let j = get(d, &j.id).unwrap();
        assert_eq!(j.reports[0].text, expected);
        assert_eq!(j.attempts, 0);
        assert!(current_sources(d, &j).is_ok());
        let ws = documents::library_workspace(d, "inbox").unwrap();
        let note = read_note(d, "inbox", &id).unwrap();
        documents::save(&ws, d, &note.path, "新版待定。", &note.hash).unwrap();
        assert!(current_sources(d, &j).is_err());
    }
}

#[test]
fn unsupported_old_schedule_beside_a_pending_result_requires_review() {
    for (old, blocked) in [
        ("青山验收改至 12 月 17 日", true),
        ("青山演示改至 12 月 17 日", false),
    ] {
        let dir = tempfile::tempdir().unwrap();
        let source = "青山验收结论待复核。";
        let next = format!("{old}，{source}");
        let i = input(dir.path(), &format!("{old}。"), &[source], "更新进度");
        let mut j = plan(dir.path(), i, &Provider::default()).unwrap();
        model::review(
            &mut j,
            json!({"suggestions":[proposal(source,&next)],"unresolved":[]}),
        )
        .unwrap();
        assert_eq!(j.suggestions.is_empty(), blocked);
        assert_eq!(!j.unresolved.is_empty(), blocked);
    }
}

#[test]
fn english_tail_preserves_decimal_and_dotted_date() {
    let last = " Quoted 1,208.50 on 2026.12.11, subject to approval.";
    let body = format!("{}{last}", " Item.".repeat(500));
    let (_, ranges) = ranges::ranges(&body);
    assert_eq!(ranges[1].text, last);
    assert_eq!(ranges[1].start_char, Some(3001));
}

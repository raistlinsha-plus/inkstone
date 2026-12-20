//! Frozen synthetic development probe. Measures lexical retrieval and context
//! selection only. No model, external services, user files or answer grading.
use crate::{evaluation_v065 as fixture, models::SearchResult, retrieval};
use serde_json::json;

fn contains_quote(sources: &[SearchResult], gold: &fixture::Gold) -> bool {
    sources.iter().any(|s| {
        s.path == gold.path
            && (s.start_line..=s.end_line).contains(&gold.line)
            && s.text.contains(&gold.quote)
    })
}

#[test]
#[ignore = "Opt-in synthetic 100-document local retrieval report"]
fn rc31_local_retrieval() {
    let (packet, hash) = fixture::load("v3.1-rc", "local.json");
    assert_eq!((packet.documents.len(), packet.cases.len()), (100, 40));
    let (_dir, ws, conn) = fixture::setup(&packet);
    println!(
        "RC31_INPUT {}",
        json!({"sha256":hash,"documents":100,"cases":40,"mode":"bm25","contextChars":6000})
    );
    for kind in ["编号", "比较", "统计", "更正", "无答案"] {
        let mut total = 0;
        let mut full = 0;
        let mut gold_count = 0;
        let mut recalled = 0;
        let mut in_context = 0;
        let mut empty = 0;
        let mut missed = vec![];
        for case in packet.cases.iter().filter(|c| c.kind == kind) {
            assert_eq!(case.answerable, kind != "无答案");
            let query = retrieval::knowledge_query(&case.question);
            let mut hits = fixture::candidates(&ws, &conn, &query, "bm25", None).unwrap();
            retrieval::retain_current_sources(&ws, &mut hits);
            let candidate_quotes = case
                .gold_sources
                .iter()
                .filter(|g| contains_quote(&hits, g))
                .count();
            retrieval::finish_ranking(&mut hits);
            let sources = retrieval::generation_context(&ws, &hits, 6000, false);
            let missing: Vec<_> = case
                .gold_sources
                .iter()
                .filter(|g| !contains_quote(&sources, g))
                .map(|g| format!("{}:{}", g.path, g.line))
                .collect();
            // A nonempty result on an unanswerable case is a risk signal.
            // Without generation it says nothing about a model's refusal.
            if case.answerable && missing.is_empty() {
                full += 1;
            } else if case.answerable || !sources.is_empty() {
                missed.push(&case.id);
            }
            if sources.is_empty() {
                empty += 1;
            }
            total += 1;
            gold_count += case.gold_sources.len();
            recalled += candidate_quotes;
            in_context += case.gold_sources.len() - missing.len();
            println!(
                "RC31_CASE {}",
                json!({
                    "id":case.id, "question":case.question, "goldQuotes":case.gold_sources.len(),
                    "candidateQuotes":candidate_quotes, "missingInContext":missing,
                    "context":sources.iter().map(|s| format!("{}:{}-{}", s.path, s.start_line, s.end_line)).collect::<Vec<_>>()
                })
            );
        }
        assert_eq!(total, 8);
        let summary = if kind == "无答案" {
            json!({"kind":kind,"cases":total,"emptyContext":empty,"nonemptyContextIds":missed})
        } else {
            json!({"kind":kind,"cases":total,"fullEvidenceCases":full,"goldQuotes":gold_count,
                "candidateQuotes":recalled,"contextQuotes":in_context,"incompleteIds":missed})
        };
        println!("RC31_SUMMARY {summary}");
    }
}

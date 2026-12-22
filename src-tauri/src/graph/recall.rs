//! A fourth recall channel, not a source of generated text. Match reviewed nodes,
//! score on query terms, expand only relevant relations and return original lines.
//! Ranking uses reciprocal rank credit once per overlapping passage.
use super::*;
use crate::models::{ChatResponse, SearchResult};

fn item(s: &service::Snapshot, f: &Fact, n: usize) -> Option<SearchResult> {
    let (path, title) = s.paths.get(&f.doc)?;
    Some(SearchResult {
        id: -2_000_000 - (n as i64),
        path: path.clone(),
        title: Some(title.clone()),
        document_id: Some(f.doc.clone()),
        start_line: f.line,
        end_line: f.line,
        text: f.quote.clone(),
        heading: String::new(),
        hash: f.hash.clone(),
        score: 1.0 / (61. + n as f64),
        bm25_rank: None,
        bm25_score: None,
        vector_rank: None,
        vector_distance: None,
        rerank_score: None,
        evidence: false,
        match_kind: "graph".into(),
    })
}
pub(crate) mod citation;
pub(crate) mod clarify;
mod rank;
use rank::ranked;

fn fuse(results: &mut Vec<SearchResult>, hits: Vec<SearchResult>) {
    let mut seen = HashSet::new();
    for hit in hits {
        if let Some(row) = results.iter_mut().find(|r| {
            r.path == hit.path
                && r.hash == hit.hash
                && r.start_line <= hit.start_line
                && r.end_line >= hit.end_line
                && r.text.lines().any(|l| l == hit.text)
        }) {
            if seen.insert((row.path.clone(), row.start_line, row.end_line)) {
                row.score += hit.score;
                if !row.match_kind.starts_with("wiki") {
                    row.match_kind = "graph".into()
                }
            }
        } else {
            results.push(hit)
        }
    }
    results.sort_by(|a, b| {
        b.score
            .total_cmp(&a.score)
            .then(a.path.cmp(&b.path))
            .then(a.start_line.cmp(&b.start_line))
    });
}
pub(crate) fn enrich(
    data: &Path,
    ws: &Workspace,
    q: &str,
    results: &mut Vec<SearchResult>,
) -> Result<Option<String>, String> {
    let Some(space) = library::project_at_root(data, &ws.root) else {
        return Ok(None);
    };
    let Some(snapshot) = service::snapshot(data, ws, &space, true)? else {
        return Ok(None);
    };
    let hits = ranked(&snapshot, q, None);
    if hits.is_empty() {
        return Ok(None);
    }
    fuse(results, hits);
    Ok(Some(stamp(&snapshot)))
}
fn stamp(s: &service::Snapshot) -> String {
    let sorted: std::collections::BTreeMap<_, _> = s.paths.iter().collect();
    format!(
        "{}-{}",
        s.rev,
        files::hash(&serde_json::to_string(&sorted).unwrap_or_default())
    )
}
pub(crate) fn still_current(data: &Path, ws: &Workspace, rev: &str) -> bool {
    library::project_at_root(data, &ws.root).is_some_and(|space| {
        service::snapshot(data, ws, &space, true)
            .ok()
            .flatten()
            .is_some_and(|s| stamp(&s) == rev)
    })
}

fn response(s: &service::Snapshot, question: &str, reply: Reply) -> Result<ChatResponse, String> {
    let en = question.is_ascii();
    let mut seen = HashSet::new();
    let facts: HashMap<_, _> = s.graph.facts.iter().map(|f| (&f.id, f)).collect();
    let mut sources = vec![];
    let mut limited = false;
    let mut size = 0;
    let ambiguous = reply.status == "ambiguous";
    let refs = if ambiguous {
        &reply.candidates
    } else {
        &reply.ids
    };
    for id in refs {
        let f = facts.get(id).ok_or("图谱引用已过期")?;
        if !matches!(f.status.as_str(), "accepted" | "history") {
            return Err("引用尚未核对".into());
        }
        if !seen.insert((&f.doc, f.line)) {
            continue;
        }
        size += f.quote.len();
        if sources.len() >= 100 || size > 256 * 1024 {
            limited = true;
            break;
        }
        let mut r = item(s, f, sources.len()).ok_or("来源已变化")?;
        r.evidence = !ambiguous;
        sources.push(r);
        if !ambiguous && !reply.aggregate && f.subject == reply.subject {
            if let Some((line, heading)) = s.key_headings.get(id) {
                if seen.insert((&f.doc, *line)) {
                    size += heading.len();
                    if sources.len() >= 100 || size > 256 * 1024 {
                        limited = true;
                        break;
                    }
                    let mut title = item(s, f, sources.len()).ok_or("来源已变化")?;
                    title.text = heading.clone();
                    title.start_line = *line;
                    title.end_line = *line;
                    title.evidence = true;
                    sources.push(title);
                }
            }
        }
    }
    let mut text = reply.text;
    if !sources.is_empty() {
        let label = match (ambiguous, en) {
            (true, true) => "Possible matches only · check the original sources",
            (true, false) => "候选原文 · 待区分主体",
            (false, true) => "Reviewed graph sources",
            (false, false) => "图谱已核对原文",
        };
        let refs = (1..=sources.len().min(12))
            .map(|n| format!("[{n}]"))
            .collect::<Vec<_>>()
            .join(" ");
        text.push_str(&format!("\n\n{label} · {refs}"));
        if sources.len() > 12 || limited {
            text.push_str(if en {
                " · Partial citation list. Open Knowledge graph for all rows."
            } else {
                " · 此处节选引文，请在知识图谱中查看完整明细。"
            });
        }
    }
    let mut trace = crate::assistant_sources::Trace {
        route: "local".into(),
        graph_revision: (!reply.choices.is_empty()).then(|| stamp(s)),
        ..Default::default()
    };
    trace.steps.push(format!(
        "知识图谱 · {} 篇来源 · {} 条{} · 本机查询",
        s.graph.sources.len(),
        refs.len(),
        if ambiguous {
            "候选原文"
        } else {
            "事实依据"
        }
    ));
    if !s.stale.is_empty() {
        trace
            .unread
            .push(format!("有 {} 篇图谱来源需要重新核对", s.stale.len()))
    }
    Ok(ChatResponse {
        finish_reason: if ambiguous || sources.is_empty() {
            "no_evidence"
        } else {
            "stop"
        }
        .into(),
        text,
        model: String::new(),
        sources,
        external_sources: vec![],
        trace: Some(trace),
        memory: None,
        retrieval_mode: "graph".into(),
        rerank_status: "not-requested".into(),
        scope: None,
        warning: limited.then(|| {
            match (ambiguous, en) {
                (true, true) => "Only some possible matches are shown.",
                (true, false) => "会话仅展示部分候选原文。",
                (false, true) => "Only part of the evidence is in this chat.",
                (false, false) => "会话仅保留部分引文，请在图谱中查看全部依据。",
            }
            .into()
        }),
        chart_warnings: vec![],
        rejected_charts: vec![],
        citation_checks: vec![],
    })
}
pub(crate) fn direct(data: &Path, ws: &Workspace, q: &str) -> Result<Option<ChatResponse>, String> {
    let Some(space) = library::project_at_root(data, &ws.root) else {
        return Ok(None);
    };
    let Some(snapshot) = service::snapshot(data, ws, &space, true)? else {
        return Ok(None);
    };
    let Some(reply) = query::ask(&snapshot.graph, q) else {
        return Ok(None);
    };
    // The graph panel reports gaps locally. In normal space Q&A missing proof
    // must allow the original reader to look for eligible document evidence.
    if reply.status == "missing" {
        return Ok(None);
    }
    let result = response(&snapshot, q, reply)?;
    let check = service::snapshot(data, ws, &space, true)?.ok_or("知识图谱已停用")?;
    if check.rev != snapshot.rev || check.stale != snapshot.stale || check.paths != snapshot.paths {
        return Err("图谱或资料已改变，请重新提问".into());
    }
    Ok(Some(result))
}

#[cfg(test)]
mod tests;

//! Review source-backed topic statements individually. The remaining candidate carries
//! its immutable comparison revision and applied item identities across app restarts.
use super::*;
use std::collections::BTreeSet;

#[derive(Serialize, Deserialize)]
struct Progress {
    origin: i64,
    accepted: BTreeSet<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Item {
    key: String,
    before: Option<Original>,
    after: Option<Original>,
    available: bool,
    #[serde(skip)]
    identity: String,
}

fn progress(db: &Connection, space: &str, change: &store::Change) -> Result<Progress, String> {
    let raw: Option<String> = db
        .query_row(
            "SELECT json_extract(payload,'$.selectionReview') FROM changes WHERE space=? AND id=?",
            params![space, change.id],
            |row| row.get(0),
        )
        .map_err(error)?;
    raw.map(|s| serde_json::from_str(&s).map_err(error))
        .unwrap_or_else(|| {
            Ok(Progress {
                origin: change.base,
                accepted: BTreeSet::new(),
            })
        })
}

// Separate complete Markdown list items. A paragraph (including qualifications
// on subsequent lines) remains one evidence unit.
fn review_units(content: &Content) -> Content {
    let mut normalized = content.clone();
    for section in &mut normalized.sections {
        section.refs = section
            .refs
            .iter()
            .flat_map(|r| {
                let lines = r.quote.lines().collect::<Vec<_>>();
                if r.start_char.is_none()
                    && lines.len() > 1
                    && lines.len() == r.end_line.saturating_sub(r.start_line) + 1
                    && lines.iter().all(|line| {
                        ["- ", "* ", "+ "]
                            .iter()
                            .any(|prefix| line.trim_start().starts_with(prefix))
                    })
                {
                    lines
                        .iter()
                        .enumerate()
                        .map(|(offset, line)| Original {
                            start_line: r.start_line + offset,
                            end_line: r.start_line + offset,
                            quote: (*line).into(),
                            ..r.clone()
                        })
                        .collect()
                } else {
                    vec![r.clone()]
                }
            })
            .collect();
    }
    normalized
}

fn same_statement(a: &Original, b: &Original) -> bool {
    a.document_id == b.document_id && a.quote == b.quote
}

// Match unchanged statements first, including shifts caused by inserted lines. Only
// compare replacements at the same source position; unmatched lines remain distinct.
fn differences<'a>(
    base: &'a Content,
    next: &'a Content,
) -> Vec<(Option<&'a Original>, Option<&'a Original>)> {
    let mut added: Vec<_> = next.originals().collect();
    let mut removed = vec![];
    for prior in base.originals() {
        let found = added
            .iter()
            .enumerate()
            .filter(|(_, r)| same_statement(prior, r))
            .min_by_key(|(_, r)| prior.start_line.abs_diff(r.start_line))
            .map(|(i, _)| i);
        if let Some(i) = found {
            added.remove(i);
        } else {
            removed.push(prior);
        }
    }
    let mut rows = vec![];
    for prior in removed {
        let changed = added.iter().position(|r| {
            r.document_id == prior.document_id
                && r.start_line == prior.start_line
                && r.start_char == prior.start_char
        });
        rows.push((Some(prior), changed.map(|i| added.remove(i))));
    }
    rows.extend(added.into_iter().map(|r| (None, Some(r))));
    rows
}

type Delta = (String, Option<Original>, Option<Original>);

fn remaining(db: &Connection, space: &str, change: &store::Change) -> Result<Vec<Delta>, String> {
    let progress = progress(db, space, change)?;
    let base = review_units(&store::revision(
        db,
        space,
        &change.page_id,
        progress.origin,
    )?);
    let next = review_units(&change.content);
    let mut rows = vec![];
    for (ordinal, (before, after)) in differences(&base, &next).into_iter().enumerate() {
        let identity = files::hash(serde_json::to_vec(&(ordinal, before, after)).map_err(error)?);
        if !progress.accepted.contains(&identity) {
            rows.push((identity, before.cloned(), after.cloned()));
        }
    }
    Ok(rows)
}

pub(super) fn items(
    db: &Connection,
    data: &Path,
    ws: &Workspace,
    space: &str,
    policy: &Policy,
    change: &store::Change,
) -> Result<Vec<Item>, String> {
    if change.status != "pending" || change.base == 0 || !policy.enabled {
        return Ok(vec![]);
    }
    let mut hashes = HashMap::new();
    let mut out = vec![];
    for (identity, before, after) in remaining(db, space, change)? {
        let id = &before.as_ref().or(after.as_ref()).unwrap().document_id;
        let Some(current) = current_version(data, ws, space, policy, id, &mut hashes) else {
            continue;
        };
        // Re-check each displayed line. An independent edit elsewhere in this
        // source need not block a still identical, explicitly selected excerpt.
        let rebound = after.as_ref().and_then(|r| {
            if r.path != current.path || r.title != current.title {
                return None;
            }
            let refreshed = Original {
                hash: current.hash.clone(),
                ..r.clone()
            };
            verified_original(data, ws, space, policy, &refreshed).then_some(refreshed)
        });
        let available = if after.is_some() {
            rebound.is_some()
        } else {
            change
                .content
                .inputs
                .iter()
                .filter(|input| input.document_id == *id)
                .all(|input| input == current)
        };
        // A removal depends on the reviewed document snapshot. An addition or
        // replacement depends on its specific quoted lines still matching.
        let snapshot = after.is_none().then_some(&current.hash);
        let key = files::hash(
            serde_json::to_vec(&(&change.id, &identity, snapshot, available)).map_err(error)?,
        );
        out.push(Item {
            key,
            before,
            after: rebound,
            available,
            identity,
        });
    }
    Ok(out)
}

pub(super) fn apply(
    db: &Connection,
    data: &Path,
    ws: &Workspace,
    space: &str,
    id: &str,
    keys: &[String],
) -> Result<(), String> {
    let policy = store::policy(db, space)?;
    let change = store::change(db, space, id)?;
    if !policy.enabled
        || policy.paused
        || policy.revision != change.policy_revision
        || change.status != "pending"
        || change.base != store::current_revision(db, space, &change.page_id)?
    {
        return Err("专题或授权已变化，请重新打开改动。".into());
    }
    let rows = items(db, data, ws, space, &policy, &change)?;
    let chosen = rows
        .iter()
        .filter(|r| keys.contains(&r.key))
        .collect::<Vec<_>>();
    if chosen.is_empty() || chosen.len() != keys.len() || chosen.iter().any(|r| !r.available) {
        return Err("所选原句已变化，请重新核对。".into());
    }
    let mut p = progress(db, space, &change)?;
    let mut merged = review_units(&store::revision(db, space, &change.page_id, change.base)?);
    let next = review_units(&change.content);
    let mut hashes = HashMap::new();
    let mut inputs = vec![];
    for input in merged.inputs.iter().chain(change.content.inputs.iter()) {
        if inputs
            .iter()
            .any(|r: &InputVersion| r.document_id == input.document_id)
        {
            continue;
        }
        let version = current_version(data, ws, space, &policy, &input.document_id, &mut hashes)
            .ok_or("来源已撤权或无法读取")?;
        inputs.push(version.clone());
    }
    // Preserve untouched verified statements. An exact quote explicitly retained by
    // the candidate may be rebound to its new position in the same document.
    for section in &mut merged.sections {
        section.refs = section
            .refs
            .iter()
            .filter_map(|prior| {
                if chosen.iter().any(|r| r.before.as_ref() == Some(prior)) {
                    return None;
                }
                if verified_original(data, ws, space, &policy, prior) {
                    return Some(prior.clone());
                }
                let mut matches = next.originals().filter(|r| same_statement(prior, r));
                let first = matches.next()?;
                if matches.next().is_some() {
                    return None;
                }
                let v = inputs.iter().find(|v| {
                    v.document_id == first.document_id
                        && v.path == first.path
                        && v.title == first.title
                })?;
                let matched = Original {
                    hash: v.hash.clone(),
                    ..first.clone()
                };
                verified_original(data, ws, space, &policy, &matched).then_some(matched)
            })
            .collect();
    }
    let mut taken = vec![];
    for row in &chosen {
        p.accepted.insert(row.identity.clone());
        if let Some(after) = &row.after {
            if !merged.originals().any(|r| r == after) && !taken.contains(after) {
                taken.push(after.clone());
            }
        }
    }
    merged.sections.retain(|s| !s.refs.is_empty());
    if !taken.is_empty() {
        if let Some(section) = merged
            .sections
            .iter_mut()
            .find(|s| s.heading == "已核验原文")
        {
            section.refs.extend(taken);
        } else {
            merged.sections.push(Section {
                heading: "已核验原文".into(),
                refs: taken,
            });
        }
    }
    if merged.sections.is_empty() {
        merged.sections.push(Section {
            heading: "已核验原文".into(),
            refs: vec![],
        });
    }
    if merged.sections.len() > MAX_SECTIONS || merged.originals().count() > MAX_REFS {
        return Err("已超过专题的原句或小节上限，请减少选择或重新整理专题。".into());
    }
    merged.inputs = inputs;
    // Retain individually supported statements from the previous summary. Its
    // aggregate claims must never describe unaccepted facts as verified.
    let prior_summary = std::mem::take(&mut merged.summary);
    let mut supported = vec![];
    for sentence in prior_summary.split_inclusive(['。', '；', ';', '\n']) {
        merged.summary = sentence.to_string();
        if merged.summary_issues().is_empty() {
            supported.push(sentence);
        }
    }
    merged.summary = supported.concat();
    let applied = store::Change {
        id: uuid::Uuid::new_v4().to_string(),
        page_id: change.page_id.clone(),
        base: change.base,
        result: 0,
        policy_revision: policy.revision,
        status: "pending".into(),
        reason: format!("逐条核对 · 采用 {} 项", chosen.len()),
        created: store::now(),
        content: merged,
    };
    store::supersede(db, space, id)?;
    store::save_change(db, space, &applied)?;
    publish_checked(db, data, ws, space, &policy, &applied)?;
    if chosen.len() < rows.len() {
        let remaining = store::Change {
            id: uuid::Uuid::new_v4().to_string(),
            base: applied.base + 1,
            reason: format!("还有 {} 项待核对", rows.len() - chosen.len()),
            ..change
        };
        store::save_change(db, space, &remaining)?;
        db.execute("UPDATE changes SET payload=json_set(payload,'$.selectionReview',json(?)) WHERE space=? AND id=?",params![serde_json::to_string(&p).map_err(error)?,space,remaining.id]).map_err(error)?;
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DocumentReview {
    page_id: String,
    title: String,
    change_id: Option<String>,
    pending: usize,
}

#[tauri::command]
pub(crate) fn wiki_document_reviews(
    state: State<'_, AppState>,
    project_id: String,
    document_id: String,
) -> Result<Vec<DocumentReview>, String> {
    let (ws, space) = active(&state)?;
    if space != project_id || !store::exists(&state.data_dir)? {
        return Ok(vec![]);
    }
    let db = store::read(&state.data_dir)?;
    let policy = store::policy(&db, &space)?;
    if !policy.enabled || !policy.document_ids.contains(&document_id) {
        return Ok(vec![]);
    }
    let mut versions = HashMap::new();
    let Some(current) = current_version(
        &state.data_dir,
        &ws,
        &space,
        &policy,
        &document_id,
        &mut versions,
    ) else {
        return Ok(vec![]);
    };
    let changes = store::pending(&db, &space)?;
    let mut result = vec![];
    for (page_id, revision, published) in store::pages(&db, &space)? {
        let stale = published
            .inputs
            .iter()
            .any(|i| i.document_id == document_id && i != current);
        let pending = changes.iter().find(|c| {
            c.page_id == page_id
                && c.status == "pending"
                && c.base == revision
                && c.content
                    .inputs
                    .iter()
                    .chain(&published.inputs)
                    .any(|i| i.document_id == document_id)
        });
        let count = if let Some(change) = pending {
            remaining(&db, &space, change)?
                .iter()
                .filter(|(_, before, after)| {
                    before
                        .iter()
                        .chain(after)
                        .any(|r| r.document_id == document_id)
                })
                .count()
        } else {
            0
        };
        if stale || count > 0 {
            result.push(DocumentReview {
                title: if !page_id.starts_with("topic-")
                    && claim_review::unverified_label(&published.title, &published)
                {
                    "待核对主题".into()
                } else {
                    published.title
                },
                page_id,
                change_id: pending.map(|c| c.id.clone()),
                pending: count,
            });
        }
    }
    Ok(result)
}

#[cfg(test)]
mod tests;

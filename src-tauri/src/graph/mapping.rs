//! Review properties in batches, without treating a name match as identity.
//! The renderer supplies field IDs, never trusted values, quotes or entities.
use super::*;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Rule {
    pub(super) field: String,
    pub(super) target: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Preview {
    doc: String,
    field: String,
    reason: &'static str,
    value: String,
    line: usize,
    quote: String,
    local: bool,
    binding: Option<Binding>,
    reusable: bool,
    fact: Option<Fact>,
    subject: Option<Entity>,
    object: Option<Entity>,
}

impl Preview {
    pub(super) fn matches(&self, f: &Fact) -> bool {
        self.local
            && self.reason.is_empty()
            && self.reusable
            && self.fact.as_ref().is_some_and(|v| {
                let mut expected = v.clone();
                expected.status = "accepted".into();
                &expected == f
            })
    }
}

fn excluded(doc: &str, rule: &Rule, reason: &'static str) -> Preview {
    Preview {
        doc: doc.to_owned(),
        field: rule.field.clone(),
        reason,
        ..Default::default()
    }
}

pub(super) fn locked_hits<'a>(cell: &'a Value, field: &str) -> Option<&'a Vec<Value>> {
    if cell["locked"] != true
        || cell["rejected"] == true
        || !matches!(cell["origin"].as_str(), Some("local" | "ai"))
    {
        return None;
    }
    let hits = cell["hits"].as_array()?;
    if hits.is_empty() || hits.len() > 20 {
        return None;
    }
    let values = hits
        .iter()
        .map(|h| {
            let value = h["value"].as_str()?;
            (h["field"] == field && !value.trim().is_empty() && value.chars().count() <= 256)
                .then_some(value)
        })
        .collect::<Option<Vec<_>>>()?;
    (cell["accepted"] == values.join("、")).then_some(hits)
}

// Reuse the graph grammar and stable document/section IDs. A fact can be
// suggested only if both readers independently agree on its value and line.
pub(super) fn rows(g: &Graph, input: &Input, row: &Value, rules: &[Rule]) -> Vec<Preview> {
    let mut results = vec![];
    let mut parsed = None;
    let mut complete = false;
    let lines: Vec<_> = input.text.lines().collect();
    for rule in rules {
        let cell = &row["cells"][&rule.field];
        if cell.is_null()
            || (cell["accepted"].is_null() && cell["hits"].as_array().is_none_or(Vec::is_empty))
            || cell["rejected"] == true
        {
            continue;
        }
        let skip = |reason| excluded(&input.doc, rule, reason);
        if row["hash"] != input.hash || cell["hash"] != input.hash {
            results.push(skip("stale"));
            continue;
        }
        if row["partial"] != false || input.partial {
            results.push(skip("partial"));
            continue;
        }
        let Some(hits) = locked_hits(cell, &rule.field) else {
            results.push(skip(
                if cell["origin"] == "manual" || cell["locked"] == true {
                    "edited"
                } else {
                    "unconfirmed"
                },
            ));
            continue;
        };
        let Some(field) = g.schema.fields.iter().find(|p| p.id == rule.target) else {
            continue;
        };
        let proposal = parsed.get_or_insert_with(|| {
            let scanned = extract::local(g, input);
            complete = scanned.issues.is_empty();
            Graph {
                schema: g.schema.clone(),
                entities: scanned.entities,
                facts: scanned.facts,
                ..Default::default()
            }
        });
        let entity = |id: &str| proposal.entities.iter().find(|e| e.id == id);
        for hit in hits {
            let line = hit["line"].as_u64().unwrap_or(0) as usize;
            let value = hit["value"].as_str().unwrap_or("");
            let Some(quote) = lines
                .get(line.wrapping_sub(1))
                .filter(|q| q.contains(value))
            else {
                results.push(skip("mismatch"));
                continue;
            };
            let mut preview = Preview {
                line,
                quote: (*quote).into(),
                value: value.into(),
                ..skip("anchor")
            };
            let numeric = field.kind == "number";
            let count =
                matches!(field.id.as_str(), "registered" | "capacity") && field.unit == "人";
            let normalized = extract::normalized(field, value.trim(), None);
            if numeric
                && (normalized.is_none()
                    || (!count && !super::notation::explicit(value, &field.unit))
                    || !validate::number_in(quote, normalized.as_deref().unwrap_or(""), field))
            {
                preview.reason = "unit";
            } else if field.kind == "date" && normalized.is_none() {
                preview.reason = "date";
            } else {
                let mut matches = proposal.facts.iter().filter(|f| {
                    f.line == line
                        && f.predicate == rule.target
                        && f.quote == *quote
                        && normalized.as_deref().is_some_and(|v| {
                            if field.kind == "relation" {
                                entity(&f.object).is_some_and(|e| e.name == v)
                            } else {
                                f.value == v
                            }
                        })
                });
                if let Some(fact) = matches
                    .next()
                    .filter(|f| matches.next().is_none() && validate::supported(proposal, f, input))
                {
                    let mut fact = fact.clone();
                    fact.method = "sheet".into();
                    // Keep the same ID as a normal local scan, even for a
                    // previously rejected, split or manually merged fact.
                    preview.subject = entity(&fact.subject).cloned();
                    preview.object = entity(&fact.object).cloned();
                    preview.local = cell["origin"] == "local";
                    preview.reusable = complete
                        && preview.local
                        && hits.len() == 1
                        && linked::anchor(proposal, &fact, true).is_some()
                        && linked::single(proposal, &fact, input);
                    preview.fact = Some(fact);
                    preview.reason = "";
                } else if field.temporal || field.id == "duty" {
                    preview.reason = "date";
                }
            }
            results.push(preview);
        }
    }
    results
}

pub(super) fn verify_revision(
    c: &Connection,
    project: &str,
    expected: &str,
) -> Result<String, String> {
    let encoded = crate::attributes::read_sheet(c, project)?;
    if files::hash(&encoded) != expected {
        return Err("属性表已更新，请撤销本批映射，重新预览。Properties changed. Undo the batch and preview again.".into());
    }
    Ok(encoded)
}

// A preview can include notes which do not yet exist in the saved graph.
// Recheck their current grants and raw revisions immediately before returning
// any quotes. This is a separate gate from the optimistic graph revision.
fn recheck_sources(
    state: &AppState,
    project: &str,
    shown: &[(String, String)],
) -> Result<(), String> {
    let provider = crate::settings(state)?.chat;
    for (id, hash) in shown {
        if !crate::attributes::read(state, project, id, &provider, false)
            .is_ok_and(|current| current.hash == *hash)
        {
            return Err("来源或访问权限已变化，请刷新后核对。Source or access changed. Refresh the preview.".into());
        }
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn graph_mapping(
    state: tauri::State<'_, AppState>,
    project_id: String,
    expected: String,
    mapped_revision: String,
    schema: Schema,
    rules: Vec<Rule>,
    docs: Vec<String>,
) -> Result<Vec<Preview>, String> {
    let ws = service::current(&state, &project_id)?;
    let c = library::conn(&state.data_dir)?;
    if crate::organization::is_archived(&state.data_dir, &project_id)? {
        return Err("已归档空间只读".into());
    }
    validate::schema(&schema)?;
    let sheet: Value =
        serde_json::from_str(&verify_revision(&c, &project_id, &mapped_revision)?).map_err(err)?;
    let fields = sheet["fields"].as_array().ok_or("属性表不可用")?;
    if docs.len() > 50
        || rules.len() > 40
        || docs.iter().collect::<HashSet<_>>().len() != docs.len()
        || rules.iter().map(|r| &r.field).collect::<HashSet<_>>().len() != rules.len()
        || rules.iter().any(|r| {
            !fields.iter().any(|f| f["id"] == r.field)
                || !schema.fields.iter().any(|p| p.id == r.target)
        })
    {
        return Err("请检查字段定义，分批选择不超过 50 篇笔记".into());
    }
    let draft = Graph {
        schema,
        ..Default::default()
    };
    let mut output = vec![];
    let mut shown = vec![];
    for id in docs {
        let row = &sheet["rows"][&id];
        if row.is_null() {
            continue;
        }
        match service::read_input(&state, &project_id, &id, true) {
            Ok(input) => {
                let mut found = rows(&draft, &input, row, &rules);
                for p in &mut found {
                    if let Some(f) = p.fact.as_ref() {
                        p.binding = linked::binding(
                            &project_id,
                            &sheet,
                            &draft.schema,
                            &p.field,
                            &f.predicate,
                        );
                        p.reusable &= p
                            .binding
                            .as_ref()
                            .is_some_and(|b| linked::cell_matches(&sheet, b, f));
                    }
                }
                if !found.is_empty() {
                    shown.push((id, input.hash));
                    output.extend(found);
                }
            }
            Err(_) => output.push(Preview {
                doc: id,
                reason: "unavailable",
                ..Default::default()
            }),
        }
        if output.len() > 3000 {
            return Err(
                "候选过多，请缩小笔记范围或减少映射字段。Narrow the selection or map fewer fields."
                    .into(),
            );
        }
    }
    // Do not return old property values after concurrent edits or access changes.
    if service::load(&c, &ws, &project_id)?.rev != expected {
        return Err("图谱已更新，请重新打开。Graph changed. Reopen the graph.".into());
    }
    verify_revision(&c, &project_id, &mapped_revision)?;
    recheck_sources(&state, &project_id, &shown)?;
    service::current(&state, &project_id)?;
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn example() -> (Graph, Input, Vec<Rule>, Value) {
        let mut g = Graph {
            schema: default_schema(),
            ..Default::default()
        };
        g.schema.fields.push(Field {
            id: "money".into(),
            from: "项目".into(),
            kind: "number".into(),
            name: "预算".into(),
            unit: "元".into(),
            ..Default::default()
        });
        g.schema.fields.push(Field {
            id: "start".into(),
            from: "项目".into(),
            kind: "date".into(),
            name: "启动日".into(),
            ..Default::default()
        });
        let input = Input {
            doc: "plan".into(),
            hash: "current".into(),
            text: "# 项目：北岸阅读计划\n负责人：许青\n预算：1200元\n启动日：2026年4月8日".into(),
            ..Default::default()
        };
        let mut row = json!({"hash":"current","partial":false,"cells":{}});
        let mut rules = vec![];
        for (line, target, value) in [
            (2, "owner", "许青"),
            (3, "money", "1200元"),
            (4, "start", "2026年4月8日"),
        ] {
            let field = format!("c{line}");
            row["cells"][&field] = json!({"hash":"current","origin":"local","locked":true,"accepted":value,
                "hits":[{"field":field,"line":line,"value":value}]});
            rules.push(Rule {
                field,
                target: target.into(),
            });
        }
        (g, input, rules, row)
    }
    #[test]
    fn twenty_notes_preserve_distinct_sources_and_native_ids() {
        let (g, mut input, rules, row) = example();
        let mut ids = HashSet::new();
        for n in 0..20 {
            input.doc = format!("doc{n}");
            let item = rows(&g, &input, &row, &rules);
            let mut candidate = g.clone();
            for r in &item {
                assert!(r.reason.is_empty(), "{r:?}");
                let f = r.fact.clone().unwrap();
                assert_eq!(f.method, "sheet");
                assert_eq!(f.status, "pending");
                assert!(ids.insert(f.id.clone()));
                candidate.entities.push(r.subject.clone().unwrap());
                if let Some(object) = r.object.clone() {
                    candidate.entities.push(object);
                }
                assert!(validate::supported(&candidate, &f, &input));
            }
            assert_eq!(item[0].object.as_ref().unwrap().name, "许青");
            assert_eq!(item[1].fact.as_ref().unwrap().value, "1200");
            assert_eq!(item[2].fact.as_ref().unwrap().value, "2026-04-08");
            assert_eq!(item[1].fact, rows(&g, &input, &row, &rules)[1].fact);
        }
        assert_eq!(ids.len(), 60);
    }

    #[test]
    fn incomplete_edited_mismatched_and_changed_values_are_not_drafts() {
        let (g, mut input, rules, mut row) = example();
        row["cells"]["c2"]["locked"] = json!(false);
        row["cells"]["c3"]["accepted"] = json!("10元");
        row["cells"]["c4"]["hits"][0]["line"] = json!(2);
        let item = rows(&g, &input, &row, &rules);
        assert_eq!(
            item.iter().map(|r| r.reason).collect::<Vec<_>>(),
            vec!["unconfirmed", "edited", "mismatch"]
        );
        assert!(item.iter().all(|r| r.fact.is_none() && r.quote.is_empty()));
        row["partial"] = json!(true);
        assert!(rows(&g, &input, &row, &rules)
            .iter()
            .all(|r| r.reason == "partial"));
        input.hash = "changed".into();
        assert!(rows(&g, &input, &row, &rules)
            .iter()
            .all(|r| r.reason == "stale" && r.value.is_empty()));
    }

    #[test]
    fn mapped_budget_keeps_the_original_quote_and_exact_yuan() {
        for (raw, expected) in [
            ("0.075万元", "750"),
            ("0.08 万元", "800"),
            ("CNY 3.50", "3.5"),
        ] {
            let (g, mut input, rules, mut row) = example();
            input.text = input.text.replace("1200元", raw);
            row["cells"]["c3"]["hits"][0]["value"] = json!(raw);
            row["cells"]["c3"]["accepted"] = json!(raw);
            let result = rows(&g, &input, &row, &rules);
            let r = &result[1];
            assert_eq!(r.reason, "", "{r:?}");
            let fact = r.fact.as_ref().unwrap();
            assert_eq!(fact.value, expected);
            assert_eq!(fact.quote, format!("预算：{raw}"));
        }
    }

    #[test]
    fn unit_date_and_anchor_are_mandatory() {
        let (g, mut input, rules, mut row) = example();
        input.text = "无标识正文\n负责人：许青\n预算：1200万美元\n启动日：2026年2月30日".into();
        for (field, val) in [("c3", "1200万美元"), ("c4", "2026年2月30日")] {
            row["cells"][field]["hits"][0]["value"] = json!(val);
            row["cells"][field]["accepted"] = json!(val);
        }
        assert_eq!(
            rows(&g, &input, &row, &rules)
                .iter()
                .map(|r| r.reason)
                .collect::<Vec<_>>(),
            vec!["anchor", "unit", "date"]
        );
    }

    #[test]
    fn new_sources_are_rechecked_after_a_batch_even_if_the_graph_never_changed() {
        let root = tempfile::tempdir().unwrap();
        let data = root.path();
        let ws = crate::documents::library_workspace(data, "inbox").unwrap();
        let state =
            crate::evaluation_v086::isolated_state(data, Default::default(), Default::default())
                .unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        let body = "# 项目：北岸阅读计划\n负责人：许青";
        let first = library::create_document(data, "inbox", "计划.md", body).unwrap();
        let next = library::create_document(data, "inbox", "另一篇.md", body).unwrap();
        let shown = vec![
            (first.id.clone(), files::hash(body)),
            (next.id, files::hash(body)),
        ];
        recheck_sources(&state, "inbox", &shown).unwrap();
        let file = ws.root.join(&first.path);
        std::fs::write(&file, "内容已更新").unwrap();
        assert!(recheck_sources(&state, "inbox", &shown).is_err());
        std::fs::write(&file, body).unwrap();
        recheck_sources(&state, "inbox", &shown).unwrap();
        let mut db = crate::db::open(&ws.db).unwrap();
        let chunks = crate::db::local_chunks(body, &first.path, 1200);
        crate::db::index_text(&mut db, &first.path, &files::hash(body), &chunks).unwrap();
        let mut part = serde_json::to_value(&chunks[0]).unwrap();
        part["excluded"] = true.into();
        let layout = json!({"strategy":"manual","maxChars":1200,"parts":[part]});
        db.execute(
            "INSERT OR REPLACE INTO slice_layout(path,layout,excluded) VALUES(?,?,1)",
            params![first.path, layout.to_string()],
        )
        .unwrap();
        assert!(recheck_sources(&state, "inbox", &shown).is_err());
        let c = library::conn(data).unwrap();
        assert_eq!(service::load(&c, &ws, "inbox").unwrap().rev, "");
    }

    #[test]
    fn property_revision_is_checked_inside_graph_transaction() {
        let root = tempfile::tempdir().unwrap();
        let workspace = crate::documents::library_workspace(root.path(), "inbox").unwrap();
        let mut c = library::conn(root.path()).unwrap();
        let graph = Graph {
            schema: default_schema(),
            ..Default::default()
        };
        let expected = files::hash(crate::attributes::read_sheet(&c, "inbox").unwrap());
        c.execute(
            "INSERT OR REPLACE INTO preferences(key,value) VALUES(?,?)",
            params![
                "inkstone.attributes.v1:inbox",
                r#"{"fields":[],"rows":{},"other":true}"#
            ],
        )
        .unwrap();
        assert!(
            service::save_checked(&mut c, &workspace, "inbox", "", &graph, Some(&expected))
                .unwrap_err()
                .contains("属性表已更新")
        );
        assert_eq!(store::revision(&c, "inbox").unwrap(), "");
        let refreshed = files::hash(crate::attributes::read_sheet(&c, "inbox").unwrap());
        service::save_checked(&mut c, &workspace, "inbox", "", &graph, Some(&refreshed)).unwrap();
    }
}

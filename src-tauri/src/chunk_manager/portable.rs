//! Portable rules only. Offsets address the hash-checked, visible source in a
//! managed space. Neither embeddings nor a second copy of the text is exported.
use super::*;
use std::fs;
pub(crate) const ENTRY: &str = "chunk-rules-v1.json";
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Anchor {
    start: usize,
    end: usize,
    newline: bool,
    excluded: bool,
    touched: bool,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Recipe {
    strategy: String,
    max: usize,
    anchors: Vec<Anchor>,
}
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Record {
    project: String,
    document: String,
    path: String,
    hash: String,
    layout: Recipe,
    previous: Option<Recipe>,
}
fn visible(text: &str) -> String {
    crate::calendar::tasks::retrieval_text(text).replace("\r\n", "\n")
}
fn pack(layout: &Layout, text: &str) -> Recipe {
    let mut recipe = Recipe {
        strategy: layout.strategy.clone(),
        max: layout.max_chars,
        anchors: vec![],
    };
    if !matches!(
        recipe.strategy.as_str(),
        "manual" | "lexical" | "structured"
    ) {
        return recipe;
    }
    let mut cursor = 0;
    for piece in &layout.parts {
        let body = piece.chunk.text.as_str();
        let needle = body.strip_suffix('\n').unwrap_or(body);
        let Some(offset) = text[cursor..].find(needle) else {
            // Derived table headers and JSON field paths are not text ranges.
            // Preserve the need for review rather than inserting derived text.
            recipe.strategy = if layout.protected() {
                "conflict"
            } else {
                "auto"
            }
            .into();
            recipe.anchors.clear();
            return recipe;
        };
        let start = cursor + offset;
        let end = start + needle.len();
        recipe.anchors.push(Anchor {
            start,
            end,
            newline: needle != body,
            excluded: piece.excluded,
            touched: piece.touched,
        });
        cursor = end;
    }
    recipe
}
fn unpack(recipe: &Recipe, text: &str, path: &str) -> Result<Layout, String> {
    if !(128..=12000).contains(&recipe.max) || recipe.anchors.len() > 6000 {
        return Err("备份切片规则越界".into());
    }
    let strategy = recipe.strategy.as_str();
    if policy::valid(strategy,recipe.max) && recipe.anchors.is_empty(){
        let layout=generate(text,path,strategy,recipe.max);
        layout.validate()?;
        return Ok(layout);
    }
    match strategy {
        "length" | "section" | "auto" | "paragraph" if recipe.anchors.is_empty() => {
            return Ok(generate(text, path, strategy, recipe.max))
        }
        "conflict" if recipe.anchors.is_empty() => {
            return Ok(Layout::from_chunks(strategy, recipe.max, vec![]))
        }
        "manual" | "lexical" | "structured" => {}
        _ => return Err("备份切片策略无效".into()),
    }
    if recipe.anchors.is_empty() && !text.trim().is_empty() {
        return Err("备份切片缺少边界".into());
    }
    let mut parts = vec![];
    let mut cursor = 0;
    let mut line = 1;
    let hints = db::local_chunks(text, path, recipe.max);
    for anchor in &recipe.anchors {
        let gap = text
            .get(cursor..anchor.start)
            .ok_or("备份切片顺序或字符位置无效")?;
        let raw = text
            .get(anchor.start..anchor.end)
            .ok_or("备份切片范围无效")?;
        if raw.trim().is_empty() {
            return Err("备份切片为空".into());
        }
        line += gap.matches('\n').count();
        let start_line = line;
        line += raw.matches('\n').count();
        let heading = hints
            .get(
                hints
                    .partition_point(|c| c.start_line <= start_line)
                    .saturating_sub(1),
            )
            .map(|p| p.heading.clone())
            .unwrap_or_default();
        let mut body = raw.to_owned();
        if anchor.newline {
            body.push('\n')
        }
        let end_line = start_line + body.lines().count().saturating_sub(1);
        parts.push(Piece {
            chunk: ChunkInput {
                text: body,
                heading,
                start_line,
                end_line,
            },
            excluded: anchor.excluded,
            touched: anchor.touched,
        });
        cursor = anchor.end;
    }
    let mut layout = Layout {
        strategy: strategy.into(),
        max_chars: recipe.max,
        parts,
    };
    layout.drop_hidden_headings();
    layout.validate()?;
    Ok(layout)
}

pub(crate) fn export(data: &Path, view: &library::LibraryView) -> Result<Option<Vec<u8>>, String> {
    let mut records = vec![];
    for project in &view.projects {
        let root = library::project_root(data, &project.id)?;
        let index = crate::workspace_index_path(data, &root);
        if !index.is_file() {
            continue;
        }
        let c = maintenance::open_snapshot_db(&index)?;
        if !schema(&c) {
            continue;
        }
        for doc in view
            .documents
            .iter()
            .filter(|d| d.project_id == project.id && d.status == "ready")
        {
            let Some(mut layout) = stored(&c, &doc.path)? else {
                continue;
            };
            let source = files::read_text(&files::resolve(&root, &doc.path, false)?)?;
            let hash = files::hash(&source);
            let text = visible(&source);
            let stored_hash: String = c
                .query_row(
                    "SELECT hash FROM documents WHERE path=?",
                    [&doc.path],
                    |r| r.get(0),
                )
                .map_err(err)?;
            if stored_hash != hash {
                layout = remap(&layout, &source, &doc.path)
            }
            let previous: Option<String> = c
                .query_row(
                    "SELECT snapshot FROM slice_history WHERE path=? AND source_hash=?",
                    params![doc.path, hash],
                    |r| r.get(0),
                )
                .optional()
                .map_err(err)?;
            let previous = previous
                .as_deref()
                .map(serde_json::from_str::<StateBefore>)
                .transpose()
                .map_err(err)?
                .map(|state| {
                    if state.hash.as_ref() == Some(&hash) {
                        pack(&state.layout, &text)
                    } else {
                        Recipe {
                            strategy: "absent".into(),
                            max: 1800,
                            anchors: vec![],
                        }
                    }
                });
            records.push(Record {
                project: project.id.clone(),
                document: doc.id.clone(),
                path: doc.path.clone(),
                hash,
                layout: pack(&layout, &text),
                previous,
            });
        }
    }
    if records.is_empty() {
        return Ok(None);
    }
    records.sort_by(|a, b| a.document.cmp(&b.document));
    Ok(Some(serde_json::to_vec(&records).map_err(err)?))
}

/// Validate during the dry run. During restore write only to the fresh staging
/// directory with the identity the workspace will have after the atomic rename.
pub(crate) fn import(stage: &Path, target: Option<&Path>) -> Result<(), String> {
    let file = stage.join(ENTRY);
    if !file.is_file() {
        return Ok(());
    }
    let records: Vec<Record> = serde_json::from_slice(&fs::read(&file).map_err(err)?)
        .map_err(|_| "切片规则文件格式无效")?;
    let catalogue = maintenance::open_snapshot_db(&stage.join("library/catalog.sqlite3"))?;
    let mut seen = HashSet::new();
    for r in records {
        if !seen.insert(r.document.clone())
            || (r.project != "inbox" && uuid::Uuid::parse_str(&r.project).is_err())
        {
            return Err("切片规则的文档或空间身份无效".into());
        }
        let title:String=catalogue.query_row("SELECT title FROM documents WHERE id=? AND project=? AND path=? AND status='ready'",params![r.document,r.project,r.path],|r|r.get(0)).map_err(|_|"切片规则指向未授权的文档")?;
        let relative = Path::new("library/projects").join(&r.project);
        let project_root = stage.join(&relative).canonicalize().map_err(err)?;
        let source = files::read_text(&files::resolve(&project_root, &r.path, false)?)?;
        if files::hash(&source) != r.hash {
            return Err("切片规则与备份原文版本不一致".into());
        }
        let text = visible(&source);
        let layout = unpack(&r.layout, &text, &r.path)?;
        let previous = match r.previous.as_ref() {
            None => None,
            Some(p) if p.strategy == "absent" && p.anchors.is_empty() => Some(None),
            Some(p) => Some(Some(unpack(p, &text, &r.path)?)),
        };
        if let Some(target) = target {
            let root = target.join(relative);
            fs::create_dir_all(stage.join("workspaces")).map_err(err)?;
            let mut c = db::open(&crate::workspace_index_path(stage, &root))?;
            let tx = c.transaction().map_err(err)?;
            let manifest = ChunkManifest {
                strategy: layout.strategy.clone(),
                source_hash: r.hash.clone(),
                version: 1,
                embedding_profile: None,
            };
            publish(
                &tx,
                &r.path,
                &title,
                &r.hash,
                &layout,
                true,
                Some(&manifest),
                "keyword-v3",
                &Vectors::new(),
            )?;
            if let Some(old) = previous {
                let hash = old.as_ref().map(|_| r.hash.clone());
                let manifest = old.as_ref().map(|l| ChunkManifest {
                    strategy: l.strategy.clone(),
                    source_hash: r.hash.clone(),
                    version: 1,
                    embedding_profile: None,
                });
                let managed = old
                    .as_ref()
                    .is_some_and(|l| !matches!(l.strategy.as_str(), "structured" | "lexical"));
                let saved = StateBefore {
                    hash,
                    layout: old.unwrap_or_else(|| Layout::from_chunks("auto", 1800, vec![])),
                    managed,
                    profile: "keyword-v3".into(),
                    manifest,
                    vector_profile: None,
                    vector_indices: vec![],
                };
                saved.checkpoint(&tx, &r.path, &r.hash, &Vectors::new())?;
            }
            tx.commit().map_err(err)?;
        }
    }
    if target.is_some() {
        fs::remove_file(file).map_err(err)?
    }
    Ok(())
}

//! Never poll remote URLs, active search indexes or arbitrary directories.
//! A watch holds the identity and version of each user-selected local source.
use super::*;

impl Watch {
    pub(super) fn read(&self, ctx: &Context, r: &Record) -> Res<String> {
        if let Some(doc) = &self.doc {
            return doc.read(ctx);
        }
        let source = self.input.and_then(|i| r.inputs.get(i)).ok_or(CHANGED)?;
        read_text(&source.path)
    }
    pub(super) fn label(&self, r: &Record) -> String {
        if let Some(doc) = &self.doc {
            return doc.path.clone();
        }
        self.input
            .and_then(|i| {
                r.inputs
                    .get(i)
                    .map(|s| format!("{} · {}", i + 1, name(&s.path)))
            })
            .unwrap_or_default()
    }
}

pub(super) fn choices(ctx: &Context, r: &Record) -> Vec<Watch> {
    let mut choices: Vec<Watch> = r
        .inputs
        .iter()
        .enumerate()
        .map(|(i, s)| Watch {
            input: Some(i),
            doc: None,
            seen: s.hash.clone(),
            references: r
                .changes
                .local_refs
                .get(i)
                .copied()
                .flatten()
                .into_iter()
                .collect(),
        })
        .collect();
    let Some(ws) = &ctx.ws else { return choices };
    let cited = r
        .run
        .evidence
        .iter()
        .map(|e| (&e.root, &e.path, &e.version, &e.document_id, e.id));
    let attached = r
        .research
        .attachments
        .iter()
        .map(|e| (&e.root, &e.path, &e.version, &e.document_id, 0));
    for (root, path, version, id, reference) in cited.chain(attached) {
        if root.is_empty()
            || ws.root != Path::new(root)
            || version.len() != 64
            || path.is_empty()
            || r.changes.notes().any(|n| &n.doc.path == path)
        {
            continue;
        }
        if let Some(found) = choices
            .iter_mut()
            .find(|w| w.doc.as_ref().is_some_and(|d| &d.path == path))
        {
            if reference != 0 {
                found.references.push(reference);
            }
            continue;
        }
        let Ok(doc) = Doc::from_path(ctx, path.clone()) else {
            continue;
        };
        if !id.is_empty() && id != &doc.doc {
            continue;
        }
        choices.push(Watch {
            input: None,
            doc: Some(doc),
            seen: version.clone(),
            references: (reference != 0).then_some(reference).into_iter().collect(),
        });
    }
    choices
}
pub(super) fn enable(ctx: &Context, r: &mut Record, q: &Request) -> Res<()> {
    if !r.changes.watch.is_empty() {
        return Err(CHANGED.into());
    }
    let selected = if q.all {
        choices(ctx, r)
    } else if let Some(i) = q.input {
        vec![choices(ctx, r).into_iter().nth(i).ok_or(CHANGED)?]
    } else {
        ctx.check_path(q)?;
        let doc = Doc::from_path(ctx, q.path.clone())?;
        if r.changes.notes().any(|n| n.doc.path == doc.path) {
            return Err("请选择另一篇来源文档。".into());
        }
        if files::hash(doc.read(ctx)?) != q.hash {
            return Err(STALE.into());
        }
        vec![Watch {
            doc: Some(doc),
            input: None,
            seen: q.hash.clone(),
            references: vec![],
        }]
    };
    if selected.is_empty() {
        return Err(CHANGED.into());
    }
    for w in &selected {
        w.read(ctx, r)?;
    }
    r.changes.watch = selected;
    r.run.watching = true;
    r.run.note("已开启本地变更跟踪");
    Ok(())
}
pub(super) fn scan(ctx: &Context, r: &Record, preview: bool) -> (Vec<String>, View) {
    let mut v = View::default();
    let mut labels = vec![];
    let mut hashes = vec![];
    for w in &r.changes.watch {
        let label = w.label(r);
        labels.push(label.clone());
        let Ok(text) = w.read(ctx, r) else {
            hashes.push("missing".into());
            v.unavailable = true;
            if preview {
                v.sources.push(SourceVersion {
                    label,
                    before: w.seen.clone(),
                    current: String::new(),
                    changed: false,
                    excerpt: String::new(),
                });
            }
            continue;
        };
        let hash = files::hash(&text);
        if preview {
            v.sources.push(SourceVersion {
                label: label.clone(),
                before: w.seen.clone(),
                current: hash.clone(),
                changed: hash != w.seen,
                excerpt: if hash != w.seen {
                    text.chars().take(4000 / r.changes.watch.len()).collect()
                } else {
                    String::new()
                },
            });
        }
        if hash != w.seen {
            v.changed = true;
            v.count += 1;
            v.references.extend_from_slice(&w.references);
            if preview {
                if r.changes.watch.len() == 1 {
                    v.excerpt = text.chars().take(4000).collect();
                } else {
                    let len = 4000 / r.changes.watch.len();
                    let excerpt = format!(
                        "【{}】\n{}\n",
                        label,
                        text.chars().take(len).collect::<String>()
                    );
                    v.excerpt.extend(excerpt.chars().take(len));
                }
            }
        }
        hashes.push(hash);
    }
    v.tracking = labels.join("、");
    (hashes, v)
}
pub(super) fn version(ctx: &Context, r: &Record, revision: u64, watched: &[String]) -> String {
    // Re-check sources while reviewing a change even if idle tracking is off.
    let mut state = format!(
        "{}:{}:{}:{}:{:?}:{:?}",
        *SESSION,
        r.run.id,
        revision,
        ctx.generation,
        ctx.ws.as_ref().map(|ws| &ws.root),
        watched
    );
    for w in choices(ctx, r) {
        state.push_str(&w.label(r));
        state.push_str(
            &w.read(ctx, r)
                .map(files::hash)
                .unwrap_or_else(|_| "missing".into()),
        );
    }
    files::hash(state)
}
pub(super) fn check(ctx: &Context, r: &Record, q: &Request, revision: u64) -> Res<Vec<String>> {
    allowed(r)?;
    let (hashes, v) = scan(ctx, r, false);
    if version(ctx, r, revision, &hashes) != q.version {
        return Err("材料、空间或工作已变化，请重新核对。".into());
    }
    if v.unavailable && matches!(q.action.as_str(), "apply" | "ignore" | "suggest") {
        return Err("请先恢复跟踪的资料，或停止跟踪。".into());
    }
    Ok(hashes)
}

use super::*;
use std::{fs, path::PathBuf};
const FILE: &str = "00-项目导航.md";
const DOC: &str = "# 版本记录\n\n本机 v1.8.3 · 构建 10246\n\n其他说明和旧版本\n";
struct Fixture {
    _dir: tempfile::TempDir,
    data: PathBuf,
    ws: Workspace,
}
impl Fixture {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let data = dir.path().join("app");
        let root = dir.path().join("资料");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(&root).unwrap();
        let ws = Workspace {
            root: root.canonicalize().unwrap(),
            db: data.join("test.db"),
        };
        fs::write(ws.root.join(FILE), DOC).unwrap();
        Self {
            _dir: dir,
            data,
            ws,
        }
    }
    fn create(&self, path: &str, doc: &str, vector: bool) {
        fs::write(self.ws.root.join(path), doc).unwrap();
        let mut c = db::open(&self.ws.db).unwrap();
        let ids = db::refresh_lexical(
            &mut c,
            path,
            &files::hash(doc),
            &db::local_chunks(doc, path, 1800),
            path,
        )
        .unwrap();
        if vector {
            db::put_vectors_checked(
                &mut c,
                path,
                &files::hash(doc),
                "A",
                &ids,
                &vec![vec![0.25, -0.75]; ids.len()],
            )
            .unwrap();
        }
    }
    fn req(&self, policy: &str) -> Request {
        Request {
            root: self.ws.root.to_string_lossy().into_owned(),
            paths: vec![FILE.into()],
            strategy: policy.into(),
            max_chars: 600,
            edits: vec![],
            preview_query: None,
            revision: None,
        }
    }
    fn load(&self) -> Page {
        page(
            &db::inspect(&self.ws.db).unwrap(),
            FILE,
            DOC,
            Filter::default(),
        )
        .unwrap()
    }
    fn edit(&self, action: &str, index: usize, at: Option<usize>) -> Request {
        let mut r = self.req("keep");
        r.revision = Some(self.load().revision);
        r.edits = vec![Edit {
            action: action.into(),
            index,
            at,
        }];
        r
    }
    fn preview(&self, r: &Request) -> Result<Plan, String> {
        prepare(
            &db::inspect(&self.ws.db)?,
            &self.data,
            &self.ws,
            r,
            &AtomicBool::new(false),
        )
        .map(|p| p.0)
    }
    fn run(&self, r: &Request) -> Result<usize, String> {
        let token = self.preview(r)?.token;
        apply(
            &self.data,
            &self.ws,
            r,
            &token,
            &AtomicBool::new(false),
            || Ok(()),
        )
    }
}
#[test]
fn inspect_and_preview_are_read_only_paginated_and_filtered() {
    let f = Fixture::new();
    let r = f.req("paragraph");
    assert_eq!(f.preview(&r).unwrap().documents[0].after, 3);
    assert!(!f.ws.db.exists());
    f.create(FILE, DOC, true);
    let c = db::inspect(&f.ws.db).unwrap();
    assert!(c.execute("DELETE FROM documents", []).is_err());
    let result = page(
        &c,
        FILE,
        DOC,
        Filter {
            query: Some("10246".into()),
            line: Some(3),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(result.total, 1);
    let i = &result.items[0];
    assert_eq!((i.index, i.start_line, i.end_line), (1, 3, 4));
    assert!(i.vector && i.source.is_none() && i.text.is_none());
    let details = page(
        &c,
        FILE,
        DOC,
        Filter {
            detail: Some(1),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!(details.items.len(), 1);
    assert!(details.items[0].source.as_ref().unwrap().contains("10246"));
    let p = page(
        &c,
        FILE,
        DOC,
        Filter {
            offset: Some(2),
            limit: Some(1),
            ..Default::default()
        },
    )
    .unwrap();
    assert_eq!((p.items.len(), p.items[0].index, p.total), (1, 2, 3));
    let stale = page(&c, FILE, "新版", Filter::default()).unwrap();
    assert!(stale.stale && stale.items.is_empty() && !stale.can_undo);
    assert_eq!(
        counts(&c, FILE, Some(&files::hash(DOC))).unwrap(),
        (3, 3, 0, false)
    );
}
#[test]
fn edit_exclude_restore_and_undo_retain_paid_vectors_and_neighbor() {
    let f = Fixture::new();
    f.create(FILE, DOC, true);
    f.create("neighbor.md", "邻篇", true);
    let old_hits = db::lexical_scored(&db::open(&f.ws.db).unwrap(), "10246", Some(FILE)).unwrap();
    let r = f.edit("exclude", 1, None);
    let preview = f.preview(&r).unwrap();
    assert_eq!(preview.documents[0].reused_vectors, 2);
    assert_eq!(f.run(&r).unwrap(), 1);
    assert!(f.preview(&r).is_err());
    let mut c = db::open(&f.ws.db).unwrap();
    assert!(db::merge_candidates(&c, &f.ws, &old_hits, &[])
        .unwrap()
        .is_empty());
    let hash = files::hash(DOC);
    assert_eq!(counts(&c, FILE, Some(&hash)).unwrap(), (2, 2, 1, true));
    assert!(db::lexical(&c, "10246", Some(FILE)).is_empty());
    assert!(db::vectors_complete(
        &c,
        "neighbor.md",
        &files::hash("邻篇"),
        "A"
    ));
    let p = f.load();
    assert!(p.items[1].excluded && p.can_undo);
    assert!(f.preview(&f.edit("merge", 0, None)).is_err());
    assert!(f.preview(&f.edit("split", 1, Some(2))).is_err());
    let tx = c.transaction().unwrap();
    restore(&tx, FILE, FILE, &hash, &p.revision).unwrap();
    tx.commit().unwrap();
    assert_eq!(counts(&c, FILE, Some(&hash)).unwrap(), (3, 3, 0, false));
    assert!(db::vectors_complete(&c, FILE, &hash, "A"));
    assert_eq!(db::lexical(&c, "10246", Some(FILE)).len(), 1);
    f.run(&f.edit("exclude", 1, None)).unwrap();
    f.run(&f.edit("restore", 1, None)).unwrap();
    assert_eq!(db::lexical(&c, "10246", Some(FILE)).len(), 1);
    assert_eq!(fs::read_to_string(f.ws.root.join(FILE)).unwrap(), DOC);
    db::delete_document(&c, FILE).unwrap();
    for table in ["slice_layout", "slice_history", "slice_history_vectors"] {
        assert_eq!(
            c.query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r
                .get::<_, usize>(0))
                .unwrap(),
            0
        );
    }
}
#[test]
fn split_merge_unicode_reversible_and_not_overwritten_by_worker() {
    let f = Fixture::new();
    f.create(FILE, DOC, true);
    f.run(&f.edit("split", 1, Some(2))).unwrap();
    let p = f.load();
    assert_eq!(p.total, 4);
    assert_eq!(p.items[1].preview, "本机");
    assert_eq!(p.items[2].start_line, 3);
    let mut c = db::open(&f.ws.db).unwrap();
    let cfg = Provider {
        enabled: true,
        ..Default::default()
    };
    let work = pending(&c, FILE, DOC, vec![], &cfg, "A").unwrap();
    assert_eq!(work.inputs.len(), 2);
    let hash = files::hash(DOC);
    let manifest = ChunkManifest {
        strategy: "structured".into(),
        source_hash: hash.clone(),
        version: 1,
        embedding_profile: Some("A".into()),
    };
    assert!(finish(
        &mut c,
        FILE,
        FILE,
        &hash,
        work,
        manifest.clone(),
        "A",
        &[vec![1.0]]
    )
    .is_err());
    assert_eq!(f.load().revision, p.revision);
    let work = pending(&c, FILE, DOC, vec![], &cfg, "A").unwrap();
    finish(
        &mut c,
        FILE,
        FILE,
        &hash,
        work,
        manifest,
        "A",
        &[vec![0.1, 0.2], vec![0.2, 0.1]],
    )
    .unwrap();
    assert!(db::vectors_complete(&c, FILE, &hash, "A"));
    assert_eq!(f.load().total, 4);
    assert!(pending(&c, FILE, DOC, vec![], &cfg, "B").is_err());
    assert!(db::ensure_vectors(&c, "B", 7).is_err());
    assert!(db::vectors_complete(&c, FILE, &hash, "A"));
    f.run(&f.edit("merge", 1, None)).unwrap();
    let stored = StateBefore::load(&c, FILE).unwrap();
    assert_eq!(
        stored.layout.parts[1].chunk.text,
        db::local_chunks(DOC, FILE, 1800)[1].text
    );
}
#[test]
fn batch_is_atomic_and_requires_the_exact_preview_and_source() {
    let f = Fixture::new();
    f.create(FILE, DOC, true);
    f.create("z.md", "末篇", true);
    fs::write(f.ws.root.join("skip.json"), "{}").unwrap();
    let mut request = f.req("length");
    request.paths.clear();
    let plan = f.preview(&request).unwrap();
    assert_eq!(plan.documents.len(), 2);
    assert!(plan.documents.iter().all(|r| r.items.is_empty()));
    let before = f.load().revision;
    assert!(apply(
        &f.data,
        &f.ws,
        &request,
        &plan.token,
        &AtomicBool::new(true),
        || Ok(())
    )
    .is_err());
    assert!(apply(
        &f.data,
        &f.ws,
        &request,
        &plan.token,
        &AtomicBool::new(false),
        || Err("模拟切换失败".into())
    )
    .is_err());
    assert_eq!(f.load().revision, before);
    let c = db::open(&f.ws.db).unwrap();
    c.execute_batch("CREATE TRIGGER disk_full BEFORE INSERT ON chunks WHEN NEW.path='z.md' BEGIN SELECT RAISE(ABORT,'disk full'); END;").unwrap();
    assert!(f.run(&request).is_err());
    assert_eq!(f.load().revision, before);
    c.execute_batch("DROP TRIGGER disk_full").unwrap();
    fs::write(f.ws.root.join("z.md"), "外部更新后的正文").unwrap();
    assert!(apply(
        &f.data,
        &f.ws,
        &request,
        &plan.token,
        &AtomicBool::new(false),
        || Ok(())
    )
    .is_err());
    assert_eq!(f.load().revision, before);
    assert_eq!(f.run(&request).unwrap(), 2);
    assert_eq!(f.run(&request).unwrap(), 0);
    assert!(db::vectors_complete(&c, "z.md", &files::hash("末篇"), "A") == false);
}
#[test]
fn modified_anchors_are_unique_or_withheld_and_space_reslice_does_not_reset_them() {
    let f = Fixture::new();
    f.create(FILE, DOC, true);
    f.run(&f.edit("exclude", 1, None)).unwrap();
    let mut all = f.req("auto");
    all.paths.clear();
    assert!(f.preview(&all).unwrap().documents[0].protected);
    assert_eq!(f.run(&all).unwrap(), 0);
    let mut c = db::open(&f.ws.db).unwrap();
    let changed = format!("新前言\n\n{DOC}");
    assert!(refresh(&mut c, FILE, FILE, &changed).unwrap());
    assert!(db::lexical(&c, "10246", Some(FILE)).is_empty());
    let layout = stored(&c, FILE).unwrap().unwrap();
    assert_eq!(
        layout
            .parts
            .iter()
            .find(|p| p.excluded)
            .unwrap()
            .chunk
            .start_line,
        5
    );
    assert!(!available(&c, FILE, &files::hash(DOC)));
    let dup = format!("{DOC}\n{DOC}");
    assert!(refresh(&mut c, FILE, FILE, &dup).is_err());
    assert_eq!(stored(&c, FILE).unwrap().unwrap().strategy, "conflict");
    assert_eq!(counts(&c, FILE, None).unwrap().0, 0);
    assert!(pending(&c, FILE, &dup, vec![], &Provider::default(), "keyword-v3").is_err());
    fs::write(f.ws.root.join(FILE), dup).unwrap();
    assert_eq!(f.run(&f.req("auto")).unwrap(), 1);
    assert_eq!(db::lexical(&c, "10246", Some(FILE)).len(), 2);
}
#[test]
fn managed_trash_and_archive_prevent_replay_and_cross_space_paths_fail_closed() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path();
    let doc = library::create_document(data, "inbox", FILE, DOC).unwrap();
    let ws = crate::documents::library_workspace(data, "inbox").unwrap();
    let mut r = Request {
        root: ws.root.to_string_lossy().into_owned(),
        paths: vec![doc.path.clone()],
        strategy: "length".into(),
        max_chars: 600,
        edits: vec![],
        preview_query: None,
        revision: None,
    };
    let token = prepare(
        &db::inspect(&ws.db).unwrap(),
        data,
        &ws,
        &r,
        &AtomicBool::new(false),
    )
    .unwrap()
    .0
    .token;
    library::conn(data).unwrap().execute("INSERT OR REPLACE INTO preferences(key,value) VALUES('workspace.layout.v1:inbox','{\"archived\":true}')",[]).unwrap();
    assert!(apply(data, &ws, &r, &token, &AtomicBool::new(false), || Ok(())).is_err());
    library::conn(data)
        .unwrap()
        .execute(
            "DELETE FROM preferences WHERE key='workspace.layout.v1:inbox'",
            [],
        )
        .unwrap();
    library::trash(data, &doc.id, false).unwrap();
    assert!(apply(data, &ws, &r, &token, &AtomicBool::new(false), || Ok(())).is_err());
    r.paths = vec!["../another-space.md".into()];
    assert!(prepare(
        &db::inspect(&ws.db).unwrap(),
        data,
        &ws,
        &r,
        &AtomicBool::new(false)
    )
    .is_err());
}
#[test]
fn portable_backup_rebuilds_checked_manual_boundaries_undo_and_answer_preferences() {
    let data = tempfile::tempdir().unwrap();
    let d = library::create_document(data.path(), "inbox", FILE, DOC).unwrap();
    let ws = crate::documents::library_workspace(data.path(), "inbox").unwrap();
    crate::documents::refresh_local(&ws, data.path(), &d.path, DOC).unwrap();
    let owner = crate::assistant::workspace_id(data.path(), &ws);
    let rule = crate::space_rules::Rules {
        prompt: "先给结论和出处".into(),
        ..Default::default()
    };
    crate::assistant::open(data.path()).unwrap().execute("INSERT INTO space_answer_rules(owner,revision,current_rules,previous_rules) VALUES(?,2,?,?)",params![&owner,serde_json::to_string(&rule).unwrap(),serde_json::to_string(&crate::space_rules::Rules::default()).unwrap()]).unwrap();
    let source = page(
        &db::inspect(&ws.db).unwrap(),
        &d.path,
        DOC,
        Filter::default(),
    )
    .unwrap();
    let r = Request {
        root: ws.root.to_string_lossy().into_owned(),
        paths: vec![d.path.clone()],
        strategy: "keep".into(),
        max_chars: 1800,
        edits: vec![Edit {
            action: "exclude".into(),
            index: 1,
            at: None,
        }],
        preview_query: None,
        revision: Some(source.revision),
    };
    let cancel = AtomicBool::new(false);
    let token = prepare(&db::inspect(&ws.db).unwrap(), data.path(), &ws, &r, &cancel)
        .unwrap()
        .0
        .token;
    apply(data.path(), &ws, &r, &token, &cancel, || Ok(())).unwrap();
    let view = library::list(data.path()).unwrap();
    let raw = portable::export(data.path(), &view).unwrap().unwrap();
    let encoded = std::str::from_utf8(&raw).unwrap();
    assert!(!encoded.contains("10246") && !encoded.contains("版本记录"));
    let out = tempfile::tempdir().unwrap();
    let archive = out.path().join("backup.zip");
    maintenance::create_backup(data.path(), &archive).unwrap();
    assert_eq!(
        serde_json::to_value(maintenance::validate_backup(&archive).unwrap()).unwrap()["valid"],
        true
    );
    let dest = out.path().join("恢复预演");
    maintenance::restore_backup(&archive, &dest, data.path()).unwrap();
    let recovered = crate::documents::library_workspace(&dest, "inbox").unwrap();
    assert!(recovered.db.is_file());
    let mut c = db::open(&recovered.db).unwrap();
    let p = page(&c, &d.path, DOC, Filter::default()).unwrap();
    assert_eq!(p.total, 3);
    assert!(p.can_undo && p.items[1].excluded);
    assert!(db::lexical(&c, "10246", Some(&d.path)).is_empty());
    assert_eq!(crate::space_rules::resolve(&dest, &owner).unwrap(), rule);
    let tx = c.transaction().unwrap();
    restore(&tx, &d.path, &d.title, &files::hash(DOC), &p.revision).unwrap();
    tx.commit().unwrap();
    assert_eq!(db::lexical(&c, "10246", Some(&d.path)).len(), 1);
    assert!(db::lexical(&db::open(&ws.db).unwrap(), "10246", Some(&d.path)).is_empty());
}

#[test]
fn local_status_distinguishes_empty_json_partial_embeddings_and_exclusions() {
    let f = Fixture::new();
    f.create(FILE, DOC, true);
    f.create("空白.txt", "", false);
    f.create("仅关键词.md", "尚未计算向量", false);
    fs::write(f.ws.root.join("json.json"), "{}").unwrap();
    let mut all = f.req("keep");
    all.paths.clear();
    let mut explicit = f.req("auto");
    explicit.paths = vec!["json.json".into()];
    assert_eq!(f.preview(&all).unwrap().documents.len(), 3);
    assert_eq!(f.run(&explicit).unwrap(), 1);
    assert_eq!(f.preview(&all).unwrap().documents.len(), 4);
    f.run(&f.edit("exclude", 1, None)).unwrap();
    let cfg = Provider::default();
    let status =
        serde_json::to_value(crate::workbench::index_status(&f.data, &f.ws, &cfg, None).unwrap())
            .unwrap();
    let rows = status["documents"].as_array().unwrap();
    assert_eq!(rows.len(), 4);
    let nav = rows.iter().find(|r| r["path"] == FILE).unwrap();
    assert_eq!(nav["chunkCount"], 2);
    assert_eq!(nav["vectorCount"], 2);
    assert_eq!(nav["excludedCount"], 1);
    assert_eq!(nav["vectorState"], "disabled");
    assert_eq!(
        rows.iter().find(|r| r["path"] == "空白.txt").unwrap()["chunkCount"],
        0
    );
    assert_eq!(
        rows.iter().find(|r| r["path"] == "json.json").unwrap()["included"],
        true
    );
}
#[test]
fn fixed_width_preserves_unicode_and_real_lines_and_refresh_only_reuses_matching_inputs() {
    let text = format!("{}\n{}", "📚甲".repeat(130), "乙".repeat(160));
    let l = generate(&text, "测.md", "length", 128);
    assert_eq!(
        l.active().map(|c| c.text.as_str()).collect::<String>(),
        text
    );
    assert!(l.active().all(|c| c.text.chars().count() <= 128));
    assert_eq!(
        (l.parts[2].chunk.start_line, l.parts[2].chunk.end_line),
        (1, 2)
    );
    let f = Fixture::new();
    f.create(FILE, DOC, true);
    let mut c = db::open(&f.ws.db).unwrap();
    let changed = DOC.replace("其他说明和旧版本", "新版说明");
    assert!(refresh(&mut c, FILE, FILE, &changed).unwrap());
    assert_eq!(counts(&c, FILE, None).unwrap(), (3, 2, 0, false));
    let pending = pending(
        &c,
        FILE,
        &changed,
        db::local_chunks(&changed, FILE, 1800),
        &Provider {
            enabled: true,
            ..Default::default()
        },
        "A",
    )
    .unwrap();
    assert_eq!(pending.inputs.len(), 1);
    assert!(pending.inputs[0].contains("新版说明"));
}

#[test]
fn half_line_exclusions_survive_retrieval_and_short_passage_fallback_in_external_folder() {
    let f = Fixture::new();
    f.create(FILE, DOC, false);
    let mut r = f.edit("split", 1, Some(2));
    r.edits.push(Edit {
        action: "exclude".into(),
        index: 2,
        at: None,
    });
    f.run(&r).unwrap();
    let c = db::open(&f.ws.db).unwrap();
    let hits = db::lexical_scored(&c, "本机", Some(FILE)).unwrap();
    let mut results = db::merge_candidates(&c, &f.ws, &hits, &[]).unwrap();
    assert_eq!(results.len(), 1);
    results[0].evidence = true;
    let mut found = SearchResponse {
        results,
        warning: None,
        semantic: false,
        evidence_count: 1,
        graph_revision: None,
        strict_reader_floor: None,
        expand_parents: false,
        expand_slices: false,
        candidate_count: 1,
        retrieval_mode: "keyword".into(),
        rerank_status: "disabled".into(),
    };
    let state = crate::evaluation_v086::isolated_state(
        &f.data,
        Settings::default(),
        crate::credentials::CredentialReader::default(),
    )
    .unwrap();
    let fast = crate::candidate_reading::fast_context(&f.ws, &found, 3200, Some(FILE), None);
    assert_eq!(fast[0].text, "本机");
    for scope in [None, Some(FILE)] {
        let passages =
            crate::candidate_reading::workspace_candidates(&state, &f.ws, scope, &found, None)
                .unwrap();
        assert_eq!(passages.len(), 1);
        assert_eq!(passages[0].text, "本机");
    }
    found.expand_slices = true;
    let expanded = crate::candidate_reading::fast_context(&f.ws, &found, 3200, Some(FILE), None);
    assert_eq!(expanded[0].text, "# 版本记录\n\n本机");
    assert_eq!((expanded[0].start_line,expanded[0].end_line),(1,3));
    assert!(!allows_full_text(&c,FILE).unwrap());
    // A limited context may still include the original short hit.
    assert_eq!(crate::candidate_reading::fast_context(&f.ws, &found, 202, Some(FILE), None)[0].text,"本机");
    let passages = crate::candidate_reading::workspace_candidates(&state, &f.ws, None, &found, None).unwrap();
    assert_eq!(passages[0].text, expanded[0].text);
    found.results[0].text.push_str("拼入已排除的内容");
    assert!(crate::candidate_reading::workspace_candidates(
        &state,
        &f.ws,
        Some(FILE),
        &found,
        None
    )
    .unwrap()
    .is_empty());
    assert!(
        crate::candidate_reading::fast_context(&f.ws, &found, 3200, Some(FILE), None).is_empty()
    );
}

#[test]
fn reset_only_vectors_keeps_manual_exclusions_and_undo() {
    let f=Fixture::new();
    f.create(FILE,DOC,true);
    f.run(&f.edit("exclude",1,None)).unwrap();
    let mut conn=db::open(&f.ws.db).unwrap();
    clear_vectors(&mut conn).unwrap();
    assert!(!db::has_vectors(&conn));
    let hash=files::hash(DOC);
    assert_eq!(counts(&conn,FILE,Some(&hash)).unwrap(),(2,0,1,true));
    assert!(db::lexical(&conn,"10246",Some(FILE)).is_empty());
    let p=f.load();
    assert!(p.items[1].excluded&&p.can_undo);
    let tx=conn.transaction().unwrap();
    restore(&tx,FILE,FILE,&hash,&p.revision).unwrap();
    tx.commit().unwrap();
    assert_eq!(counts(&conn,FILE,Some(&hash)).unwrap(),(3,0,0,false));
    assert_eq!(db::lexical(&conn,"10246",Some(FILE)).len(),1);
}

#[test]
fn excluded_headings_stay_out_of_keywords_and_pending_vectors() {
    let f = Fixture::new();
    f.create(FILE, DOC, false);
    f.run(&f.edit("exclude", 0, None)).unwrap();
    let c = db::open(&f.ws.db).unwrap();
    assert!(db::lexical(&c, "记录", Some(FILE)).is_empty());
    let pending = pending(&c,FILE,DOC,vec![],&Provider{enabled:true,..Default::default()},"profile").unwrap();
    assert!(!pending.inputs.is_empty());
    assert!(pending.inputs.iter().all(|input| !input.contains("版本记录")));
}

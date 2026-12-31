use super::*;
fn fixture() -> Record {
    let mut r = Record::new(
        Input {
            goal: "生成会前清单".into(),
            zone: "Asia/Shanghai".into(),
            full: true,
            auto: vec!["task".into(), "event".into()],
            ..Default::default()
        },
        vec![],
    )
    .unwrap();
    r.run.status = "review".into();
    for kind in TYPES {
        let mut i = Item {
            kind: kind.into(),
            title: "安排评审".into(),
            state: "pending".into(),
            ..Default::default()
        };
        match kind {
            "task" => i.start = "2027-01-04".into(),
            "event" => {
                i.start = "2027-01-04T15:00".into();
                i.end = "2027-01-04T16:00".into();
            }
            _ => i.body = "回读本次报告".into(),
        }
        r.run.items.push(i);
        r.ops.push(uid())
    }
    r
}
#[test]
fn writes_round_trip_and_no_duplicate_task_or_event() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let mut r = fixture();
    prepare(&mut r, 1, &[1, 2]).unwrap();
    assert_eq!(r.run.items[0].state, "skipped");
    for n in [1, 2, 1, 2] {
        effects::write(d, &r, n).unwrap();
        assert!(effects::verify(d, &r, n).unwrap());
    }
    assert_eq!(crate::personal_tasks::list(d).unwrap().len(), 1);
    let content = crate::calendar::global::personal_calendar(d)
        .unwrap()
        .content;
    assert_eq!(content.matches(&r.ops[2]).count(), 1);
    assert!(content.contains("2027-01-04T15:00:00+08:00"));
    assert!(prepare(&mut r, 1, &[1]).is_err());
}
#[test]
fn report_cannot_clobber_and_verify_not_stale() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path().canonicalize().unwrap();
    let mut r = fixture();
    let path = d.join("test.md");
    r.destinations.insert(0, path.clone());
    effects::write(&d, &r, 0).unwrap();
    assert!(effects::verify(&d, &r, 0).unwrap());
    std::fs::write(&path, "new").unwrap();
    assert!(!effects::verify(&d, &r, 0).unwrap());
    assert!(effects::write(&d, &r, 0).is_err());
    assert_eq!(read_text(&path).unwrap(), "new");
}
#[test]
fn stale_input_refuses_before_effect() {
    let tmp = tempfile::tempdir().unwrap();
    let p = tmp.path().canonicalize().unwrap().join("test.txt");
    std::fs::write(&p, "original").unwrap();
    let mut r = fixture();
    r.inputs.push(Source {
        path: p.clone(),
        hash: files::hash("original"),
    });
    assert!(r.materials().is_ok());
    std::fs::write(&p, "changed").unwrap();
    assert!(prepare(&mut r, 1, &[1]).is_err());
}
#[test]
fn revision_and_permissions_gate_apply_and_desktop() {
    let mut r = fixture();
    assert!(prepare(&mut r, 0, &[1]).is_err());
    assert!(prepare(&mut r, 1, &[99]).is_err());
    assert!(desktop_index(&r, "回读本次报告").is_err());
    r.run.desktop_ready = true;
    assert_eq!(desktop_index(&r, "回读本次报告").unwrap(), 3);
    assert!(desktop_index(&r, "另一份报告").is_err());
    r.run.read_only = true;
    assert!(desktop_index(&r, "回读本次报告").is_err());
    assert!(prepare(&mut r, 1, &[1]).is_err());
    r.run.read_only = false;
    r.grant = uid();
    assert!(prepare(&mut r, 1, &[1]).is_err());
}
#[test]
fn recovery_clears_authority_and_never_replays_uncertain_effects() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let mut r = fixture();
    r.session = uid();
    r.run.status = "applying".into();
    r.run.items[2].state = "uncertain".into();
    r.run.desktop_ready = true;
    insert(d, &r).unwrap();
    let run = list(d).unwrap().pop().unwrap();
    assert!(!run.full && !run.desktop_ready && run.auto.is_empty());
    assert_eq!(run.status, "review");
    let mut loaded = get(&db(d).unwrap(), &run.id).unwrap();
    assert!(prepare(&mut loaded, run.revision, &[2]).is_err());
    assert!(prepare(&mut loaded, run.revision, &[1]).is_err());
}
#[test]
fn cancel_invalidates_late_results() {
    let tmp = tempfile::tempdir().unwrap();
    let d = tmp.path();
    let mut r = fixture();
    r.run.status = "running".into();
    insert(d, &r).unwrap();
    let paused = interrupt(d, &r.run.id, "pause", None).unwrap();
    assert_ne!(paused.generation, r.generation);
    assert!(!paused.run.full);
    assert_eq!(paused.run.status, "paused");
    assert!(interrupt(d, &r.run.id, "pause", None).is_err());
    let stopped = interrupt(d, &r.run.id, "stop", None).unwrap();
    assert_eq!(stopped.run.status, "stopped");
}
#[test]
fn reject_calendar_gaps_metadata_and_unknown_actions() {
    let mut r = fixture();
    r.run.items[2].start = "2027-03-14T02:30".into();
    r.run.items[2].end = "2027-03-14T05:30".into();
    assert!(effects::validate(&r.run.items, "America/New_York").is_err());
    r.run.items[1].title = "bad <!--inkstone-task:v1 {}-->".into();
    assert!(effects::validate(&r.run.items, &r.zone).is_err());
    r.run.items[1].title = "ok".into();
    r.run.items[0].kind = "shell".into();
    assert!(effects::validate(&r.run.items, &r.zone).is_err());
}

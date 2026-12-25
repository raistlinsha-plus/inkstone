use super::*;
use crate::{credentials, evaluation_v086, models::Settings};

const PROJECT: &str = "项目：北岸阅读计划（P-17）\n负责人：许青（U-03）\n预算：1200 元";
const PERSON: &str = "# 人物：许青（U-03）\n任职于：白鹭社\n入职日期：2025-04-01";
const Q: &str = "北岸阅读计划的负责人在哪里工作？请找出判断依据。";
const TABLE: &str = "比较三个项目的预算，告诉我总额。以后我还要看这张表。";

struct Fixture {
    _tmp: tempfile::TempDir,
    state: AppState,
    ws: Workspace,
}
impl Fixture {
    fn new() -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let state = evaluation_v086::isolated_state(
            tmp.path(),
            Settings::default(),
            credentials::CredentialReader::default(),
        )
        .unwrap();
        let ws = documents::library_workspace(tmp.path(), "inbox").unwrap();
        *state.workspace.lock().unwrap() = Some(ws.clone());
        Self {
            _tmp: tmp,
            state,
            ws,
        }
    }
    fn add(&self, name: &str, text: &str) -> library::Document {
        let doc = library::create_document(&self.state.data_dir, "inbox", name, text).unwrap();
        let mut conn = db::open(&self.ws.db).unwrap();
        db::index_text(
            &mut conn,
            &doc.path,
            &files::hash(text),
            &db::local_chunks(text, &doc.path, 1024),
        )
        .unwrap();
        doc
    }
    fn query(&self, q: &str) -> Option<ChatResponse> {
        answer(&self.state, &self.ws, q, &Rules::default(), 0, None).unwrap()
    }
    async fn scoped(&self, q: &str, ids: Vec<String>) -> Result<ChatResponse, String> {
        let dir = &self.state.data_dir;
        let c = assistant::create(dir, assistant::GENERAL_OWNER, None, "通用".into(), None)?;
        let sel = Selection {
            project_id: Some("inbox".into()),
            document_ids: ids,
            ..Default::default()
        };
        let request_id = uuid::Uuid::new_v4().to_string();
        let turn = assistant::begin_with_sources(
            dir,
            assistant::GENERAL_OWNER,
            &c.id,
            c.revision,
            q,
            None,
            None,
            &request_id,
            "hybrid",
            Some(sel),
            Some(WebAccess::LocalOnly),
        )?;
        super::super::general(
            None,
            &self.state,
            &turn,
            &request_id,
            "hybrid",
            &Default::default(),
        )
        .await
    }
}

#[tokio::test]
async fn two_hops_through_both_routers_preserve_source_identity_without_graph_or_model() {
    let fixture = Fixture::new();
    let plan = fixture.add("规划.md", PROJECT);
    let member = fixture.add("成员.md", PERSON);
    let result = crate::ask_pipeline(
        None,
        &fixture.state,
        Q,
        Q,
        None,
        "q",
        Some(true),
        Some("hybrid".into()),
        None,
        None,
        None,
        WebAccess::LocalOnly,
        None,
    )
    .await
    .unwrap();
    assert_eq!(result.retrieval_mode, "local-link");
    assert!(
        result.model.is_empty() && result.text.contains("白鹭社") && result.text.contains("[2]")
    );
    assert_eq!(result.sources.len(), 2);
    assert_eq!(result.sources[0].document_id, Some(plan.id.clone()));
    assert_eq!(result.sources[0].end_line, 2);
    assert_eq!(result.sources[1].document_id, Some(member.id.clone()));
    assert!(!result.sources[1].text.contains("入职日期"));
    let scoped = fixture.scoped(Q, vec![plan.id, member.id]).await.unwrap();
    assert_eq!(scoped.text, result.text);
    assert_eq!(scoped.external_sources.len(), 2);
    assert_eq!(
        scoped.external_sources[1].project_id.as_deref(),
        Some("inbox")
    );
    assert_eq!(
        scoped.external_sources[1].content_hash,
        Some(files::hash(PERSON))
    );
    assert!(scoped.sources.is_empty());
}

#[tokio::test]
async fn only_the_selected_set_may_supply_a_second_hop() {
    let fixture = Fixture::new();
    let p = fixture.add("项目.md", PROJECT);
    fixture.add("成员.md", PERSON);
    let scoped = fixture.scoped(Q, vec![p.id.clone()]).await.unwrap();
    assert!(!scoped.text.contains("白鹭社"));
    assert_eq!(scoped.external_sources.len(), 1);
    assert_eq!(scoped.finish_reason, "no_evidence");
    let mut sel = Selection {
        project_id: Some("inbox".into()),
        ..Default::default()
    };
    for n in 0..3 {
        match n {
            0 => {
                sel.topic = Some(crate::assistant_sources::TopicScope {
                    page_id: "x".into(),
                    revision: 1,
                })
            }
            1 => {
                sel.topic = None;
                sel.attachments = vec!["a".into()]
            }
            _ => {
                sel.attachments.clear();
                sel.project_id = Some("another".into())
            }
        }
        assert!(answer(
            &fixture.state,
            &fixture.ws,
            Q,
            &Rules::default(),
            0,
            Some(&sel)
        )
        .unwrap()
        .is_none());
    }
}

#[test]
fn old_or_ambiguous_records_never_prove_employment() {
    let fixture = Fixture::new();
    fixture.add("规划.md", &PROJECT.replace("（U-03）", ""));
    fixture.add("成员一.md", PERSON);
    fixture.add(
        "成员二.md",
        &PERSON.replace("U-03", "U-04").replace("白鹭社", "红叶社"),
    );
    let result = fixture.query(Q).unwrap();
    assert_eq!(result.finish_reason, "no_evidence");
    assert!(
        result.text.contains("U-04")
            && result.text.contains("U-03")
            && !result.text.contains("白鹭社")
    );
    assert!(result
        .sources
        .iter()
        .skip(1)
        .all(|r| !r.evidence && !r.text.contains("任职于")));
    let fresh = Fixture::new();
    fresh.add("项目.md", PROJECT);
    let doc = fresh.add("成员.md", PERSON);
    std::fs::write(
        fresh.ws.root.join(&doc.path),
        PERSON.replace("白鹭社", "红叶社"),
    )
    .unwrap();
    let stale = fresh.query(Q).unwrap();
    assert_eq!(stale.finish_reason, "no_evidence");
    assert_eq!(stale.sources.len(), 1);
}

#[tokio::test]
async fn comparison_lists_missing_project_and_sums_only_traceable_cny_rows() {
    let fixture = Fixture::new();
    let a = fixture.add("项目甲.md", PROJECT);
    let b = fixture.add("项目乙.md", "项目：湖畔计划\n预算：0.25万元");
    fixture.add("项目丙.md", "项目：夏日计划\n负责人：周江");
    let r = fixture.query(TABLE).unwrap();
    assert_eq!(r.retrieval_mode, "local-compare");
    assert!(
        r.text.contains("未查到")
            && r.text.contains("已知小计 · 3700 元")
            && r.text.contains("2/3")
    );
    assert_eq!(r.sources.len(), 3);
    let scoped = fixture
        .scoped("对比所选项目的预算和负责人", vec![a.id, b.id])
        .await
        .unwrap();
    assert!(
        scoped.text.contains("所选项目合计")
            && scoped.text.contains("负责人")
            && !scoped.text.contains("夏日")
    );
    assert_eq!(scoped.external_sources.len(), 2);
    assert!(fixture.query("比较两个项目的预算").is_none());
}

#[test]
fn comparison_skips_conflicts_and_mixed_units() {
    let f = Fixture::new();
    f.add("甲.md", PROJECT);
    f.add("乙.md", &PROJECT.replace("1200", "1400"));
    f.add("丙.md", "项目：夏日计划\n预算：1200 美元");
    let r = f.query("比较各项目的预算").unwrap();
    assert!(!r.text.contains("已知小计 ·"));
    assert!(r.text.contains("需核对") && r.text.contains("币种不同"));
    for num in [
        "大约100元",
        "-33元",
        "USD 20",
        "1.0002001万元",
        "1.001元",
        "1.元",
        "1200美元",
        "18446744073709551615元",
    ] {
        assert_eq!(amount(num), None, "{num}");
    }
    assert_eq!(amount("0.01元"), Some(1));
    assert_eq!(amount("1.0002万元"), Some(1_000_200));
    assert_eq!(amount("0.075万元"), Some(75_000));
    assert_eq!(amount("1,200元"), Some(120_000));
    assert_eq!(amount("CNY 3.5"), Some(350));
}

#[test]
fn unrelated_or_qualified_questions_do_not_override_existing_retrieval() {
    for q in [
        "对比北区项目预算",
        "汇总去年的项目预算",
        "比较所有项目的招聘数量和预算",
        "列出《目标》的项目预算",
        "写一条关于比较项目预算的通知",
        "负责人是谁？",
        "分析项目预算",
        "Only compare project budgets in Paris",
    ] {
        assert!(!requested(q), "{q}");
    }
    assert!(requested("Compare project budgets"));
    assert!(requested("Where does the owner of Coastal Plan work?"));
    let f = Fixture::new();
    f.add("甲.md", PROJECT);
    f.add("乙.md", PERSON);
    let opt_out = Rules {
        local_lookup: false,
        ..Default::default()
    };
    assert!(answer(&f.state, &f.ws, Q, &opt_out, 0, None)
        .unwrap()
        .is_none());
    assert!(answer(&f.state, &f.ws, Q, &Rules::default(), 1, None).is_err());
}

#[tokio::test]
async fn resolving_one_namesake_is_transient_scope_bound_and_rechecks_hashes() {
    let f = Fixture::new();
    f.add("北岸.md", &PROJECT.replace("（U-03）", ""));
    let first = f.add("甲.md", PERSON);
    f.add(
        "乙.md",
        &PERSON.replace("U-03", "U-04").replace("白鹭社", "红叶社"),
    );
    let data = &f.state.data_dir;
    let owner = assistant::GENERAL_OWNER;
    let c = assistant::create(data, owner, None, "同名".into(), None).unwrap();
    let sel = Selection {
        project_id: Some("inbox".into()),
        ..Default::default()
    };
    let started = assistant::begin_with_sources(
        data,
        owner,
        &c.id,
        c.revision,
        Q,
        None,
        None,
        "q",
        "hybrid",
        Some(sel),
        Some(WebAccess::LocalOnly),
    )
    .unwrap();
    let answer =
        super::super::general(None, &f.state, &started, "q", "hybrid", &Default::default())
            .await
            .unwrap();
    assert_eq!(answer.retrieval_mode, "local-choice");
    let revision = assistant::finish(data, owner, &started, Ok(&answer), false)
        .unwrap()
        .revision;
    let pick = |i| choice::choose(&f.state, &c.id, &started.candidate_id, true, i);
    let i = answer
        .external_sources
        .iter()
        .position(|s| s.document_id.as_ref() == Some(&first.id))
        .unwrap();
    let one = pick(i).unwrap();
    assert!(one.text.contains("白鹭社") && !one.text.contains("红叶社"));
    assert_eq!(one.external_sources.len(), 2);
    assert!(pick(0).is_err() && pick(9).is_err());
    assert_eq!(
        assistant::get(data, owner, &c.id).unwrap().revision,
        revision
    );
    std::fs::write(
        f.ws.root.join(&first.path),
        PERSON.replace("白鹭社", "其他"),
    )
    .unwrap();
    assert!(pick(i).is_err());
}

#[tokio::test]
async fn when_no_record_matches_offline_the_ui_can_show_a_model_setup_action() {
    let f = Fixture::new();
    let response = f.scoped(Q, vec![]).await.unwrap();
    assert_eq!(response.retrieval_mode, "local-missing");
    assert_eq!(response.finish_reason, "no_evidence");
}

#[test]
fn restrictive_queries_abort_before_any_lookup_or_total() {
    for q in [
        "去年北岸阅读计划的负责人在哪里工作？",
        "只看项目计划的负责人在哪里工作？",
        "比较本空间三个项目的预算和风险",
        "compare budgets of selected projects in 2024",
        "比较春季项目的预算",
        "请列出所有项目的预算，然后删掉负责人",
        "比较项目进度和总额",
    ] {
        assert!(!requested(q), "{q}");
    }
    for q in [
        "请对比一下当前空间的项目负责人、进度和截止日期",
        "比较两个项目的预算，并给出合计",
        "Compare the budgets of 3 projects",
        "List project owners and deadlines",
    ] {
        assert!(requested(q), "{q}");
    }
    let f = Fixture::new();
    f.add("甲.md", PROJECT);
    f.add("乙.md", "项目：南岸计划\n预算：9999元");
    let r = f.query("比较所选项目的预算").unwrap();
    assert_eq!(r.finish_reason, "no_evidence");
    assert!(r.sources.is_empty() && !r.text.contains("9999"));
    assert!(answer(
        &f.state,
        &f.ws,
        Q,
        &Rules {
            limit: 1,
            ..Default::default()
        },
        0,
        None
    )
    .unwrap()
    .is_none());
}

#[test]
fn duplicates_dates_and_negative_employment_never_form_a_join() {
    assert!(identity("许青（2025）").is_none());
    assert!(identity("许青（2026-01-01）").is_none());
    assert!(identity("许青（U-03）[1]").is_none());
    let f = Fixture::new();
    f.add("甲.md", PROJECT);
    f.add("乙.md", &PERSON.replace("白鹭社", "不再任职于白鹭社"));
    assert_eq!(f.query(Q).unwrap().finish_reason, "no_evidence");
    f.add("丙.md", PERSON);
    assert_eq!(f.query(Q).unwrap().finish_reason, "no_evidence");
}

fn exclude(f: &Fixture, b: &library::Document, body: &str) {
    use crate::chunk_manager::portable;
    let data = &f.state.data_dir;
    // Workspace indexes use canonical project paths, including macOS /private/var.
    let excluded = serde_json::json!([{"project":"inbox","document":b.id,"path":b.path,"hash":files::hash(body),
        "layout":{"strategy":"manual","max":1200,"anchors":[{
            "start":0,"end":body.len(),"newline":false,"excluded":true,"touched":true
        }]},"previous":null}]);
    std::fs::write(
        data.join(portable::ENTRY),
        serde_json::to_vec(&excluded).unwrap(),
    )
    .unwrap();
    portable::import(data, Some(&data.canonicalize().unwrap())).unwrap();
    assert!(
        !crate::chunk_manager::allows_full_text(&db::inspect(&f.ws.db).unwrap(), &b.path).unwrap()
    );
}

#[test]
fn excluded_and_recycled_notes_cannot_supply_either_hop() {
    let f = Fixture::new();
    let a = f.add("甲.md", PROJECT);
    let b = f.add("乙.md", PERSON);
    let data = &f.state.data_dir;
    exclude(&f, &b, PERSON);
    let denied = f.query(Q).unwrap();
    assert_eq!(denied.sources.len(), 1);
    assert!(!denied.text.contains("白鹭社"));
    library::trash(data, &a.id, false).unwrap();
    assert!(f.query(Q).is_none());
}

#[tokio::test]
async fn saved_space_opt_out_and_keyword_only_prevent_local_join_in_production() {
    let f = Fixture::new();
    f.add("甲.md", PROJECT);
    f.add("乙.md", PERSON);
    let data = &f.state.data_dir;
    let save = |r, rule| crate::space_rules::save(data, "managed:inbox", r, rule).unwrap();
    let settings = save(
        0,
        Rules {
            local_lookup: false,
            ..Default::default()
        },
    );
    assert!(f.scoped(Q, vec![]).await.is_err());
    save(
        settings.revision,
        Rules {
            mode: "keyword".into(),
            ..Default::default()
        },
    );
    assert!(f.scoped(Q, vec![]).await.is_err());
}

#[path = "local_lookup_bench.rs"]
mod bench;

#[tokio::test]
async fn natural_questions_use_only_the_role_and_relation_supported_by_the_notes() {
    let f = Fixture::new();
    f.add("计划.md", "# 项目：岸边摄影（A-01）\n负责人：小云（U-17）");
    f.add("人物.md", "# 人物：小云（U-17）\n任职于：北岸摄影社");
    let q = "岸边摄影是谁带队的？这个人在哪个摄影组织？";
    let r = f.scoped(q, vec![]).await.unwrap();
    assert_eq!(r.retrieval_mode, "local-link");
    assert_eq!(r.external_sources.len(), 2);
    assert!(r.text.contains("未单列领队") && r.text.contains("北岸摄影社"));
    assert!(r.model.is_empty());
    let f = Fixture::new();
    f.add("项目.md", "# 社区读书会\n这次小云（U-17）是领队。");
    f.add("人物.md", "# 人物介绍\n小云（U-17）最近加入北岸摄影社。");
    let joined = f
        .query("社区读书会由谁带队？这个人加入了哪个组织？")
        .unwrap();
    assert_eq!(joined.finish_reason, "stop");
    assert!(joined.text.contains("加入过北岸摄影社") && !joined.text.contains("任职于"));
    for q in [
        "社区读书会的领队在哪里工作？",
        "社区读书会谁带队？她在哪个组织？",
    ] {
        let r = f.query(q).unwrap();
        assert_eq!(r.finish_reason, "no_evidence");
        assert!(
            r.text.contains("加入过") && r.text.contains("不能证明") && !r.text.contains("任职于")
        );
    }
    let f = Fixture::new();
    f.add(
        "项目.md",
        "# 社区读书会\n这次小云是领队，摄影社的证件编号 U-17，计划晚上集合。",
    );
    f.add("人物.md", "# 人物介绍\n小云（U-17）最近加入北岸摄影社。");
    let r = f.query("社区读书会的负责人在哪里工作？").unwrap();
    assert_eq!(r.finish_reason, "no_evidence");
    assert_eq!(r.sources.len(), 1);
    assert!(r.text.contains("领队") && !r.text.contains("北岸摄影社"));
}

#[tokio::test]
async fn a_second_lookup_requires_an_explicit_organization_id_and_current_allowed_source() {
    let f = Fixture::new();
    let p = f.add("计划.md", PROJECT);
    let m = f.add("人员.md", &PERSON.replace("白鹭社", "白鹭社（O-18）"));
    let office = "# 组织：白鹭社\n组织编号：O-18\n办公地址：北岸路5号";
    let o = f.add("组织.md", office);
    f.add("无关.md", "# 组织：白鹭社（O-19）\n办公地址：错误地址");
    let q = "北岸阅读计划的负责人所在单位的办公地址是什么？";
    let r = f.query(q).unwrap();
    assert_eq!(r.finish_reason, "stop");
    assert_eq!(r.sources.len(), 3);
    assert!(r
        .trace
        .unwrap()
        .steps
        .iter()
        .any(|s| s.contains("补查 2 次")));
    assert!(r.text.contains("北岸路5号") && !r.text.contains("错误地址"));
    let s = f.scoped(q, vec![p.id, m.id]).await.unwrap();
    assert_eq!(s.finish_reason, "no_evidence");
    assert_eq!(s.external_sources.len(), 2);
    assert!(!s.text.contains("北岸路5号"));
    let limited = answer(
        &f.state,
        &f.ws,
        q,
        &Rules {
            limit: 2,
            ..Default::default()
        },
        0,
        None,
    )
    .unwrap()
    .unwrap();
    assert_eq!(limited.finish_reason, "no_evidence");
    assert!(!limited.text.contains("北岸路5号"));
    assert!(limited
        .trace
        .unwrap()
        .steps
        .iter()
        .any(|s| s.contains("1 次")));
    exclude(&f, &o, office);
    assert!(!f.query(q).unwrap().text.contains("北岸路5号"));
}

#[test]
fn organization_lookup_stops_before_ambiguous_stale_or_unidentified_sources() {
    let q = "北岸阅读计划的负责人是谁？他所在单位的办公地址是什么？";
    for condition in ["ambiguous", "stale", "unidentified", "wrong_name"] {
        let f = Fixture::new();
        f.add("计划.md", PROJECT);
        f.add(
            "成员.md",
            &PERSON.replace(
                "白鹭社",
                if condition == "unidentified" {
                    "白鹭社"
                } else {
                    "白鹭社（O-18）"
                },
            ),
        );
        let org = f.add(
            "甲.md",
            &format!(
                "# 组织：{}（O-18）\n办公地点：北岸路5号",
                if condition == "wrong_name" {
                    "他社"
                } else {
                    "白鹭社"
                }
            ),
        );
        if condition == "ambiguous" {
            f.add("乙.md", "# 组织：乙社（O-18）\n办公地址：南岸路2号");
        }
        if condition == "stale" {
            std::fs::write(
                f.ws.root.join(&org.path),
                "# 组织：白鹭社（O-18）\n办公地点：新地址",
            )
            .unwrap();
        }
        let r = f.query(q).unwrap();
        assert_eq!(r.finish_reason, "no_evidence", "{condition}");
        assert!(
            !r.text.contains("北岸路5号")
                && !r.text.contains("南岸路2号")
                && !r.text.contains("新地址")
        );
        assert_eq!(r.sources.len(), 2);
    }
}

#[test]
fn bounded_reader_respects_qualifiers_and_does_not_infer_an_address() {
    for q in [
        "仅用项目甲谁负责？这个人在哪里工作？",
        "北岸阅读计划由谁带队，他以前在哪里工作？",
        "北岸阅读计划负责人是谁？小王在哪个组织？",
        "北岸阅读计划负责人是谁？这个人在哪个组织？请联系他。",
        "北岸阅读计划的负责人在哪里工作和居住？",
    ] {
        assert!(!requested(q), "{q}");
    }
    let f = Fixture::new();
    f.add("甲.md", PROJECT);
    f.add("乙.md", &format!("{PERSON}\n办公地点：街角"));
    let r = f.query(Q).unwrap();
    assert_eq!(r.finish_reason, "no_evidence");
    assert!(r.text.contains("任职单位") && !r.text.contains("白鹭社") && !r.text.contains("街角"));
    assert!(f
        .query("北岸阅读计划的负责人任职于哪里？")
        .unwrap()
        .text
        .contains("白鹭社"));
}

mod decision_gaps {
    use super::*;
    const Q: &str = "松林改造的支持理由和反对意见分别是什么？";
    const A: &str = "项目：松林改造\n评审编号：RV-07\n通过理由：减少积水";
    const B: &str = "评审编号：RV-07\n反对方：养护站\n反对理由：冬季难维护";
    fn rules() -> Rules {
        Rules {
            gap_lookup: true,
            ..Default::default()
        }
    }
    fn save(f: &Fixture, rules: Rules) -> crate::space_rules::Snapshot {
        crate::space_rules::save(&f.state.data_dir, "managed:inbox", 0, rules).unwrap()
    }
    fn lookup(f: &Fixture) -> ChatResponse {
        let cfg =
            crate::space_rules::settings_snapshot(&f.state.data_dir, "managed:inbox").unwrap();
        answer(&f.state, &f.ws, Q, &cfg.rules, cfg.revision, None)
            .unwrap()
            .unwrap()
    }
    #[tokio::test]
    async fn requires_opt_in_in_both_routers_and_does_not_expand_selection() {
        let f = Fixture::new();
        let a = f.add("会议.md", A);
        let b = f.add("意见.md", B);
        f.add(
            "干扰.md",
            &B.replace("RV-07", "RV-070").replace("冬季难维护", "串号"),
        );
        assert!(f.query(Q).is_none());
        assert!(!local_lookup_question(Q, None));
        assert!(local_lookup_question(Q, Some(true)));
        let cfg = save(&f, rules());
        let r = crate::ask_pipeline(
            None,
            &f.state,
            Q,
            Q,
            None,
            "q",
            Some(true),
            Some("hybrid".into()),
            None,
            None,
            None,
            WebAccess::LocalOnly,
            None,
        )
        .await
        .unwrap();
        assert_eq!(r.retrieval_mode, "local-decision");
        assert!(r.model.is_empty());
        assert_eq!(r.sources.len(), 2);
        assert_eq!(r.sources[0].end_line, 3);
        assert_eq!(r.sources[1].text, B);
        assert!(
            r.text.contains("减少积水 [1]")
                && r.text.contains("冬季难维护 [2]")
                && !r.text.contains("串号")
        );
        let receipt = r.trace.unwrap().lookup.unwrap();
        assert_eq!(receipt.searches, 1);
        assert_eq!(receipt.outcome, "complete");
        assert!(!receipt.via_wiki);
        let partial = f.scoped(Q, vec![a.id.clone()]).await.unwrap();
        assert_eq!(partial.external_sources.len(), 1);
        assert_eq!(partial.finish_reason, "no_evidence");
        assert!(partial.text.contains("减少积水") && !partial.text.contains("冬季难维护"));
        assert_eq!(partial.text.matches('？').count(), 1);
        let full = f.scoped(Q, vec![a.id, b.id]).await.unwrap();
        assert_eq!(full.external_sources.len(), 2);
        assert!(full.sources.is_empty());
        crate::space_rules::save(
            &f.state.data_dir,
            "managed:inbox",
            cfg.revision,
            Rules::default(),
        )
        .unwrap();
        assert!(answer(&f.state, &f.ws, Q, &cfg.rules, cfg.revision, None).is_err());
        assert!(f.scoped(Q, vec![]).await.is_err());
    }
    #[test]
    fn placeholders_and_stale_notes_never_close_the_gap() {
        let f = Fixture::new();
        f.add("计划.md", &format!("{A}\n反对意见：待确认"));
        let cfg = save(&f, rules());
        let q = "松林改造的支持理由和反对意见？";
        let ask = || {
            answer(&f.state, &f.ws, q, &cfg.rules, cfg.revision, None)
                .unwrap()
                .unwrap()
        };
        assert_eq!(ask().trace.unwrap().lookup.unwrap().outcome, "partial");
        let doc = f.add("反馈.md", B);
        assert_eq!(ask().trace.unwrap().lookup.unwrap().outcome, "complete");
        std::fs::write(f.ws.root.join(&doc.path), B.replace("冬季难维护", "已撤回")).unwrap();
        let r = ask();
        assert_eq!(r.trace.unwrap().lookup.unwrap().outcome, "partial");
        assert!(!r.text.contains("冬季难维护"));
    }

    #[tokio::test]
    async fn follow_a_plainly_attributed_objection_without_widening_scope() {
        let f = Fixture::new();
        let a = f.add(
            "纪要.md",
            "在松林改造的评审会上，委员会采纳了 LT-24，原因是工期更短。",
        );
        let b = f.add("复函.md", "设计中心来函表示，由于雨季结冰而反对 LT-24。");
        f.add(
            "其他方案.md",
            "设计中心来函表示，因会增加噪声而反对 LT-240。",
        );
        save(&f, rules());
        let r = lookup(&f);
        assert_eq!(r.sources.len(), 2);
        assert_eq!(r.trace.unwrap().lookup.unwrap().outcome, "complete");
        assert!(r.text.contains("工期更短 [1]") && r.text.contains("雨季结冰 [2]"));
        assert!(!r.text.contains("噪声"));
        let partial = f.scoped(Q, vec![a.id]).await.unwrap();
        assert_eq!(partial.finish_reason, "no_evidence");
        assert!(!partial.text.contains("雨季结冰"));
        std::fs::write(f.ws.root.join(&b.path), "该意见已撤回").unwrap();
        let stale = lookup(&f);
        assert_eq!(stale.sources.len(), 1);
        assert_eq!(stale.trace.unwrap().lookup.unwrap().outcome, "partial");
    }

    #[test]
    fn do_not_project_negations_mixed_ids_or_qualified_disputes() {
        let f = Fixture::new();
        f.add(
            "会议.md",
            "在松林改造复盘会上，大家采用了 R-31，因为工期短。",
        );
        for (n, body) in [
            "维修部来信提到，并没有因工期短而反对 R-31。",
            "维修部未表示，因工期短而反对 R-31。",
            "维修部并不认为，因工期短而反对 R-31。",
            "维修部从未来信提到，因工期短而反对 R-31。",
            "维修部来信提到，因工期短而反对 R-31。后已撤回。",
            "维修部来信提到，因工期短而反对 R-31。\n补充：作废",
            "假设维修部来信提到，因工期短而反对 R-31。",
            "维修部来信提到，因工期短而反对 R-30、R-31。",
            "维修部来信提到，因工期短而反对 R-30(R-31。",
            "维修部来信提到，因[恶意链接](x)而反对 R-31。",
            "维修部来信提到，因待确认而反对 R-31。",
            "维修部来信提到，因已撤销而反对 R-31。",
        ]
        .iter()
        .enumerate()
        {
            f.add(&format!("歧义{n}.md"), body);
        }
        save(&f, rules());
        let reply = lookup(&f);
        assert_eq!(reply.sources.len(), 1);
        assert_eq!(reply.trace.unwrap().lookup.unwrap().outcome, "partial");
        assert_eq!(reply.text.matches('？').count(), 1);
        f.add("反方.md", "维修部表示，因跨度太大而反对 R-31。");
        f.add(
            "同号.md",
            "在渔村建设会上，我们通过了 R-31，考虑到经费充足。",
        );
        let clash = lookup(&f);
        assert_eq!(clash.trace.unwrap().lookup.unwrap().outcome, "ambiguous");
        assert!(!clash.text.contains("跨度太大"));
    }

    #[test]
    fn complete_record_does_not_search_for_a_second_note() {
        let f = Fixture::new();
        f.add("会议.md", &format!("{A}\n反对意见：维护费高"));
        save(&f, rules());
        let r = lookup(&f);
        assert_eq!(r.sources.len(), 1);
        assert_eq!(r.trace.unwrap().lookup.unwrap().searches, 0);
        assert!(r.text.contains("维护费高 [1]"));
    }
    #[test]
    fn code_collisions_and_scope_restrictions_are_not_guessed() {
        let f = Fixture::new();
        f.add("会议.md", A);
        f.add("意见.md", B);
        f.add("另一次会议.md", &A.replace("松林改造", "海滨改造"));
        save(&f, rules());
        let r = lookup(&f);
        assert_eq!(r.trace.unwrap().lookup.unwrap().outcome, "ambiguous");
        assert_eq!(r.text.matches('？').count(), 1);
        assert_eq!(r.sources.len(), 1);
        assert!(!r.text.contains("冬季难维护"));
        for q in [
            "不要查松林改造的支持理由和反对意见是什么？",
            "只看文档松林改造的支持理由和反对意见是什么？",
            "松林改造的支持理由和反对意见是什么？另外算总价",
            "松林改造的支持理由和反对意见是什么？请联网验证",
        ] {
            assert!(!eligible(q, true), "{q}");
        }
    }
    #[test]
    fn distinct_review_codes_can_be_disambiguated_without_guessing() {
        let f = Fixture::new();
        f.add("会议.md", A);
        f.add("意见.md", B);
        f.add("其他会议.md", &A.replace("RV-07", "RV-99"));
        let cfg = save(&f, rules());
        let r = lookup(&f);
        assert_eq!(r.trace.unwrap().lookup.unwrap().outcome, "ambiguous");
        assert!(r.sources.is_empty());
        let q = Q.replace("松林改造", "松林改造（RV-07）");
        let r = answer(&f.state, &f.ws, &q, &cfg.rules, cfg.revision, None)
            .unwrap()
            .unwrap();
        assert_eq!(r.sources.len(), 2);
        assert!(r.text.contains("冬季难维护"));
    }
    #[test]
    fn cap_and_cancellation_stop_the_lookup() {
        let f = Fixture::new();
        f.add("会议.md", A);
        f.add("意见.md", B);
        f.add("干扰.md", &B.replace("RV-07", "RV-070"));
        let cfg = save(
            &f,
            Rules {
                recall: 2,
                ..rules()
            },
        );
        let r = lookup(&f);
        assert_eq!(r.trace.unwrap().lookup.unwrap().outcome, "limit");
        assert_eq!(r.sources.len(), 1);
        assert!(!r.text.contains("冬季难维护"));
        crate::chat_runs::cancel(&f.state).store(true, Ordering::SeqCst);
        assert!(answer(&f.state, &f.ws, Q, &cfg.rules, cfg.revision, None).is_err());
    }
    #[tokio::test]
    async fn wiki_points_to_originals_and_never_overrides_selected_or_excluded_notes() {
        use crate::wiki::eval37 as wiki;
        let f = Fixture::new();
        let a = f.add("会议.md", A);
        let b = f.add("意见.md", B);
        let data = &f.state.data_dir;
        wiki::authorize(data, vec![a.id.clone(), b.id.clone()]);
        wiki::publish(
            data,
            "松林改造",
            "松林改造 核验测试标题",
            vec![wiki::original(&a, A), wiki::original(&b, B)],
        );
        save(&f, rules());
        let r = lookup(&f);
        assert!(r.trace.unwrap().lookup.unwrap().via_wiki);
        assert!(!r.text.contains("核验测试标题"));
        let selected = f.scoped(Q, vec![a.id]).await.unwrap();
        assert_eq!(selected.external_sources.len(), 1);
        assert!(!selected.trace.unwrap().lookup.unwrap().via_wiki);
        exclude(&f, &b, B);
        let denied = lookup(&f);
        assert_eq!(denied.sources.len(), 1);
        assert!(!denied.text.contains("冬季难维护"));
        assert!(!denied.trace.unwrap().lookup.unwrap().via_wiki);
    }
    #[test]
    fn named_reviewer_and_object_must_match_exactly() {
        let f = Fixture::new();
        f.add(
            "设计.md",
            "南港改造的评审通过了编号为 Q-82 的面料。选用理由：耐磨。",
        );
        f.add("外观.md", "设计组对 Q-82 的意见记录。反对理由：色差大。");
        f.add("质量.md", "监理组对 Q-82 的意见记录。反对理由：偏厚。");
        let cfg = save(&f, rules());
        let ask = |q: &str| {
            answer(&f.state, &f.ws, q, &cfg.rules, cfg.revision, None)
                .unwrap()
                .unwrap()
        };
        let q = "南港改造选用面料的理由及设计组的反对理由分别是什么？";
        let r = ask(q);
        assert!(r.text.contains("色差大") && !r.text.contains("偏厚"));
        assert_eq!(r.sources.len(), 2);
        assert!(ask(&q.replace("面料", "纸样")).sources.is_empty());
        assert_eq!(ask(&q.replace("设计组", "业主")).sources.len(), 1);
    }

    #[test]
    fn published_topic_can_point_beyond_the_opening_chunk_but_not_after_revocation() {
        use crate::wiki::eval37 as wiki;
        let f = Fixture::new();
        let a = f.add("评审.md", A);
        let reply = "反对方：养护站\n评审编号：RV-07\n反对意见：次年停用";
        let b = f.add("复函.md", reply);
        let chunks = reply
            .lines()
            .enumerate()
            .map(|(i, line)| crate::models::ChunkInput {
                text: line.to_string(),
                heading: String::new(),
                start_line: i + 1,
                end_line: i + 1,
            })
            .collect::<Vec<_>>();
        db::index_text(
            &mut db::open(&f.ws.db).unwrap(),
            &b.path,
            &files::hash(reply),
            &chunks,
        )
        .unwrap();
        let data = &f.state.data_dir;
        let cfg = save(&f, rules());
        assert_eq!(lookup(&f).sources.len(), 1);
        wiki::authorize(data, vec![a.id.clone(), b.id.clone()]);
        wiki::publish(
            data,
            "松林改造",
            "改造反馈",
            vec![wiki::original(&a, A), wiki::original(&b, reply)],
        );
        let r = lookup(&f);
        assert!(r.trace.unwrap().lookup.unwrap().via_wiki);
        assert_eq!(r.sources.len(), 2);
        assert!(r.text.contains("次年停用"));
        let toggled = crate::space_rules::save(
            data,
            "managed:inbox",
            cfg.revision,
            Rules {
                wiki: false,
                ..rules()
            },
        )
        .unwrap();
        assert_eq!(lookup(&f).sources.len(), 1);
        crate::space_rules::save(data, "managed:inbox", toggled.revision, rules()).unwrap();
        wiki::authorize(data, vec![a.id]);
        assert_eq!(lookup(&f).sources.len(), 1);
    }
}

#[test]
fn harmless_visual_metadata_does_not_mask_qualifiers_or_identifiers() {
    let project="项目：青禾展览\n项目编号：EX-12\n负责人：许青（U-03）\n海报配色：亚麻灰\n门票材质：铜版纸\n主标题字体：宋体\n预算：900元";
    let f = Fixture::new();
    f.add("策展.md", project);
    f.add("成员.md", PERSON);
    let r = f.query("青禾展览负责人在哪里工作？").unwrap();
    assert!(r.text.contains("白鹭社"));
    assert_eq!(r.trace.unwrap().lookup.unwrap().outcome, "complete");
    for field in [
        "现任负责人：周月",
        "替换配色：张三",
        "海报配色：负责人改为王兰",
        "新版预算：80元",
        "旧版材质：白纸",
        "字体：未定",
        "任职条件：仅去年",
        "封面色：蓝（U-52）",
        "图案：已失效",
        "配色：颜色更正",
        "预算：30元",
        "项目编号：PO-03",
    ] {
        assert!(
            Note::parse(&format!("{project}\n{field}"), Kind::Project).is_none(),
            "{field}"
        );
    }
}

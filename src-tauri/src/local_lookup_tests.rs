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
        let turn = assistant::begin_with_sources(
            dir,
            assistant::GENERAL_OWNER,
            &c.id,
            c.revision,
            q,
            None,
            None,
            "q",
            "hybrid",
            Some(sel),
            Some(WebAccess::LocalOnly),
        )?;
        super::super::general(None, &self.state, &turn, "q", "hybrid", &Default::default()).await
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

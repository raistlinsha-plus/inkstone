use super::*;
use crate::{credentials, evaluation_v086, library};

fn state(path: &std::path::Path) -> AppState {
    evaluation_v086::isolated_state(
        path,
        Default::default(),
        credentials::CredentialReader::default(),
    )
    .unwrap()
}

fn index(s: &AppState, title: &str, text: &str) -> (Workspace, library::Document) {
    let doc = library::create_document(&s.data_dir, "inbox", title, text).unwrap();
    let ws = crate::documents::library_workspace(&s.data_dir, "inbox").unwrap();
    let path = ws.root.join(&doc.path);
    let current = std::fs::read_to_string(path).unwrap();
    let mut conn = db::open(&ws.db).unwrap();
    db::index_text(
        &mut conn,
        &doc.path,
        &crate::files::hash(&current),
        &db::local_chunks(&current, &doc.path, 160),
    )
    .unwrap();
    (ws, doc)
}

#[test]
fn titles_narrow_the_current_selection_and_never_grant_another_file() {
    let docs = vec![
        ("aa".into(), "栖霞展厅申请流程.md".into()),
        ("bb".into(), "旧稿.md".into()),
        ("cc".into(), "同音读物.pdf".into()),
    ];
    assert_eq!(
        selected_ids("栖霞展厅申请流程里有几个步骤？", &docs).unwrap(),
        ["aa"]
    );
    assert_eq!(
        selected_ids("对照《旧稿》和《栖霞展厅申请流程》", &docs).unwrap(),
        ["bb", "aa"]
    );
    assert!(selected_ids("排除《旧稿》", &docs).is_err());
    assert!(selected_ids("仅依据《未选材料》", &docs).is_err());
    let same = vec![
        ("a".into(), "课程.md".into()),
        ("b".into(), "课程.pdf".into()),
    ];
    assert!(selected_ids("请概括《课程》", &same).is_err());
}

#[test]
fn long_input_uses_verified_boundaries_and_reaches_the_end() {
    let body = format!(
        "{}\n末行：PZ-221 才是正式批次。",
        "PZ-2210 旧条目，本期不再采用。\n".repeat(1100)
    );
    let parts = selected_parts("PZ-221 的结论？", "批次.md", &body, 500);
    assert!(parts[0].0.contains("才是正式批次"));
    assert!(parts[0].1 <= 1102 && parts[0].2 == 1102);
    assert!(exact("序号为pz-221。", "pz-221"));
    for text in ["PZ-221-A", "XPZ-221", "PZ-2218", "PZ-221_old"] {
        assert!(!exact(text, "pz-221"));
    }
    assert!(
        literal_gap("查 PZ-221 和 XY-503", ["PZ-221 在这里"].into_iter())
            .unwrap()
            .contains("xy-503")
    );
}

#[test]
fn scope_and_active_row_are_rechecked_even_without_a_content_edit() {
    let temp = tempfile::tempdir().unwrap();
    let s = state(temp.path());
    let (ws, a) = index(&s, "春展方案.md", "展品编号 WK-8201 由雨荷组保管。");
    index(&s, "无关附件.md", "展品编号 WK-8201-B 是其他批次。");
    let plan = direct(&s, &ws, "WK-8201 的保管方是谁？", 4096, false)
        .unwrap()
        .unwrap();
    assert!(plan.gap.is_none());
    assert_eq!(plan.sources.len(), 1);
    assert_eq!(plan.sources[0].document_id.as_deref(), Some(a.id.as_str()));
    assert!(crate::sources_current(&s, &ws, &plan.sources));
    db::open(&ws.db)
        .unwrap()
        .execute("DELETE FROM chunks WHERE id=?", [plan.sources[0].id])
        .unwrap();
    assert!(!crate::sources_current(&s, &ws, &plan.sources));
    assert!(direct(&s, &ws, "WK-8201 的保管方是谁？", 4096, false)
        .unwrap()
        .unwrap()
        .gap
        .is_some());
}

#[test]
fn comparison_admits_both_titles_or_neither_and_honours_strict_ranking() {
    let temp = tempfile::tempdir().unwrap();
    let s = state(temp.path());
    let (ws, _) = index(&s, "配方记录甲.md", &"甲类颗粒以蓝色标识。\n\n".repeat(60));
    index(&s, "配方记录乙.md", "乙类颗粒以红色标识。");
    let q = "比较《配方记录甲》和《配方记录乙》";
    let read = |budget, strict| direct(&s, &ws, q, budget, strict).unwrap().unwrap();
    let plan = read(5000, false);
    assert!(plan.gap.is_none());
    assert_ne!(plan.sources[0].path, plan.sources[1].path);
    assert!(read(110, false).sources.is_empty());
    assert!(read(5000, true).sources.is_empty());
    assert!(direct(&s, &ws, "为什么很多产品采用纸盒包装？", 5000, false)
        .unwrap()
        .is_none());
}

#[test]
fn location_near_matches_cannot_exhaust_the_exact_lookup_window() {
    let temp = tempfile::tempdir().unwrap();
    let s = state(temp.path());
    let body = format!(
        "{}\n\nZB-730 是正式批次。",
        "ZB-7300 未通过。\n\n".repeat(700)
    );
    let (ws, _) = index(&s, "装配记录.md", &body);
    for q in ["ZB-730 是哪个批次？", "根据《装配记录》查 ZB-730"] {
        let plan = direct(&s, &ws, q, 5000, false).unwrap().unwrap();
        assert!(
            plan.sources.iter().any(|h| h.text.contains("正式批次")),
            "{:?}",
            plan.gap
        );
    }
}

#[test]
fn markdown_repair_returns_only_quoted_inputs_and_checked_math() {
    let sources = [(1, "甲方的库存为15件。"), (2, "乙方的库存为9件。")];
    let fixed = grouped_result(
        "甲方与乙方的库存合计多少件？",
        &sources,
        &["甲记录", "乙记录"],
    )
    .unwrap();
    for part in [
        "= 24",
        "甲记录 [1]",
        "乙记录 [2]",
        "库存为15件",
        "库存为9件",
    ] {
        assert!(fixed.contains(part), "{fixed}");
    }
    assert!(!fixed.contains("|---"));
}

#[test]
fn paraphrases_require_independent_evidence() {
    assert_eq!(
        paraphrase_score("谁负责？经办、联系、承办、负责", "经办人也是负责人"),
        1
    );
    assert!(
        paraphrase_score(
            "谁负责申请？最晚何时交给审核人？",
            "联系人负责办理，审批截止时间见附件。"
        ) >= 3
    );
}

#[test]
fn a_work_mentioned_in_the_text_is_not_a_file_scope() {
    let temp = tempfile::tempdir().unwrap();
    let s = state(temp.path());
    let (ws, doc) = index(
        &s,
        "东园笔记.md",
        "作者提到《溪山行旅图》，并记录了观看的感受。",
    );
    index(&s, "溪山行旅图.md", "作者没有留下附注。");
    let plan = direct(&s, &ws, "哪篇笔记提到了《溪山行旅图》？", 4096, false)
        .unwrap()
        .unwrap();
    assert!(plan.gap.is_none());
    assert_eq!(plan.sources[0].document_id.as_ref(), Some(&doc.id));
}

#[test]
fn overview_budget_is_spent_on_body_text_before_markdown_headings() {
    let temp = tempfile::tempdir().unwrap();
    let s = state(temp.path());
    let (ws, _) = index(&s, "第一道作业.md", "# 第一道作业\n\n已完成织物染色。");
    index(&s, "第二道作业.md", "# 第二道作业\n\n已完成第二次水洗。");
    let plan = direct(&s, &ws, "概括这个空间的各道作业。", 4096, false)
        .unwrap()
        .unwrap();
    assert_ne!(plan.sources[0].path, plan.sources[1].path);
    assert!(plan
        .sources
        .iter()
        .take(2)
        .all(|s| s.text.contains("已完成")));
}

#[test]
fn a_shared_subject_must_be_in_two_distinct_bodies() {
    let mut a =
        super::super::explicit_passage("a", "a", "h", 1, 1, "飞燕书屋的年卡可进入自习室。".into());
    let b =
        super::super::explicit_passage("b", "b", "h", 1, 1, "飞燕书屋会员申请日期为周一。".into());
    let question = "飞燕书屋的年卡能用在哪？什么时候能申请？";
    assert_eq!(
        shared_subject(question, &[a.clone(), b.clone()]).as_deref(),
        Some("飞燕书屋")
    );
    a.path.clone_from(&b.path);
    assert_eq!(shared_subject(question, &[a, b]), None);
}

#[test]
fn scope_exclusion_checks_wording_before_matching_any_title() {
    for question in [
        "不要读取《展览通知001》", "请勿 使用 《通告》", "请忽略 《通知》", "请勿：阅读《通知》",
        "ignore:《通知》", "EXCLUDE《通知》", "don't read ‘A.md’", "跳过 A", "《通知》除外", "不要用第一篇",
    ] {
        assert!(excluded(question), "{question}");
    }
    for question in ["不要联网，只读《条款》", "不使用常识，参考《资料》", "不要使用网页", "请阅读《展览通知001》"] {
        assert!(!excluded(question), "{question}");
    }
}

//! Instructions for a direct conversation. Only derived calendar values
//! (never raw user input) can become part of the system message.
use chrono::{Datelike, NaiveDate};

const BASE: &str = "你是砚台 AI 助手。直接完成当前请求，先给有用的答案，再按需展开。用户指定的语言优先，其次是已确认的偏好，否则沿用提问语言。简单问题简短作答，严格遵守字数、句数和格式，只要结果时不加前言、过程或核对说明。用清晰的 Markdown，不输出 HTML 或远程图片。\n本轮没有可引用的网页证据。一般知识可直接回答；区别已知事实、估算与个人判断，不编造来源或声称已执行操作。缺少非关键条件时说明合理假设并继续。涉及未提供的私人资料时，只追问必要信息。";
const EDIT: &str = "你是写作编辑，依据用户提供的材料完成当前委托。只输出用户要求的成品，不附核对说明、修改理由或字数统计。按原意保留专名、动作、时间和地点。区分开始时间、截止时间与之后进行的动作。严格遵守本轮语言、篇幅和格式要求。";
const HISTORY: &str = "\n只沿用与当前任务有关的上下文。修改时保留仍有效的要求，新要求优先。上轮回答不是已核验的事实。用户指定轮次或选项时，按给定轮次、原名和顺序定位。";

pub(super) fn compose(request: &str, has_history: bool, revision: bool) -> String {
    let mut system = String::from(if revision { EDIT } else { BASE });
    if !revision && request.chars().count()<900 && !super::transforms_text(request) &&
        ["对比","比较","分支","矩阵","路线","分层","架构","流程","优先级","步骤","compare","workflow","matrix","architecture","branches"].iter().any(|k|request.to_lowercase().contains(k)) {
        system.push_str(crate::providers::VISUAL_HINT);
    }
    if has_history {
        system.push_str(HISTORY);
    }
    let has = |terms: &[&str]| terms.iter().any(|term| request.contains(term));
    if has(&[
        "简述",
        "简要",
        "简短",
        "概括",
        "总结一下",
        "briefly",
        "in brief",
    ]) {
        system.push_str("\n简述或概括默认只写一段，控制在 150 字以内，不加小标题、扩展背景或例子。用户有具体篇幅要求时按用户要求。");
    }
    if revision || super::transforms_text(request) {
        system.push_str("\n直接给出成品。翻译或改写默认只给一版，不加解释、原文或备选说法。保留日期、动作、主体与限制，不擅加承诺。");
        return system;
    }
    if has(&["通知", "拟一", "写一", "便条", "邮件", "write a", "draft a"]) {
        system.push_str(
            "\n写作时核对受众、日期、动作和负责人，不扩大适用范围，不擅加物品、原因或承诺。",
        );
    }
    if has(&[
        "比较", "对比", "比对", "分档", "对照", "区别", "compare", "contrast",
    ]) {
        system.push_str("\n比较时先给出共同尺度，再逐项列出差异和支撑判断的具体例子。跨体系的类比说明依据及局限，不能仅凭名称认定等价。");
    }
    if has(&[
        "排名",
        "排序",
        "排行",
        "最接近",
        "最相近",
        "最靠近",
        "rank ",
        "nearest",
        "closest",
    ]) {
        system.push_str("\n排名或匹配要说明范围、口径和单位，覆盖每一项，用紧凑表格给出数值并核对顺序。求最接近项时在完整候选集中逐行取绝对差最小者，列出差值。近似数据注明精度，不能混用不同口径。");
    }
    if has(&[
        "规划",
        "安排",
        "行程",
        "攻略",
        "路线",
        "计划",
        "出发",
        "itinerary",
        "plan ",
        "schedule",
    ]) {
        system.push_str("\n规划时区分硬约束与可选项，先给首选方案，再分阶段写清时间、衔接和可执行步骤。核对出发和抵达各自的时间窗口，区分出发日和抵达日，留出缓冲，标明仍需确认的动态信息。交通方案须把用户要求的到达时段当作到达限制，考虑跨日和时差；未查到实际班次时只给建议时段与预留时间，不许声称已确认有票或保证可衔接。");
        let dates = calendar(request);
        if !dates.is_empty() {
            system.push_str("\n本机公历核算（省略年份时按前一个明确年份计算）：");
            system.push_str(&dates.join("、"));
            system.push_str("。星期与日期冲突时，简要指出并优先按日期继续方案。");
        }
    }
    if has(&[
        "公式",
        "函数",
        "代码",
        "换算",
        "计算",
        "function ",
        "formula ",
    ]) {
        system.push_str("\n核对计算、单位、边界值、类型与空值，按需给可验证示例。");
    }
    system
}

/// Reinforce an implicit format only for short, unambiguous requests. Longer
/// briefs and explicit formats take precedence over these defaults.
pub(super) fn delivery_hint(request: &str) -> &'static str {
    let has = |terms: &[&str]| terms.iter().any(|term| request.contains(term));
    if has(&["旅行攻略", "旅游攻略", "行程规划", "行程安排"])
        && has(&["出发", "返程", "回程"])
        && !super::transforms_text(request)
        && !has(&[
            "只给",
            "只要",
            "翻译",
            "字内",
            "仅输出",
            "只输出",
            "一句",
            "简述",
        ])
    {
        return "\n\n请明确标出实际出发和回到出发地的日期及时段，区分出发、转机、抵达三者。按日期核对星期，列出所有必选地点；未核实的航班或班次仅给可选时间窗口。";
    }
    if request.chars().count() > 80
        || request.chars().any(|c| c.is_numeric())
        || has(&[
            "字", "句", "段", "分行", "条", "点", "版", "列", "种", "分成", "分别", "详细", "展开",
            "对比", "比较", "表格", "代码", "格式", "json", "markdown", "英文", "英语", "标题",
            "多种", "提纲", "要求",
        ])
    {
        return "";
    }
    if has(&["简述", "简要", "概括一下", "总结一下"]) {
        return "\n\n请直接用一段话回答，不超过 120 字，不分点、不加标题。";
    }
    if has(&["改写得", "换个说法", "说得礼貌", "说得客气"]) {
        return "\n\n只输出改写后的一版正文。";
    }
    ""
}

// Preserve the return window as a constraint on arrival. Keep the user's
// exact clause in their message only, never in the system instructions.
pub(super) fn return_window(request: &str) -> Option<&str> {
    if !request.contains("出发")
        || !["攻略", "旅行", "行程", "旅游"]
            .iter()
            .any(|w| request.contains(w))
        || super::transforms_text(request)
    {
        return None;
    }
    let after = request.split_once("出发")?.1;
    after
        .split(['，', '；', '。', ';', ',', '\n'])
        .map(str::trim)
        .find(|part| {
            part.chars().count() <= 90
                && part.contains(['日', '号'])
                && part.contains(['回', '返'])
                && !part.contains("返程出发")
                && !part.contains("起飞")
                && !part.contains("回程")
                && !part.contains("返程")
                && !part.contains("返回航班")
        })
}

fn calendar(input: &str) -> Vec<String> {
    let mut dates = Vec::new();
    let mut year = None;
    let mut rest = input;
    // Read complete digit runs so a suffix of an identifier cannot be a year.
    fn digits(s: &str) -> (&str, &str) {
        s.split_at(s.bytes().take_while(u8::is_ascii_digit).count())
    }
    while dates.len() < 12 {
        let Some(i) = rest.find(|c: char| c.is_ascii_digit()) else {
            break;
        };
        let (number, tail) = digits(&rest[i..]);
        rest = tail;
        let (month, day_text, chinese) = if let Some(after) = tail.strip_prefix('年') {
            year = number
                .parse::<i32>()
                .ok()
                .filter(|n| (1000..=9999).contains(n) && number.len() == 4);
            rest = after;
            continue;
        } else if let Some(day) = tail.strip_prefix('月') {
            (number, day, true)
        } else if number.len() == 4 && tail.starts_with('-') {
            let (m, t) = digits(&tail[1..]);
            let Some(day) = t.strip_prefix('-') else {
                continue;
            };
            year = number.parse::<i32>().ok().filter(|n| *n >= 1000);
            (m, day, false)
        } else {
            continue;
        };
        let (day, suffix) = digits(day_text);
        if month.len() > 2 || day.len() > 2 || (chinese && !suffix.starts_with(['日', '号'])) {
            continue;
        }
        let (Some(y), Ok(m), Ok(d)) = (year, month.parse(), day.parse()) else {
            continue;
        };
        rest = suffix;
        let label = if let Some(date) = NaiveDate::from_ymd_opt(y, m, d) {
            let weekday = ["一", "二", "三", "四", "五", "六", "日"]
                [date.weekday().num_days_from_monday() as usize];
            format!("{date} 周{weekday}")
        } else {
            format!("{y}-{m:02}-{d:02} 日期无效")
        };
        if !dates.contains(&label) {
            dates.push(label);
        }
    }
    dates
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delivery_defaults_yield_to_user_formats() {
        assert!(!delivery_hint("简述火山的成因。").is_empty());
        assert!(!delivery_hint("简述平行光的特性。").is_empty());
        assert!(delivery_hint("从杭州出发去上海的旅游攻略").contains("抵达"));
        assert_eq!(delivery_hint("翻译从杭州出发的旅游攻略"), "");
        for q in [
            "简述三个要点",
            "请简要列一个表格",
            "用 500 字总结一下",
            "概括一下，按两段写",
            "用英文简述",
        ] {
            assert_eq!(delivery_hint(q), "");
        }
    }

    #[test]
    fn return_dates_are_arrival_constraints_only_for_trips() {
        assert_eq!(
            return_window("5月3日从南京出发；5月8日晚或9号早回南京。设计旅游攻略。"),
            Some("5月8日晚或9号早回南京")
        );
        assert_eq!(return_window("3日出发，8日返程起飞。设计旅游攻略。"), None);
        assert_eq!(return_window("翻译这份行程。3日出发，8号回家"), None);
    }

    #[test]
    fn calendar_uses_explicit_years_and_validates_leap_days() {
        assert_eq!(
            calendar("2027年7月15日晚上（周五）或7月16日早上，7月25日晚或7月26日早上"),
            [
                "2027-07-15 周四",
                "2027-07-16 周五",
                "2027-07-25 周日",
                "2027-07-26 周一"
            ]
        );
        assert_eq!(
            calendar("2028-02-29 与 2029年2月29号"),
            ["2028-02-29 周二", "2029-02-29 日期无效"]
        );
        assert!(calendar("7月15日 12027年7月16日 2001-99-1005").is_empty());
    }

    #[test]
    fn only_task_relevant_hints_and_computed_dates_are_added() {
        assert_eq!(compose("什么是涡流？", false, false), BASE);
        let schedule = compose("写一份 2028-02-29 的行程规划。私有标记", true, false);
        assert!(schedule.contains("2028-02-29 周二") && schedule.contains(HISTORY));
        assert!(!schedule.contains("私有标记"));
        assert!(!compose("翻译一份2028年2月29日的行程安排", false, false).contains("本机公历"));
        assert!(compose("对比几个方案并排序", false, false).contains("共同尺度"));
    }
}

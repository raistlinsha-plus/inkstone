//! Local decision lookup. A recognized question alone is not a fact. Match a
//! complete short record, then follow its exact sample/review/meeting ID once.
//! A published topic can point at evidence, never supply a generated answer.
use super::*;

#[derive(Debug)]
pub(super) struct Query {
    project: String,
    code: Option<String>,
    object: Option<String>,
    reviewer: Option<String>,
}

fn safe(s: &str) -> bool {
    plain(s)
        && ![
            "不要",
            "不查",
            "只看",
            "仅用",
            "忽略",
            "排除",
            "去年",
            "此前",
            "截至",
            "过去",
            "上次",
            "假设",
            "翻译",
            "请写",
            "文档",
            "文件",
            "选择的",
            "所选",
            "只查",
        ]
        .iter()
        .any(|x| s.contains(x))
}

// Consume the complete question. Never discard a filter or a second request.
pub(super) fn query(q: &str) -> Option<Query> {
    if q.len() > 480 || q.contains(['\n', '\r']) {
        return None;
    }
    let short_question = q.trim().ends_with(['？', '?']);
    let q = q.trim().trim_end_matches(['。', '？', '?']);
    let q = q.strip_prefix("请问").unwrap_or(q).trim();
    let q = ["分别是什么", "分别有哪些", "是什么", "有哪些", "是什么原因"]
        .iter()
        .find_map(|w| q.strip_suffix(w))
        .or_else(|| short_question.then_some(q))?;
    let q = ["反对理由", "反对意见", "异议", "反方意见"]
        .iter()
        .find_map(|w| q.strip_suffix(w))?;
    let (support, reviewer) = q.rsplit_once(['和', '与', '及', '、'])?;
    let reviewer = reviewer.trim().trim_end_matches('的');
    let reviewer = (!reviewer.is_empty()).then_some(reviewer);
    if reviewer.is_some_and(|s| !safe(s) || s.chars().count() > 18) {
        return None;
    }
    let (project, object) = if let Some((project, object)) = support.split_once("选用") {
        (project, object.strip_suffix("理由")?.trim_end_matches('的'))
    } else {
        (
            [
                "评审的支持理由",
                "评审的赞成理由",
                "选型理由",
                "决策理由",
                "支持理由",
                "采纳理由",
                "赞成理由",
                "通过理由",
            ]
            .iter()
            .find_map(|suffix| support.strip_suffix(suffix))?,
            "",
        )
    };
    let (project, code) = identity(project.trim_end_matches('的').trim())?;
    if project.chars().count() < 2 || !safe(project) || !object.is_empty() && !safe(object) {
        return None;
    }
    Some(Query {
        project: project.into(),
        code: code.map(str::to_owned),
        object: (!object.is_empty()).then(|| object.into()),
        reviewer: reviewer.map(str::to_owned),
    })
}

#[derive(Default)]
struct Record<'a> {
    project: Option<&'a str>,
    code: Option<&'a str>,
    object: Option<&'a str>,
    reviewer: Option<&'a str>,
    support: Option<&'a str>,
    against: Option<&'a str>,
}

// Only one complete attribution, one action and one explicit ID. Never pick
// a sentence out of a longer narrative or assign quoted/conditional claims.
fn narrative(line: &str) -> Option<Record<'_>> {
    if line.trim().contains(['\r', '\n']) {
        return None;
    }
    let (head, tail) = line.trim().trim_end_matches('。').split_once(['，', ','])?;
    let head = head.trim();
    let tail = tail.trim();
    let speaker = |label: &str| {
        plain(label)
            && label.chars().count() >= 2
            && !label.ends_with([
                '未', '不', '无', '没', '非', '曾', '拟', '将', '欲', '若', '又', '已', '仅', '否',
                '正', '或',
            ])
            && !label.contains(['(', ')', '（', '）'])
            && ![
                "从未",
                "并不",
                "尚不",
                "不再",
                "不曾",
                "否决",
                "假如",
                "如果",
                "据说",
                "传闻",
                "未曾",
                "没有",
                "未在",
                "不是",
                "否认",
                "此前",
                "去年",
                "撤回",
                "曾经",
                "并未",
                "可能",
                "不在",
                "旧版",
                "并非",
                "尚未",
                "假设",
                "已取消",
            ]
            .iter()
            .any(|s| label.contains(s))
    };
    let reason = |text: &str| {
        plain(text)
            && ![
                "已更改",
                "已改为",
                "作废",
                "取消",
                "撤回",
                "撤销",
                "更正",
                "假设",
                "改为",
                "据说",
                "尚待",
                "不再反对",
                "并非因为",
                "若是",
                "并未",
                "并非",
                "另一个",
                "反对",
                "通过了",
                "采用了",
            ]
            .iter()
            .any(|s| text.contains(s))
    };
    if let Some(project) = [
        "复盘会上",
        "评审会上",
        "讨论会上",
        "论证会上",
        "项目会上",
        "会议上",
        "会上",
    ]
    .iter()
    .find_map(|ending| head.strip_suffix(ending))
    {
        let project = project
            .strip_prefix('在')?
            .trim()
            .trim_end_matches('的')
            .trim();
        let decision = [
            "大家",
            "委员会",
            "评审组",
            "项目组",
            "会议",
            "与会者",
            "我们",
            "最终",
            "一致",
        ]
        .iter()
        .find_map(|word| tail.strip_prefix(word))
        .unwrap_or(tail)
        .trim();
        let action = ["采用了", "采纳了", "选择了", "通过了", "选用了", "批准了"]
            .iter()
            .find_map(|verb| decision.strip_prefix(verb))?;
        let (code, why) = action.split_once(['，', ','])?;
        let why = [
            "因为",
            "理由是",
            "原因是",
            "考虑到",
            "主要因为",
            "主要是因为",
        ]
        .iter()
        .find_map(|word| why.trim().strip_prefix(word))?
        .trim();
        if speaker(project) && reason(why) {
            return Some(Record {
                project: Some(project),
                code: Some(code.trim()),
                support: Some(why),
                ..Default::default()
            });
        }
    } else {
        let reviewer = [
            "来信提到",
            "来信指出",
            "来函表示",
            "回函表示",
            "来信表示",
            "提出异议",
            "指出",
            "表示",
            "认为",
            "反馈",
        ]
        .iter()
        .find_map(|ending| head.strip_suffix(ending))?
        .trim();
        let cause = ["因为", "由于", "因"]
            .iter()
            .find_map(|start| tail.strip_prefix(start))?;
        let (why, code) = cause.split_once("而反对")?;
        if speaker(reviewer) && reason(why.trim()) {
            return Some(Record {
                reviewer: Some(reviewer),
                code: Some(code.trim()),
                against: Some(why.trim()),
                ..Default::default()
            });
        }
    }
    None
}

// Unknown or repeated fields may introduce a qualification, correction or a
// second subject. Don't mine selected lines from a longer, unparsed document.
fn fields(body: &str) -> Option<Record<'_>> {
    let mut record = Record::default();
    for (i, line) in body.trim_end().lines().enumerate() {
        let line = line
            .trim()
            .trim_start_matches('#')
            .trim()
            .trim_end_matches('。');
        if line.is_empty() {
            continue;
        }
        let line = if i == 0 {
            if let Some((project, rest)) = [
                "的评审通过了编号为",
                "的会议通过了编号为",
                "的评审采纳了编号为",
            ]
            .iter()
            .find_map(|s| line.split_once(s))
            {
                let (code, rest) = rest.split_once('的')?;
                let (object, rest) = rest.split_once('。')?;
                record.project = Some(project.trim());
                record.code = Some(code.trim());
                record.object = Some(object.trim());
                rest
            } else if let Some((head, rest)) = line.split_once("的意见记录。") {
                let (reviewer, code) = head.rsplit_once('对')?;
                record.reviewer = Some(reviewer.trim());
                record.code = Some(code.trim());
                rest
            } else {
                line
            }
        } else {
            line
        };
        let (key, value) = pair(line)?;
        if !plain(value) {
            return None;
        }
        let slot = match key.as_str() {
            "项目" | "项目名称" => &mut record.project,
            "评审编号" | "会议编号" | "样本编号" | "方案编号" => &mut record.code,
            "评审对象" | "选用对象" => &mut record.object,
            "反对方" | "异议方" | "反馈方" => &mut record.reviewer,
            "选用理由" | "支持理由" | "赞成理由" | "通过理由" | "采纳理由" | "选型理由"
            | "决策理由" => &mut record.support,
            "反对理由" | "反对意见" | "异议" | "反方意见" => &mut record.against,
            _ => return None,
        };
        if slot.replace(value).is_some() {
            return None;
        }
    }
    Some(record)
}

fn record(body: &str) -> Option<Record<'_>> {
    let mut record = fields(body).or_else(|| narrative(body))?;
    // Match the graph ID contract, including the required letter and digit.
    let code = record.code?;
    let check = format!("x({code})");
    if identity(&check)? != ("x", Some(code)) {
        return None;
    }
    if record.project.is_some_and(|s| !plain(s))
        || record.reviewer.is_some_and(|s| !plain(s))
        || record.object.is_some_and(|s| !plain(s))
    {
        return None;
    }
    // A status or an empty placeholder is not an objection. Retain the
    // other side, if present, and keep the gap visible to the reader.
    for reason in [&mut record.support, &mut record.against] {
        if reason.is_some_and(|v| {
            matches!(
                v,
                "无" | "无异议"
                    | "没有"
                    | "待定"
                    | "未填"
                    | "不详"
                    | "未记录"
                    | "尚无"
                    | "未知"
                    | "待补充"
                    | "未提供"
            ) || [
                "暂无",
                "待确认",
                "待核对",
                "待核实",
                "已撤回",
                "已作废",
                "已撤销",
                "已失效",
            ]
            .iter()
            .any(|word| v.contains(word))
        }) {
            *reason = None;
        }
    }
    if record.support.is_none() && record.against.is_none() {
        return None;
    }
    Some(record)
}

fn note(body: &str) -> Option<Note> {
    record(body)?;
    Some(Note {
        body: body.lines().map(str::to_owned).collect(),
        ..Default::default()
    })
}

fn cite(note: &Note, index: usize) -> SearchResult {
    let mut hit = note.cite(&[], index);
    hit.text = note.body.join("\n");
    hit.end_line = note.body.len();
    hit
}

fn result(
    text: String,
    hits: Vec<SearchResult>,
    outcome: &'static str,
    steps: usize,
    via_wiki: bool,
) -> Option<Found> {
    Some(Found {
        text,
        hits,
        mode: "local-decision",
        certain: outcome == "complete",
        outcome,
        steps,
        via_wiki,
    })
}

impl Query {
    fn project_matches(&self, r: &Record) -> bool {
        r.project == Some(self.project.as_str())
            && self.code.as_deref().is_none_or(|id| r.code == Some(id))
            && self
                .object
                .as_deref()
                .is_none_or(|item| r.object == Some(item))
    }
    fn opponent_matches(&self, r: &Record) -> bool {
        self.reviewer
            .as_deref()
            .is_none_or(|party| r.reviewer == Some(party))
            && r.against.is_some()
    }
}

const LIMIT_HINT: &str = "候选资料超过本轮上限，已停止核对。可以先选中相关评审记录再问一次吗？";

pub(super) fn read(reader: &Reader, query: &Query, wiki: bool) -> Result<Option<Found>, String> {
    let Some(primary) = reader.candidates(&query.project, &query.project, &[], note)? else {
        return Ok(result(LIMIT_HINT.into(), vec![], "limit", 0, false));
    };
    let mut anchors = primary.iter().filter(|n| {
        record(&n.body.join("\n")).is_some_and(|r| query.project_matches(&r) && r.support.is_some())
    });
    let Some(anchor) = anchors.next() else {
        // Unstructured notes still deserve the regular reader when enabled.
        if crate::chat_runs::settings(reader.state)?.chat.enabled {
            return Ok(None);
        }
        return Ok(result(
            "没有找到带编号的支持理由。能选中对应的评审记录吗？".into(),
            vec![],
            "missing",
            0,
            false,
        ));
    };
    if anchors.next().is_some() {
        return Ok(result("有多份符合条件的评审记录。要核对哪一份？请选中记录或在项目名后加上编号，例如「青禾（R-02）」。".into(),vec![],"ambiguous",0,false));
    }
    let body = anchor.body.join("\n");
    let first = record(&body).ok_or(CHANGED)?;
    let id = first.code.ok_or(CHANGED)?;
    let support = first.support.ok_or(CHANGED)?;
    let mut hits = vec![cite(anchor, 0)];
    let mut text = format!("**{} · {id}**\n\n- 支持理由：{support} [1]", query.project);
    if query.opponent_matches(&first) {
        text.push_str(&format!(
            "\n- 反对意见：{} [1]",
            first.against.ok_or(CHANGED)?
        ));
        return Ok(result(text, hits, "complete", 0, false));
    }
    // No wiki recall for an explicit selection. Do not silently expand it to
    // the project, even if a topic happens to include the selected source.
    if crate::chat_runs::cancel(reader.state).load(Ordering::SeqCst) {
        return Err("本机查找已停止".into());
    }
    let related = if wiki {
        crate::wiki::recall(&reader.state.data_dir, reader.ws, &query.project, None)?
    } else {
        vec![]
    };
    // Verify the exact ID even when the topic already found an opinion. A
    // collision elsewhere in the authorized set must defeat the join.
    let paths = related
        .iter()
        .filter(|h| h.text.contains(id))
        .take(reader.cap)
        .map(|h| h.path.as_str())
        .collect::<Vec<_>>();
    let Some(matching) = reader.candidates(id, id, &paths, note)? else {
        text.push_str("\n\n");
        text.push_str(LIMIT_HINT);
        return Ok(result(text, hits, "limit", 1, false));
    };
    let mut opposition = None;
    for n in &matching {
        if n.id == anchor.id {
            continue;
        }
        let body = n.body.join("\n");
        let r = record(&body).ok_or(CHANGED)?;
        if r.code != Some(id) {
            continue;
        }
        let conflict = r.project.is_some_and(|p| p != query.project)
            || r.support.is_some()
            || r.object.zip(first.object).is_some_and(|(a, b)| a != b);
        if conflict || query.opponent_matches(&r) && opposition.is_some() {
            text.push_str("\n\n该编号对应多条记录，未合并反方意见。要核对哪份意见？请选中本次评审和对应的反馈。");
            return Ok(result(text, hits, "ambiguous", 1, false));
        }
        if query.opponent_matches(&r) {
            opposition = Some((n, r.against.ok_or(CHANGED)?.to_owned()))
        }
    }
    let Some((opinion, reason)) = opposition else {
        text.push_str("\n\n当前范围内未找到编号一致的反对意见。能选中对应的意见记录吗？");
        return Ok(result(text, hits, "partial", 1, false));
    };
    let via_wiki = related
        .iter()
        .filter(|h| h.text.contains(id))
        .take(reader.cap)
        .any(|h| {
            h.document_id.as_ref() == Some(&opinion.id)
                && h.hash == opinion.hash
                && h.text.contains(id)
                && h.text.contains(&reason)
        });
    let mut proof = cite(opinion, 1);
    if via_wiki {
        proof.match_kind = "local-lookup-wiki".into()
    }
    hits.push(proof);
    text.push_str(&format!("\n- 反对意见：{reason} [2]"));
    Ok(result(text, hits, "complete", 1, via_wiki))
}

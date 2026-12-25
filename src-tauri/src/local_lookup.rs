//! A project lookup with at most two bounded follow-up reads. No graph, model, content
//! cache or write. Ambiguous IDs are never joined, even for one namesake.
use super::*;
use crate::graph::notation::{fen, identity};
use crate::{assistant_sources::Selection, models::Workspace, space_rules::Rules};
use rusqlite::{params, Connection};
use std::collections::HashMap;

#[path = "local_lookup_decision.rs"]
mod decision;
#[path = "local_lookup_follow.rs"]
mod follow;
use follow::{Kind, Plan};
const CHANGED: &str = "本轮资料或空间设置已改变，请重新提问。";
const LIMIT: usize = 12;

#[derive(Debug)]
enum Request {
    Link(Plan),
    Decision(decision::Query),
    Compare {
        columns: Vec<Column>,
        count: Option<usize>,
    },
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
enum Column {
    Budget,
    Owner,
    Progress,
    Deadline,
    Employer,
    Lead,
    Joined,
    Address,
}

impl Column {
    fn key(self, en: bool) -> &'static str {
        match (self, en) {
            (Self::Budget, false) => "预算",
            (Self::Budget, true) => "Budget",
            (Self::Owner, false) => "负责人",
            (Self::Owner, true) => "Owner",
            (Self::Progress, false) => "进度",
            (Self::Progress, true) => "Progress",
            (Self::Deadline, false) => "截止日期",
            (Self::Deadline, true) => "Deadline",
            (Self::Employer, false) => "任职于",
            (Self::Employer, true) => "Employer",
            (Self::Lead, false) => "领队",
            (Self::Lead, true) => "Team lead",
            (Self::Joined, false) => "加入过",
            (Self::Joined, true) => "Joined",
            (Self::Address, false) => "办公地址",
            (Self::Address, true) => "Office address",
        }
    }
    fn from(label: &str) -> Option<Self> {
        match label {
            "预算" | "budget" | "项目预算" => Some(Self::Budget),
            "负责人" | "owner" | "project owner" | "项目负责人" => Some(Self::Owner),
            "截止日期" | "deadline" | "到期日" => Some(Self::Deadline),
            "进度" | "progress" => Some(Self::Progress),
            "领队" | "带队人" | "team lead" => Some(Self::Lead),
            "加入" | "加入过" | "最近加入" | "joined" => Some(Self::Joined),
            "办公地点" | "工作地点" | "办公地址" | "工作地址" | "office address" => {
                Some(Self::Address)
            }
            "任职于" | "工作单位" | "单位" | "employer" | "works at" => {
                Some(Self::Employer)
            }
            _ => None,
        }
    }
}

fn request(q: &str) -> Option<Request> {
    if q.len() > 480 || q.contains(['《', '》', '“', '”', '"', '「', '」', '`', '\n', '/'])
    {
        return None;
    }
    let clean = q.trim().to_ascii_lowercase();
    let q = clean.trim_end_matches(['。', '?', '？', '.']);
    let q = q
        .strip_suffix("请找出判断依据")
        .or_else(|| q.strip_suffix("请给出依据"))
        .unwrap_or(q)
        .trim_end_matches(['。', '?', '？', '，', ',', ' ']);
    let q = q
        .strip_prefix("请问")
        .or_else(|| q.strip_prefix("请帮我查一下"))
        .or_else(|| q.strip_prefix("请帮我"))
        .unwrap_or(q)
        .trim();
    if let Some(plan) = follow::plan(q) {
        return Some(Request::Link(plan));
    }
    if !["比较", "对比", "列出", "对照", "汇总", "compare ", "list "]
        .iter()
        .any(|word| q.contains(word))
        || !(q.contains("项目") || q.contains("project"))
    {
        return None;
    }
    comparison_request(q)
}

// Consume the entire request. A scope restriction, unknown field or second
// question must survive routing instead of being silently discarded.
fn comparison_request(q: &str) -> Option<Request> {
    let mut columns = Vec::new();
    let mut count = None;
    let mut total = false;
    let mut rest = q;
    let cn = [
        "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二",
    ];
    while !rest.is_empty() {
        rest = rest.trim_start_matches(['、', '，', ',', '。', '？', '?', ' ', '.']);
        if rest.is_empty() {
            break;
        }
        if let Some(word) = rest
            .split_whitespace()
            .next()
            .filter(|w| w.starts_with(|c: char| c.is_ascii_alphabetic()))
        {
            let w = word.trim_end_matches([',', '?', '.']);
            match w {
                "please" | "compare" | "list" | "all" | "the" | "selected" | "projects"
                | "project" | "and" | "of" | "show" | "their" => (),
                "total" | "subtotal" => total = true,
                _ => {
                    let column =
                        Column::from(w.trim_end_matches('s')).or_else(|| Column::from(w))?;
                    if column == Column::Employer || columns.contains(&column) {
                        return None;
                    }
                    columns.push(column);
                }
            }
            rest = &rest[word.len()..];
            continue;
        }
        if let Some((number, tail)) = rest.split_once("个项目") {
            if let Some(n) = cn
                .iter()
                .position(|v| *v == number)
                .map(|i| i + 2)
                .or_else(|| {
                    if number == "两" {
                        Some(2)
                    } else {
                        number.parse::<usize>().ok()
                    }
                })
            {
                if !(2..=LIMIT).contains(&n) || count.replace(n).is_some() {
                    return None;
                }
                rest = tail;
                continue;
            }
        }
        if let Some((prefix, tail)) = rest.split_once(" projects") {
            if let Ok(n) = prefix.parse::<usize>() {
                if !(2..=LIMIT).contains(&n) || count.replace(n).is_some() {
                    return None;
                }
                rest = tail;
                continue;
            }
        }
        if let Some(c) = [
            Column::Owner,
            Column::Budget,
            Column::Progress,
            Column::Deadline,
        ]
        .into_iter()
        .find(|c| rest.starts_with(c.key(false)))
        {
            if !columns.contains(&c) {
                columns.push(c)
            }
            rest = &rest[c.key(false).len()..];
            continue;
        }
        if let Some(tail) = ["总额", "合计", "总计", "小计", "一共多少"]
            .iter()
            .find_map(|w| rest.strip_prefix(w))
        {
            total = true;
            rest = tail;
            continue;
        }
        // A request to keep the resulting table only exposes the save action.
        // Persistence must remain an explicit click.
        if let Some(tail) = ["以后", "下次", "之后"]
            .iter()
            .find_map(|w| rest.strip_prefix(w))
        {
            let tail = tail.trim_start_matches('我');
            let object = ["还要看", "还想看", "还要用", "还会看", "会用到"]
                .iter()
                .find_map(|w| tail.strip_prefix(w))?;
            if matches!(object, "这张表" | "这个表格" | "这张表格") {
                break;
            }
            return None;
        }
        rest = [
            "请",
            "比较",
            "一下",
            "对比",
            "对照",
            "列出",
            "汇总",
            "用表格",
            "做成表格",
            "当前空间",
            "本空间",
            "所选",
            "所有",
            "各个",
            "各",
            "这些",
            "项目",
            "的",
            "和",
            "与",
            "并计算",
            "并给出",
            "并告诉我",
            "告诉我",
        ]
        .iter()
        .find_map(|token| rest.strip_prefix(token))?;
    }
    (!columns.is_empty() && (!total || columns.contains(&Column::Budget)))
        .then_some(Request::Compare { columns, count })
}

#[tauri::command]
pub(crate) fn local_lookup_question(question: &str, gap_lookup: Option<bool>) -> bool {
    eligible(question, gap_lookup.unwrap_or(false))
}

pub(crate) fn eligible(q: &str, gaps: bool) -> bool {
    requested(q) || gaps && decision::query(q).is_some()
}

pub(crate) fn missing(q: &str) -> ChatResponse {
    let mut result = reading::blocked(
        if q.is_ascii() {
            "I could not verify this from indexed project notes. Check the selected sources and IDs, or connect a model to read less structured text."
        } else {
            "本轮资料中的项目记录不足以核实。可检查已选资料、索引和人员编号，或连接模型阅读其他格式的原文。"
        },
        None,
    );
    result.retrieval_mode = "local-missing".into();
    result
}

pub(crate) fn requested(q: &str) -> bool {
    request(q).is_some()
}

// A scalar must also be safe as plain Markdown. Never turn document text
// into HTML, links, an additional table cell, or a fabricated citation.
fn plain(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 160
        && s.chars().all(|c| {
            c.is_alphanumeric()
                || matches!(
                    c,
                    '-' | '·' | ' ' | '%' | '％' | '.' | '・' | '(' | ')' | '（' | '）'
                )
        })
}

#[derive(Default)]
struct Note {
    name: String,
    key: Option<String>,
    key_line: usize,
    fields: HashMap<Column, (String, usize)>,
    body: Vec<String>,
    path: String,
    id: String,
    title: String,
    hash: String,
}

fn pair(line: &str) -> Option<(String, &str)> {
    let (key, value) = line.trim().split_once(['：', ':'])?;
    Some((key.trim().to_ascii_lowercase(), value.trim()))
}

// Descriptive fields need not invalidate an otherwise well-formed project.
// Accept only short, single-valued design attributes. An unfamiliar field,
// correction, time or identity qualifier must still abort local projection.
fn decorative_metadata(label: &str, value: &str) -> bool {
    let simple = |s: &str, n: usize| {
        !s.is_empty()
            && s.chars().count() <= n
            && s.chars().all(|c| c.is_alphabetic() || c == ' ')
            && ![
                "负责人",
                "预算",
                "编号",
                "原来",
                "项目",
                "变更",
                "更正",
                "取消",
                "撤销",
                "已改",
                "改为",
                "改由",
                "停用",
                "失效",
                "不再",
                "未定",
                "待定",
                "曾任",
                "此前",
                "例外",
                "姓名",
                "作废",
                "到期",
                "以前",
                "去年",
                "原负责人",
                "领队",
                "由谁",
                "离任",
                "替换",
                "不用",
                "过期",
                "无效",
                "旧版",
                "任职",
                "职务",
                "上任",
            ]
            .iter()
            .any(|word| s.contains(word))
    };
    if !simple(label, 12) || !simple(value, 8) {
        return false;
    }
    [
        "颜色",
        "底色",
        "配色",
        "主色",
        "色调",
        "封面色",
        "背景色",
        "字体",
        "纸张",
        "材质",
        "图案",
        "版式",
    ]
    .iter()
    .any(|suffix| label.ends_with(suffix))
}

impl Note {
    fn parse(body: &str, expected: Kind) -> Option<Self> {
        let mut lines = body.trim_end().lines();
        let header = lines
            .next()?
            .trim_start_matches('\u{feff}')
            .trim()
            .trim_start_matches('#')
            .trim();
        let Some((kind, value)) = pair(header) else {
            return follow::sentence(body, expected);
        };
        if !matches!(
            (expected, kind.as_str()),
            (Kind::Person, "人物" | "成员" | "姓名" | "person" | "member")
                | (Kind::Project, "项目" | "项目名称" | "project")
                | (
                    Kind::Organization,
                    "组织" | "单位" | "机构" | "organization"
                )
        ) {
            return None;
        }
        let (name, id) = identity(value)?;
        let mut note = Note {
            name: name.into(),
            key: id.map(str::to_owned),
            body: body.lines().map(str::to_owned).collect(),
            ..Default::default()
        };
        for (i, line) in lines.enumerate() {
            if line.trim().is_empty() {
                continue;
            }
            let (label, val) = pair(line)?;
            if label == "单位" && expected == Kind::Organization {
                return None;
            }
            if [
                "项目",
                "项目名称",
                "project",
                "人物",
                "成员",
                "姓名",
                "member",
                "person",
                "组织",
                "机构",
                "organization",
            ]
            .contains(&label.as_str())
            {
                return None;
            }
            if matches!(
                (expected, label.as_str()),
                (
                    Kind::Person,
                    "员工编号" | "人员编号" | "member id" | "employee id"
                ) | (Kind::Project, "项目编号" | "project id")
                    | (
                        Kind::Organization,
                        "组织编号" | "单位编号" | "机构编号" | "organization id"
                    )
            ) {
                let check = format!("x({val})");
                let (_, key) = identity(&check)?;
                if note.key.is_some() && note.key.as_deref() != key {
                    return None;
                }
                note.key = key.map(str::to_owned);
                note.key_line = i + 2;
            } else if let Some(column) = Column::from(&label) {
                if note.fields.insert(column, (val.into(), i + 2)).is_some() {
                    return None;
                }
            } else if !matches!(
                label.as_str(),
                "入职日期"
                    | "start date"
                    | "开始日期"
                    | "地区"
                    | "region"
                    | "分类"
                    | "category"
                    | "部门"
                    | "department"
            ) && !(expected == Kind::Project && decorative_metadata(&label, val))
            {
                return None;
            }
        }
        Some(note)
    }
    fn get(&self, column: Column) -> Option<&str> {
        self.fields.get(&column).map(|x| x.0.as_str())
    }
    fn label(&self) -> String {
        match &self.key {
            Some(key) => format!("{} ({key})", self.name),
            None => self.name.clone(),
        }
    }
    fn cite(&self, columns: &[Column], index: usize) -> SearchResult {
        let end = columns
            .iter()
            .filter_map(|k| self.fields.get(k).map(|(_, n)| *n))
            .max()
            .unwrap_or(1)
            .max(self.key_line);
        let mut hit = crate::candidate_reading::explicit_passage(
            &self.path,
            &self.title,
            &self.hash,
            1,
            end,
            self.body[..end].join("\n"),
        );
        hit.id = -3_600_000 - index as i64;
        hit.document_id = Some(self.id.clone());
        hit.match_kind = "local-lookup".into();
        hit.evidence = true;
        hit
    }
}

struct Reader<'a> {
    conn: Connection,
    state: &'a AppState,
    ws: &'a Workspace,
    docs: HashMap<String, (String, String)>,
    cap: usize,
}

impl Reader<'_> {
    // Match only the opening indexed chunk of an eligible document. Do not
    // hydrate a note until its current ID, index hash and exclusions agree.
    fn find(&self, kind: Kind, needle: &str, other: &str) -> Result<Option<Vec<Note>>, String> {
        self.candidates(needle, other, &[], |body| Note::parse(body, kind))
    }

    fn candidates(
        &self,
        needle: &str,
        other: &str,
        topic_paths: &[&str],
        parse: impl Fn(&str) -> Option<Note>,
    ) -> Result<Option<Vec<Note>>, String> {
        if crate::chat_runs::cancel(self.state).load(Ordering::SeqCst) {
            return Err("本机查找已停止".into());
        }
        let allowed =
            serde_json::to_string(&self.docs.keys().collect::<Vec<_>>()).map_err(|_| CHANGED)?;
        // A published topic may identify a note whose relevant ID occurs
        // beyond its opening chunk. It never widens the allowed path list.
        let hints = serde_json::to_string(topic_paths).map_err(|_| CHANGED)?;
        let mut query=self.conn.prepare(
            "SELECT DISTINCT c.path,c.hash FROM json_each(?1) a JOIN chunks c ON c.path=a.value
             JOIN documents d ON d.path=c.path AND d.hash=c.hash
             WHERE c.start_line=1 AND (instr(lower(c.text),lower(?2))>0 OR instr(lower(c.text),lower(?3))>0
             OR c.path IN (SELECT value FROM json_each(?5)))
             ORDER BY c.path LIMIT ?4").map_err(|_|CHANGED)?;
        let hits = query
            .query_map(
                params![allowed, needle, other, self.cap + 1, hints],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
            )
            .map_err(|_| CHANGED)?;
        let mut out = vec![];
        for (i, row) in hits.enumerate() {
            if i >= self.cap {
                return Ok(None);
            }
            if crate::chat_runs::cancel(self.state).load(Ordering::SeqCst) {
                return Err("本机查找已停止".into());
            }
            let (path, hash) = row.map_err(|_| CHANGED)?;
            let Some((id, title)) = self.docs.get(&path) else {
                continue;
            };
            if ![".md", ".markdown", ".txt"]
                .iter()
                .any(|s| path.to_ascii_lowercase().ends_with(s))
                || !crate::chunk_manager::allows_full_text(&self.conn, &path)?
            {
                continue;
            }
            let Ok(file) = files::resolve(&self.ws.root, &path, false) else {
                continue;
            };
            if !file.metadata().is_ok_and(|m| m.len() <= 8192) {
                continue;
            }
            let Ok(raw) = files::read_text(&file) else {
                continue;
            };
            if files::hash(&raw) != hash {
                continue;
            }
            let visible = files::reading_text(&raw);
            let body = crate::calendar::tasks::retrieval_text(&visible);
            if body.chars().count() > 2400 {
                continue;
            }
            if let Some(mut note) = parse(&body) {
                note.id = id.clone();
                note.path = path;
                note.hash = hash;
                note.title = title.clone();
                out.push(note)
            }
        }
        Ok(Some(out))
    }
}

struct Found {
    text: String,
    hits: Vec<SearchResult>,
    mode: &'static str,
    outcome: &'static str,
    via_wiki: bool,
    certain: bool,
    steps: usize,
}

// Use integer fen and explicit CNY units. No estimates, rounding, unit
// guesses or floating point totals.
fn amount(s: &str) -> Option<u64> {
    u64::try_from(fen(s)?).ok()
}
fn money(fen: u64, en: bool) -> String {
    let mut value = (fen / 100).to_string();
    if fen % 100 != 0 {
        value.push_str(&format!(".{:02}", fen % 100))
    }
    if en {
        format!("CNY {value}")
    } else {
        format!("{value} 元")
    }
}

fn comparison(
    reader: &Reader<'_>,
    columns: &[Column],
    count: Option<usize>,
    en: bool,
    bounded: bool,
) -> Result<Option<Found>, String> {
    let Some(mut projects) = reader.find(Kind::Project, "项目", "project")? else {
        return Ok(None);
    };
    if projects.len() < 2 || projects.len() > LIMIT || count.is_some_and(|n| n != projects.len()) {
        return Ok(None);
    }
    projects.sort_by_key(|p| p.label());
    let mut hits = vec![];
    let mut text = if en {
        String::from("| Project |")
    } else {
        String::from("| 项目 |")
    };
    for c in columns {
        text.push_str(&format!(" {} |", c.key(en)))
    }
    text.push_str("\n|");
    text.push_str(&" --- |".repeat(columns.len() + 1));
    let mut total = 0u64;
    let mut known = 0;
    let mut ambiguous = false;
    let mut missing = false;
    for (i, p) in projects.iter().enumerate() {
        let duplicate = projects.iter().enumerate().any(|(j, b)| {
            i != j
                && ((p.name.eq_ignore_ascii_case(&b.name) && (p.key.is_none() || b.key.is_none()))
                    || p.key
                        .as_ref()
                        .zip(b.key.as_ref())
                        .is_some_and(|(x, y)| x.eq_ignore_ascii_case(y)))
        });
        ambiguous |= duplicate;
        let citation = i + 1;
        text.push_str(&format!("\n| {} [{citation}] |", p.label()));
        for c in columns {
            let raw = p.get(*c);
            missing |= raw.is_none_or(|s| *c != Column::Budget && !plain(s));
            let missing = if en { "Not found" } else { "未查到" };
            let unverified = if en { "Check source" } else { "需核对" };
            let cell = match raw {
                None => missing.into(),
                _ if duplicate => unverified.into(),
                Some(s) if *c == Column::Budget => {
                    match amount(s).and_then(|v| total.checked_add(v).map(|t| (v, t))) {
                        Some((v, t)) => {
                            total = t;
                            known += 1;
                            if s.ends_with("万元") {
                                format!("{s} → {}", money(v, en))
                            } else {
                                money(v, en)
                            }
                        }
                        None if ["美元", "港元", "欧元", "日元", "USD", "EUR", "HKD", "JPY"]
                            .iter()
                            .any(|unit| s.contains(unit)) =>
                        {
                            if en {
                                "Other currency · excluded"
                            } else {
                                "币种不同 · 未计入"
                            }
                            .into()
                        }
                        None if fen(s).is_some_and(|v| v >= 0) => if en {
                            "Amount exceeds limit"
                        } else {
                            "金额超限 · 未计入"
                        }
                        .into(),
                        None => if en {
                            "Check unit and precision"
                        } else {
                            "需核对单位和精度"
                        }
                        .into(),
                    }
                }
                Some(s) if plain(s) => s.to_owned(),
                _ => unverified.into(),
            };
            text.push_str(&format!(" {cell} [{citation}] |"));
        }
        hits.push(p.cite(columns, i))
    }
    if columns.contains(&Column::Budget) && known != 0 {
        let complete = bounded && projects.len() == reader.docs.len() && known == projects.len();
        let label = match (en, complete) {
            (true, true) => "Selected total",
            (true, false) => "Known subtotal",
            (false, true) => "所选项目合计",
            (false, false) => "已知小计",
        };
        text.push_str(&format!(
            "\n\n**{label} · {}**（{known}/{}）",
            money(total, en),
            projects.len()
        ));
    }
    if ambiguous {
        text.push_str(if en {
            "\n\nMatching or uncertain identities are excluded from the subtotal."
        } else {
            "\n\n同名或编号重复的记录需要核对，未计入小计。"
        })
    }
    if !bounded || projects.len() != reader.docs.len() {
        text.push_str(match (en,columns.contains(&Column::Budget)){
            (true,true)=>"\n\nOnly structured project notes found in this search are shown. This is not a space-wide total.",
            (false,true)=>"\n\n仅列出本次找到的项目记录，未核实全空间总额。",
            (true,false)=>"\n\nOnly structured project notes found in this search are shown.",
            (false,false)=>"\n\n仅列出本次找到的项目记录。",
        })
    }
    Ok(Some(Found {
        text,
        hits,
        mode: "local-compare",
        outcome: if ambiguous {
            "ambiguous"
        } else if missing || (columns.contains(&Column::Budget) && known < projects.len()) {
            "partial"
        } else {
            "complete"
        },
        via_wiki: false,
        certain: true,
        steps: 0,
    }))
}

pub(crate) fn answer(
    state: &AppState,
    ws: &Workspace,
    q: &str,
    rules: &Rules,
    revision: i64,
    selection: Option<&Selection>,
) -> Result<Option<ChatResponse>, String> {
    compute(state, ws, q, rules, revision, selection, None)
}

struct Choice {
    project_id: String,
    project_hash: String,
    member_id: String,
    member_hash: String,
}
fn compute(
    state: &AppState,
    ws: &Workspace,
    q: &str,
    rules: &Rules,
    revision: i64,
    selection: Option<&Selection>,
    choice: Option<&Choice>,
) -> Result<Option<ChatResponse>, String> {
    let Some(task) = request(q)
        .or_else(|| {
            rules
                .gap_lookup
                .then(|| decision::query(q))
                .flatten()
                .map(Request::Decision)
        })
        .filter(|_| rules.local_lookup && rules.limit >= 2 && rules.recall >= 2)
    else {
        return Ok(None);
    };
    let data = &state.data_dir;
    let Some(space) = library::project_at_root(data, &ws.root) else {
        return Ok(None);
    };
    if crate::organization::is_archived(data, &space)? {
        return Ok(None);
    }
    let Some(mut docs) = crate::managed_sources(data, ws)? else {
        return Ok(None);
    };
    let mut bounded = false;
    if let Some(sel) = selection {
        if sel.project_id.as_deref() != Some(&space)
            || !sel.attachments.is_empty()
            || sel.topic.is_some()
            || sel.image.is_some()
        {
            return Ok(None);
        }
        if !sel.document_ids.is_empty() {
            bounded = true;
            docs.retain(|_, (id, _)| sel.document_ids.contains(id));
            if docs.len() != sel.document_ids.len() {
                return Err(CHANGED.into());
            }
        }
    }
    if !bounded
        && matches!(&task, Request::Compare { .. })
        && ["所选", "这些", "selected"]
            .iter()
            .any(|w| q.to_ascii_lowercase().contains(w))
    {
        return Ok(Some(reading::blocked(
            if q.is_ascii() {
                "Select the project notes you want to compare."
            } else {
                "请先选择要比较的项目资料，未扩大到整个空间。"
            },
            None,
        )));
    }
    let reader = Reader {
        conn: db::inspect(&ws.db)?,
        state,
        ws,
        docs,
        cap: rules.recall.min(60),
    };
    let en = q.is_ascii();
    let result = match task {
        Request::Decision(query) => decision::read(&reader, &query, rules.wiki && !bounded)?,
        Request::Link(plan) => {
            follow::link(&reader, &plan, en, choice, rules.limit.min(rules.recall))?
        }
        Request::Compare { columns, count } => comparison(&reader, &columns, count, en, bounded)?,
    };
    let Some(Found {
        text,
        hits,
        mode,
        outcome,
        via_wiki,
        certain,
        steps,
    }) = result
    else {
        return Ok(None);
    };
    if hits.len() > rules.limit.min(rules.recall) {
        return Ok(None);
    }
    drop(reader);
    if crate::chat_runs::cancel(state).load(Ordering::SeqCst) {
        return Err("本机查找已停止".into());
    }
    let owner = format!("managed:{space}");
    let conn = db::inspect(&ws.db)?;
    if crate::space_rules::settings_snapshot(data, &owner)?.revision != revision
        || crate::organization::is_archived(data, &space)?
        || !crate::sources_current(state, ws, &hits)
        || (selection.is_none() && crate::workspace(state)?.root != ws.root)
    {
        return Err(CHANGED.into());
    }
    for hit in &hits {
        if !crate::chunk_manager::allows_full_text(&conn, &hit.path)?
            || !db::keyword_complete(&conn, &hit.path, &hit.hash)
            || !conn
                .query_row(
                    "SELECT EXISTS(SELECT 1 FROM chunks WHERE path=?1 AND hash=?2)",
                    params![hit.path, hit.hash],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(|_| CHANGED)?
        {
            return Err(CHANGED.into());
        }
    }
    let mut trace = Trace {
        route: "local".into(),
        lookup: Some(crate::assistant_sources::LookupReceipt {
            kind: match mode {
                "local-compare" => "comparison",
                "local-decision" => "decision",
                _ => "identity",
            }
            .into(),
            outcome: outcome.into(),
            sources: hits.len(),
            searches: steps,
            via_wiki,
        }),
        ..Default::default()
    };
    trace.steps.push(
        match (en, mode, steps) {
            (_, "local-decision", _) if via_wiki => "专题定位 · 已核对原文中的编号和理由",
            (_, "local-decision", 0) => "本机查找 · 已检查当前范围的评审依据",
            (_, "local-decision", _) => "本机补查 · 按评审编号查找反对意见",
            (true, "local-compare", _) => "One-time comparison · original field values only",
            (false, "local-compare", _) => "本机比较项目原句 · 未建立属性表",
            (true, _, 0) => "Project note only · no verified owner",
            (false, _, 0) => "已查项目原文 · 缺少负责人依据，停止补查",
            (true, _, 1) => "One additional lookup by identity · no graph changes",
            (false, _, 1) => "本机补查人员资料 1 次 · 未写入图谱",
            (true, _, _) => {
                "Two additional lookups · person and organization IDs · no graph changes"
            }
            (false, _, _) => "本机按人员和组织编号补查 2 次 · 未写入图谱",
        }
        .into(),
    );
    crate::space_rules::record(&mut trace, revision);
    let mut result = super::response(
        if certain { "stop" } else { "no_evidence" },
        text,
        "",
        vec![],
        trace,
        vec![],
        None,
        mode,
        "not-requested",
    );
    if selection.is_some() {
        for (i, h) in hits.into_iter().enumerate() {
            let mut source = super::local_item(
                "document",
                h.document_id.as_deref().ok_or(CHANGED)?,
                h.title.as_deref().ok_or(CHANGED)?,
                Some(&space),
                "",
                (h.text, h.start_line, h.end_line),
            )
            .metadata;
            source.content_hash = Some(h.hash);
            source.citation = i + 1;
            result.external_sources.push(source);
        }
    } else {
        result.sources = hits;
    }
    Ok(Some(result))
}

#[path = "local_lookup_choice.rs"]
pub(crate) mod choice;

#[cfg(test)]
#[path = "local_lookup_tests.rs"]
mod tests;

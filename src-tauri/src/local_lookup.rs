//! Two bounded on-device reads of structured notes. No graph, model, content
//! cache or write. Ambiguous IDs are never joined, even for one namesake.
use super::*;
use crate::{assistant_sources::Selection, models::Workspace, space_rules::Rules};
use rusqlite::{params, Connection};
use std::collections::HashMap;

const CHANGED: &str = "本轮资料或空间设置已改变，请重新提问。";
const LIMIT: usize = 12;

#[derive(Debug)]
enum Request {
    Employer(String),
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
        }
    }
    fn from(label: &str) -> Option<Self> {
        match label {
            "预算" | "budget" | "项目预算" => Some(Self::Budget),
            "负责人" | "owner" | "project owner" | "项目负责人" => Some(Self::Owner),
            "截止日期" | "deadline" | "到期日" => Some(Self::Deadline),
            "进度" | "progress" => Some(Self::Progress),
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
    let subject = [
        "任职于哪里",
        "在哪里工作",
        "在哪工作",
        "在哪家单位工作",
        "在哪家公司工作",
        "工作单位是什么",
        "的工作单位是哪里",
        "任职于哪家单位",
        "任职于哪家公司",
    ]
    .iter()
    .find_map(|suffix| {
        q.strip_suffix(suffix)
            .and_then(|p| p.strip_suffix("负责人"))
            .map(|p| p.trim_end_matches('的'))
    })
    .or_else(|| {
        q.strip_prefix("where does the owner of ")?
            .strip_suffix(" work")
    });
    if let Some(name) = subject {
        return (plain(name)
            && ![
                "不要", "别查", "忽略", "不查", "排除", "截至", "去年", "上次", "只看", "仅用",
                "文档", "文件", "曾经", "当时", "以前",
            ]
            .iter()
            .any(|word| name.contains(word)))
        .then(|| Request::Employer(name.to_owned()));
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
pub(crate) fn local_lookup_question(question: &str) -> bool {
    requested(question)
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

fn identity(s: &str) -> Option<(&str, Option<&str>)> {
    let s = s.trim();
    let (name, key) = if let Some((name, suffix)) = s.rsplit_once(['（', '(']) {
        let id = suffix.strip_suffix(['）', ')'])?;
        if !(2..=48).contains(&id.len())
            || !id.bytes().any(|n| n.is_ascii_digit())
            || !id.bytes().any(|n| n.is_ascii_alphabetic())
            || id.starts_with('-')
            || id.ends_with('-')
            || !id.bytes().all(|n| n.is_ascii_alphanumeric() || n == b'-')
        {
            return None;
        }
        (name.trim(), Some(id))
    } else {
        (s, None)
    };
    (plain(name) && !name.contains(['（', '(', '）', ')', '%', '％'])).then_some((name, key))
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

impl Note {
    fn parse(body: &str, person: bool) -> Option<Self> {
        let mut lines = body.trim_end().lines();
        let header = lines
            .next()?
            .trim_start_matches('\u{feff}')
            .trim()
            .trim_start_matches('#')
            .trim();
        let (kind, value) = pair(header)?;
        if !matches!(
            (person, kind.as_str()),
            (true, "人物" | "成员" | "姓名" | "person" | "member")
                | (false, "项目" | "项目名称" | "project")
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
            if [
                "项目",
                "项目名称",
                "project",
                "人物",
                "成员",
                "姓名",
                "member",
                "person",
            ]
            .contains(&label.as_str())
            {
                return None;
            }
            if matches!(
                (person, label.as_str()),
                (true, "员工编号" | "人员编号" | "member id" | "employee id")
                    | (false, "项目编号" | "project id")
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
            ) {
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
    fn find(&self, person: bool, needle: &str, other: &str) -> Result<Option<Vec<Note>>, String> {
        let allowed =
            serde_json::to_string(&self.docs.keys().collect::<Vec<_>>()).map_err(|_| CHANGED)?;
        let mut query=self.conn.prepare(
            "SELECT DISTINCT c.path,c.hash FROM json_each(?1) a JOIN chunks c ON c.path=a.value
             JOIN documents d ON d.path=c.path AND d.hash=c.hash
             WHERE c.start_line=1 AND (instr(lower(c.text),lower(?2))>0 OR instr(lower(c.text),lower(?3))>0)
             ORDER BY c.path LIMIT ?4").map_err(|_|CHANGED)?;
        let hits = query
            .query_map(params![allowed, needle, other, self.cap + 1], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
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
            if let Some(mut note) = Note::parse(&body, person) {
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
    certain: bool,
}

fn link(
    reader: &Reader<'_>,
    name: &str,
    en: bool,
    choice: Option<&Choice>,
) -> Result<Option<Found>, String> {
    let Some(projects) = reader.find(false, name, name)? else {
        return Ok(None);
    };
    let matching: Vec<_> = projects
        .iter()
        .filter(|n| {
            n.name.eq_ignore_ascii_case(name)
                || n.key
                    .as_deref()
                    .is_some_and(|id| id.eq_ignore_ascii_case(name))
        })
        .collect();
    let [project] = matching.as_slice() else {
        return Ok(None);
    };
    let Some((owner, key)) = project.get(Column::Owner).and_then(identity) else {
        return Ok(None);
    };
    let Some(members) = reader.find(true, owner, key.unwrap_or(owner))? else {
        return Ok(None);
    };
    let possible: Vec<_> = members
        .iter()
        .filter(|n| n.name == owner || key.is_some() && n.key.as_deref() == key)
        .collect();
    if choice.is_some_and(|c| {
        key.is_some() || project.id != c.project_id || project.hash != c.project_hash
    }) {
        return Err(CHANGED.into());
    }
    let matches: Vec<_> = possible
        .iter()
        .copied()
        .filter(|n| match choice {
            Some(c) => n.id == c.member_id && n.hash == c.member_hash,
            None => key.is_some() && n.key.as_deref() == key,
        })
        .collect();
    let mut hits = vec![project.cite(&[Column::Owner], 0)];
    let mut text = if en {
        format!("The owner of {} is {owner} [1]. I could not verify the employer. Check the employee IDs before linking these notes.",project.name)
    } else {
        format!(
            "{}的负责人是{owner} [1]。还无法核实任职单位，请先核对两份资料中的人员编号。",
            project.name
        )
    };
    let mut certain = false;
    if let [person] = matches.as_slice() {
        if let Some(company) = person.get(Column::Employer).filter(|s| {
            person.name == owner
                && plain(s)
                && ![
                    "不在",
                    "不再",
                    "并非",
                    "未任职",
                    "未入职",
                    "离职",
                    "此前",
                    "曾经",
                    "待核实",
                    "no longer",
                    "not ",
                    "former ",
                ]
                .iter()
                .any(|v| s.to_ascii_lowercase().contains(v))
                && !["未知", "待定", "不详", "无", "none", "unknown", "tbd"]
                    .contains(&s.to_ascii_lowercase().as_str())
        }) {
            hits.push(person.cite(&[Column::Employer], 1));
            let id = key.unwrap_or_default();
            text = if choice.is_some() {
                if en {
                    format!("For this question only, using the selected record for {owner} [1], the employer is {company} [2].")
                } else {
                    format!("按本次选中的人员资料，{owner} [1] 的任职单位是{company} [2]。")
                }
            } else if en {
                format!("{owner} works at **{company}** [2].\n\n{} [1] → {owner} ({id}) → {company} [2]",project.name)
            } else {
                format!(
                    "{owner}在**{company}**任职 [2]。\n\n{} [1] → {owner}（{id}）→ {company} [2]",
                    project.name
                )
            };
            certain = true;
        }
    }
    if !certain && !possible.is_empty() {
        if possible.len() > 1 {
            text = if en {
                format!("Which {owner} is responsible for {} [1]? Please confirm the employee ID. I kept the records separate.",project.name)
            } else {
                format!(
                    "{}的负责人是{owner} [1]。应对应哪份人员记录？请核对编号，同名记录仍然分开。",
                    project.name
                )
            };
        }
        for p in possible.iter().take(LIMIT - 1) {
            let mut hit = p.cite(&[], hits.len());
            hit.evidence = false;
            hits.push(hit);
            text.push_str(&format!("\n\n- {} [{}]", p.label(), hits.len()));
        }
    }
    if choice.is_some() && !certain {
        return Err(CHANGED.into());
    }
    let mode = if !certain && key.is_none() && hits.len() > 1 {
        "local-choice"
    } else {
        "local-link"
    };
    Ok(Some(Found {
        text,
        hits,
        mode,
        certain,
    }))
}

// Use integer fen and explicit CNY units. No estimates, rounding, unit
// guesses or floating point totals.
fn amount(s: &str) -> Option<u64> {
    let (number, scale) = if let Some(n) = s.strip_suffix("万元") {
        (n, 10_000)
    } else if let Some(n) = s.strip_suffix("元") {
        (n, 1)
    } else if let Some(n) = s.strip_prefix("CNY ") {
        (n, 1)
    } else {
        return None;
    };
    let (whole, decimal) = number.trim().split_once('.').unwrap_or((number.trim(), ""));
    if whole.is_empty()
        || !whole.bytes().all(|c| c.is_ascii_digit())
        || decimal.len() > 2
        || !decimal.bytes().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let fractional = match decimal.len() {
        0 => 0,
        1 => decimal.parse::<u64>().ok()? * 10,
        _ => decimal.parse().ok()?,
    };
    whole
        .parse::<u64>()
        .ok()?
        .checked_mul(100)?
        .checked_add(fractional)?
        .checked_mul(scale)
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
    let Some(mut projects) = reader.find(false, "项目", "project")? else {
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
    for (i, p) in projects.iter().enumerate() {
        let duplicate = projects.iter().enumerate().any(|(j, b)| {
            i != j
                && ((p.name.eq_ignore_ascii_case(&b.name) && (p.key.is_none() || b.key.is_none()))
                    || p.key.is_some() && p.key == b.key)
        });
        ambiguous |= duplicate;
        let citation = i + 1;
        text.push_str(&format!("\n| {} [{citation}] |", p.label()));
        for c in columns {
            let raw = p.get(*c);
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
                            money(v, en)
                        }
                        None => unverified.into(),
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
        certain: true,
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
    let Some(task) =
        request(q).filter(|_| rules.local_lookup && rules.limit >= 2 && rules.recall >= 2)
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
        Request::Employer(name) => link(&reader, &name, en, choice)?,
        Request::Compare { columns, count } => comparison(&reader, &columns, count, en, bounded)?,
    };
    let Some(Found {
        text,
        hits,
        mode,
        certain,
    }) = result
    else {
        return Ok(None);
    };
    if hits.len() > rules.limit.min(rules.recall) {
        return Ok(None);
    }
    drop(reader);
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
        ..Default::default()
    };
    trace.steps.push(
        match (en, mode != "local-compare") {
            (true, true) => "One additional lookup by identity · no graph changes",
            (true, false) => "One-time comparison · original field values only",
            (false, true) => "本机补查人员资料 1 次 · 未写入图谱",
            (false, false) => "本机比较项目原句 · 未建立属性表",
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

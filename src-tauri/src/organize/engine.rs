//! Side-effect free discovery from the exact, already authorized document snapshot.
//! Every fact and wiki sentence retains a source line. No entity is merged here.
use crate::graph::{
    extract::{calendar_day, decimal, eligible_lines, uncertain},
    notation,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

mod discover;
mod model;
#[cfg(test)]
mod tests;
mod topics;
pub(crate) use model::{prompt, validate_reply};

macro_rules! record {
    ($name:ident { $( $key:ident : $kind:ty ),+ $(,)? }) => {
        #[derive(Clone,Debug,Default,Serialize,Deserialize,PartialEq,Eq)]
        #[serde(default,rename_all="camelCase")]
        pub(crate) struct $name { $(pub(crate) $key : $kind),+ }
    }
}
record!(Doc {
    id: String,
    title: String,
    hash: String,
    text: String,
    partial: bool
});
record!(Draft{facts:Vec<Fact>, topics:Vec<Topic>, warnings:Vec<String>});
record!(Fact {
    id: String,
    doc: String,
    hash: String,
    subject: String,
    subject_type: String,
    field: String,
    value: String,
    kind: String,
    unit: String,
    target_type: String,
    line: usize,
    quote: String,
    risk: String,
    method: String
});
record!(Topic{id:String,title:String,summary:String,sections:Vec<Section>});
record!(Section {
    heading: String,
    text: String,
    doc: String,
    line: usize,
    quote: String
});

fn goal(goals: &[String], key: &str) -> bool {
    goals.iter().any(|v| v == key)
}
fn facts_enabled(goals: &[String]) -> bool {
    goal(goals, "fields") || goal(goals, "graph")
}

fn valid(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.trim() == s
        && s.chars().count() <= max
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c, '<' | '>' | '|' | '\u{202e}' | '\u{200b}' | '`'))
}

fn kind_and_unit(value: &str, target: &str) -> (&'static str, String) {
    if !target.is_empty() {
        return ("entity", String::new());
    }
    if value.starts_with("CNY ") && notation::fen(value).is_some() {
        return ("number", "元".into());
    }
    if calendar_day(value, None).is_some() {
        return ("date", String::new());
    }
    for unit in [
        "万元",
        "人民币",
        "美元",
        "欧元",
        "元",
        "万",
        "亿元",
        "人次",
        "人",
        "页",
        "次",
        "天",
        "年",
        "小时",
        "分钟",
        "场",
        "份",
        "件",
        "%",
        "％",
        "kg",
        "km",
        "cm",
        "mm",
        "m",
        "",
    ] {
        if let Some(raw) = value.strip_suffix(unit) {
            if decimal(raw.trim()).is_some() {
                return ("number", unit.to_string());
            }
        }
    }
    ("text", String::new())
}

fn entity_type(field: &str) -> &'static str {
    match field {
        "负责人" | "项目负责人" | "项目经理" | "作者" | "主办人" | "主持人" | "领读人"
        | "联系人" | "值班人" | "owner" | "author" | "Owner" | "Author" => "人物",
        "任职于" | "就职于" | "工作单位" | "主办单位" | "所属单位" | "所属机构" | "主管部门"
        | "反对方" | "Employer" | "employer" => "组织",
        "场地" | "地点" | "举办地点" | "举办于" | "Location" | "Venue" => "场地",
        "采用方案" | "关联项目" | "属于项目" => "项目",
        "提出观点" | "支持观点" | "反对观点" | "讨论" => "概念",
        _ => "",
    }
}

fn monetary(field: &str, value: &str) -> bool {
    [
        "预算",
        "金额",
        "合同额",
        "价格",
        "收入",
        "支出",
        "成本",
        "费用",
        "报价",
        "经费",
        "单价",
        "总价",
        "budget",
        "cost",
        "price",
        "amount",
    ]
    .iter()
    .any(|k| field.to_lowercase().contains(k))
        || ["元", "人民币", "美元", "欧元"]
            .iter()
            .any(|s| value.ends_with(s))
        || value.contains(['$', '¥', '￥', '€', '£'])
        || value.starts_with("CNY ")
}

fn conditional(text: &str) -> bool {
    uncertain(text)
        || [
            "未批",
            "未通过",
            "未同意",
            "未签署",
            "待批",
            "暂不",
            "不支持",
            "待核实",
            "待确定",
            "尚待",
            "有争议",
            "未批准",
            "否决",
            "不超过",
            "至多",
            "至少",
            "至今未",
            "预估",
            "仅供",
            "上限",
            "暂未",
            "如需",
            "尚无",
            "已离任",
            "不详",
            "无记录",
            "无效",
            "更正前",
        ]
        .iter()
        .any(|m| text.contains(m))
}

fn fact(
    doc: &Doc,
    line: usize,
    quote: &str,
    subject: &str,
    subject_type: &str,
    field: &str,
    value: &str,
    method: &str,
) -> Option<Fact> {
    if !valid(subject, 120)
        || !valid(field, 40)
        || !valid(value, 256)
        || !quote.contains(value)
        || matches!(
            value,
            "无" | "—" | "-" | "空" | "暂无" | "未填写" | "null" | "N/A" | "n/a"
        )
    {
        return None;
    }
    let target = entity_type(field);
    let (mut kind, mut unit) = kind_and_unit(value, target);
    if field.ends_with("编号") || field.to_ascii_lowercase().ends_with(" id") {
        kind = "text";
        unit.clear();
    }
    let risk = if conditional(quote)
        || (!target.is_empty()
            && (value.contains(['、', '或', '/', '，', ','])
                || value.starts_with(['未', '不', '非'])))
    {
        "uncertain"
    } else if doc.partial {
        "partial"
    } else if monetary(field, value) {
        "money"
    } else if method == "model" {
        "model"
    } else {
        ""
    };
    let id = crate::files::hash(
        json!([doc.id, doc.hash, line, subject, subject_type, field, value]).to_string(),
    );
    Some(Fact {
        id,
        doc: doc.id.clone(),
        hash: doc.hash.clone(),
        subject: subject.into(),
        subject_type: subject_type.into(),
        field: field.into(),
        value: value.into(),
        kind: kind.into(),
        unit,
        target_type: target.into(),
        line,
        quote: quote.to_string(),
        risk: risk.into(),
        method: method.into(),
    })
}

fn canonical_field(field: &str) -> String {
    match field {
        "项目负责人" | "项目经理" => "负责人".to_string(),
        "就职于" | "工作单位" => "任职于".to_string(),
        _ => field.to_lowercase(),
    }
}

// Identity conflicts are review signals only. A matching name is never a merge instruction.
fn flag_risks(docs: &[Doc], facts: &mut [Fact]) {
    let mut names: BTreeMap<(String, String), BTreeSet<(String, String)>> = BTreeMap::new();
    let mut repeated = HashSet::new();
    let mut codes: HashMap<_, HashSet<_>> = HashMap::new();
    let mut values: HashMap<_, HashSet<_>> = HashMap::new();
    let mut cells: HashMap<_, usize> = HashMap::new();
    if facts.is_empty() {
        return;
    }
    for doc in docs {
        let mut seen = HashSet::new();
        for (_, line) in eligible_lines(&doc.text) {
            if let Some((kind, label)) = discover::header(line) {
                if let Some((name, None)) = notation::identity(label) {
                    let key = (kind.to_owned(), name.to_lowercase());
                    if !seen.insert(key.clone()) {
                        repeated.insert(key);
                    }
                }
            }
        }
    }
    let subject_key = |f: &Fact| {
        (
            f.subject_type.clone(),
            f.subject.to_lowercase(),
            canonical_field(&f.field),
        )
    };
    let cell = |f: &Fact| (f.doc.clone(), f.field.to_lowercase());
    for f in facts.iter() {
        for (kind, raw, subject) in [
            (&f.subject_type, &f.subject, true),
            (&f.target_type, &f.value, false),
        ] {
            if kind.is_empty() {
                continue;
            }
            if let Some((name, code)) = notation::identity(raw) {
                if let Some(id) = code {
                    codes
                        .entry((kind.clone(), id.to_string()))
                        .or_default()
                        .insert(name.to_lowercase());
                }
                if subject || code.is_some() {
                    names
                        .entry((kind.clone(), name.to_lowercase()))
                        .or_default()
                        .insert((
                            code.unwrap_or("").to_string(),
                            if code.is_none() {
                                f.doc.clone()
                            } else {
                                String::new()
                            },
                        ));
                }
            }
        }
        values
            .entry(subject_key(f))
            .or_default()
            .insert(f.value.clone());
        *cells.entry(cell(f)).or_default() += 1;
    }
    let ambiguous = |kind: &str, raw: &str| {
        notation::identity(raw).is_some_and(|(name, code)| {
            if let Some(id) = code {
                return codes
                    .get(&(kind.into(), id.to_string()))
                    .is_some_and(|s| s.len() > 1);
            }
            let key = (kind.into(), name.to_lowercase());
            repeated.contains(&key) || names.get(&key).is_some_and(|s| s.len() > 1)
        })
    };
    for f in facts {
        if f.risk == "uncertain" {
            continue;
        }
        let target_conflict = !f.target_type.is_empty() && ambiguous(&f.target_type, &f.value);
        if ambiguous(&f.subject_type, &f.subject) || target_conflict {
            // A repeated unnumbered subject in *different* source files can safely be
            // kept separate by source. Repeated headers within a file, conflicting codes,
            // uncertain objects and partial readings still cannot be resolved this way.
            let isolated = !target_conflict
                && f.risk != "partial"
                && notation::identity(&f.subject).is_some_and(|(name, code)| {
                    code.is_none()
                        && !repeated.contains(&(f.subject_type.clone(), name.to_lowercase()))
                });
            f.risk = if isolated { "separate" } else { "ambiguous" }.into();
        } else if f.risk != "partial"
            && (values.get(&subject_key(f)).is_some_and(|v| v.len() > 1)
                || cells.get(&cell(f)).is_some_and(|n| *n > 1))
        {
            f.risk = "conflict".into();
        }
    }
}

pub(crate) fn generate(docs: &[Doc], replies: &HashMap<String, Value>, goals: &[String]) -> Draft {
    let mut draft = Draft::default();
    let mut ids = HashSet::new();
    let mut builder = topics::Builder::default();
    if goal(goals, "wiki") {
        builder.prepare(docs);
    }
    let mut skipped = false;
    for doc in docs {
        let mut extracted = if facts_enabled(goals) {
            discover::scan(doc)
        } else {
            Vec::new()
        };
        let mut suggestions = Vec::new();
        if let Some(reply) = replies.get(&doc.id) {
            match model::parse(doc, reply, goals) {
                Ok((more, sections)) => {
                    extracted.extend(more);
                    suggestions = sections;
                }
                Err(_) => skipped = true,
            }
        }
        if goal(goals, "wiki") {
            builder.add(doc, &suggestions)
        }
        draft.facts.extend(extracted.into_iter().filter(|v| {
            ids.insert((
                v.doc.clone(),
                v.subject_type.clone(),
                v.subject.clone(),
                v.field.to_lowercase(),
                v.value.clone(),
                v.risk.clone(),
            ))
        }));
    }
    if skipped {
        draft.warnings.push("invalidModel".into())
    }
    flag_risks(docs, &mut draft.facts);
    let (topics, mut limited) = builder.finish(docs);
    draft.topics = topics;
    let mut fields = HashSet::new();
    draft.facts.retain(|f| {
        if fields.len() == 40 && !fields.contains(&f.field) {
            limited = true;
            return false;
        }
        fields.insert(f.field.clone());
        true
    });
    if draft.facts.len() > 400 {
        draft.facts.truncate(400);
        limited = true;
    }
    if limited {
        draft.warnings.push("limited".into())
    }
    draft
}

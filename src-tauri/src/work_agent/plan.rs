//! A proposal is data, never executable commands. Host-only fields such as
//! receipts, destinations, permissions and action state cannot be supplied.
use super::{
    evidence::{parse_date, Corpus},
    Draft,
};
use crate::work::Item;
use chrono::NaiveDateTime;
use serde::Deserialize;
use std::collections::HashSet;

const ITEMS: usize = 12;
const TITLE: usize = 120;
const DESKTOP: usize = 10000;
const REPORT: usize = 60000;
const EVENT: usize = 2000;
pub(super) fn contract() -> String {
    format!(
        include_str!("contract.zh.txt"),
        items = ITEMS,
        title = TITLE,
        desktop = DESKTOP,
        event = EVENT,
        report = REPORT
    )
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    answer: String,
    #[serde(default)]
    items: Vec<Proposal>,
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields, default)]
struct Proposal {
    kind: String,
    title: String,
    body: String,
    start: String,
    end: String,
    references: Vec<usize>,
}

fn datetime(text: &str) -> Option<NaiveDateTime> {
    let parsed = NaiveDateTime::parse_from_str(text, "%Y-%m-%dT%H:%M").ok()?;
    (parsed.format("%Y-%m-%dT%H:%M").to_string() == text && text.len() == 16).then_some(parsed)
}

impl Proposal {
    fn into_item(self) -> Option<Item> {
        let title = self.title.trim();
        let len = self.body.chars().count();
        if title.is_empty()
            || title.chars().count() > TITLE
            || title.chars().any(char::is_control)
            || self
                .body
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\t' | '\r'))
        {
            return None;
        }
        match self.kind.as_str() {
            "report" | "desktop"
                if !self.body.trim().is_empty()
                    && self.start.is_empty()
                    && self.end.is_empty()
                    && len
                        <= if self.kind == "desktop" {
                            DESKTOP
                        } else {
                            REPORT
                        } =>
            {
                ()
            }
            "event" if len <= EVENT && datetime(&self.start)? < datetime(&self.end)? => (),
            "task"
                if self.body.is_empty()
                    && self.end.is_empty()
                    && (self.start.is_empty() || parse_date(&self.start).is_some()) =>
            {
                ()
            }
            _ => return None,
        }
        Some(Item {
            kind: self.kind,
            title: title.to_owned(),
            body: self.body,
            start: self.start,
            end: self.end,
            references: self.references,
            ..Default::default()
        })
    }
}

fn citations(text: &str, corpus: &Corpus) -> Result<bool, &'static str> {
    let mut found = false;
    for part in text.split('[').skip(1) {
        let Some((num, tail)) = part.split_once(']') else {
            continue;
        };
        if num.is_empty() || !num.bytes().all(|b| b.is_ascii_digit()) || tail.starts_with('(') {
            continue;
        }
        if !num.parse::<usize>().is_ok_and(|id| corpus.observed(id)) {
            return Err("引用的材料编号不存在，请只引用看过的材料。");
        }
        found = true;
    }
    Ok(found)
}

pub(super) fn finish(text: &str, corpus: &Corpus, read_only: bool) -> Result<Draft, &'static str> {
    let text = text.trim();
    let raw = text
        .strip_prefix("```json")
        .or_else(|| text.strip_prefix("```"))
        .and_then(|s| s.strip_suffix("```"))
        .unwrap_or(text)
        .trim();
    let plan: Plan = match serde_json::from_str(raw) {
        Ok(plan) => plan,
        Err(_) if read_only && !raw.starts_with(['{', '[']) => Plan {
            answer: text.into(),
            items: vec![],
        },
        Err(_) => return Err("请仅返回规定格式的 JSON 对象，无代码围栏、执行状态或额外字段。"),
    };
    let answer = plan.answer.trim();
    if answer.is_empty() || answer.chars().count() > 32000 || answer.contains('\0') {
        return Err("请给出简明的回答。");
    }
    let sources = corpus.sources();
    if !citations(answer, corpus)? && !sources.is_empty() {
        return Err("请在 answer 中用 [1] 这样的编号引用已读原文。");
    }
    let mut items = Vec::new();
    let mut seen = HashSet::new();
    if !read_only {
        if plan.items.len() > ITEMS {
            return Err("条目过多，请合并同类条目。");
        }
        for proposal in plan.items {
            let mut item = proposal
                .into_item()
                .ok_or("请按规定检查条目标题、正文、时间与类型。时间不确定时请在回答中询问。")?;
            item.references.sort_unstable();
            item.references.dedup();
            if item.references.len() > 30 || item.references.iter().any(|&id| !corpus.observed(id))
            {
                return Err("条目中的 references 必须是已读的材料编号数组。");
            }
            if item.kind == "report" {
                citations(&item.body, corpus)?;
            }
            let key = if matches!(item.kind.as_str(), "report" | "desktop") {
                (item.kind.clone(), String::new(), String::new())
            } else {
                (item.kind.clone(), item.title.clone(), item.start.clone())
            };
            if !seen.insert(key) {
                return Err("请合并重复条目，报告和桌面草稿分别最多一项。");
            }
            items.push(item);
        }
    }
    Ok(Draft {
        outcome: "answered",
        answer: answer.to_owned(),
        items,
        sources,
        evidence: corpus.evidence(),
        review_incomplete: false,
    })
}

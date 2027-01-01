//! All model tools operate on snapshots, never paths, executable text or URLs.
use super::{
    model::Call,
    research::{Evidence, Quote},
};
use chrono::{Datelike, NaiveDate};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;

struct Fragment {
    line: usize,
    text: String,
}

struct Document {
    label: String,
    fragments: Vec<Fragment>,
    origin: Evidence,
}

#[derive(Default)]
pub(super) struct Corpus(Vec<Document>);

pub(super) fn clip(text: &str, limit: usize) -> String {
    text.chars().take(limit).collect()
}

impl Corpus {
    pub fn add(&mut self, label: String, body: String) {
        // Avoid losing the tail of long extracted paragraphs, including HTML.
        self.attach(
            Evidence {
                label,
                ..Default::default()
            },
            body,
            1,
        );
    }
    pub fn attach(&mut self, mut origin: Evidence, body: String, start: usize) {
        let mut fragments = Vec::new();
        for (index, line) in body.lines().enumerate() {
            let mut text = line.trim();
            while !text.is_empty() {
                let end = text.char_indices().nth(360).map_or(text.len(), |(i, _)| i);
                fragments.push(Fragment {
                    line: index + start.max(1),
                    text: text[..end].to_owned(),
                });
                text = &text[end..];
            }
        }
        if !fragments.is_empty() {
            origin.id = self.0.len() + 1;
            origin.label = origin.label.replace(['\r', '\n'], " ");
            self.0.push(Document {
                label: origin.label.clone(),
                fragments,
                origin,
            });
        }
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn sources(&self) -> Vec<String> {
        self.0
            .iter()
            .enumerate()
            .filter(|(_, d)| !d.origin.quotes.is_empty())
            .map(|(i, d)| {
                format!(
                    "[{}] {} · {}",
                    i + 1,
                    d.label,
                    d.origin
                        .quotes
                        .iter()
                        .take(1)
                        .chain(
                            d.origin
                                .quotes
                                .iter()
                                .skip(d.origin.quotes.len().saturating_sub(3).max(1))
                        )
                        .map(|q| format!("第 {} 行「{}」", q.line, clip(&q.text, 132)))
                        .collect::<Vec<_>>()
                        .join(" · ")
                )
            })
            .collect()
    }

    pub fn evidence(&self) -> Vec<Evidence> {
        self.0
            .iter()
            .filter(|d| !d.origin.quotes.is_empty())
            .map(|d| d.origin.clone())
            .collect()
    }
    pub fn review(&self, budget: usize) -> Vec<Value> {
        let count = self
            .0
            .iter()
            .filter(|d| !d.origin.quotes.is_empty())
            .count()
            .max(1);
        let mut list = vec![];
        for d in self.0.iter().filter(|d| !d.origin.quotes.is_empty()) {
            let mut left = (budget / count).saturating_sub(96);
            let mut snippets = vec![];
            // Prefer recent targeted reads over the document preamble.
            for q in d.origin.quotes.iter().rev() {
                if left < 32 {
                    break;
                }
                let quote = json!({"line":q.line,"text":clip(&q.text,left.saturating_sub(30))});
                left = left.saturating_sub(quote.to_string().chars().count());
                snippets.push(quote);
            }
            list.push(json!({"id":d.origin.id,"name":clip(&d.label,60),"quotes":snippets}));
        }
        list
    }
    pub fn indexed(
        &mut self,
        origin: Evidence,
        body: String,
        line: usize,
        budget: usize,
    ) -> Option<Value> {
        if !body.trim().is_empty() && self.len() < 30 {
            let id = if let Some(pos) = self.0.iter().position(|d| {
                d.origin.indexed == origin.indexed
                    && d.origin.path == origin.path
                    && d.fragments
                        .first()
                        .is_some_and(|f| f.line == line && body.trim_start().starts_with(&f.text))
            }) {
                pos
            } else {
                self.attach(origin, body, line);
                self.len() - 1
            };
            let d = &mut self.0[id];
            let mut left = budget;
            let mut parts = Vec::new();
            for n in 0..d.fragments.len() {
                if left < 12 || parts.len() == 8 {
                    break;
                }
                let text = clip(&d.fragments[n].text, left);
                left = left.saturating_sub(text.chars().count() + 12);
                parts.push(d.observe(n, &text));
            }
            Some(
                json!({"id":id+1,"name":clip(&d.label,100),"parts":d.fragments.len(),"excerpts":parts}),
            )
        } else {
            None
        }
    }
    pub fn observed(&self, id: usize) -> bool {
        id.checked_sub(1)
            .and_then(|i| self.0.get(i))
            .is_some_and(|d| !d.origin.quotes.is_empty())
    }

    pub fn initial(&mut self, budget: usize) -> (Vec<Value>, bool) {
        let mut partial = false;
        let mut entries = Vec::new();
        let per_doc = budget / self.len().max(1);
        for (i, d) in self.0.iter_mut().enumerate() {
            let mut available = per_doc.saturating_sub(80);
            let mut parts = Vec::new();
            for j in 0..d.fragments.len() {
                if available < 12 {
                    partial = true;
                    break;
                }
                let text = clip(&d.fragments[j].text, available);
                if text.len() < d.fragments[j].text.len() {
                    partial = true;
                }
                available = available.saturating_sub(text.chars().count() + 12);
                parts.push(d.observe(j, &text));
            }
            entries.push(json!({"id":i+1,"name":clip(&d.label,72),
                "parts":d.fragments.len(),"excerpts":parts}));
        }
        (entries, partial)
    }

    fn query(&mut self, tool: Tool, limit: usize) -> Result<String, &'static str> {
        let mut output = Vec::new();
        let mut budget = limit;
        let (id, start, term, mode) = match tool {
            Tool::Read { source, part } => (Some(source), part, None, None),
            Tool::Find { source, text } => (source, 1, Some(text.trim().to_lowercase()), None),
            Tool::Scan { source, kind } => (source, 1, None, Some(kind)),
            Tool::Weekday { date } => {
                let day = parse_date(&date).ok_or("日期格式应为 YYYY-MM-DD")?;
                return Ok(format!("{day} {}", day.weekday()));
            }
        };
        if id.is_some_and(|i| i == 0 || i > self.len()) || start == 0 {
            return Err("请使用目录中的材料编号和从 1 开始的片段编号");
        }
        if term
            .as_ref()
            .is_some_and(|t| t.is_empty() || t.chars().count() > 80)
        {
            return Err("请提供不超过 80 字的关键词");
        }
        'docs: for (i, d) in self.0.iter_mut().enumerate() {
            if id.is_some_and(|n| n != i + 1) {
                continue;
            }
            if start > d.fragments.len() {
                return Err("此材料没有该片段");
            }
            for j in start - 1..d.fragments.len() {
                let f = &d.fragments[j];
                if term
                    .as_ref()
                    .is_some_and(|t| !f.text.to_lowercase().contains(t))
                {
                    continue;
                }
                if mode.is_some_and(|k| !k.matches(&f.text)) {
                    continue;
                }
                if budget < 32 || output.len() == 10 {
                    break 'docs;
                }
                let text = clip(&f.text, budget);
                budget = budget.saturating_sub(text.chars().count() + 24);
                output.push(json!({"id":i+1,"excerpt":d.observe(j,&text)}));
            }
        }
        if output.is_empty() {
            return Err("没有匹配的片段，请调整查询");
        }
        Ok(Value::Array(output).to_string())
    }
}

impl Document {
    fn observe(&mut self, j: usize, text: &str) -> String {
        let line = self.fragments[j].line;
        let quotes = &mut self.origin.quotes;
        if !quotes.iter().any(|q| q.line == line && q.text == text) {
            if quotes.len() >= 14 {
                quotes.remove(2);
            }
            quotes.push(Quote {
                line,
                text: text.into(),
            });
        }
        format!("{}: {text}", j + 1)
    }
}

pub(super) fn parse_date(text: &str) -> Option<NaiveDate> {
    let day = NaiveDate::parse_from_str(text, "%Y-%m-%d").ok()?;
    (text.len() == 10 && day.to_string() == text).then_some(day)
}

#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Scan {
    Dates,
    Tasks,
    Headings,
}

impl Scan {
    fn matches(self, text: &str) -> bool {
        match self {
            Self::Headings => text.starts_with('#'),
            Self::Tasks => ["[ ]", "[x]", "[X]", "待办", "任务", "负责", "TODO"]
                .iter()
                .any(|s| text.contains(s)),
            Self::Dates => {
                text.chars().any(|c| c.is_ascii_digit())
                    && text.contains(['年', '月', '日', '时', ':', '：', '-', '/', '.'])
            }
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "name",
    content = "args",
    rename_all = "snake_case",
    deny_unknown_fields
)]
enum Tool {
    Read { source: usize, part: usize },
    Find { source: Option<usize>, text: String },
    Scan { source: Option<usize>, kind: Scan },
    Weekday { date: String },
}

pub(super) fn function(name: &str, desc: &str, properties: Value, required: &[&str]) -> Value {
    json!({"type":"function","function":{"name":name, "description":desc,
        "parameters":{"type":"object","properties":properties,"required":required,"additionalProperties":false}}})
}

pub(super) fn tools(has_sources: bool) -> Value {
    let mut list = vec![function(
        "weekday",
        "核对日期和星期",
        json!({"date":{"type":"string","description":"YYYY-MM-DD"}}),
        &["date"],
    )];
    if has_sources {
        let n = json!({"type":"integer","minimum":1});
        list.push(function(
            "read",
            "从指定片段开始阅读，编号从 1 开始",
            json!({"source":n,"part":n}),
            &["source", "part"],
        ));
        list.push(function(
            "find",
            "按关键词查原文，省略 source 检索全部材料",
            json!({"source":n,"text":{"type":"string"}}),
            &["text"],
        ));
        list.push(function(
            "scan",
            "提取可能含日期、任务或标题的片段，省略 source 检索全部材料",
            json!({"source":n,"kind":{"type":"string","enum":["dates","tasks","headings"]}}),
            &["kind"],
        ));
    }
    Value::Array(list)
}

#[derive(Default)]
pub(super) struct History {
    asked: BTreeSet<String>,
    errors: BTreeSet<&'static str>,
    pub stop: bool,
}

impl History {
    pub fn observe(
        &mut self,
        corpus: &mut Corpus,
        call: &Call,
        budget: usize,
        progress: &impl Fn(String),
    ) -> Value {
        let result = self.run(corpus, call, budget, progress);
        let content = result.unwrap_or_else(|issue| {
            if !self.errors.insert(issue) {
                self.stop = true;
            }
            format!("未执行。{issue}")
        });
        json!({"role":"tool","tool_call_id":call.id,"content":content})
    }

    fn run(
        &mut self,
        corpus: &mut Corpus,
        call: &Call,
        budget: usize,
        progress: &impl Fn(String),
    ) -> Result<String, &'static str> {
        if self.stop {
            return Err("请依据已有资料作答");
        }
        let invalid = "只可使用提供的只读工具及其参数";
        let args = serde_json::from_str::<Value>(&call.arguments).map_err(|_| invalid)?;
        let tool = serde_json::from_value::<Tool>(json!({"name":call.name,"args":args}))
            .map_err(|_| invalid)?;
        if !self.asked.insert(format!("{tool:?}")) {
            return Err("已查询过相同内容，请换用其他片段或结束");
        }
        progress(
            match &tool {
                Tool::Read { .. } => "正在回读原文",
                Tool::Find { .. } => "正在检索材料",
                Tool::Scan {
                    kind: Scan::Dates, ..
                } => "正在核对材料中的日期",
                Tool::Scan {
                    kind: Scan::Tasks, ..
                } => "正在查找待办事项",
                Tool::Scan {
                    kind: Scan::Headings,
                    ..
                } => "正在查看材料结构",
                Tool::Weekday { .. } => "正在核对日期与星期",
            }
            .into(),
        );
        corpus.query(tool, budget)
    }
}

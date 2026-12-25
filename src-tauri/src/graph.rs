//! Reviewed knowledge, always bound to a managed project and the current source revision.
use crate::{files, library, models::Workspace, AppState};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
};

macro_rules! record {
    ($name:ident {$( $key:ident: $value:ty ),* $(,)?}) => {
        #[derive(Clone,Debug,Default,PartialEq,Eq,Serialize,Deserialize)]
        #[serde(default,rename_all="camelCase",deny_unknown_fields)]
        pub(crate) struct $name { $(pub $key: $value,)* }
    }
}
record!(Binding {
    field: String,
    target: String,
    digest: String
});
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Schema {
    pub types: Vec<String>,
    pub fields: Vec<Field>,
    pub separate: Vec<Vec<String>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub bindings: Vec<Binding>,
}
record!(Field {
    id: String,
    name: String,
    from: String,
    kind: String,
    to: String,
    inverse: String,
    unit: String,
    hint: String,
    aliases: Vec<String>,
    identity: bool,
    temporal: bool,
    many: bool
});
record!(Entity {id:String,name:String,kind:String,aliases:Vec<String>});
record!(Fact {
    id: String,
    subject: String,
    predicate: String,
    value: String,
    object: String,
    date: String,
    doc: String,
    hash: String,
    line: usize,
    quote: String,
    status: String,
    method: String
});
record!(Graph {schema:Schema,entities:Vec<Entity>,facts:Vec<Fact>,sources:Vec<Source>,enabled:bool});
record!(Source {
    doc: String,
    hash: String,
    partial: bool,
    issues: Vec<String>
});
record!(Input {
    doc: String,
    hash: String,
    text: String,
    title: String,
    partial: bool,
    target: String,
    model: String,
    host: String
});
record!(Proposed {entities:Vec<Entity>,facts:Vec<Fact>,issues:Vec<String>});
record!(GraphChoice {
    entity_id: String,
    fact_id: String,
    relevant: bool,
    key: String
});
record!(Reply {
    choices: Vec<GraphChoice>,
    text: String,
    ids: Vec<String>,
    status: String,
    candidates: Vec<String>,
    subject: String,
    anchor: String,
    aggregate: bool
});

pub(crate) fn default_schema() -> Schema {
    let types = ["活动", "人物", "组织", "场地", "项目", "作品", "概念"]
        .into_iter()
        .map(str::to_owned)
        .collect();
    let fields = [
        ("code", "活动编号", "活动", "text", "", "", "", false),
        ("year", "年份", "活动", "text", "", "", "", false),
        ("branch", "分馆", "活动", "text", "", "", "", false),
        ("season", "季节", "活动", "text", "", "", "", false),
        ("state", "状态", "活动", "text", "", "", "", false),
        (
            "registered",
            "登记人数",
            "活动",
            "number",
            "",
            "",
            "人",
            false,
        ),
        (
            "capacity",
            "报名名额",
            "活动",
            "number",
            "",
            "",
            "人",
            false,
        ),
        ("day", "活动日期", "活动", "date", "", "", "", false),
        (
            "venue",
            "举办于",
            "活动",
            "relation",
            "场地",
            "在此举办的活动",
            "",
            true,
        ),
        ("host", "主持人代号", "活动", "text", "", "", "", false),
        (
            "leader",
            "领读人",
            "活动",
            "relation",
            "人物",
            "领读",
            "",
            true,
        ),
        (
            "duty",
            "值班人",
            "场地",
            "relation",
            "人物",
            "值班场地",
            "",
            true,
        ),
        (
            "owner",
            "负责人",
            "项目",
            "relation",
            "人物",
            "负责",
            "",
            false,
        ),
        (
            "employer",
            "任职于",
            "人物",
            "relation",
            "组织",
            "成员",
            "",
            true,
        ),
        (
            "author", "作者", "作品", "relation", "人物", "作品", "", true,
        ),
        (
            "about",
            "讨论",
            "作品",
            "relation",
            "概念",
            "相关作品",
            "",
            true,
        ),
    ]
    .into_iter()
    .map(|(id, name, from, kind, to, inverse, unit, many)| Field {
        id: id.into(),
        name: name.into(),
        from: from.into(),
        kind: kind.into(),
        to: to.into(),
        inverse: inverse.into(),
        unit: unit.into(),
        hint: String::new(),
        many,
        ..Default::default()
    })
    .collect();
    Schema {
        types,
        fields,
        ..Default::default()
    }
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

pub(crate) mod transfer;
mod linked;
pub(crate) mod mapping;
pub(crate) mod notation;
pub(crate) mod refresh;
pub(crate) mod revision;
pub(crate) mod service;
mod store;
pub(crate) mod organize;
mod validate;
pub(crate) use store::{purge_document, validate_snapshot};
#[cfg(test)]
mod tests;

#[cfg(test)]
mod eval33;
pub(crate) mod extract;
mod model;
pub(crate) mod practice;
mod query;
pub(crate) mod recall;

#[cfg(test)]
mod eval37;

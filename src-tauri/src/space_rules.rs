//! Per-library answer and retrieval preferences. Stored with conversation data,
//! never in the managed or external document tree. No provider keys or URLs.
use crate::{
    assistant, maintenance,
    models::{Provider, SearchResponse, SearchResult, Workspace},
    AppState,
};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::State;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct Rules {
    pub prompt: String,
    pub model: String,
    pub reading_mode: String,
    pub mode: String,
    pub allow_web: bool,
    pub templates: Vec<String>,
    pub recall: usize,
    pub limit: usize,
    pub per_document: usize,
    pub wiki: bool,
    pub local_lookup: bool,
    pub gap_lookup: bool,
    pub expand_parents: bool,
    pub deduplicate: bool,
    pub min_score: Option<f64>,
    pub test_questions: Vec<String>,
}
impl Default for Rules {
    fn default() -> Self {
        Self {
            prompt: String::new(),
            model: String::new(),
            reading_mode: "auto".into(),
            mode: String::new(),
            allow_web: true,
            templates: vec![],
            recall: 60,
            limit: 12,
            per_document: 12,
            wiki: true,
            local_lookup: true,
            gap_lookup: false,
            expand_parents: true,
            deduplicate: true,
            min_score: None,
            test_questions: vec![],
        }
    }
}
impl Rules {
    pub fn validate(&self) -> Result<(), String> {
        if !matches!(self.mode.as_str(), "" | "keyword" | "hybrid" | "rerank" | "deep" | "bridges")
            || !matches!(self.reading_mode.as_str(), "auto" | "grounded" | "mixed")
            || !(1..=60).contains(&self.recall)
            || !(1..=12).contains(&self.limit)
            || !(1..=12).contains(&self.per_document)
            || self.min_score.is_some_and(|s| !(0.0..=1.0).contains(&s))
        {
            return Err("检索方式、门槛或数量无效".into());
        }
        if self.prompt.chars().count() > 1200
            || self.prompt.contains('\0')
            || self.templates.len() > 8
            || self.test_questions.len() > 12
            || self
                .templates
                .iter()
                .chain(&self.test_questions)
                .any(|x| x.trim().is_empty() || x.chars().count() > 300 || x.contains('\0'))
        {
            return Err(
                "回答要求限 1200 字，模板最多 8 项，测试题最多 12 项，每项限 300 字".into(),
            );
        }
        valid_model(&self.model)
    }
    pub fn configure(
        &self,
        provider: &mut Provider,
        requested: Option<&str>,
    ) -> Result<(), String> {
        let model = requested
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .unwrap_or(self.model.trim());
        valid_model(model)?;
        if !model.is_empty() {
            provider.model = model.to_string();
        }
        Ok(())
    }
    pub fn trim(&self, results: &mut Vec<SearchResult>) {
        if self.deduplicate {
            let mut seen = std::collections::HashSet::new();
            results.retain(|hit| {
                seen.insert((
                    hit.path.clone(),
                    hit.text.split_whitespace().collect::<Vec<_>>().join(" "),
                ))
            });
        }
        if self.per_document < 12 {
            let mut counts = std::collections::HashMap::new();
            results.retain(|hit| {
                let n = counts.entry(hit.path.clone()).or_insert(0usize);
                *n += 1;
                *n <= self.per_document
            });
        }
        results.truncate(self.limit);
    }
}
fn valid_model(model: &str) -> Result<(), String> {
    if model.len() > 256 || model.chars().any(char::is_control) || model.contains("://") {
        Err("请填写当前服务的模型 ID，不要输入网址".into())
    } else {
        Ok(())
    }
}
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub revision: i64,
    pub rules: Rules,
    pub previous: Option<Rules>,
}
pub fn record(trace: &mut crate::assistant_sources::Trace, revision: i64) {
    if revision > 0 {
        trace.steps.push(format!("空间规则 · 版本 {revision}"));
    }
}
fn db_err(_: rusqlite::Error) -> String {
    "无法读取或保存空间规则，请重新打开空间后重试".into()
}
fn decode(raw: &str) -> Result<Rules, String> {
    let rules: Rules = serde_json::from_str(raw).map_err(|_| "空间规则格式无效")?;
    rules.validate()?;
    Ok(rules)
}
pub(crate) fn read(c: &Connection, owner: &str) -> Result<Snapshot, String> {
    let row = c
        .query_row(
            "SELECT revision,current_rules,previous_rules FROM space_answer_rules WHERE owner=?1",
            [owner],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, Option<String>>(2)?,
                ))
            },
        )
        .optional()
        .map_err(db_err)?;
    match row {
        None => Ok(Snapshot {
            revision: 0,
            rules: Rules::default(),
            previous: None,
        }),
        Some((revision, now, old)) => Ok(Snapshot {
            revision,
            rules: decode(&now)?,
            previous: old.as_deref().map(decode).transpose()?,
        }),
    }
}
pub fn settings_snapshot(data: &Path, workspace: &str) -> Result<Snapshot, String> {
    if workspace == assistant::GENERAL_OWNER || !data.join("assistant.sqlite3").is_file() {
        return Ok(Snapshot {
            revision: 0,
            rules: Rules::default(),
            previous: None,
        });
    }
    read(&assistant::open(data)?, workspace)
}
pub fn resolve(data: &Path, workspace: &str) -> Result<Rules, String> {
    Ok(settings_snapshot(data, workspace)?.rules)
}
pub fn validate_snapshot(c: &Connection) -> Result<(), String> {
    if !c.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='space_answer_rules')",[],|r|r.get::<_,bool>(0)).map_err(db_err)?{return Ok(())}
    let mut stmt = c
        .prepare("SELECT owner,revision,current_rules,previous_rules FROM space_answer_rules")
        .map_err(db_err)?;
    let mut rows = stmt.query([]).map_err(db_err)?;
    while let Some(r) = rows.next().map_err(db_err)? {
        let owner: String = r.get(0).map_err(db_err)?;
        if owner.len() > 160
            || !(owner.starts_with("managed:") || owner.starts_with("external:"))
            || r.get::<_, i64>(1).map_err(db_err)? < 1
        {
            return Err("空间规则身份或版本无效".into());
        }
        decode(&r.get::<_, String>(2).map_err(db_err)?)?;
        if let Some(s) = r.get::<_, Option<String>>(3).map_err(db_err)? {
            decode(&s)?;
        }
    }
    Ok(())
}
fn current(state: &AppState, root: &str) -> Result<(Workspace, String), String> {
    let ws = crate::workspace(state)?;
    if ws.root != Path::new(root) {
        return Err("资料空间已切换，请重新打开管理页".into());
    }
    let owner = assistant::workspace_id(&state.data_dir, &ws);
    Ok((ws, owner))
}
#[tauri::command]
pub fn space_answer_rules(
    state: State<'_, AppState>,
    root: Option<String>,
    project_id: Option<String>,
) -> Result<Snapshot, String> {
    let owner = if let Some(project) = project_id {
        crate::library::project_root(&state.data_dir, &project)?;
        format!("managed:{project}")
    } else {
        current(&state, root.as_deref().ok_or("未指定空间")?)?.1
    };
    read(&assistant::open(&state.data_dir)?, &owner)
}
pub(crate) fn save(data: &Path, owner: &str, revision: i64, rules: Rules) -> Result<Snapshot, String> {
    rules.validate()?;
    let _permit = maintenance::mutation(data)?;
    let mut c = assistant::open(data)?;
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_err)?;
    let prev = read(&tx, owner)?;
    if prev.revision != revision {
        return Err("空间规则已更新，请重新打开管理页后再保存".into());
    }
    if prev.rules == rules {
        return Ok(prev);
    }
    let encode = |x: &Rules| serde_json::to_string(x).map_err(|_| "规则编码失败");
    tx.execute("INSERT INTO space_answer_rules(owner,revision,current_rules,previous_rules) VALUES(?1,?2,?3,?4) ON CONFLICT(owner) DO UPDATE SET revision=excluded.revision,current_rules=excluded.current_rules,previous_rules=excluded.previous_rules",
        params![owner,revision+1,encode(&rules)?,encode(&prev.rules)?]).map_err(db_err)?;
    let result = read(&tx, owner)?;
    tx.commit().map_err(db_err)?;
    Ok(result)
}
#[tauri::command]
pub fn save_space_answer_rules(
    state: State<'_, AppState>,
    root: String,
    revision: i64,
    rules: Rules,
) -> Result<Snapshot, String> {
    crate::check_idle(&state)?;
    let (_, owner) = current(&state, &root)?;
    if let Some(id) = owner.strip_prefix("managed:") {
        if !crate::library::list(&state.data_dir)?
            .projects
            .iter()
            .any(|p| p.id == id && !p.archived)
        {
            return Err("已归档空间只允许查看".into());
        }
    }
    save(&state.data_dir, &owner, revision, rules)
}
#[tauri::command]
pub async fn preview_space_retrieval(
    state: State<'_, AppState>,
    root: String,
    query: String,
    rules: Rules,
    remote: bool,
) -> Result<SearchResponse, String> {
    rules.validate()?;
    let (ws, _) = current(&state, &root)?;
    let generation = state.workspace_generation.load(Ordering::SeqCst);
    let mode = if !remote && matches!(rules.mode.as_str(), "bridges" | "deep") {
        "bridges"
    } else if !remote {
        "keyword"
    } else if rules.mode.is_empty() {
        "hybrid"
    } else {
        rules.mode.as_str()
    };
    let cancel = AtomicBool::new(false);
    let result = crate::search_with_rules(
        &state,
        &query,
        None,
        mode != "keyword",
        Some(mode),
        &cancel,
        None,
        Some(ws),
        Some(&rules),
    )
    .await?;
    if generation != state.workspace_generation.load(Ordering::SeqCst) {
        return Err("空间已切换，已丢弃试查结果".into());
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_are_isolated_reversible_and_versioned() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        let a = "managed:inbox";
        let b = "external:other";
        let mut rules = Rules::default();
        rules.mode = "keyword".into();
        rules.prompt = "先给结论，标明单位".into();
        let snap = save(data, a, 0, rules.clone()).unwrap();
        assert_eq!(resolve(data, a).unwrap(), rules);
        assert_eq!(resolve(data, b).unwrap(), Rules::default());
        assert_eq!(
            resolve(data, assistant::GENERAL_OWNER).unwrap(),
            Rules::default()
        );
        assert!(save(data, a, 0, Rules::default()).is_err());
        let reset = save(data, a, snap.revision, snap.previous.unwrap()).unwrap();
        assert_eq!(reset.revision, 2);
        assert_eq!(reset.previous, Some(rules));
        validate_snapshot(&assistant::open(data).unwrap()).unwrap();
    }
    #[test]
    fn bad_values_rejected_and_model_cannot_change_destination() {
        let mut rules = Rules::default();
        rules.model = "custom-fast".into();
        let mut p = Provider::default();
        let origin = p.base_url.clone();
        rules.configure(&mut p, None).unwrap();
        assert_eq!(p.model, "custom-fast");
        rules.configure(&mut p, Some("fast")).unwrap();
        assert_eq!(p.model, "fast");
        assert_eq!(p.base_url, origin);
        assert!(rules
            .configure(&mut p, Some("https://invalid.test"))
            .is_err());
        rules.limit = 0;
        assert!(rules.validate().is_err());
        rules.limit = 6;
        rules.test_questions = vec!["a".into(); 13];
        assert!(rules.validate().is_err());
    }
    #[test]
    fn custom_prompt_is_bounded_not_reused_in_general_chat() {
        let tmp = tempfile::tempdir().unwrap();
        let data = tmp.path();
        save(
            data,
            "managed:inbox",
            0,
            Rules {
                prompt: "回答开头只列结论".into(),
                ..Default::default()
            },
        )
        .unwrap();
        let compose = |owner: &str, cap| {
            assistant::memory::compose(data, owner, None, &Default::default(), cap).0
        };
        assert!(compose("managed:inbox", 1500).contains("开头只列"));
        assert!(compose(assistant::GENERAL_OWNER, 1500).is_empty());
        assert!(compose("managed:inbox", 3).is_empty());
    }
}

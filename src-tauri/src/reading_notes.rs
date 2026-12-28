//! Reading notes remain ordinary managed Markdown. Never resolve an append target by title.
use crate::{documents, library, workspace, AppState};
use tauri::State;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReadingUpdate {
    project_id: String,
    document_id: String,
    path: String,
    expected_hash: String,
    addition: String,
    replaces: Option<String>,
}

pub(crate) fn reading_link(value: &str) -> Option<(&str, &str)> {
    let rest = value.strip_prefix("inkstone-source:v2/")?;
    let mut fields = rest.split('/');
    let id = fields.next()?;
    if uuid::Uuid::parse_str(id).ok()?.to_string() != id {
        return None;
    }
    let hash = fields.next()?;
    let lines = fields.next()?.split_once('-')?;
    let span = fields.next()?.split_once('-')?;
    let digest = |s: &str| {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    };
    let parse = |s: &str| s.parse::<usize>().ok().filter(|n| n.to_string() == s);
    let start = parse(lines.0)?;
    let end = parse(lines.1)?;
    let offset = parse(span.0)?;
    let len = parse(span.1)?;
    if id.len() != 36
        || !digest(hash)
        || !digest(fields.next()?)
        || !digest(fields.next()?)
        || !digest(fields.next()?)
        || fields.next().is_some()
        || start == 0
        || end < start
        || end > 10_000_000
        || offset.checked_add(len)? > 32 * 1024 * 1024
        || !(1..=16000).contains(&len)
    {
        return None;
    }
    Some((id, hash))
}

fn updated_text(before: &str, addition: &str, replaces: Option<&str>) -> Result<String, String> {
    if let Some(old) = replaces {
        if reading_link(old).map(|p| p.0) != reading_link(addition).map(|p| p.0)
            || reading_link(old).is_none()
            || before.matches(old).count() != 1
        {
            return Err("这条出处已更改或出现多次，请重新核对。".into());
        }
        return Ok(before.replacen(old, addition, 1));
    }
    if addition.len() > 256 * 1024
        || !addition.starts_with("> ")
        || !addition.contains("](inkstone-source:v2/")
    {
        return Err("请检查摘录和想法的内容及长度。".into());
    }
    let eol = if before.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let gap = if before.is_empty() || before.ends_with(&format!("{eol}{eol}")) {
        String::new()
    } else if before.ends_with('\n') {
        eol.into()
    } else {
        eol.repeat(2)
    };
    Ok(format!(
        "{before}{gap}{}{eol}",
        addition.replace("\r\n", "\n").replace('\n', eol)
    ))
}

#[tauri::command]
pub async fn reading_note_update(
    state: State<'_, AppState>,
    change: ReadingUpdate,
) -> Result<documents::SaveResult, String> {
    let active = workspace(&state)?;
    let data = state.data_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let doc = library::get(&data, &change.document_id)?;
        let name = doc.path.to_lowercase();
        if doc.project_id != change.project_id
            || doc.status != "ready"
            || doc.path != change.path
            || !(name.ends_with(".md") || name.ends_with(".markdown"))
            || library::project_at_root(&data, &active.root).as_deref()
                != Some(change.project_id.as_str())
            || crate::organization::is_archived(&data, &change.project_id)?
        {
            return Err("目标笔记已变化或不可写，请重新选择。".into());
        }
        let file = documents::read(&active, &data, &doc.path)?;
        let content = updated_text(&file.content, &change.addition, change.replaces.as_deref())?;
        let link = if change.replaces.is_some() {
            change.addition.as_str()
        } else {
            change
                .addition
                .split_once("](inkstone-source:v2/")
                .and_then(|(before, _)| change.addition[before.len() + 2..].split_once(')'))
                .map(|(link, _)| link)
                .ok_or("无法识别这条出处。")?
        };
        let (id, hash) = reading_link(link).ok_or("读书笔记的出处不完整。")?;
        let source = library::get(&data, id)?;
        if source.project_id != doc.project_id
            || source.status != "ready"
            || id == doc.id
            || documents::read(&active, &data, &source.path)?.hash != hash
        {
            return Err("原文已变化或不可用，请重新核对。".into());
        }
        documents::save_if_clean(&active, &data, &doc.path, &content, &change.expected_hash)
    })
    .await
    .map_err(|_| "保存中断，请先检查目标笔记。".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reading_update_preserves_original_bytes_and_limits_relinks() {
        let link = format!(
            "inkstone-source:v2/00000000-0000-0000-0000-000000000001/{0}/1-1/0-1/{0}/{0}/{0}",
            "a".repeat(64)
        );
        let quote = format!("> x\n\n[source]({link})");
        let note = updated_text("A  \r\n", &quote, None).unwrap();
        assert_eq!(note, format!("A  \r\n\r\n> x\r\n\r\n[source]({link})\r\n"));
        let new_link = link.replace("1-1", "2-2");
        assert_eq!(
            updated_text(&note, &new_link, Some(&link)).unwrap(),
            note.replace(&link, &new_link)
        );
        assert!(updated_text(&note.repeat(2), &new_link, Some(&link)).is_err());
        assert!(updated_text(&note, "replace all", Some("x")).is_err());
    }
}

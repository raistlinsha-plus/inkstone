use super::*;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub(super) document_id: String,
    pub(super) task_id: String,
    pub(super) hash: String,
}

fn persist(c: &Connection, id: &str, r: &Receipt) -> Result<(), String> {
    c.execute("INSERT INTO meeting_writes(review,idx,receipt) VALUES(?,?,?) ON CONFLICT(review,idx) DO UPDATE SET receipt=excluded.receipt",
      params![id,r.index,serde_json::to_string(r).map_err(error)?]).map_err(error)?;
    Ok(())
}

fn task_line(
    text: &str,
    id: &str,
) -> Result<(calendar::tasks::TaskRow, std::ops::Range<usize>), String> {
    let row = calendar::tasks::rows(text)
        .into_iter()
        .find(|r| r.id() == id && !r.duplicate())
        .ok_or("任务已移动、删除或身份重复。")?;
    let mut starts = vec![0];
    starts.extend(text.match_indices('\n').map(|(i, _)| i + 1));
    let start = starts[row.line_number() - 1];
    let end = start + text[start..].find('\n').unwrap_or(text.len() - start);
    let end = if text[start..end].ends_with('\r') {
        end - 1
    } else {
        end
    };
    Ok((row, start..end))
}

fn new_title(i: &Item) -> String {
    match &i.owner {
        Some(name) if !i.title.contains(name.as_str()) => format!("{} · {}", name, i.title),
        _ => i.title.clone(),
    }
}
fn proposal(
    data: &Path,
    j: &Review,
    index: usize,
    target: Option<Target>,
) -> Result<Receipt, String> {
    let i = j
        .items
        .get(index)
        .filter(|i| i.kind == Kind::Action)
        .ok_or("只能从明确的行动项写入任务。")?;
    if let Some(t) = target {
        if t.document_id == j.source {
            return Err("请选择独立任务笔记，避免改写会议原文。".into());
        }
        let (_, f) = note(data, &j.project, &t.document_id)?;
        if f.hash != t.hash || f.draft.is_some() {
            return Err("任务已变化，请刷新后核对。".into());
        }
        let (row, range) = task_line(&f.content, &t.task_id)?;
        if row.is_done() {
            return Err("该任务已经完成。".into());
        }
        let before = f.content[range.clone()].to_owned();
        let mut after = before.clone();
        if let Some(due) = &i.due {
            if row.date_field("due").is_some() {
                let mut starts = vec![0];
                starts.extend(f.content.match_indices('\n').map(|(n, _)| n + 1));
                let d = row
                    .date_range(&f.content, &starts, "due")
                    .ok_or("日期格式无法安全替换。")?;
                after.replace_range(d.start - range.start..d.end - range.start, due);
            } else {
                let marker = after
                    .rfind("<!--inkstone-task:v1 ")
                    .ok_or("任务缺少标记。")?;
                let brace = marker + after[marker..].find('{').ok_or("任务标记格式异常。")? + 1;
                after.insert_str(brace, &format!("\"due\":\"{due}\","));
            }
        }
        Ok(Receipt {
            index,
            task_id: t.task_id,
            document_id: t.document_id,
            title: row.title().into(),
            before,
            after,
            status: "pending".into(),
        })
    } else {
        let title = new_title(i);
        if candidates(data, &j.project)?
            .iter()
            .any(|t| t.title == title || t.title == i.title)
        {
            return Err("空间中已有同名任务，请选择原任务核对。".into());
        }
        let task_id = Uuid::new_v4().to_string();
        let mut meta = serde_json::json!({"id":task_id});
        if let Some(due) = &i.due {
            meta["due"] = serde_json::json!(due)
        }
        let after = format!("- [ ] {title} <!--inkstone-task:v1 {meta}-->");
        Ok(Receipt {
            index,
            task_id,
            document_id: String::new(),
            title,
            before: String::new(),
            after,
            status: "pending".into(),
        })
    }
}
fn replace(data: &Path, j: &Review, r: &Receipt, reverse: bool) -> Result<(), String> {
    let (doc, f) = note(data, &j.project, &r.document_id)?;
    if f.draft.is_some() {
        return Err("任务笔记有未保存的编辑，请保存后重新核对。".into());
    }
    let (from, to) = if reverse {
        (&r.after, &r.before)
    } else {
        (&r.before, &r.after)
    };
    let (_, mut range) = task_line(&f.content, &r.task_id)?;
    let old = &f.content[range.clone()];
    if old == to {
        return Ok(());
    }
    if old != from {
        return Err("这一项已被编辑，保留手改，请打开任务比较。".into());
    }
    if to.is_empty() {
        if f.content[range.end..].starts_with("\r\n") {
            range.end += 2
        } else if f.content[range.end..].starts_with('\n') {
            range.end += 1
        }
    }
    let mut content = f.content;
    content.replace_range(range, to);
    documents::save_if_clean(
        &documents::library_workspace(data, &j.project)?,
        data,
        &doc.path,
        &content,
        &f.hash,
    )?;
    Ok(())
}
pub(super) fn apply(
    data: &Path,
    id: &str,
    index: usize,
    target: Option<Target>,
) -> Result<(), String> {
    let _lock = WRITE_LOCK.lock().map_err(error)?;
    let _permit = maintenance::mutation(data)?;
    let c = store(data)?;
    let j = read_review(&c, id)?;
    current(data, &j)?;
    let mut r = match receipts(&c, id)?.into_iter().find(|r| r.index == index) {
        Some(r) if r.status == "applied" => return Ok(()),
        Some(r) if r.status == "pending" => r,
        Some(_) => return Err("这项确认已经撤销或正在撤销。".into()),
        None => proposal(data, &j, index, target)?,
    };
    persist(&c, id, &r)?;
    if r.document_id.is_empty() {
        let previous = candidates(data, &j.project)?
            .into_iter()
            .find(|t| t.task_id == r.task_id);
        if let Some(t) = previous {
            r.document_id = t.document_id;
        } else {
            let saved = crate::task_note::append(data, &j.project, "任务清单.md", &r.after)?;
            r.document_id = saved.document.document_id;
        }
    } else {
        replace(data, &j, &r, false)?;
    }
    r.status = "applied".into();
    persist(&c, id, &r)
}
pub(super) fn undo(data: &Path, id: &str, index: usize) -> Result<(), String> {
    let _lock = WRITE_LOCK.lock().map_err(error)?;
    let _permit = maintenance::mutation(data)?;
    let c = store(data)?;
    let j = read_review(&c, id)?;
    note(data, &j.project, &j.source)?;
    let mut r = receipts(&c, id)?
        .into_iter()
        .find(|r| r.index == index)
        .ok_or("没有这项操作的回执。")?;
    if r.status == "undone" {
        return Ok(());
    }
    let recovering = r.status == "undoing";
    if !recovering && r.status != "applied" {
        return Err("请先核对未完成的写入。".into());
    }
    if recovering && r.before.is_empty() {
        let (_, f) = note(data, &j.project, &r.document_id)?;
        if !f.content.contains(&r.task_id) {
            r.status = "undone".into();
            return persist(&c, id, &r);
        }
    }
    r.status = "undoing".into();
    persist(&c, id, &r)?;
    if let Err(e) = replace(data, &j, &r, true) {
        r.status = "applied".into();
        persist(&c, id, &r)?;
        return Err(e);
    }
    r.status = "undone".into();
    persist(&c, id, &r)
}

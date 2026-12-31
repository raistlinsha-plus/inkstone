use super::*;
use crate::{calendar::global, personal_tasks};
use serde_json::{json, Value};
use std::io::Write;

fn instant(value: &str, zone: &str) -> Res<chrono::DateTime<chrono_tz::Tz>> {
    let fmt = "%Y-%m-%dT%H:%M";
    let date = chrono::NaiveDateTime::parse_from_str(value, fmt).map_err(|_| "请检查日程时间。")?;
    if date.format(fmt).to_string() != value {
        return Err("请检查日期格式。".into());
    }
    date.and_local_timezone(zone.parse::<chrono_tz::Tz>().map_err(|_| "未知时区")?)
        .single()
        .ok_or_else(|| "夏令时切换导致时间不存在或有歧义，请调整。".into())
}
pub(super) fn validate(items: &[Item], zone: &str) -> Res<()> {
    if items.len() > 12
        || ["desktop", "report"]
            .iter()
            .any(|k| items.iter().filter(|i| i.kind == *k).count() > 1)
    {
        return Err("一次最多交付 12 项，含一份报告和一份窗口草稿。".into());
    }
    for i in items {
        if i.title.trim().is_empty()
            || i.title.chars().count() > 120
            || i.title.chars().any(char::is_control)
            || i.title.contains("<!--")
            || i.body.contains('\0')
            || i.body.chars().count() > 60000
        {
            return Err("请检查标题、正文长度和特殊字符。".into());
        }
        match i.kind.as_str() {
            "task" if i.body.is_empty() && i.end.is_empty() => {
                if !i.start.is_empty()
                    && chrono::NaiveDate::parse_from_str(&i.start, "%Y-%m-%d")
                        .map(|d| d.to_string())
                        .ok()
                        .as_ref()
                        != Some(&i.start)
                {
                    return Err("请检查任务截止日期。".into());
                }
            }
            "event" if i.body.chars().count() <= 2000 => {
                if instant(&i.start, zone)? >= instant(&i.end, zone)? {
                    return Err("结束时间应晚于开始时间。".into());
                }
            }
            "report" | "desktop"
                if i.start.is_empty()
                    && i.end.is_empty()
                    && !i.body.trim().is_empty()
                    && (i.kind != "desktop" || i.body.chars().count() <= 10000) => {}
            _ => return Err("请检查交付类型、正文和日期。".into()),
        }
    }
    Ok(())
}
fn task(i: &Item, id: &str) -> String {
    let mut meta = json!({"id":id});
    if !i.start.is_empty() {
        meta["due"] = json!(i.start)
    }
    format!("- [ ] {} <!--inkstone-task:v1 {meta}-->", i.title.trim())
}
fn event(i: &Item, id: &str, zone: &str) -> Res<Value> {
    Ok(
        json!({"id":id,"title":i.title,"allDay":false,"status":"planned","timeZone":zone,"start":instant(&i.start,zone)?.to_rfc3339(),"end":instant(&i.end,zone)?.to_rfc3339(),"notes":i.body}),
    )
}
fn parse(content: &str) -> Res<Value> {
    let err = "个人日历已变化，请检查原文。";
    serde_json::from_str(
        content
            .strip_prefix("~~~calendar\n")
            .and_then(|s| s.strip_suffix("\n~~~\n"))
            .ok_or(err)?,
    )
    .map_err(|_| err.into())
}
pub(super) fn write(data: &Path, r: &Record, n: usize) -> Res<String> {
    let i = &r.run.items[n];
    let id = &r.ops[n];
    match i.kind.as_str() {
        "task" => {
            let content = task(i, id);
            personal_tasks::batch(
                data,
                &[personal_tasks::Change {
                    id: id.clone(),
                    expected_hash: String::new(),
                    content,
                }],
            )?;
            Ok("已添加到个人任务".into())
        }
        "event" => {
            let doc = global::personal_calendar(data)?;
            let mut v = parse(&doc.content)?;
            let events = v["events"].as_array_mut().ok_or("日历无法读取")?;
            let e = event(i, id, &r.zone)?;
            if let Some(old) = events.iter().find(|e| e["id"] == *id) {
                if old != &e {
                    return Err(CHANGED.into());
                }
            } else {
                events.push(e);
            }
            global::update_personal(data, &doc.hash, &format!("~~~calendar\n{v}\n~~~\n"))?;
            Ok("已添加到个人日历".into())
        }
        "report" => {
            let path = r.destinations.get(&n).ok_or(CHANGED)?;
            let dir = path.parent().ok_or(CHANGED)?;
            if dir.canonicalize().ok().as_deref() != Some(dir) {
                return Err(CHANGED.into());
            }
            let err = "保存失败，请检查磁盘空间和文件名。";
            let mut file = tempfile::NamedTempFile::new_in(dir).map_err(|_| err)?;
            file.write_all(i.body.as_bytes()).map_err(|_| err)?;
            file.as_file().sync_all().map_err(|_| err)?;
            file.persist_noclobber(path).map_err(|_| err)?;
            Ok(format!("已保存 · {}", name(path)))
        }
        _ => Err(CHANGED.into()),
    }
}
pub(super) fn verify(data: &Path, r: &Record, n: usize) -> Res<bool> {
    let i = &r.run.items[n];
    let id = &r.ops[n];
    Ok(match i.kind.as_str() {
        "task" => personal_tasks::list(data)?
            .iter()
            .any(|t| t.id == *id && t.content == task(i, id)),
        "event" => {
            let expected = event(i, id, &r.zone)?;
            parse(&global::personal_calendar(data)?.content)?["events"]
                .as_array()
                .is_some_and(|events| events.contains(&expected))
        }
        "report" => r
            .destinations
            .get(&n)
            .is_some_and(|p| read_text(p).ok().as_deref() == Some(&i.body)),
        _ => false,
    })
}

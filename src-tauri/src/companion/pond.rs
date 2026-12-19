//! A local seven-day unlock. Never store document paths, prompts or durations.
use super::*;
use std::collections::BTreeSet;

const REQUIRED: usize = 7;
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub(super) struct Pond {
    days: BTreeSet<String>,
    paused: bool,
    cloud: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct PondStatus {
    pub days: usize,
    pub unlocked: bool,
    pub enabled: bool,
    pub cloud: bool,
}
pub(super) fn migrate(data: &mut Data) {
    // None denotes a pre-upgrade payload. Clearing writes Some(empty) so prior
    // confirmed days cannot silently return on the next launch.
    if data.pond.is_none() {
        let mut pond = Pond::default();
        for entry in &data.ledger {
            if pond.days.len() == REQUIRED {
                break;
            }
            pond.days.insert(entry.day.clone());
        }
        data.pond = Some(pond);
    }
}
pub(super) fn status(data: &Data) -> PondStatus {
    let p = data.pond.as_ref().expect("pond initialized by load");
    PondStatus {
        days: p.days.len(),
        unlocked: p.days.len() >= REQUIRED,
        enabled: !p.paused,
        cloud: p.cloud,
    }
}
pub(super) fn available(data: &Data, id: &str) -> bool {
    valid_character(id) && (id != "aji" || status(data).unlocked)
}
pub(super) fn valid(data: &Data) -> bool {
    let Some(p) = &data.pond else { return false };
    p.days.len() <= REQUIRED
        && (!p.cloud || status(data).unlocked)
        && p.days.iter().all(|day| {
            chrono::NaiveDate::parse_from_str(day, "%Y-%m-%d").is_ok_and(|d| d.to_string() == *day)
        })
}

pub fn activity(data: &Path, action: &str, context: Option<Context>) -> Result<PondStatus, String> {
    let _permit = maintenance::mutation(data)?;
    let mut c = open(data)?;
    let tx = c
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(err)?;
    let mut d = load(&tx)?;
    // Silent daily marks must not invalidate an open story or preview.
    if action != "mark" {
        check(&d, &context.ok_or("请重新打开书房")?)?;
        d.revision += 1;
    }
    let p = d.pond.as_mut().ok_or("请重新打开书房")?;
    match action {
        "mark" => {
            if p.paused
                || p.days.len() >= REQUIRED
                || !p.days.insert(
                    tx.query_row("SELECT date('now','localtime')", [], |row| {
                        row.get::<_, String>(0)
                    })
                    .map_err(err)?,
                )
            {
                return Ok(status(&d));
            }
        }
        "pause" => p.paused = true,
        "resume" => p.paused = false,
        "cloud" if p.days.len() >= REQUIRED && d.settings.character_id == "aji" => p.cloud = true,
        "clear" => {
            p.days.clear();
            p.cloud = false;
            p.paused = true;
            if d.settings.character_id == "aji" {
                d.settings.character_id = "motuan".into()
            }
        }
        _ => return Err("砚池操作不可用".into()),
    }
    save(&tx, &d)?;
    tx.commit().map_err(err)?;
    Ok(status(&d))
}

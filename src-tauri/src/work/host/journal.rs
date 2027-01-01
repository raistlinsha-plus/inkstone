//! Only the native executor constructs these receipts. An interrupted action may
//! finish after its run has stopped. Identity, not the old generation, decides
//! whether the receipt belongs to that action. This never reactivates a run.
use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::work) enum State {
    Pending,
    Verified,
    Unknown,
    Rejected,
    Undone,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(in crate::work) struct Receipt {
    pub(in crate::work) action_id: String,
    pub(in crate::work) tool: String,
    pub(in crate::work) state: State,
    target: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    view_proof: Option<String>,
}
#[derive(Serialize, Deserialize)]
pub(in crate::work) struct Pending {
    id: String,
    movement: Option<Move>,
}

pub(super) fn begin(
    r: &mut Record,
    id: &str,
    tool: &str,
    label: &str,
    movement: Option<Move>,
    target: String,
) -> Res<()> {
    if !r.pending_action.is_empty() || r.pending_receipt.is_some() {
        return Err("上一步结果待核对，请先检查目标。".into());
    }
    r.computer_action = true;
    r.run.computer_action = true;
    r.pending_action = label.into();
    r.pending_receipt = Some(Pending {
        id: id.into(),
        movement,
    });
    r.run.receipts.push(Receipt {
        action_id: id.into(),
        tool: tool.into(),
        state: State::Pending,
        view_proof: None,
        target,
    });
    r.run.outcome = "unverified".into();
    Ok(())
}

pub(super) fn settle(r: &mut Record, id: &str, state: State) -> bool {
    let Some(p) = r.pending_receipt.as_ref().filter(|p| p.id == id) else {
        return false;
    };
    let Some(item) = r.run.receipts.iter_mut().find(|n| n.action_id == id) else {
        return false;
    };
    item.state = state;
    if state == State::Unknown {
        r.run.can_check_move = p.movement.is_some();
        return true;
    }
    if state == State::Verified {
        if let Some(m) = &p.movement {
            r.moves.push(m.clone());
        }
    }
    r.pending_action.clear();
    r.pending_receipt = None;
    true
}

/// Keep a checked native change distinct from completion of the user's
/// request. Only an observation tied to its own run and target clears it.
pub(super) fn view(r: &mut Record, id: &str, write: bool, binding: &str) {
    if write {
        if let Some(entry) = r.run.receipts.iter_mut().find(|a| a.action_id == id) {
            entry.state = State::Unknown;
            entry.view_proof = Some(binding.into());
        }
    } else {
        for entry in &mut r.run.receipts {
            if entry.view_proof.as_deref() == Some(binding) {
                entry.state = State::Verified;
                entry.view_proof = None;
            }
        }
    }
}

pub(super) fn undone(r: &mut Record) {
    r.moves.clear();
    for item in &mut r.run.receipts {
        if item.tool == "fs_move" && item.state == State::Verified {
            item.state = State::Undone
        }
    }
    r.run.undo_move = false;
    r.run.can_check_move = false;
}

pub(in crate::work) fn refresh(r: &mut Record) {
    r.run.computer_action = r.computer_action;
    let idle =
        r.grant.is_empty() && !matches!(r.run.status.as_str(), "running" | "applying" | "review");
    if idle {
        if let Some(p) = &r.pending_receipt {
            if !in_flight(&p.id) {
                if let Some(item) = r.run.receipts.iter_mut().find(|a| a.action_id == p.id) {
                    item.state = State::Unknown;
                }
            }
        }
    }
    r.run.can_check_move = idle
        && (r
            .pending_receipt
            .as_ref()
            .is_some_and(|p| p.movement.is_some())
            || (!r.moves.is_empty() && r.pending_action.is_empty()));
    r.run.undo_move = idle
        && r.pending_action.is_empty()
        && !r.moves.is_empty()
        && ops::can_undo(&r.moves).is_ok();
    if r.run.undo_move {
        r.run.can_check_move = false;
    }
}

pub(in crate::work) fn check(r: &mut Record) -> Res<()> {
    refresh(r);
    if !r.run.can_check_move && !r.run.undo_move {
        return Err(CHANGED.into());
    }
    if let Some(p) = r.pending_receipt.as_ref() {
        let m = p.movement.as_ref().ok_or(CHANGED)?;
        if in_flight(&p.id) {
            return Err("正在等待文件操作结束，请稍后核对。".into());
        }
        let id = p.id.clone();
        let state = if ops::matches_file(&m.to, &m.stamp) && ops::vacant(&m.from) {
            State::Verified
        } else if ops::matches_file(&m.from, &m.stamp) && ops::vacant(&m.to) {
            State::Rejected
        } else {
            return Err("两处位置与原记录不符，请检查文件。未做任何移动。".into());
        };
        settle(r, &id, state);
        r.run.note(if state == State::Verified {
            "已核对文件在目标位置，未再次移动。"
        } else {
            "已核对文件仍在原位置，未再次移动。"
        });
    }
    refresh(r);
    if !r.moves.is_empty() && !r.run.undo_move {
        return Err("原位置已占用或目标内容变化，未移动文件。".into());
    }
    Ok(())
}

static WORKERS: LazyLock<Mutex<std::collections::HashSet<String>>> =
    LazyLock::new(Default::default);
fn in_flight(id: &str) -> bool {
    WORKERS.lock().map_or(true, |set| set.contains(id))
}
pub(super) struct Worker(pub(super) String);
impl Worker {
    pub(super) fn new() -> Res<Self> {
        let id = uid();
        WORKERS.lock().map_err(|_| BUSY)?.insert(id.clone());
        Ok(Self(id))
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        if let Ok(mut set) = WORKERS.lock() {
            set.remove(&self.0);
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    #[test]
    fn only_the_same_view_verifies_a_press() {
        let mut r = Record::default();
        begin(&mut r, "press", "desktop_press", "点击", None, "A".into()).unwrap();
        settle(&mut r, "press", State::Verified);
        view(&mut r, "press", true, "window-A");
        view(&mut r, "read", false, "window-B");
        assert_eq!(r.run.receipts[0].state, State::Unknown);
        view(&mut r, "read", false, "window-A");
        assert_eq!(r.run.receipts[0].state, State::Verified);
    }
    #[test]
    fn stop_before_move_before_receipt_or_after_receipt() {
        for stopped_at in 0..3 {
            for _ in 0..30 {
                let d = tempfile::tempdir().unwrap();
                let dir = d.path().canonicalize().unwrap();
                let a = dir.join("A");
                let b = dir.join("B");
                std::fs::write(&a, "original").unwrap();
                let mut op =
                    ops::Operation::parse("fs_move", &json!({"from":a,"to":b}), "x").unwrap();
                let m = op.prepare().unwrap();
                let mut r = Record::default();
                let id = uid();
                begin(&mut r, &id, "fs_move", "移动文件", m, "A → B".into()).unwrap();
                let stop = |r: &mut Record| {
                    r.run.finish("stopped");
                    r.generation = uid();
                };
                if stopped_at == 0 {
                    stop(&mut r);
                }
                let result = op.execute("x", &AtomicBool::new(stopped_at == 0));
                if stopped_at == 1 {
                    stop(&mut r);
                }
                if stopped_at == 0 {
                    assert!(result.is_err());
                    // Simulate crash after persisting the intent but before receipt.
                    check(&mut r).unwrap();
                    assert!(!r.run.undo_move && a.exists() && !b.exists());
                    continue;
                }
                result.unwrap();
                let mut restored: Record =
                    serde_json::from_str(&serde_json::to_string(&r).unwrap()).unwrap();
                stop(&mut restored);
                check(&mut restored).unwrap();
                assert!(restored.run.undo_move && b.exists() && !a.exists());
                assert!(!settle(&mut r, "other", State::Verified));
                assert!(settle(&mut r, &id, State::Verified));
                assert!(!settle(&mut r, &id, State::Verified));
                if stopped_at == 2 {
                    stop(&mut r);
                }
                refresh(&mut r);
                assert_eq!(r.run.status, "stopped");
                assert_eq!(r.moves.len(), 1);
                assert!(r.run.undo_move);
                std::fs::write(&a, "occupied").unwrap();
                refresh(&mut r);
                assert!(!r.run.undo_move);
                std::fs::remove_file(&a).unwrap();
                std::fs::write(&b, "changed file").unwrap();
                assert!(check(&mut r).is_err());
            }
        }
    }
}

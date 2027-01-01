//! The compiled-in catalogue can narrow the native action set, never grant access.
//! Restored runs have no active grant. A skill id is metadata, not authority.
use super::*;
#[derive(Deserialize)]
struct Spec {
    id: String,
    mode: String,
    outputs: Vec<String>,
}
static SKILLS: LazyLock<Vec<Spec>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/assistant/work/skills.json"))
        .expect("invalid bundled skills")
});
fn spec(id: &str) -> Res<&'static Spec> {
    SKILLS
        .iter()
        .find(|s| s.id == id && matches!(s.mode.as_str(), "draft" | "verify" | "amend"))
        .ok_or_else(|| "请重新选择本次工作技能。".into())
}
pub(super) fn validate(input: &Input) -> Res<()> {
    if input.skill_id.is_empty() {
        return Ok(());
    }
    let s = spec(&input.skill_id)?;
    if input.built_in_only == Some(true)
        || input.computer_full
        || (s.mode == "verify" && !input.read_only)
        || (s.mode == "amend" && input.read_only)
        || (input.full
            && (s.outputs.is_empty() || input.auto.iter().any(|v| !s.outputs.contains(v))))
    {
        return Err("技能与本次权限不匹配。请核对权限，或移除技能后继续。".into());
    }
    Ok(())
}
pub(super) fn check_only(run: &Run) -> bool {
    run.read_only
        || (!run.skill_id.is_empty() && spec(&run.skill_id).map_or(true, |s| s.outputs.is_empty()))
}
pub(super) fn review_output(run: &Run, items: &[Item]) -> Res<()> {
    if run.skill_id.is_empty() {
        return Ok(());
    }
    let s = spec(&run.skill_id)?;
    if items.iter().any(|x| !s.outputs.contains(&x.kind)) {
        return Err("建议中包含技能范围外的操作，未执行。请调整目标或移除技能后重试。".into());
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn skill_contract_is_closed_and_cannot_inherit_grants() {
        let mut seen = std::collections::HashSet::new();
        for s in SKILLS.iter() {
            assert!(seen.insert(s.id.clone()));
            assert!(s.outputs.iter().all(|o| TYPES.contains(&o.as_str())));
            assert_eq!(s.outputs.is_empty(), s.mode != "draft");
            let input = Input {
                skill_id: s.id.clone(),
                read_only: s.mode == "verify",
                ..Default::default()
            };
            assert_eq!(
                validate(&input).is_ok(),
                !matches!(s.mode.as_str(), "organize" | "refresh")
            );
            assert!(validate(&Input {
                computer_full: true,
                ..input
            })
            .is_err());
            let run = Run {
                skill_id: s.id.clone(),
                ..Default::default()
            };
            for kind in TYPES {
                assert_eq!(
                    review_output(
                        &run,
                        &[Item {
                            kind: kind.into(),
                            ..Default::default()
                        }]
                    )
                    .is_ok(),
                    s.outputs.iter().any(|v| v == kind)
                );
            }
        }
        assert!(validate(&Input {
            skill_id: "injected".into(),
            ..Default::default()
        })
        .is_err());
        assert!(validate(&Input {
            skill_id: "minutes".into(),
            full: true,
            auto: vec!["desktop".into()],
            ..Default::default()
        })
        .is_err());
        assert!(validate(&Input {
            skill_id: "minutes".into(),
            full: true,
            auto: vec!["event".into()],
            ..Default::default()
        })
        .is_ok());
    }
    #[test]
    fn amendments_are_read_only_for_model_but_not_for_later_local_user_review() {
        let mut r = Record::new(
            Input {
                skill_id: "reschedule".into(),
                goal: "核对改期".into(),
                zone: "UTC".into(),
                ..Default::default()
            },
            vec![],
        )
        .unwrap();
        assert!(check_only(&r.run));
        assert!(!r.run.read_only);
        assert!(review_output(
            &r.run,
            &[Item {
                kind: "event".into(),
                ..Default::default()
            }]
        )
        .is_err());
        r.run.status = "paused".into();
        redirect(&mut r, 1, Some("新建日程".into()), &[]).unwrap();
        assert!(check_only(&r.run));
    }
}

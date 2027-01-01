import catalogue from "./skills.json";
import { translate as t } from "../../i18n";
import type { WorkDraft } from "./useWork";
export const skills = () =>
  catalogue.map((s) => ({
    ...s,
    title: t(s.title, s.en),
    prompt: t(s.goal, s.goalEn),
    local: s.mode === "organize" || s.mode === "refresh",
  }));
export function withSkill(d: WorkDraft, id: string) {
  const s = skills().find((v) => v.id === id);
  if (!s || s.local) return d;
  const goal = d.goal === d.skillPrompt || d.goal === "/" ? "" : d.goal;
  return {
    ...d,
    skillId: s.id,
    skillPrompt: s.prompt,
    goal: goal.trim() || s.mode === "amend" ? goal : s.prompt,
    skillSeparate: s.mode === "amend" || !!goal.trim(),
    readOnly: d.readOnly || s.readOnly,
  };
}
export function effectiveGoal(d: WorkDraft) {
  return (
    (d.skillSeparate && d.skillPrompt ? d.skillPrompt + "\n\n" : "") +
    d.goal.trim()
  );
}

export const knowledgeFollowups = () =>
  skills().flatMap((s) =>
    s.followup ? [{ ...s, title: t(s.followup[0], s.followup[1]) }] : [],
  );

import rules from "./taskEvidenceRules.json";
import { translate as t } from "../i18n";

export type Assessment = {
  code:
    | "ready"
    | "quote"
    | "unsupported"
    | "negative"
    | "completed"
    | "correction"
    | "condition"
    | "owner"
    | "timing"
    | "wording"
    | "truncated"
    | "conflict";
  status: "ready" | "review" | "blocked";
  reason: string;
  evidence: string;
  context?: string;
};

// This is a conservative local consistency check, not a judgment about intent.
// A model can suggest a task, never authorize it. Keep the entire source line.
// The desktop validator compiles this same set of expressions. Keep rule
// order and reason codes covered by the shared fixture in both runtimes.
const rule = (key: keyof typeof rules, global = false) =>
  new RegExp(rules[key], global ? "giu" : "iu");
const negated = rule("negated");
const completed = rule("completed");
const conditional = rule("conditional");
const correction = rule("correction");
const owner = rule("owner");
const timing = rule("timing", true);
const positive = rule("positive", true);
const cancellation = rule("cancelAction", true);
const separator = rule("separator");
const strip = rule("strip", true);
const nextCondition = rule("nextCondition");
const completeMarker = rule("completeMarker");
const retraction = rule("retraction");
const normalize = (s: string) => s.toLowerCase().replace(strip, "");
function isNegative(clause: string, task: string) {
  // "Cancel the subscription" is an action only if the title retains
  // the cancellation. It must never support a proposal to subscribe.
  const cleaned = clause
    .replace(positive, "")
    .replace(cancellation, (action) => (task.includes(action) ? "" : action));
  return negated.test(cleaned);
}
const parts = (s: string) =>
  s
    .split(separator)
    .map((x) => x.trim())
    .filter(Boolean);
function shared(a: string, b: string) {
  const x = Array.from(normalize(a)),
    y = normalize(b);
  for (let i = 0; i + 1 < x.length; i++)
    if (y.includes(x[i] + x[i + 1])) return true;
  return false;
}
function matchUnique(lines: string[], quote: string) {
  let found = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i],
      start = line.indexOf(quote);
    if (start < 0) continue;
    if (found >= 0 || line.indexOf(quote, start + 1) >= 0) return -1;
    found = i;
  }
  return found;
}

export function assessTask(
  task: string,
  quote: string,
  source: string,
  line?: number,
): Assessment {
  const lines = source.split("\n");
  const n = line === undefined ? matchUnique(lines, quote) : line - 1;
  const evidence = lines[n]?.trim() ?? "";
  const review = (
    code: Assessment["code"],
    reason: string,
    context?: string,
  ): Assessment => ({
    status: "review",
    code,
    reason,
    evidence,
    context,
  });
  const blocked = (
    code: Assessment["code"],
    reason: string,
    context?: string,
  ): Assessment => ({
    status: "blocked",
    code,
    reason,
    evidence,
    context,
  });
  if (
    !task.trim() ||
    !quote.trim() ||
    !evidence.includes(quote.trim()) ||
    evidence.indexOf(quote) !== evidence.lastIndexOf(quote)
  )
    return review(
      "quote",
      t("请重新定位唯一的原句。", "Locate one unambiguous source sentence."),
    );
  const normalizedTask = normalize(task);
  const segments = parts(evidence);
  const scoped = segments.filter((clause) =>
    normalize(clause).includes(normalizedTask),
  );
  const relevant = scoped.length
    ? scoped
    : segments.filter((clause) => shared(clause, task));
  if (!normalizedTask || !relevant.length)
    return review(
      "unsupported",
      t(
        "原句没有明确支持这一行动。",
        "The source does not establish this action.",
      ),
    );
  if (relevant.some((clause) => isNegative(clause, task)))
    return blocked(
      "negative",
      t("原文已否定或取消这项安排。", "The source says not to do this."),
    );
  if (
    completed.test(evidence) &&
    (!scoped.length ||
      scoped.some((clause) => completed.test(clause)) ||
      completeMarker.test(evidence))
  )
    return blocked(
      "completed",
      t(
        "原文显示已经办完，建议只记录事实。",
        "Already completed. Record this as a fact.",
      ),
    );
  for (const value of lines.slice(n + 1)) {
    const later = value.trim();
    if (
      correction.test(later) &&
      (shared(later, task) ||
        (retraction.test(later) && isNegative(later, task)))
    )
      return blocked(
        "correction",
        t(
          "后文有更正，请以新说明为准。",
          "A later correction supersedes this action.",
        ),
        later.trim(),
      );
  }
  const next = lines[n + 1]?.trim();
  if (conditional.test(evidence) || (next && nextCondition.test(next)))
    return review(
      "condition",
      t(
        "执行条件尚待确认，建议改为待确认问题。",
        "Check the condition before creating a task.",
      ),
      conditional.test(evidence) ? undefined : next,
    );
  const who = evidence.match(owner);
  const name = who && (who[1] || who[2] || who[3]);
  if (name && !normalizedTask.includes(normalize(name)))
    return review(
      "owner",
      t(
        "请在标题中保留原文的负责人。",
        "Keep the original owner in the title.",
      ),
    );
  if (
    (task.match(timing) ?? []).some(
      (term) => !evidence.toLowerCase().includes(term.toLowerCase()),
    )
  )
    return review(
      "timing",
      t(
        "日期或数额与依据不一致。",
        "The date or amount differs from the source.",
      ),
    );
  if (!evidence.toLowerCase().includes(task.trim().toLowerCase()))
    return review(
      "wording",
      t(
        "行动与原句不完全一致，请保留原文措辞或改为待确认。",
        "Keep the original wording or record an open question.",
      ),
    );
  return { status: "ready", code: "ready", reason: "", evidence };
}

// Additional material is checked locally. Never append neighboring lines to a prompt.
export function taskAssessment(
  task: string,
  quote: string,
  source: number,
  line: number,
  passages: { text: string; total: number; start: number }[],
  origin: "model" | "manual" = "model",
): Assessment {
  const selected = passages[source - 1];
  if (
    origin === "model" &&
    selected &&
    selected.text.indexOf(quote) !== selected.text.lastIndexOf(quote)
  )
    return {
      status: "review",
      code: "quote",
      reason: t(
        "请重新定位唯一的原句。",
        "Locate one unambiguous source sentence.",
      ),
      evidence: "",
    };
  const result = assessTask(task, quote, selected?.text ?? "", line);
  if (result.status !== "ready") return result;
  if (
    selected.start !== 0 ||
    (selected.text.split("\n").length === line &&
      [...selected.text].length < selected.total)
  )
    return {
      ...result,
      code: "truncated",
      status: "review",
      reason: t(
        "当前行被截断，请先补读原文。",
        "Load the full source line first.",
      ),
    };
  for (const [index, s] of passages.entries()) {
    if (index + 1 === source) continue;
    const changed = s.text
      .split("\n")
      .find(
        (x) => correction.test(x) && shared(x, task) && isNegative(x, task),
      );
    if (changed)
      return {
        ...result,
        code: "conflict",
        status: "review",
        reason: t(
          "其他资料有冲突，请核实适用版本。",
          "A second document may supersede this action.",
        ),
        context: changed.trim(),
      };
  }
  return result;
}

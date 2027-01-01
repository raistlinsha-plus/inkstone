import { answerSourceUrl } from "../content/answerSourceLink";
import { currentTimeZone, zonedInput, validDate } from "../content/calendar";
import { taskLine } from "../content/tasks";
import { validTaskPlan, planPrefix } from "../content/tasksPlan";
import { translate as t } from "../i18n";
import { taskAssessment } from "./taskEvidence";
import type { Passage } from "./scopedWriting";

type Kind = "note" | "open" | "task";
export type Proposal = {
  id: string;
  kind: Kind;
  text: string;
  source: number;
  quote: string;
  line: number;
  checked: boolean;
  origin: "model" | "manual";
  due?: string;
  follow?: string;
  start?: string;
  end?: string;
  from?: string;
  to?: string;
  zone?: string;
};
export type Receipt = {
  operation: string;
  document: string;
  title: string;
  before: string | null;
  status: string;
  tasks: number;
};
export type Binding = Pick<
  Proposal,
  "source" | "line" | "kind" | "text" | "id" | "quote" | "origin"
> & {
  meta?: {
    id: string;
    due?: string;
    waiting?: boolean;
    followOn?: string;
    slot?: { start: string; end: string; zone: string };
  };
  start?: string;
  end?: string;
};
export type StudyPlan = {
  runId: string;
  heading: string;
  bindings: Binding[];
  selected: Evidence[];
  operation: string;
  sources: Passage[];
  title: string;
  body: string;
  tasks: string[];
  destination?: { id: string; hash: string };
};
export type StudyAction =
  | { kind: "apply"; plan: StudyPlan; ticket: string }
  | { kind: "history" }
  | { kind: "undo"; operation: string };

// A citation can be selected manually when repeated text prevents an exact model match.
// Passages always start at zero, so the line number is absolute in the saved document.
export function propose(
  sources: Passage[],
  source: number,
  line: number,
  kind: Kind,
  text: string,
  quote?: string,
): Proposal {
  const original = sources[source - 1].text.split("\n")[line - 1].trim();
  return {
    id: crypto.randomUUID(),
    kind,
    text,
    source,
    quote: quote ?? original,
    line,
    checked: !quote,
    origin: quote ? "model" : "manual",
  };
}
export function proposals(text: string, sources: Passage[]) {
  const valid: Proposal[] = [];
  let items: unknown;
  try {
    items = JSON.parse(
      text
        .trim()
        .replace(/^\x60{3}(?:json)?\s*/i, "")
        .replace(/\s*\x60{3}$/, ""),
    ).items;
  } catch {
    return { valid, rejected: 1 };
  }
  if (!Array.isArray(items) || !items.length || items.length > 8)
    return { valid, rejected: 1 };
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const { kind, text, source, quote } = item;
    if (
      !["task", "open", "note"].includes(kind) ||
      !Number.isInteger(source) ||
      !sources[source - 1] ||
      typeof text !== "string" ||
      !text.trim() ||
      text.length > (kind === "task" ? 120 : 500) ||
      /[\r\n]/.test(text) ||
      typeof quote !== "string" ||
      quote.trim().length < 2 ||
      quote.length > 1000 ||
      /[\r\n]/.test(quote)
    )
      continue;
    const lines = sources[source - 1].text.split("\n");
    const matches = lines.flatMap((v, i) =>
      v.includes(quote.trim()) ? [i + 1] : [],
    );
    if (
      matches.length !== 1 ||
      valid.some((p) => p.kind === kind && p.text === text.trim())
    )
      continue;
    valid.push(
      propose(sources, source, matches[0], kind, text.trim(), quote.trim()),
    );
  }
  return { valid, rejected: items.length - valid.length };
}

// Model and source text are plain text, never task metadata, HTML, links or block syntax.
function plain(s: string) {
  return s
    .trim()
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/[\\\x60*_{}\[\]()<>#!|~&]/g, "\\$&")
    .replace(/^([-+]|\d+[.)]) /, "\\$1 ");
}
export function renderPlan(
  title: string,
  sources: Passage[],
  items: Proposal[],
  append: boolean,
) {
  const selected = items.filter((i) => i.checked);
  const tasks: string[] = [];
  const bindings: Binding[] = [];
  const body = [(append ? "## " : "# ") + plain(title)];
  const zone = currentTimeZone();
  if (!title.trim() || title.length > 100 || /[\r\n\\/]/.test(title))
    throw Error(t("请填写简短的笔记标题。", "Choose a short note title."));
  if (!selected.length || selected.length > 8)
    throw Error(t("请勾选 1–8 项。", "Select 1–8 items."));
  for (const i of selected) {
    const s = sources[i.source - 1],
      text = plain(i.text);
    const url =
      s &&
      answerSourceUrl({
        documentId: s.id,
        hash: s.hash,
        startLine: i.line,
        endLine: i.line,
      });
    if (
      !text ||
      !url ||
      !i.quote.trim() ||
      !s.text.split("\n")[i.line - 1]?.includes(i.quote) ||
      s.start !== 0
    )
      throw Error(t("请检查内容与引用。", "Check the text and its source."));
    if (
      i.line === s.text.split("\n").length &&
      Array.from(s.text).length < s.total
    )
      throw Error(
        t("当前行被截断，请先补读原文。", "Load the full source line first."),
      );
    const binding: Binding = {
      id: i.id,
      kind: i.kind,
      source: i.source,
      line: i.line,
      quote: i.quote,
      text: i.text.trim(),
      origin: i.origin,
    };
    bindings.push(binding);
    const full = s.text.split("\n")[i.line - 1].trim();
    if (i.kind === "task") {
      const assessment = taskAssessment(
        i.text,
        i.quote,
        i.source,
        i.line,
        sources,
        i.origin,
      );
      if (assessment.status !== "ready") throw Error(assessment.reason);
      if (i.text.length > 120)
        throw Error(
          t(
            "任务标题最多 120 字。",
            "Use a task title of 120 characters or fewer.",
          ),
        );
      if (i.follow && !validDate(i.follow))
        throw Error(t("请检查跟进日期。", "Check follow-up date."));
      if (i.due && !validDate(i.due))
        throw Error(t("请检查截止日期。", "Check due date."));
      let slot;
      if (i.from || i.to) {
        if (!i.from || !i.to || i.zone !== zone)
          throw Error(
            t(
              "请填写执行时段，确认本机时区。",
              "Check both times and your time zone.",
            ),
          );
        slot = {
          start: zonedInput(i.from, zone),
          end: zonedInput(i.to, zone),
          zone,
        };
        if (Date.parse(slot.end) <= Date.parse(slot.start))
          throw Error(
            t("结束时间须晚于开始时间。", "End time must follow start time."),
          );
      }
      tasks.push(i.id);
      binding.meta = {
        id: i.id,
        due: i.due || undefined,
        followOn: i.follow || undefined,
        waiting: i.follow ? true : undefined,
        slot,
      };
      body.push(taskLine({ title: text, ...binding.meta }));
      if (i.start || i.end) {
        if (
          !i.start ||
          !i.end ||
          !validTaskPlan({ start: i.start, end: i.end })
        )
          throw Error(t("请检查计划起止日期。", "Check both planning dates."));
        binding.start = i.start;
        binding.end = i.end;
        body.push(planPrefix + i.id + " " + i.start + " " + i.end + "-->");
      }
    } else
      body.push(
        (i.kind === "open"
          ? "**" + t("待确认", "Open question") + "** · "
          : "") + text,
      );
    body.push(
      "> " +
        plain(full) +
        "\n> [" +
        plain(s.title) +
        " · L" +
        i.line +
        "](" +
        url +
        ")",
    );
  }
  return {
    body: body.join("\n\n") + "\n",
    tasks,
    bindings,
    heading: title.trim(),
  };
}

export type Evidence = [number, number];
export const contains = (lines: Evidence[], doc: number, line: number) =>
  lines.some(([d, n]) => doc === d && line === n);

export function extract(text: string, sources: Passage[]): Evidence[] {
  let rows: unknown;
  try {
    rows = JSON.parse(
      text
        .trim()
        .replace(/^\x60{3}(?:json)?\s*/i, "")
        .replace(/\s*\x60{3}$/, ""),
    ).evidence;
  } catch {
    return [];
  }
  if (!Array.isArray(rows) || rows.length > 16) return [];
  const lines: Evidence[] = [];
  for (const item of rows) {
    if (
      !item ||
      !Number.isInteger(item.source) ||
      typeof item.quote !== "string" ||
      item.quote.trim().length < 2 ||
      item.quote.length > 1000
    )
      continue;
    const matches = sources[item.source - 1]?.text
      .split("\n")
      .flatMap((v, i) => (v.includes(item.quote.trim()) ? [i + 1] : []));
    if (matches?.length === 1 && !contains(lines, item.source, matches[0]))
      lines.push([item.source, matches[0]]);
  }
  return lines;
}

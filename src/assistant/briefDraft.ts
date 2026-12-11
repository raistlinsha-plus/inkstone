import type {
  BriefDocument,
  BriefInput,
  BriefJob,
  BriefRange,
} from "./briefTypes";
import type { AssistantSourcePlan } from "./types";
import { translate as t } from "../i18n";

export function lineLabel({
  startLine: start,
  endLine: end,
}: Pick<BriefRange, "startLine" | "endLine">) {
  return start === end
    ? t("第 " + start + " 行", "Line " + start)
    : t("第 " + start + "–" + end + " 行", "Lines " + start + "–" + end);
}
export function unread({
  startLine,
  endLine,
  lineCount,
  partialLine,
}: {
  partialLine?: boolean;
  startLine: number;
  endLine: number;
  lineCount: number;
}) {
  const parts = [];
  if (partialLine) parts.push(t("同一行的其余内容", "Rest of the line"));
  if (startLine > 1)
    parts.push(lineLabel({ startLine: 1, endLine: startLine - 1 }));
  if (endLine < lineCount)
    parts.push(lineLabel({ startLine: endLine + 1, endLine: lineCount }));
  return parts.length
    ? t(parts.join("、") + " 未读", parts.join(", ") + " not read")
    : t("全文", "Full note");
}
export function selectedParagraphs(note: BriefDocument, selection: string) {
  // The editor supplies visible text, not offsets. Never guess among identical passages.
  const clean = (s: string) => s.trim().replace(/\s+/g, " ");
  const selected = clean(selection);
  if (!selected) return [];
  const found = note.paragraphs.filter((p) => clean(p.text).includes(selected));
  if (found.length) return found.length === 1 ? [found[0].id] : [];
  const starts = note.paragraphs.flatMap((row, index) =>
    selected.startsWith(clean(row.text)) ? [index] : [],
  );
  const matches: string[][] = [];
  for (const start of starts) {
    let text = "";
    const ids: string[] = [];
    for (const p of note.paragraphs.slice(start, start + 20)) {
      ids.push(p.id);
      text = (text + " " + clean(p.text)).trim();
      if (text === selected) {
        matches.push(ids);
        break;
      }
      if (!selected.startsWith(text)) break;
    }
  }
  return matches.length === 1 ? matches[0] : [];
}
export interface BriefSeed {
  projectId: string;
  conversationId?: string;
  targetId?: string;
  selection?: string;
  initialBrief: string;
  initialSources?: AssistantSourcePlan;
}
export type Preparation = Omit<BriefInput, "english" | "projectId">;
export function freshDraft(seed: BriefSeed, job?: BriefJob): Preparation {
  const sources =
    seed.initialSources?.projectId === seed.projectId
      ? seed.initialSources
      : undefined;
  const targetId = job?.targetId ?? seed.targetId ?? "";
  const topic = job ? job.topic : sources?.topic;
  const documents = topic
    ? []
    : job
      ? job.reports.map((r) => ({
          documentId: r.documentId,
          hash: r.hash,
          excerptId: r.id,
        }))
      : (sources?.documentIds ?? [])
          .filter((id) => id !== targetId)
          .map((documentId) => ({ documentId, hash: "", excerptId: "" }));
  return {
    targetId,
    targetHash: job?.targetHash ?? "",
    paragraphIds: job?.paragraphs.map((p) => p.id) ?? [],
    documents,
    topic: topic ?? null,
    brief:
      job?.brief ??
      (seed.initialBrief.trim() ||
        t(
          "根据新资料更新进展，保留尚未确认的事项。",
          "Update progress from the new sources. Keep any unresolved points open.",
        )),
  };
}
// No passages or quotes are copied to web storage. Versions are checked again on the host.
export function draftKey(seed: BriefSeed) {
  return (
    "inkstone:brief-preparation:v1:" +
    JSON.stringify([
      seed.projectId,
      seed.conversationId ?? "",
      seed.targetId ?? "",
    ])
  );
}
export function readDraft(key: string): Preparation | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      value &&
      typeof value.targetId === "string" &&
      typeof value.targetHash === "string" &&
      typeof value.brief === "string" &&
      Array.isArray(value.paragraphIds) &&
      value.paragraphIds.every((id: unknown) => typeof id === "string") &&
      Array.isArray(value.documents) &&
      value.documents.every(
        (d: Preparation["documents"][number]) =>
          typeof d?.documentId === "string" &&
          typeof d.hash === "string" &&
          typeof d.excerptId === "string",
      ) &&
      (!value.topic ||
        (typeof value.topic.pageId === "string" &&
          Number.isInteger(value.topic.revision)))
    )
      return value;
  } catch {
    /* A corrupt draft must not block a new request. */
  }
  return null;
}
export function storeDraft(key: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
export function reviewKey(id: string) {
  return "inkstone:brief-review:v1:" + id;
}

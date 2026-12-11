import type {
  BriefDocument,
  BriefInput,
  BriefJob,
  BriefRange,
} from "./briefTypes";
import type { LibraryView } from "../library";
import type { AssistantSourcePlan } from "./types";
import { translate as t } from "../i18n";

export function lineLabel({
  startLine: start,
  endLine: end,
  startChar,
  text,
}: Pick<BriefRange, "startLine" | "endLine" | "startChar"> & {
  text?: string;
}) {
  if (startChar && text && start === end) {
    const last = startChar + Array.from(text).length - 1;
    return t(
      `第 ${start} 行 · 第 ${startChar}–${last} 字`,
      `Line ${start} · characters ${startChar}–${last}`,
    );
  }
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
  libraryId?: string;
  projectId: string;
  conversationId?: string;
  targetId?: string;
  selection?: string;
  initialBrief: string;
  initialSources?: AssistantSourcePlan;
  // Fresh review prepares only the confirmed versions. The host revalidates
  // these exact paragraph/excerpt identities again before any model request.
  impact?: {
    targetHash: string;
    paragraphId?: string;
    documents: BriefInput["documents"];
  };
}
export type Preparation = Omit<BriefInput, "english" | "projectId">;
export function freshDraft(seed: BriefSeed, job?: BriefJob): Preparation {
  const sources =
    seed.initialSources?.projectId === seed.projectId
      ? seed.initialSources
      : undefined;
  const targetId = job?.targetId ?? seed.targetId ?? "";
  const impact = !job && sources && seed.targetId ? seed.impact : undefined;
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
          .map(
            (documentId) =>
              impact?.documents.find((d) => d.documentId === documentId) ?? {
                documentId,
                hash: "",
                excerptId: "",
              },
          );
  return {
    targetId,
    targetHash: job?.targetHash ?? impact?.targetHash ?? "",
    paragraphIds:
      job?.paragraphs.map((p) => p.id) ??
      (impact?.paragraphId ? [impact.paragraphId] : []),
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
export function storagePrefix(section: string, libraryId = "") {
  return "inkstone:brief-" + section + ":v2:" + JSON.stringify(libraryId) + ":";
}
function draftPrefix(seed: BriefSeed) {
  return (
    storagePrefix("preparation", seed.libraryId) +
    JSON.stringify([
      seed.projectId,
      seed.conversationId ?? "",
      seed.targetId ?? "",
    ]) +
    ":"
  );
}
export function draftKey(seed: BriefSeed, sourceJobId = "") {
  return draftPrefix(seed) + sourceJobId;
}
export type SavedPreparation = Preparation & {
  sourceJobId?: string;
  references?: DraftReferences;
  updatedAt?: number;
};
export function latestDraft(seed: BriefSeed) {
  let latest: SavedPreparation | null = null;
  try {
    const prefix = draftPrefix(seed);
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const row = readDraft(key);
      if (
        row &&
        key === draftKey(seed, row.sourceJobId) &&
        (!latest || (row.updatedAt ?? 0) > (latest.updatedAt ?? 0))
      )
        latest = row;
    }
  } catch {
    /* Preserve the ability to start an update when storage is unavailable. */
  }
  return latest;
}
export function clearDerivedDrafts(jobId: string, libraryId?: string) {
  try {
    const prefix = storagePrefix("preparation", libraryId);
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (
        key?.startsWith(prefix) &&
        key.endsWith(":" + jobId) &&
        readDraft(key)?.sourceJobId === jobId
      )
        localStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}
export function readDraft(key: string): SavedPreparation | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      value &&
      (!value.sourceJobId || typeof value.sourceJobId === "string") &&
      (!value.references || Array.isArray(value.references.ids)) &&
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
export function reviewKey(id: string, libraryId?: string) {
  return storagePrefix("review", libraryId) + id;
}

export type DraftReferences = { projectId: string; ids: string[] };
export function jobReferences(job: BriefJob): DraftReferences {
  return {
    projectId: job.projectId,
    ids: [job.targetId, ...(job.reports ?? []).map((r) => r.documentId)],
  };
}
export function hasBriefDrafts(libraryId?: string) {
  if (!libraryId) return false;
  try {
    const prefixes = ["preparation", "review", "tasks"].map((section) =>
      storagePrefix(section, libraryId),
    );
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (prefixes.some((prefix) => key?.startsWith(prefix))) return true;
    }
  } catch {
    /* No cleanup if storage is inaccessible. */
  }
  return false;
}

// An absent row is not proof of deletion. Only the host's completed-purge
// ledger can retire a draft, and the active catalogue must agree with it.
export function prunePurgedDrafts(
  seed: BriefSeed,
  library: LibraryView,
  fresh: LibraryView,
  purged: string[],
) {
  const { libraryId, projectId } = seed;
  if (
    !libraryId ||
    !purged.length ||
    !purged.every((id) => typeof id === "string" && id.length > 0)
  )
    return;
  const snapshot = (view: LibraryView) => {
    if (
      !view.projects.some((p) => p.id === projectId && !p.archived) ||
      !Array.isArray(view.documents)
    )
      return null;
    const rows = view.documents.filter((d) => d.projectId === projectId);
    return JSON.stringify(rows.map((d) => d.id + "@" + d.status).sort());
  };
  const before = snapshot(library);
  if (!before || before !== snapshot(fresh)) return;
  const present = new Set(fresh.documents.map((d) => d.id));
  const retired = new Set(purged.filter((id) => !present.has(id)));
  if (!retired.size) return;
  const prefixes = ["preparation", "review", "tasks"].map((section) =>
    storagePrefix(section, libraryId),
  );
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const key = localStorage.key(i);
    if (!key || !prefixes.some((prefix) => key.startsWith(prefix))) continue;
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? "null");
      const refs: DraftReferences | undefined = value?.references;
      if (refs?.projectId !== projectId || !Array.isArray(refs.ids)) continue;
      if (refs.ids.some((id) => retired.has(id))) localStorage.removeItem(key);
      else if (
        key.startsWith(storagePrefix("tasks", libraryId)) &&
        Array.isArray(value.selected)
      ) {
        // Deleting one task note must not discard unsubmitted changes to another.
        const selected = value.selected.filter(
          (token: string) => !retired.has(JSON.parse(token)[0]),
        );
        if (selected.length !== value.selected.length)
          storeDraft(key, selected.length ? { ...value, selected } : null);
      }
    } catch {
      /* Leave malformed or unreadable drafts alone. */
    }
  }
}

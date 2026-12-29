import { documentChatTasks, hasChatOrigin } from "./TaskChat";
import type { CalendarDocument } from "../content/calendar";
import { translate as t } from "../i18n";

export type PersonalRecord = { id: string; content: string; hash: string };
export const personalPrefix = "personal:";
// Adapter only. These records have no path, library item, or search index.
export function personalRow({
  id,
  content,
  hash,
}: PersonalRecord): CalendarDocument {
  return {
    personal: true,
    chatTaskIds: hasChatOrigin(id, content) ? [id] : undefined,
    documentId: personalPrefix + id,
    path: "",
    title: t("个人任务", "Personal task"),
    content,
    hash,
  };
}
export function planningDocuments(
  view: {
    documents: CalendarDocument[];
    personalTasks?: PersonalRecord[];
    sources?: Record<string, string>;
    deferredIds?: string[];
  },
  previous: CalendarDocument[] = [],
  spaces: { id: string; title: string }[] = [],
) {
  const deferred = new Set(view.deferredIds);
  const current = new Map(previous.map((d) => [d.documentId, d]));
  const titles = new Map(spaces.map((p) => [p.id, p.title]));
  const documents = view.documents.map((doc) => {
    const projectId = view.sources?.[doc.documentId];
    if (projectId)
      doc = {
        ...doc,
        projectId,
        title: [titles.get(projectId), doc.title].filter(Boolean).join(" / "),
      };
    if (doc.documentId === "personal-calendar")
      doc = { ...doc, title: t("个人日程", "Personal calendar") };
    const chatTaskIds =
      doc.chatTaskIds ||
      doc.taskRows?.length ||
      doc.content.includes("<!--inkstone-task:v1 ")
        ? documentChatTasks(doc.documentId, doc.chatTaskIds)
        : [];
    const row = chatTaskIds.length ? { ...doc, chatTaskIds } : doc;
    return deferred.has(doc.documentId) ? { ...row, deferred: true } : row;
  });
  documents.push(...(view.personalTasks ?? []).map(personalRow));
  // Keep the existing projection on a warm refresh. Accept fresh identity,
  // file and attribution changes even if the list size stayed the same.
  let equal = previous.length === documents.length;
  const next = documents.map((d, i) => {
    const old = current.get(d.documentId);
    if (
      old &&
      old.hash === d.hash &&
      old.projectId === d.projectId &&
      old.title === d.title &&
      old.path === d.path &&
      !!old.deferred === !!d.deferred &&
      old.content === d.content &&
      JSON.stringify(old.chatTaskIds) === JSON.stringify(d.chatTaskIds)
    ) {
      if (old !== previous[i]) equal = false;
      return old;
    }
    equal = false;
    return d;
  });
  return equal ? previous : next;
}
export function setPersonalRow(
  rows: CalendarDocument[],
  saved: PersonalRecord,
) {
  const next = personalRow(saved),
    exists = rows.some((d) => d.documentId === next.documentId);
  if (!next.content)
    return rows.filter((d) => d.documentId !== next.documentId);
  return exists
    ? rows.map((d) => (d.documentId === next.documentId ? next : d))
    : [next, ...rows];
}

// A branch can span thousands of items. Merge its committed rows in one pass.
export function applyPersonalChanges(
  documents: CalendarDocument[],
  changes: PersonalRecord[],
) {
  const changed = new Map(
    changes.map((item) => [personalPrefix + item.id, item]),
  );
  const current: CalendarDocument[] = [];
  for (const doc of documents) {
    const item = changed.get(doc.documentId);
    if (!item) {
      current.push(doc);
      continue;
    }
    if (item.content) current.push(personalRow(item));
    changed.delete(doc.documentId);
  }
  return [
    ...current,
    ...Array.from(changed.values())
      .filter((row) => row.content)
      .map(personalRow),
  ];
}

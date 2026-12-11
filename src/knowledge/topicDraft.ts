import type { TopicRange } from "./TopicReading";

export type Draft = {
  ranges?: TopicRange[];
  title: string;
  ids: string[];
  revision?: number;
  authorizedIds: string[];
};

export function draftKey(root: string, project: string, target?: string) {
  return (
    "inkstone:topic-preparation:v1:" +
    JSON.stringify([root, project, target || null])
  );
}
export function readDraft(key: string): Draft | undefined {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "null");
    if (
      typeof value?.title === "string" &&
      Array.isArray(value.ids) &&
      value.ids.every((id: unknown) => typeof id === "string") &&
      Array.isArray(value.authorizedIds) &&
      value.authorizedIds.every((id: unknown) => typeof id === "string") &&
      (value.ranges === undefined ||
        (Array.isArray(value.ranges) &&
          value.ranges.every(
            (r: TopicRange) =>
              typeof r?.documentId === "string" &&
              typeof r.revision === "string" &&
              Number.isSafeInteger(r.startLine) &&
              Number.isSafeInteger(r.endLine),
          ))) &&
      (value.revision === undefined || Number.isSafeInteger(value.revision))
    )
      return value;
  } catch {
    // Storage may be unavailable or an earlier preparation incomplete.
  }
}
export function clearSubmittedDraft(key: string, snapshot: string | null) {
  // A detached request can finish after the user has started another draft.
  try {
    if (localStorage.getItem(key) === snapshot) localStorage.removeItem(key);
  } catch {
    // The native pending proposal remains the source of truth.
  }
}

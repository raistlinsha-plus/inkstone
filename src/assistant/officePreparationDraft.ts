import type { AssistantSourcePlan } from "./types";

export type PreparationTopic = { pageId: string; revision: number };
export type Preparation = {
  context: string;
  brief: string;
  minutes: number;
  ids: string[];
  excerpts?: { documentId: string; hash: string; excerptId: string }[];
  topic: PreparationTopic | null;
};

export function preparationContext(
  initialBrief: string,
  conversation?: string,
  sources?: AssistantSourcePlan,
) {
  return JSON.stringify([
    conversation ?? "",
    sources?.topic?.pageId ?? "",
    sources?.topic?.revision ?? 0,
    [...(sources?.documentIds ?? [])].sort(),
    initialBrief.trim().slice(0, 1500),
  ]);
}

const key = (project: string) => "inkstone:office-preparation:v1:" + project;

export function readPreparations(project: string): Preparation[] {
  const value = localStorage.getItem(key(project));
  if (!value) return [];
  const rows: unknown = JSON.parse(value);
  if (!Array.isArray(rows)) throw Error("Invalid office draft");
  return rows.filter(
    (d): d is Preparation =>
      d &&
      typeof d.context === "string" &&
      typeof d.brief === "string" &&
      Number.isInteger(d.minutes) &&
      Array.isArray(d.ids) &&
      d.ids.every((id: unknown) => typeof id === "string") &&
      (d.excerpts === undefined ||
        (Array.isArray(d.excerpts) &&
          d.excerpts.every(
            (c: NonNullable<Preparation["excerpts"]>[number]) =>
              c &&
              d.ids.includes(c.documentId) &&
              typeof c.hash === "string" &&
              typeof c.excerptId === "string",
          ))) &&
      (d.topic === null ||
        (typeof d.topic?.pageId === "string" &&
          Number.isInteger(d.topic.revision))),
  );
}

export function storePreparation(
  project: string,
  context: string,
  draft: Preparation | null,
) {
  const remaining = readPreparations(project).filter(
    (entry) => entry.context !== context,
  );
  if (draft) remaining.unshift(draft);
  if (remaining.length)
    localStorage.setItem(key(project), JSON.stringify(remaining));
  else localStorage.removeItem(key(project));
}

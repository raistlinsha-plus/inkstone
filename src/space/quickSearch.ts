import type { CreationRecord } from "../assistant/creationFlow";
import { invoke, type Commands } from "../platform/ipc";

export type QuickSearchQuery = {
  projectId: string | null;
  query: string;
};

export interface HistoryHit {
  id: string;
  title: string;
  general: boolean;
  scopeLabel: string;
  turn?:string; candidate?:string; excerpt?:string;
  updatedAt: string;
}

export async function searchPassages(query: QuickSearchQuery, requestId: string) {
  const response = await invoke("quick_search_passages", { ...query, withBudget: true, requestId });
  return Array.isArray(response)
    ? { passages: response, warning: null }
    : { passages: response.results, warning: response.warning };
}
export const cancelPassages = (requestId: string) => invoke("cancel_search", { requestId });

export function searchHistory(query: QuickSearchQuery) {
  return invoke("quick_search_history", query);
}

export type HistoryPreview = Commands["quick_search_answer"]["result"];

export function previewAnswer(query: Commands["quick_search_answer"]["args"]) {
  return invoke("quick_search_answer", query);
}

export function searchTasks() {
  return invoke("personal_task_list", {});
}

export async function searchCreations(projectId: string) {
  const [images, videos] = await Promise.all([
    invoke("creation_list", { projectId }),
    invoke("video_list", { projectId }),
  ]);
  const works: CreationRecord[] = [
    ...(images ?? []).map((v) => ({ ...v, kind: "image" as const })),
    ...(videos ?? []).map((v) => ({ ...v, kind: "video" as const })),
  ];
  return works.sort((a, b) => b.createdAt - a.createdAt);
}

import { invoke } from "../platform/ipc";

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

export function searchPassages(query: QuickSearchQuery) {
  return invoke("quick_search_passages", query);
}

export function searchHistory(query: QuickSearchQuery) {
  return invoke("quick_search_history", query);
}

import { invoke } from "@tauri-apps/api/core";
import type { DocumentIndexStatus, IndexStatusSnapshot } from "../types";

export interface SpaceDocument extends DocumentIndexStatus {
  chunkCount: number;
  vectorCount: number;
  excludedCount: number;
  canUndo: boolean;
}
export interface SpaceSnapshot extends Omit<IndexStatusSnapshot, "documents"> {
  documents: SpaceDocument[];
}
export interface Piece {
  index: number;
  startLine: number;
  endLine: number;
  heading: string;
  chars: number;
  preview: string;
  vector: boolean;
  excluded: boolean;
  text?: string | null;
  source?: string | null;
}
export interface Page {
  sourceHash: string | null;
  indexedHash: string | null;
  revision: string;
  strategy: string;
  maxChars: number;
  stale: boolean;
  canUndo: boolean;
  total: number;
  items: Piece[];
}
export interface PageRequest {
  root: string;
  path: string;
  query?: string;
  line?: number;
  offset?: number;
  limit?: number;
  detail?: number;
}
export type Strategy = "keep" | "auto" | "paragraph" | "section" | "length" | "marker" | `heading2:${string}` | `marker2:${string}` | `window2:${number}`;
export interface Edit {
  action: "split" | "merge" | "exclude" | "restore";
  index: number;
  at?: number;
}
export interface PlanRequest {
  root: string;
  paths: string[];
  strategy: Strategy;
  maxChars: number;
  previewQuery?: string;
  edits?: Edit[];
  revision?: string;
}
export interface PreviewHit {index:number;startLine:number;endLine:number;quote:string}
export interface PlanDocument {
  unmatched?:boolean;
  markerCount?:number;
  headingCount?:number;
  shortest?:number;
  longest?:number;
  duplicateChars?:number;
  omittedChars?:number;
  currentHits?:PreviewHit[];
  proposedHits?:PreviewHit[];
  path: string;
  before: number;
  after: number;
  excluded: number;
  characters: number;
  reusedVectors: number;
  items: Piece[];
  protected: boolean;
  changed: boolean;
  strategy: string;
}
export interface Plan {
  token: string;
  documents: PlanDocument[];
  changed: number;
}
export type Change =
  | { kind: "preview"; request: PlanRequest; original?: Piece; reset?: boolean }
  | { kind: "undo"; root: string; path: string; revision: string };

export const chunkApi = {
  status: () => invoke<SpaceSnapshot>("workspace_index_status"),
  page: (request: PageRequest) => invoke<Page>("chunk_page", { ...request }),
  plan: (request: PlanRequest) => invoke<Plan>("chunk_plan", { request }),
  apply: (request: PlanRequest, token: string) =>
    invoke<number>("apply_chunk_plan", { request, token }),
  undo: ({ root, path, revision }: Extract<Change, { kind: "undo" }>) =>
    invoke<number>("undo_chunk_plan", { root, path, revision }),
  cancel: (root: string) => invoke<unknown>("cancel_chunk_update", { root }),
};

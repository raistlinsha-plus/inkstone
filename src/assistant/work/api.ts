import { invoke } from "../../platform/ipc";

export interface WorkFile {
  id: string;
  name: string;
  size: number;
}
export interface WorkAttachment {
  label: string;
  text: string;
  root?: string;
  path?: string;
  version?: string;
  documentId?: string;
  line?: number;
  bookId?: string;
  chapter?: number;
  paragraph?: number;
  page?: number;
}
export interface WorkEvidence extends Omit<WorkAttachment, "text" | "line"> {
  id: number;
  quotes: { line: number; text: string }[];
  url?: string;
  indexed?: number | null;
}
export type SearchServices = {
  embedding: string;
  embeddingModel: string;
  rerank: string;
  rerankModel: string;
};
export type ModelChoice = {
  model: string;
  address: string;
  reference?: string;
};
export function modelChoice({
  model,
  address,
  reference,
}: ModelChoice): ModelChoice {
  return { model, address, ...(reference && { reference }) };
}
export interface WorkInput {
  skillId?: string;
  builtInOnly?: boolean;
  locale?: string;
  destination?: ModelChoice;
  parentId?: string;
  computerFull?: boolean;
  research?: {
    space?: string;
    attachments: WorkAttachment[];
    review?: boolean;
    deep?: boolean;
    services?: SearchServices;
  };
  goal: string;
  context: string;
  files: string[];
  web: boolean;
  readOnly: boolean;
  full: boolean;
  auto?: string[];
  zone: string;
}
export interface WorkItem {
  kind: "report" | "task" | "event" | "desktop";
  title: string;
  body: string;
  start: string;
  end: string;
  state: "pending" | "done" | "skipped" | "uncertain";
  receipt: string;
  references?: number[];
}
export interface Run {
  skillId?: string;
  threadId?: string;
  parentId?: string;
  outcome?:
    "answered" | "verified" | "executed" | "partial" | "unverified" | "stopped";
  storage?: {
    total: number;
    free: number;
    used: number;
    sampledAt: number;
    scope: string;
  } | null;
  undoMove?: boolean;
  builtInOnly?: boolean;
  canCheckMove?: boolean;
  localQuery?: "disk" | "both" | "battery" | "";
  computerAction?: boolean;
  canRetryStorage?: boolean;
  receipts?: {
    actionId: string;
    tool: string;
    state: "verified" | "unknown" | "rejected" | "undone" | "pending";
    target: string;
  }[];
  destination?: (ModelChoice & { name?: string }) | null;
  watching?: boolean;
  duplicates?: number[];
  id: string;
  revision: number;
  created: number;
  updated: number;
  goal: string;
  status:
    | "running"
    | "paused"
    | "review"
    | "done"
    | "stopped"
    | "failed"
    | "applying";
  log: string[];
  full: boolean;
  auto?: string[];
  web: boolean;
  readOnly: boolean;
  external?: string;
  desktopReady: boolean;
  answer: string;
  error: string;
  items: WorkItem[];
  sources: string[];
  evidence?: WorkEvidence[];
}
export interface DesktopStatus {
  supported: boolean;
  trusted: boolean;
  shortcut: string;
}
export interface WindowTarget {
  id: string;
  title: string;
}
export type Control =
  | "pause"
  | "resume"
  | "stop"
  | "revoke"
  | "reconcile"
  | "skipDesktop"
  | "checkMove";

export const workApi = {
  list: () => invoke("work_list"),
  access: () => invoke("work_access_status"),
  revoke: (threadId: string) => invoke("work_access_revoke", { threadId }),
  undoMove: (id: string) => invoke("work_undo_move", { id }),
  poll: (known: [string, number][]) => invoke("work_poll", { known }),
  redirect: ({ id, revision }: Run, goal: string | null, skip: number[]) =>
    invoke("work_redirect", { id, revision, goal, skip }),
  pick: () => invoke("work_pick_files"),
  document: (path: string, workspaceRoot: string) =>
    invoke("read_file", { path, workspaceRoot }),
  probe: () => invoke("work_probe"),
  create: (input: WorkInput) => invoke("work_create", { input }),
  control: (id: string, action: Control, destination?: ModelChoice) =>
    invoke("work_control", { id, action, ...(destination && { destination }) }),
  edit: (
    { id, revision }: Run,
    index: number,
    { title, body, start, end }: WorkItem,
  ) => invoke("work_edit", { id, revision, index, title, body, start, end }),
  apply: ({ id, revision }: Run, indices: number[]) =>
    invoke("work_apply", { id, revision, indices }),
  reveal: (id: string, index: number) => invoke("work_reveal", { id, index }),
  delete: (id: string) => invoke("work_delete", { id }),
  status: () => invoke("desktop_status"),
  request: () => invoke("desktop_request"),
  windows: (runId: string, text: string) =>
    invoke("desktop_windows", { runId, text }),
  fill: (runId: string, id: string, text: string) =>
    invoke("desktop_fill", { runId, id, text }),
  stop: () => invoke("desktop_stop"),
};

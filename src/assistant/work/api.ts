import { invoke } from "../../platform/ipc";

export interface WorkFile {
  id: string;
  name: string;
  size: number;
}
export interface WorkInput {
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
}
export interface Run {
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
  "pause" | "resume" | "stop" | "revoke" | "reconcile" | "skipDesktop";

export const workApi = {
  list: () => invoke("work_list"),
  pick: () => invoke("work_pick_files"),
  document: (path: string, workspaceRoot: string) =>
    invoke("read_file", { path, workspaceRoot }),
  probe: () => invoke("work_probe"),
  create: (input: WorkInput) => invoke("work_create", { input }),
  control: (id: string, action: Control) =>
    invoke("work_control", { id, action }),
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

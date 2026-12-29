import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import type { EditorHandle } from "../Editor";
import type { Workspace, Settings, FileData } from "../types";
import { chatTarget } from "../modelCatalog";

type Live = {
  path: string;
  revision: number;
  hash: string;
  content: string;
  saved: string;
  conflict: boolean;
  missing?: boolean;
};
export type EditorAccess = {
  editor: () => EditorHandle | null;
  workspace: () => Workspace | null;
  live: () => Live | null;
  saving: () => boolean;
};
export type Passage = {
  id: string;
  title: string;
  path: string;
  hash: string;
  start: number;
  total: number;
  text: string;
};
export type Rewrite = {
  kind: "rewrite";
  path: string;
  root: string;
  title: string;
  projectId?: string;
  text: string;
  start: number;
  base: string;
  hash: string;
  revision: number;
  editorRevision: number;
};
export type WritingStart =
  Rewrite | { kind: "compose"; projectId: string; ids: string[] };
export type Applied = { text: string; revision: number };
export type Delivery = {
  text: string;
  counts: number[];
  model: string;
  address: string;
};
export type Recipient = {
  reference?: string;
  model: string;
  address: string;
  revision: number;
  contextChars: number;
};
export function recipient(settings: Settings | null, selection = "") {
  const { name, address, model, reference } = chatTarget(settings, selection);
  if (selection && !reference && selection !== settings?.chat.model) return;
  if (!settings?.chat.enabled || !model || !address) return;
  const target: Recipient = {
    ...(selection && reference ? { reference } : {}),
    model,
    address,
    revision: settings.modelCatalog?.revision ?? 0,
    contextChars: settings.chat.contextChars,
  };
  return { name, target };
}
export function charCount(text: string) {
  let n = 0;
  for (const _ of text) n++;
  return n;
}
const conflict = () =>
  Error(
    t(
      "原文或版本已变化，未覆盖手改。请重新选择，或将结果另存为新笔记。",
      "The original changed. Your edits were preserved. Reselect the text or save a new note.",
    ),
  );
export function captureRewrite(access: EditorAccess, title: string): Rewrite {
  const live = access.live(),
    ws = access.workspace(),
    editor = access.editor();
  if (
    !ws ||
    !live ||
    !editor?.scopedRevision ||
    live.missing ||
    live.conflict ||
    live.saved !== live.content ||
    access.saving() ||
    editor.isComposing?.()
  )
    throw Error(
      t(
        "请先完成输入并保存原文，再选择要改写的文字。",
        "Finish editing and save the original before selecting text to rewrite.",
      ),
    );
  const part = editor.selectedText(),
    position = editor.capturePosition();
  const base = live.content;
  let start = -1,
    end = -1;
  if (position && position.anchor != null) {
    start = Math.min(position.anchor, position.selection);
    end = Math.max(position.anchor, position.selection);
  } else if (
    position?.visual &&
    part &&
    base.indexOf(part) === base.lastIndexOf(part)
  ) {
    start = base.indexOf(part);
    end = start + part.length;
    if (position.selection !== start && position.selection !== end) start = -1;
  }
  const text = base.slice(start, end);
  if (
    !part.trim() ||
    start < 0 ||
    text.replace(/\r\n/g, "\n") !== part.replace(/\r\n/g, "\n")
  )
    throw Error(
      t(
        "无法准确定位选段。请在源码中重新选择，避免改到相同句子。",
        "Cannot locate the exact passage. Select it in Source to avoid changing a repeated sentence.",
      ),
    );
  return {
    kind: "rewrite",
    title,
    root: ws.root,
    projectId: ws.managedProjectId ?? undefined,
    path: live.path,
    hash: live.hash,
    revision: live.revision,
    editorRevision: editor.scopedRevision(),
    base,
    start,
    text,
  };
}
export function approvedScope(start: WritingStart, sources: Passage[]) {
  if (start.kind === "compose")
    return { kind: start.kind, projectId: start.projectId, sources };
  // Explicit allowlist. Never spread a capture: it contains the local undo text.
  return {
    kind: start.kind,
    projectId: start.projectId,
    path: start.path,
    hash: start.hash,
    start: charCount(start.base.slice(0, start.start)),
    text: start.text,
  };
}
export function replacement(start: Rewrite, value: string) {
  const eol = start.base.includes("\r\n") ? "\r\n" : "\n";
  return (
    start.base.slice(0, start.start) +
    value.replace(/\r?\n/g, eol) +
    start.base.slice(start.start + start.text.length)
  );
}
export async function checkRewrite(
  access: EditorAccess,
  start: Rewrite,
  applied?: Applied,
) {
  const verify = () => {
    const live = access.live(),
      editor = access.editor(),
      ws = access.workspace();
    const expected = applied?.text ?? start.base;
    if (
      !live ||
      live.path !== start.path ||
      live.revision !== start.revision ||
      live.conflict ||
      live.missing ||
      live.content !== expected ||
      (!applied && live.hash !== start.hash) ||
      (live.saved !== start.base && live.saved !== expected) ||
      ws?.root !== start.root ||
      (ws.managedProjectId ?? undefined) !== start.projectId ||
      !editor?.applyScopedEdit ||
      editor.isComposing?.() ||
      editor.scopedRevision?.() !== (applied?.revision ?? start.editorRevision)
    )
      throw conflict();
    if (access.saving())
      throw Error(
        t("正在保存，请稍后再核对。", "Saving. Check again in a moment."),
      );
    return { live, editor };
  };
  const { live } = verify();
  const disk = await invoke<FileData>("read_file", { path: start.path });
  const after = verify();
  if (
    disk.missing ||
    disk.path !== live.path ||
    disk.hash !== live.hash ||
    disk.hash !== after.live.hash ||
    disk.content !== after.live.saved
  )
    throw conflict();
  return after.editor;
}
export async function applyRewrite(
  access: EditorAccess,
  start: Rewrite,
  value: string,
  applied?: Applied,
): Promise<Applied> {
  const editor = await checkRewrite(access, start, applied);
  const text = applied ? start.base : replacement(start, value);
  if (!editor.applyScopedEdit || access.editor() !== editor || access.saving())
    throw conflict();
  const revision = editor.applyScopedEdit(
    applied?.revision ?? start.editorRevision,
    applied?.text ?? start.base,
    text,
    !!applied,
  );
  return { text, revision };
}

export function changedPart(a: string, b: string) {
  const left = Array.from(a),
    right = Array.from(b);
  let first = 0,
    last = 0;
  while (
    first < left.length &&
    first < right.length &&
    left[first] === right[first]
  )
    first++;
  while (
    last < Math.min(left.length, right.length) - first &&
    left[left.length - last - 1] === right[right.length - last - 1]
  )
    last++;
  return [
    left.slice(0, first).join(""),
    left.slice(first, left.length - last).join(""),
    left.slice(left.length - last).join(""),
  ];
}
export function sourceLabel(s: Passage, index: number) {
  return (
    "[" +
    (index + 1) +
    "] " +
    s.title.replace(/[\r\n]/g, " ") +
    " · " +
    (s.start + 1) +
    "–" +
    (s.start + charCount(s.text)) +
    " / " +
    s.total +
    t(" 字 · 版本 ", " chars · Version ") +
    s.hash.slice(0, 12)
  );
}
export function noteText(title: string, body: string, sources: Passage[]) {
  return (
    "# " +
    title.replace(/\.md$/i, "") +
    "\n\n" +
    body.trim() +
    (sources.length
      ? "\n\n---\n\n## " +
        t("本次取材范围", "Reviewed source ranges") +
        "\n\n" +
        sources.map((s, i) => "- " + sourceLabel(s, i)).join("\n")
      : "") +
    "\n"
  );
}

import { useEffect, useState, useSyncExternalStore } from "react";
import { translate as t, systemMessage } from "../i18n";
import {
  chunkApi,
  type SpaceDocument,
  type Piece,
  type Strategy,
} from "./chunkApi";

// Never show results from another document, query, revision or space, even for
// one render. The IPC calls are read-only and may finish out of order.
export function useRead<T>(key: string | null, read: () => Promise<T>) {
  const [state, setState] = useState<{
    key: string;
    value?: T;
    error?: string;
  } | null>(null);
  useEffect(() => {
    if (key === null) {
      setState(null);
      return;
    }
    let live = true;
    read().then(
      (value) => {
        if (live) setState({ key, value });
      },
      (reason) => {
        if (live) setState({ key, error: systemMessage(String(reason)) });
      },
    );
    return () => {
      live = false;
    };
  }, [key]);
  return key !== null && state?.key === key ? state : null;
}

export function stateLabel(value: string) {
  const labels: Record<string, string> = {
    ready: t("就绪", "Ready"),
    processing: t("处理中", "Processing"),
    missing: t("未建立", "Missing"),
    stale: t("正文已变", "Outdated"),
    unknown: t("未核对", "Unchecked"),
    error: t("失败", "Failed"),
    excluded: t("默认跳过", "Skipped"),
    disabled: t("未启用", "Off"),
    profile_changed: t("模型已变", "Model changed"),
    interrupted: t("未完成", "Interrupted"),
  };
  return labels[value] ?? value;
}
export function strategyLabel(value: string) {
  if(value.startsWith("marker2:"))return t("按标识符","Delimiter")+" · "+value.split(":").slice(3).join(":");
  if(value.startsWith("heading2:"))return t("按标题","Headings")+" · "+value.slice(9).split("").map(n=>"H"+n).join(" ");
  if(value.startsWith("window2:"))return t("固定长度","Fixed length")+" · "+t("重叠","Overlap")+" "+value.slice(8);
  const labels: Record<Strategy | string, string> = {
    marker:t("按指定标识符","Custom delimiter"),
    smart2:t("自动切分","Automatic"),
    keep: t("沿用当前策略", "Keep current rules"),
    auto: t("自动切分", "Automatic"),
    paragraph: t("按段落", "Paragraphs"),
    section: t("按标题", "Headings"),
    length: t("按长度", "Fixed length"),
    manual: t("手动调整", "Manual"),
    conflict: t("锚点待修复", "Anchors need review"),
  };
  return labels[value] ?? value;
}
export const lines = (p: Piece) => {
  const range =
    p.startLine === p.endLine
      ? String(p.startLine)
      : p.startLine + "–" + p.endLine;
  return t("第 " + range + " 行", "L" + range);
};
export function pending(d: SpaceDocument) {
  return (
    d.included &&
    (d.keywordState !== "ready" ||
      !["disabled", "ready"].includes(d.vectorState))
  );
}
// Stored chunks can outlive the source revision. Only count searchable
// documents, and never infer current model readiness from storage alone.
export const isKeywordReady = (d: SpaceDocument) =>
  d.included && d.chunkCount > 0 && d.keywordState === "ready" && d.strategy !== "conflict";
export const isCurrentVectorReady = (d: SpaceDocument) =>
  isKeywordReady(d) && d.vectorState === "ready" && d.vectorCount === d.chunkCount;
export const isKeywordOnly = (d: SpaceDocument) =>
  isKeywordReady(d) && d.vectorCount === 0;
export const filters = {
  all: (_: SpaceDocument) => true,
  included: (d: SpaceDocument) => d.included,
  searchable: isKeywordReady,
  semantic: isCurrentVectorReady,
  uncovered: (d: SpaceDocument) => !isKeywordReady(d),
  vectors: (d: SpaceDocument) => d.vectorCount > 0,
  pending,
  keyword: isKeywordOnly,
  excluded: (d: SpaceDocument) => !d.included,
  empty: (d: SpaceDocument) => d.included && d.chunkCount === 0,
  manual: (d: SpaceDocument) =>
    d.excludedCount > 0 || d.strategy === "manual" || d.strategy === "conflict",
  undo: (d: SpaceDocument) => d.canUndo,
};
export type Filter = keyof typeof filters;
export const filterOptions = (): Record<Filter, string> => ({
  all: t("全部文档", "All documents"),
  included: t("已纳入", "Included"),
  searchable: t("关键词可查", "Keyword ready"),
  semantic: t("当前模型向量可用", "Current vectors ready"),
  uncovered: t("关键词未覆盖", "Not searchable"),
  vectors: t("已存向量", "Stored vectors"),
  pending: t("待处理", "Needs attention"),
  keyword: t("仅关键词", "Keyword only"),
  excluded: t("默认跳过", "Skipped"),
  empty: t("暂无切片", "No chunks"),
  manual: t("已手动调整", "Manual changes"),
  undo: t("可以回退", "Can roll back"),
});

// Updates belong to the open application, not the lifetime of the dialog.
// Store only progress and the final receipt, never source text or plan tokens.
export type Update = {
  state: "running" | "cancelling" | "done" | "error";
  count?: number;
  error?: string;
  undo: boolean;
};
const updates = new Map<string, Update>();
const listeners = new Set<() => void>();
function notify(root: string, value?: Update) {
  if (value) updates.set(root, value);
  else updates.delete(root);
  for (const cb of listeners) cb();
}
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};
export function useUpdate(root: string) {
  return useSyncExternalStore(subscribe, () => updates.get(root));
}
export function running(update?: Update) {
  return update?.state === "running" || update?.state === "cancelling";
}
export function dismissUpdate(root: string) {
  if (!running(updates.get(root))) notify(root);
}
export async function submitUpdate(
  root: string,
  undo: boolean,
  start: () => Promise<number>,
  onChanged?: () => void,
) {
  if (running(updates.get(root))) return;
  notify(root, { state: "running", undo });
  try {
    const count = await start();
    notify(root, { state: "done", count, undo });
  } catch (e) {
    notify(root, { state: "error", error: systemMessage(String(e)), undo });
    return;
  }
  onChanged?.();
}
export async function cancelUpdate(root: string) {
  const active = updates.get(root);
  if (active?.state !== "running" || active.undo) return;
  const cancelling: Update = { state: "cancelling", undo: false };
  notify(root, cancelling);
  try {
    await chunkApi.cancel(root);
  } catch (e) {
    if (updates.get(root) === cancelling)
      notify(root, { ...active, error: String(e) });
  }
}

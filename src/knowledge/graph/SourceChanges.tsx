import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ArrowRight, FileText, RefreshCw } from "lucide-react";
import { translate as t } from "../../i18n";
import { fieldName, type Graph, type LinkedUpdate } from "./model";
import { useGraph, type Tab } from "./context";
import "./source-changes.css";
import SourceImpacts from "../../space/SourceImpacts";

type Delta = {
  doc: string;
  hash: string;
  kept: number;
  changed: number;
  added: number;
  retired: number;
  partial: boolean;
  pending: string[];
};
type Changes = {
  linked?: LinkedUpdate;
  changes: Delta[];
  related: string[];
  unavailable: string[];
};
type Preview = Changes &
  ({ value: Graph } | { lines: [string, number, string][] });
type Details = Changes & {
  lines: Map<string, { line: number; predicate: string }>;
};
const cap = 20;
const affected = (result: Changes) =>
  Array.from(
    new Set([
      ...result.changes.flatMap((c) => c.pending),
      ...(result.related ?? []),
    ]),
  );
// A preview contains only counts and identifiers. Do not retain the returned
// graph until the user asks to stage it and the sources have been checked again.
function summary(response: Preview): Details {
  const { changes, related, unavailable, linked } = response;
  const pending = new Set(changes.flatMap((c) => c.pending));
  const lines = new Map<string, { line: number; predicate: string }>();
  if ("lines" in response) {
    for (const [id, line, predicate] of response.lines)
      lines.set(id, { line, predicate });
  } else {
    for (const { id, line, predicate } of response.value.facts)
      if (pending.has(id)) lines.set(id, { line, predicate });
  }
  return { changes, related: related ?? [], unavailable, lines, linked };
}
function signature(data: Changes) {
  return JSON.stringify([
    data.changes.map((d) => [
      d.doc,
      d.hash,
      d.kept,
      d.changed,
      d.added,
      d.retired,
      d.partial,
      [...d.pending].sort(),
    ]),
    [...data.related].sort(),
    data.unavailable,
    data.linked,
  ]);
}
export function SourceChanges({
  back,
  initialSource,
}: {
  back: Tab;
  initialSource?: string;
}) {
  const {
    stale,
    fields,
    docs,
    projectId,
    revision,
    go,
    run,
    change,
    alive,
    busy,
    dirty,
    notify,
  } = useGraph();
  const ids = [...stale].filter((id) => docs.has(id));
  const counts = new Map<string, number>();
  for (const id of ids) {
    const name = docs.get(id)!.title;
    counts.set(name, 1 + (counts.get(name) ?? 0));
  }
  const [selected, select] = useState(() =>
    initialSource && ids.includes(initialSource)
      ? [initialSource]
      : ids.slice(0, cap),
  );
  const [preview, show] = useState<Details>();
  const [recheck, changed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (!busy && preview) {
      const target = next.current ?? heading.current;
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
    }
  }, [preview, busy]);
  const pending = preview ? affected(preview) : [];
  const retired = preview?.changes.reduce((n, c) => n + c.retired, 0) ?? 0;
  function check(stage: boolean) {
    if (dirty || !selected.length || selected.length > cap) return;
    const previewId = crypto.randomUUID();
    let cancelled = false;
    run(
      async () => {
        notify(
          stage
            ? t("正在复查原文…", "Rechecking sources…")
            : t("正在比较变化…", "Comparing changes…"),
        );
        let response: Preview;
        try {
          response = await invoke<Preview>("graph_refresh", {
            projectId,
            expected: revision,
            ids: selected,
            previewId,
            summaryOnly: !stage,
          });
        } catch (error) {
          if (cancelled) return;
          if (alive()) {
            show(undefined);
            changed(false);
          }
          throw error;
        } finally {
          if (alive())
            notify(
              cancelled
                ? t(
                    "预览已停止，未写入更改。",
                    "Preview stopped. No changes saved.",
                  )
                : "",
            );
        }
        if (!alive() || cancelled) return;
        const data = summary(response);
        if (
          !stage ||
          !("value" in response) ||
          !preview ||
          !data.changes.length ||
          signature(preview) !== signature(data)
        ) {
          show(data);
          changed(stage);
          return;
        }
        change({
          ...response.value,
          refresh: {
            ids: data.changes.map((d) => d.doc),
            focus: Array.from(
              new Set([...affected(data), ...(data.linked?.ids ?? [])]),
            ),
            ...(data.linked ? { linkable: data.linked } : {}),
            retired,
          },
        });
        go("review");
      },
      () => {
        cancelled = true;
        // Discard late replies even if the preview finished before cancellation arrived.
        void invoke("graph_refresh", {
          projectId,
          expected: revision,
          ids: [],
          previewId,
          cancel: true,
        }).catch(() => {});
      },
    );
  }
  function adjust(ids: string[]) {
    select(ids);
    show(undefined);
    changed(false);
    notify("");
  }
  return (
    <div className="kg-wrap kg-updates">
      <div className="kg-line">
        <button type="button" className="kg-link" onClick={() => go(back)}>
          <ArrowLeft />
          {t("返回", "Back")}
        </button>
        <h3 tabIndex={-1} ref={heading}>
          {t("核对来源更新", "Review source changes")}
        </h3>
      </div>
      <p>
        {t(
          "只在本机检查新原文。能沿用的核对记录会保留，保存前可以撤销。",
          "Check current text locally. Keep valid decisions and undo changes before saving.",
        )}
      </p>
      <div className="kg-update-list">
        <div className="kg-line kg-update-bar">
          <strong>
            {t("已选", "Selected")} {selected.length} / {ids.length}
          </strong>
          {ids.length > 1 && (
            <button
              type="button"
              className="kg-link"
              onClick={() => adjust(selected.length ? [] : ids.slice(0, cap))}
            >
              {selected.length
                ? t("清空选择", "Clear selection")
                : ids.length > cap
                  ? t("选择前 20 篇", "Select first 20")
                  : t("全选", "Select all")}
            </button>
          )}
          <button
            type="button"
            className={"kg-right " + (preview ? "" : "kg-primary")}
            disabled={!selected.length || dirty}
            onClick={() => check(false)}
          >
            <RefreshCw />
            {preview
              ? t("重新预览", "Refresh preview")
              : t("预览变化", "Preview changes")}
          </button>
        </div>
        {ids.length > cap && (
          <small>
            {t(
              "每次最多 20 篇。保存后可继续下一批。",
              "Up to 20 at once. Save before the next batch.",
            )}
          </small>
        )}
        <div className="kg-update-scroll">
          {ids.map((id) => {
            const d = preview?.changes.find((c) => c.doc === id);
            const checked = selected.includes(id);
            const title = docs.get(id)!.title;
            const hints =
              d?.pending
                .slice(0, 3)
                .map((key) => preview?.lines.get(key))
                .flatMap((line) =>
                  line
                    ? [
                        t("第 " + line.line + " 行", "Line " + line.line) +
                          " · " +
                          fieldName(fields.get(line.predicate)),
                      ]
                    : [],
                ) ?? [];
            return (
              <label key={id} className="kg-doc kg-update-item">
                <input
                  type="checkbox"
                  checked={checked}
                  aria-label={
                    (counts.get(title) ?? 0) > 1 ? docs.get(id)?.path : title
                  }
                  disabled={!checked && selected.length >= cap}
                  onChange={() =>
                    adjust(
                      checked
                        ? selected.filter((k) => k !== id)
                        : [...selected, id],
                    )
                  }
                />
                <FileText aria-hidden="true" />
                <span className="kg-update-title" title={docs.get(id)?.path}>
                  {title}
                  {(counts.get(title) ?? 0) > 1 && (
                    <small>{docs.get(id)?.path}</small>
                  )}
                  {!!hints.length && (
                    <small>
                      {hints.join("　")}
                      {d!.pending.length > 3 ? " …" : ""}
                    </small>
                  )}
                </span>
                {d ? (
                  <span className="kg-update-counts">
                    <span>
                      {t("沿用", "Kept")} <b>{d.kept}</b>
                    </span>
                    <span>
                      {t("变动", "Changed")} <b>{d.changed}</b>
                    </span>
                    <span>
                      {t("新增", "New")} <b>{d.added}</b>
                    </span>
                    <span>
                      {t("失效", "Retired")} <b>{d.retired}</b>
                    </span>
                    {d.partial && (
                      <small className="kg-caution">
                        {t("请检查原文", "Check source")}
                      </small>
                    )}
                  </span>
                ) : preview?.unavailable.includes(id) ? (
                  <small className="kg-caution">
                    {t("无法完整读取，已跳过", "Cannot read in full. Skipped.")}
                  </small>
                ) : null}
              </label>
            );
          })}
        </div>
      </div>
      <SourceImpacts
        projectId={projectId}
        documents={[...docs.values()]}
        selected={selected}
        paused={!!busy}
      />
      {recheck && (
        <p role="alert" className="kg-caution">
          {t(
            "来源又有变化，已更新预览。请重新核对。",
            "Sources changed again. Review this new preview.",
          )}
        </p>
      )}
      {preview && (
        <section aria-live="polite" className="kg-update-summary">
          {preview.changes.length ? (
            <>
              <div>
                <strong>
                  {pending.length
                    ? t(
                        pending.length + " 条需要核对",
                        pending.length + " to review",
                      )
                    : t("没有新增的待核对项", "No new decisions needed")}
                </strong>
                {!!preview.linked?.ids.length && (
                  <p className="kg-linked-tip">
                    {t("可同时更新属性表", "Can also update Properties")} ·{" "}
                    {preview.linked.ids.length}
                  </p>
                )}
                {!!preview.related.length && (
                  <p>
                    {t(
                      "含其他笔记受影响的记录",
                      "Includes related facts from other notes",
                    )}{" "}
                    · {preview.related.length}
                  </p>
                )}
                <p>
                  {t(
                    "旧原文不再参与回答。加入草稿后，仍需保存图谱。",
                    "Old evidence stays out of answers. Save the graph after review.",
                  )}
                </p>
                {!!retired && (
                  <p className="kg-caution">
                    {t(
                      "保存后将移除 " +
                        retired +
                        " 条失效记录。请先核对手工或模型补充的内容。",
                      "Saving removes " +
                        retired +
                        " retired records. Check manual and model entries first.",
                    )}
                  </p>
                )}
              </div>
              <button
                ref={next}
                type="button"
                className="kg-primary"
                disabled={dirty}
                onClick={() => check(true)}
              >
                {pending.length
                  ? t("加入草稿并核对", "Stage and review")
                  : t("加入草稿", "Stage changes")}{" "}
                <ArrowRight />
              </button>
            </>
          ) : (
            <strong>
              {t(
                "暂无可更新的资料。请检查权限、笔记长度或原文是否还在。",
                "No sources ready. Check access, length and availability.",
              )}
            </strong>
          )}
        </section>
      )}
    </div>
  );
}

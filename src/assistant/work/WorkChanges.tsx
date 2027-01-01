import { useEffect, useState } from "react";
import {
  AlarmClock,
  Bell,
  Check,
  ChevronRight,
  FilePenLine,
  ListChecks,
  RefreshCw,
  Sparkles,
  Undo2,
} from "lucide-react";
import { invoke } from "../../platform/ipc";
import { translate as t } from "../../i18n";
import type { FileData } from "../../types";
import { workApi, type Run } from "./api";
import { errorMessage } from "./useWork";
import type { Model, Sources } from "./WorkComposer";
import WorkDialog from "./WorkDialog";
import "./work-changes.css";

interface Fields {
  title: string;
  body: string;
  start: string;
  end: string;
}
interface Row {
  kind: "event" | "task" | "note";
  label: string;
  key: string;
  zone: string;
  hash: string;
  conflict: boolean;
  affected?: boolean;
  original?: Fields | null;
  fields: Fields;
  previous: Fields | null;
  undo: string;
  error: string;
}
export interface Request {
  action:
    | "poll"
    | "inspect"
    | "apply"
    | "undo"
    | "suggest"
    | "link"
    | "unlink"
    | "watch"
    | "unwatch"
    | "ignore"
    | "keep";
  version?: string;
  key?: string;
  hash?: string;
  fields?: Fields;
  rebase?: boolean;
  undo?: string;
  root?: string;
  path?: string;
  input?: number;
  all?: boolean;
  line?: number;
  correction?: string;
  model?: string;
  address?: string;
}
export interface View {
  run: Run | null;
  rows: Row[];
  files: string[];
  version: string;
  pending: boolean;
  tracking: string;
  changed: boolean;
  count?: number;
  unavailable: boolean;
  excerpt: string;
  suggested: Fields | null;
  question: string;
  quote: string;
}
const ask = (id: string, request: Request) =>
  invoke("work_changes", { id, request });

export function useTracked(runs: Run[]) {
  const [changes, setChanges] = useState(new Map<string, number>());
  const active = runs
    .filter((r) => r.watching && !r.external && !r.readOnly)
    .map((r) => r.id + ":" + r.revision)
    .join(",");
  useEffect(() => {
    if (!active) {
      setChanges(new Map());
      return;
    }
    let stopped = false,
      pending = false;
    async function check() {
      if (stopped || pending || document.hidden) return;
      pending = true;
      const next = new Map<string, number>();
      for (const entry of active.split(",")) {
        if (stopped) return;
        const id = entry.split(":")[0];
        try {
          const v = await ask(id, { action: "poll" });
          if (v.changed) next.set(id, v.count || 1);
        } catch {
          /* The user may have deleted a run in another window. */
        }
      }
      if (!stopped) setChanges(next);
      pending = false;
    }
    void check();
    const timer = window.setInterval(check, 60000);
    window.addEventListener("focus", check);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [active]);
  return changes;
}

type Dialog =
  | { mode: "update" | "undo"; row: Row }
  | { mode: "link" | "watch" }
  | { mode: "unlink" };
type Send = (request: Request) => Promise<View>;
const labels = (kind: Row["kind"]) => ({
  title: t("标题", "Title"),
  body:
    kind === "note"
      ? t("原文段落", "Paragraph")
      : t("备注与地点", "Notes and location"),
  start: kind === "task" ? t("截止日期", "Due date") : t("开始", "Start"),
  end: t("结束", "End"),
});
const rowName = (kind: Row["kind"]) =>
  kind === "task"
    ? t("任务", "Task")
    : kind === "event"
      ? t("日程", "Event")
      : t("笔记", "Note");
function Edit({
  row,
  undo,
  view,
  send,
  close,
  model,
}: {
  row: Row;
  undo: boolean;
  view: View;
  send: Send;
  close: () => void;
  model?: Model;
}) {
  const [manual, setManual] = useState(
    undo && row.previous ? row.previous : row.fields,
  );
  // Keep user edits separate so a new instruction or failed retry can
  // invalidate the previous suggestion without losing hand-written changes.
  const [proposal, setProposal] = useState<Fields | null>(null);
  const fields = proposal ?? manual;
  const [correction, correct] = useState("");
  const [quote, cite] = useState("");
  const [question, askUser] = useState("");
  const [error, fail] = useState("");
  const [busy, run] = useState(false);
  const [rebase, verify] = useState(false);
  const names = labels(row.kind);
  const keys: (keyof Fields)[] =
    row.kind === "note"
      ? ["body"]
      : row.kind === "event"
        ? ["title", "start", "end", "body"]
        : ["title", "start"];
  const diffs = keys.filter((k) => row.fields[k] !== fields[k]);
  function revise(text: string) {
    correct(text);
    setProposal(null);
    cite("");
    askUser("");
    fail("");
  }
  function edit(key: keyof Fields, value: string) {
    setManual({ ...manual, [key]: value });
    if (proposal) setProposal({ ...proposal, [key]: value });
    askUser("");
    cite("");
  }
  async function submit(suggest: boolean) {
    if (busy) return;
    run(true);
    fail("");
    askUser("");
    try {
      const target = { key: row.key, hash: row.hash };
      if (suggest && model) {
        setProposal(null);
        cite("");
        const result = await send({
          ...target,
          action: "suggest",
          correction,
          model: model.model,
          address: model.address,
        });
        if (result.suggested) {
          const next = { ...manual };
          for (const k of keys) {
            if (result.suggested[k] !== row.fields[k]) next[k] = result.suggested[k];
          }
          setProposal(next);
          cite(result.quote);
        } else {
          askUser(
            result.question ||
              t("请补充更正说明。", "Please clarify this change."),
          );
        }
      } else {
        await send(
          undo
            ? { ...target, action: "undo", undo: row.undo }
            : { ...target, action: "apply", fields, rebase },
        );
        close();
      }
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      run(false);
    }
  }
  return (
    <WorkDialog
      title={
        (undo ? t("撤销更正", "Undo edit") : t("更新原件", "Update original")) +
        " · " +
        rowName(row.kind)
      }
      close={close}
      busy={busy}
    >
      <p>
        {row.label}
        {row.zone && " · " + row.zone}
      </p>
      {row.conflict && (
        <div className="wc-callout">
          <strong>{t("原件有手动改动", "The original has changed")}</strong>
          <p>
            {t(
              "以下是现稿内容。请先核对位置和改动，再决定是否继续。",
              "Review the current text and location before proceeding.",
            )}
          </p>
          <label>
            <input
              type="checkbox"
              checked={rebase}
              disabled={busy}
              onChange={(e) => verify(e.target.checked)}
            />
            {t("已核对，以现稿为准", "Use this verified version")}
          </label>
        </div>
      )}
      {!undo && model && (
        <details className="wc-assist" open={view.changed || undefined}>
          <summary>
            <Sparkles size={14} />
            {t("根据更正说明起草", "Draft a correction")}
          </summary>
          <textarea
            aria-label={t("更正说明", "Correction")}
            placeholder={t(
              "例如，评审改到 1 月 5 日 17:00，地点换到五楼。",
              "Describe the new time, place or decision.",
            )}
            rows={3}
            disabled={busy}
            maxLength={4000}
            value={correction}
            onChange={(e) => revise(e.target.value)}
          />
          <p>
            {t(
              "只把本项现稿和更正说明发给",
              "Only this item and your instructions go to",
            )}{" "}
            {model.model} · {model.address}
          </p>
          <div className="work-buttons">
            {view.changed && view.excerpt && (
              <button
                disabled={busy}
                onClick={() => revise(view.excerpt)}
              >
                {t("带入来源前 4000 字", "Use first 4,000 characters")}
              </button>
            )}
            <button
              disabled={busy || !correction.trim()}
              onClick={() => void submit(true)}
            >
              <Sparkles size={14} />
              {t("生成建议", "Suggest changes")}
            </button>
          </div>
          {question && <p role="status">{question}</p>}
        </details>
      )}
      {quote && <blockquote className="wc-quote">{quote}</blockquote>}
      {!undo && (
        <div className="wc-fields">
          {keys.map((k) => (
            <label
              key={k}
              className={k === "start" || k === "end" ? "wc-time" : ""}
            >
              {names[k]}
              {k === "body" ? (
                <textarea
                  rows={3}
                  disabled={busy}
                  maxLength={row.kind === "note" ? 3000 : 2000}
                  value={fields[k]}
                  onChange={(e) => edit(k, e.target.value)}
                />
              ) : (
                <input
                  type={
                    k === "title"
                      ? "text"
                      : row.kind === "task"
                        ? "date"
                        : "datetime-local"
                  }
                  maxLength={120}
                  disabled={busy}
                  value={fields[k]}
                  onChange={(e) => edit(k, e.target.value)}
                />
              )}
            </label>
          ))}
        </div>
      )}
      {diffs.length > 0 && (
        <div className="wc-diff" aria-label={t("更改预览", "Changes")}>
          {diffs.map((k) => (
            <div key={k}>
              <strong>{names[k]}</strong>
              <del>{row.fields[k] || t("空", "Empty")}</del>
              <ins>{fields[k] || t("空", "Empty")}</ins>
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="work-buttons work-end">
        <button disabled={busy} onClick={close}>
          {t("保留现稿", "Keep current")}
        </button>
        <button
          className="work-primary"
          disabled={
            busy || !diffs.length || !!question || (row.conflict && !rebase)
          }
          onClick={() => void submit(false)}
        >
          <Check size={14} />
          {undo
            ? t("确认撤销这一项", "Undo this edit")
            : t("确认更新这一项", "Update this item")}
        </button>
      </div>
    </WorkDialog>
  );
}
function Pick({
  watch,
  scope,
  view,
  send,
  close,
}: {
  watch: boolean;
  scope?: Sources;
  view: View;
  send: Send;
  close: () => void;
}) {
  const [paths] = useState(
    () =>
      scope?.documents().filter((p) => /\.(md|txt|markdown)$/i.test(p)) ?? [],
  );
  const [query, search] = useState("");
  const [file, select] = useState<FileData>();
  const [error, fail] = useState("");
  const [busy, run] = useState(false);
  const choices = (
    file
      ? file.content
          .split(/\r?\n/)
          .map((text, i) => ({ text, line: i + 1 }))
          .filter((x) => x.text.trim())
      : paths.map((text) => ({ text, line: 0 }))
  ).filter((x) => x.text.toLowerCase().includes(query.toLowerCase()));
  async function pick(path: string, line: number, input?: number | "all") {
    if (busy) return;
    run(true);
    fail("");
    try {
      if (input !== undefined) {
        await send(
          input === "all"
            ? { action: "watch", all: true }
            : { action: "watch", input },
        );
        close();
        return;
      }
      if (!scope?.sameSpace())
        throw new Error(t("请重新打开原空间。", "Reopen the original space."));
      if (!file) {
        const current = await workApi.document(path, scope.root);
        if (
          !scope.sameSpace() ||
          current.draft ||
          current.missing ||
          current.content.length > 2 * 1024 * 1024
        )
          throw new Error(
            t(
              "请选择已保存、可读取的短文档。",
              "Choose a saved, readable document.",
            ),
          );
        if (watch) {
          await send({
            action: "watch",
            root: scope.root,
            path,
            hash: current.hash,
          });
          close();
        } else {
          select(current);
          search("");
        }
      } else {
        await send({
          action: "link",
          root: scope.root,
          path: file.path,
          hash: file.hash,
          line,
        });
        close();
      }
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      run(false);
    }
  }
  return (
    <WorkDialog
      title={
        watch
          ? t("跟踪本地来源", "Track local sources")
          : t("关联笔记段落", "Link a paragraph")
      }
      busy={busy}
      close={close}
    >
      <p>
        {watch
          ? t(
              "在工作列表打开时定期检查本地内容。有变化时只标记一次，不会自动调用模型或修改原件。",
              "While Work is open, check locally and flag changes. No automatic model calls or edits.",
            )
          : t(
              "选择已保存笔记中的一行普通正文。关联后仍需单独确认修改。",
              "Choose one plain line in a saved note. Edits require separate confirmation.",
            )}
      </p>
      {watch && !!view.files.length && (
        <div className="work-options">
          {view.files.length > 1 && (
            <button disabled={busy} onClick={() => void pick("", 0, "all")}>
              <Bell size={14} />
              {t("跟踪这些依据", "Track all these sources")} ·{" "}
              {view.files.length}
            </button>
          )}
          {view.files.map((name, i) => (
            <button key={i} disabled={busy} onClick={() => void pick("", 0, i)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {scope && (
        <>
          <div className="work-buttons">
            <strong>{file?.path || scope.name}</strong>
            {file && (
              <button
                disabled={busy}
                onClick={() => {
                  select(undefined);
                  search("");
                  fail("");
                }}
              >
                {t("换一篇", "Choose another")}
              </button>
            )}
          </div>
          <input
            type="search"
            placeholder={
              file
                ? t("查找段落", "Find paragraph")
                : t("查找文档", "Find document")
            }
            value={query}
            disabled={busy}
            onChange={(e) => search(e.target.value)}
          />
          <div className="work-options wc-options">
            {choices.slice(0, 80).map(({ text, line }, i) => (
              <button
                key={i}
                disabled={busy}
                onClick={() => void pick(text, line)}
              >
                {line > 0 && <small>L{line}</small>}
                {text}
              </button>
            ))}
            {!choices.length && <p>{t("没有匹配的内容", "No matches")}</p>}
            {choices.length > 80 && (
              <p>
                {t(
                  "仅显示前 80 项，可继续搜索。",
                  "Showing the first 80 results. Refine your search.",
                )}
              </p>
            )}
          </div>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </WorkDialog>
  );
}
export default function WorkChanges({
  run,
  workspace,
  model,
  accept,
}: {
  run: Run;
  workspace?: Sources;
  model?: Model;
  accept: (run: Run) => void;
}) {
  const [view, show] = useState<View>();
  const [dialog, open] = useState<Dialog>();
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [notice, report] = useState("");
  const close = () => open(undefined);
  const send: Send = async (request) => {
    const result = await ask(run.id, { ...request, version: view?.version });
    if (result.run) {
      show(result);
      accept(result.run);
      fail("");
      report(
        request.action === "apply"
          ? t(
              "已更新原件，可单独撤销。",
              "Original updated. You can undo this edit.",
            )
          : request.action === "undo"
            ? t("已撤销这一项。", "This edit was undone.")
            : "",
      );
    }
    return result;
  };
  async function act(action: Request["action"]) {
    if (busy) return;
    wait(true);
    fail("");
    try {
      await send({ action });
      close();
    } catch (e) {
      fail(errorMessage(e));
    } finally {
      wait(false);
    }
  }
  const linked = view?.rows.some((r) => r.kind === "note");
  return (
    <section className="wc-panel">
      <div className="work-buttons">
        <button
          disabled={busy}
          aria-expanded={!!view}
          onClick={() => {
            if (view) {
              show(undefined);
              fail("");
            } else void act("inspect");
          }}
        >
          <ChevronRight size={14} />
          {run.watching
            ? t("更新原件与跟踪", "Corrections and tracking")
            : t("更新原件", "Update originals")}
        </button>
        {view && (
          <button disabled={busy} onClick={() => void act("inspect")}>
            <RefreshCw size={13} />
            {t("重新核对", "Recheck originals")}
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {view && (
        <>
          {view.pending ? (
            <div className="wc-callout">
              <p>
                {t(
                  "上次更正中断，原件又有变化。请核对原件后保留现稿，不会自动重试。",
                  "A previous edit was interrupted and the original changed. Verify it before keeping the current copy. No automatic retries.",
                )}
              </p>
              <button disabled={busy} onClick={() => void act("keep")}>
                {t("保留现稿", "Keep current")}
              </button>
            </div>
          ) : (
            <>
              {view.tracking && (
                <div className="wc-track">
                  <Bell size={14} />
                  <span>
                    {view.tracking} ·{" "}
                    {view.unavailable
                      ? t(
                          "请检查来源或切回原空间",
                          "Check source or reopen its space",
                        )
                      : view.changed
                        ? t("有更正", "Changed") + " · " + (view.count || 1)
                        : t("正在本地跟踪", "Tracking locally")}
                  </span>
                  {view.changed && (
                    <button disabled={busy} onClick={() => void act("ignore")}>
                      {t("忽略此版本", "Dismiss this version")}
                    </button>
                  )}
                  <button disabled={busy} onClick={() => void act("unwatch")}>
                    {t("停止跟踪", "Stop tracking")}
                  </button>
                </div>
              )}
              {view.excerpt && (
                <details>
                  <summary>
                    {t(
                      "查看来源近况 · 前 4000 字",
                      "Review source · first 4,000 characters",
                    )}
                  </summary>
                  <blockquote className="wc-quote">{view.excerpt}</blockquote>
                </details>
              )}
              {view.rows.map((row) => {
                const Icon =
                  row.kind === "task"
                    ? ListChecks
                    : row.kind === "event"
                      ? AlarmClock
                      : FilePenLine;
                return (
                  <div key={row.key} className="wc-row">
                    <Icon size={16} />
                    <div>
                      <strong>{row.fields.title || row.label}</strong>
                      {row.affected && (
                        <span className="wc-hit">
                          {t("依据已更新", "Source changed")}
                        </span>
                      )}
                      {row.original && (
                        <details className="wc-snapshot">
                          <summary>
                            {t("最初确认的内容", "Original decision")}
                          </summary>
                          <blockquote className="wc-quote">
                            {[
                              row.original.title,
                              row.original.start,
                              row.original.end,
                              row.original.body,
                            ]
                              .filter(Boolean)
                              .join("\n")}
                          </blockquote>
                        </details>
                      )}
                      <small>
                        {row.error
                          ? errorMessage(row.error)
                          : row.conflict
                            ? t(
                                "原件有变化，请核对现稿",
                                "Original changed. Review the current version.",
                              )
                            : [
                                rowName(row.kind),
                                row.fields.start.replace("T", " "),
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                      </small>
                    </div>
                    {!row.error && (
                      <button
                        disabled={busy}
                        onClick={() => open({ mode: "update", row })}
                      >
                        {row.conflict
                          ? t("核对现稿", "Review current")
                          : t("更正", "Edit")}
                      </button>
                    )}
                    {row.undo && (
                      <button
                        disabled={busy}
                        onClick={() => open({ mode: "undo", row })}
                      >
                        <Undo2 size={13} />
                        {t("撤销更正", "Undo edit")}
                      </button>
                    )}
                    {row.kind === "note" && (
                      <button
                        disabled={busy}
                        onClick={() => open({ mode: "unlink" })}
                      >
                        {t("解除关联", "Unlink")}
                      </button>
                    )}
                  </div>
                );
              })}
              {!view.rows.length && (
                <p>
                  {t(
                    "本次未创建任务或日程。可关联已有笔记，逐段核对。",
                    "No tasks or events were created. Link a paragraph to review it.",
                  )}
                </p>
              )}
              <div className="work-buttons">
                {workspace && !linked && (
                  <button
                    disabled={busy}
                    onClick={() => open({ mode: "link" })}
                  >
                    <FilePenLine size={14} />
                    {t("关联笔记段落", "Link a paragraph")}
                  </button>
                )}
                {!view.tracking && (workspace || view.files.length > 0) && (
                  <button
                    disabled={busy}
                    onClick={() => open({ mode: "watch" })}
                  >
                    <Bell size={14} />
                    {t("跟踪来源变化", "Track a source")}
                  </button>
                )}
              </div>
              {notice && <p role="status">{notice}</p>}
            </>
          )}
          {dialog &&
            ("row" in dialog ? (
              <Edit
                row={dialog.row}
                undo={dialog.mode === "undo"}
                view={view}
                send={send}
                model={model}
                close={close}
              />
            ) : dialog.mode === "unlink" ? (
              <WorkDialog
                title={t("解除笔记关联？", "Unlink note?")}
                busy={busy}
                close={close}
              >
                <p>
                  {t(
                    "原文保留。解除后将无法从这里撤销此前的笔记更正。",
                    "The text will remain. Previous edits to this note can no longer be undone here.",
                  )}
                </p>
                <div className="work-buttons work-end">
                  <button disabled={busy} onClick={close}>
                    {t("取消", "Cancel")}
                  </button>
                  <button disabled={busy} onClick={() => void act("unlink")}>
                    {t("确认解除", "Unlink note")}
                  </button>
                </div>
              </WorkDialog>
            ) : (
              <Pick
                watch={dialog.mode === "watch"}
                scope={workspace}
                view={view}
                send={send}
                close={close}
              />
            ))}
        </>
      )}
    </section>
  );
}

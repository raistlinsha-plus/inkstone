import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Link2,
  RotateCcw,
} from "lucide-react";
import { useLocale, translate as t } from "../i18n";
import { type DraftReferences, storagePrefix, storeDraft } from "./briefDraft";
import type {
  BriefReschedule,
  TaskCandidate,
  WriteReceipt,
} from "./briefWriteTypes";

type Props = {
  jobId: string;
  references: DraftReferences;
  libraryId?: string;
  enabled: boolean;
  receipts: WriteReceipt[];
  busy: boolean;
  onOpen: (documentId: string) => void;
  onCalendar?: (documentId: string, taskId: string, day: string) => void;
  onPending: (count: number) => void;
  onApply: (input: BriefReschedule) => void;
  onUndo: (receipt: WriteReceipt) => void;
};
export const taskDraftKey = (jobId: string, libraryId?: string) =>
  storagePrefix("tasks", libraryId) + jobId;
export function pendingTasks(jobId: string, libraryId?: string): string[] {
  try {
    const saved = JSON.parse(
      localStorage.getItem(taskDraftKey(jobId, libraryId)) ?? "[]",
    );
    const raw = saved?.selected ?? saved;
    return Array.isArray(raw)
      ? raw.filter((v: unknown) => {
          if (typeof v !== "string") return false;
          const parts = JSON.parse(v);
          return (
            Array.isArray(parts) &&
            parts.length === 7 &&
            parts.every((v) => typeof v === "string")
          );
        })
      : [];
  } catch {
    return [];
  }
}
// Do not restore a checkbox against a different file version or a different proposal.
function token(task: TaskCandidate) {
  return JSON.stringify([
    task.documentId,
    task.expectedHash,
    task.taskId,
    task.field,
    task.paragraphId,
    task.before,
    task.value,
  ]);
}
function fieldName(field?: string) {
  return field === "followOn"
    ? t("跟进日", "Follow-up date")
    : t("截止日", "Due date");
}

function TaskReceipt({
  receipt,
  busy,
  onOpen,
  onCalendar,
  onUndo,
}: Pick<Props, "busy" | "onOpen" | "onCalendar" | "onUndo"> & {
  receipt: WriteReceipt;
}) {
  const done = receipt.status === "applied";
  const count = receipt.changes.length;
  const common = receipt.changes.every(
    (c) => c.field === receipt.changes[0].field,
  );
  const label = common
    ? fieldName(receipt.changes[0]?.field)
    : t("日期", "dates");
  return (
    <section className="brief-task-receipt brief-stack">
      <strong className="brief-check">
        {receipt.status !== "uncertain" && <CheckCircle2 size={17} />}
        {done
          ? t(
              "已更新 " + count + " 项" + label,
              "Updated " +
                count +
                " " +
                label.toLowerCase() +
                (common && count > 1 ? "s" : ""),
            )
          : receipt.status === "undone"
            ? t("已撤销改期", "Date changes undone")
            : t("请核对任务当前日期", "Verify current task dates")}{" "}
        · {receipt.documentTitle}
      </strong>
      {receipt.warning && <p role="alert">{receipt.warning}</p>}
      {receipt.changes.map((change) => (
        <div
          key={change.taskId + ":" + change.field}
          className="brief-between brief-excerpt"
        >
          <div>
            <b>{change.title}</b>
            <div className="brief-date">
              <small>{fieldName(change.field)}</small>
              {change.before} <ArrowRight size={13} /> {change.after}
            </div>
          </div>
          {done && change.taskId && onCalendar && (
            <button
              className="brief-link"
              disabled={busy}
              onClick={() =>
                onCalendar(receipt.documentId, change.taskId!, change.after)
              }
            >
              <CalendarDays size={15} />
              {t("在日历打开", "Open in calendar")}
            </button>
          )}
        </div>
      ))}
      <div className="brief-actions">
        <button disabled={busy} onClick={() => onOpen(receipt.documentId)}>
          {t("查看任务", "View task")}
        </button>
        {done && (
          <button
            className="brief-link"
            disabled={busy}
            onClick={() => onUndo(receipt)}
          >
            <RotateCcw size={14} />
            {t("撤销改期", "Undo date changes")}
          </button>
        )}
      </div>
    </section>
  );
}

export default function BriefTasks({
  jobId,
  references,
  libraryId,
  enabled,
  receipts,
  busy,
  onOpen,
  onCalendar,
  onApply,
  onUndo,
  onPending,
}: Props) {
  useLocale();
  const [ids, setIds] = useState(() => pendingTasks(jobId, libraryId));
  const [expanded, setExpanded] = useState(ids.length > 0);
  const [rows, setRows] = useState<TaskCandidate[]>([]);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [attempt, retry] = useState(0);
  const taskReceipts = receipts.filter((r) => r.kind === "tasks");
  function keep(next: string[]) {
    setIds(next);
    onPending(next.length);
    if (
      !storeDraft(
        taskDraftKey(jobId, libraryId),
        next.length ? { selected: next, references } : null,
      )
    )
      setError(
        t(
          "未能保存改期选择。请在关闭前完成核对。",
          "Could not save the date selections. Finish reviewing before closing.",
        ),
      );
  }
  useEffect(() => {
    if (!enabled) {
      storeDraft(taskDraftKey(jobId, libraryId), null);
      onPending(0);
      return;
    }
    if (!expanded) return;
    let active = true;
    setLoading(true);
    setError("");
    setMessage("");
    setRows([]);
    void invoke<TaskCandidate[]>("brief_tasks", { jobId })
      .then((list) => {
        if (!active) return;
        const handled = (documentId: string, taskId: string, field: string) =>
          receipts.some(
            (r) =>
              r.kind === "tasks" &&
              r.documentId === documentId &&
              r.changes.some((c) => c.taskId === taskId && c.field === field),
          );
        const candidates = list.filter(
          (row) => !handled(row.documentId, row.taskId, row.field),
        );
        const previous = pendingTasks(jobId, libraryId).filter((v) => {
          const [docId, , taskId, field] = JSON.parse(v);
          return !handled(docId, taskId, field);
        });
        const live = candidates
          .map(token)
          .filter((id) => previous.includes(id));
        if (previous.some((id) => !live.includes(id)))
          setMessage(
            t(
              "部分任务或依据有变化，已取消相应勾选。请重新核对。",
              "Some tasks or sources changed. Review the affected selections again.",
            ),
          );
        keep(live);
        setRows(candidates);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [jobId, enabled, expanded, attempt, receipts]);
  const groups = new Map<string, TaskCandidate[]>();
  const filter = query.trim().toLocaleLowerCase();
  for (const row of rows) {
    const matches = [row.title, row.documentTitle, row.folder, row.taskId].some(
      (value) => value.toLocaleLowerCase().includes(filter),
    );
    if (!matches && !ids.includes(token(row))) continue;
    const group = groups.get(row.documentId) ?? [];
    group.push(row);
    groups.set(row.documentId, group);
  }
  function submit(group: TaskCandidate[]) {
    const selected = group.filter((row) => ids.includes(token(row)));
    if (!selected.length) return;
    const { documentId, expectedHash } = selected[0];
    onApply({
      jobId,
      documentId,
      expectedHash,
      changes: selected.map(({ taskId, field, value, paragraphId }) => ({
        taskId,
        field,
        value,
        paragraphId,
      })),
    });
  }
  return (
    <>
      {taskReceipts.map((receipt) => (
        <TaskReceipt
          key={receipt.id}
          receipt={receipt}
          busy={busy}
          onOpen={onOpen}
          onCalendar={onCalendar}
          onUndo={onUndo}
        />
      ))}
      {enabled && (
        <section className="brief-task-panel brief-stack">
          <div className="brief-between">
            <button
              disabled={busy || loading}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <CalendarDays size={15} />
              {expanded
                ? t("收起关联任务", "Collapse tasks")
                : t("核对关联任务", "Review related tasks")}
            </button>
            <small role="status">
              {loading
                ? t("正在核对任务…", "Checking tasks…")
                : ids.length
                  ? t(
                      ids.length + " 项改期待处理",
                      ids.length + " date changes pending",
                    )
                  : taskReceipts.some((r) => r.status === "uncertain")
                    ? t(
                        "请先核对上方的改期记录。",
                        "Check the date changes above first.",
                      )
                    : taskReceipts.some((r) => r.status === "applied")
                      ? t(
                          "改期已保存，可在上方撤销。",
                          "Date changes saved. You can undo them above.",
                        )
                      : taskReceipts.length
                        ? t(
                            "本次改期已撤回。",
                            "The date changes have been reverted.",
                          )
                        : t(
                            "简报已保存。改期需单独确认。",
                            "Brief saved. Date changes need separate confirmation.",
                          )}
            </small>
          </div>
          {expanded && !loading && (
            <>
              {error && (
                <div className="brief-between">
                  <span role="alert">{error}</span>
                  <button onClick={() => retry((n) => n + 1)} disabled={busy}>
                    {t("重试", "Retry")}
                  </button>
                </div>
              )}
              {message && <small>{message}</small>}
              {rows.length > 0 ? (
                <>
                  <small>
                    {t(
                      "只列出已采用段落中有明确日期依据的任务。勾选后按笔记确认，标题相似的任务请核对所在目录。",
                      "Only tasks with explicit dates in the accepted evidence are listed. Check the folder and confirm each note separately.",
                    )}
                  </small>
                  {rows.length > 1 && (
                    <input
                      type="search"
                      aria-label={t("筛选任务", "Filter tasks")}
                      placeholder={t(
                        "搜索任务、笔记或目录，已选任务始终显示",
                        "Find a task, note or folder. Selected tasks stay visible.",
                      )}
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      disabled={busy}
                    />
                  )}
                  {!groups.size && (
                    <small>{t("没有匹配的任务。", "No matching tasks.")}</small>
                  )}
                  {[...groups].map(([documentId, group]) => {
                    const selected = group.filter((row) =>
                      ids.includes(token(row)),
                    );
                    const scope = group[0];
                    return (
                      <section key={documentId} className="brief-task-group">
                        <div className="brief-between">
                          <b>
                            {scope.folder || t("空间根目录", "Space root")} /{" "}
                            {scope.documentTitle}
                          </b>
                          <button
                            className="brief-link"
                            disabled={busy}
                            onClick={() => onOpen(documentId)}
                          >
                            {t("查看原笔记", "Open original note")}
                          </button>
                        </div>
                        {group.map((row) => {
                          const key = token(row);
                          const checked = ids.includes(key);
                          const { slot } = row;
                          return (
                            <label className="brief-task-choice" key={key}>
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={busy}
                                onChange={(e) =>
                                  keep(
                                    e.target.checked
                                      ? [...ids, key]
                                      : ids.filter((id) => id !== key),
                                  )
                                }
                              />
                              <div className="brief-stack">
                                <div className="brief-between">
                                  <strong>{row.title}</strong>
                                  <small>
                                    {row.linked ? (
                                      <>
                                        <Link2 size={13} />{" "}
                                        {t("已关联", "Linked")}
                                      </>
                                    ) : (
                                      t("确认后关联", "Link on confirmation")
                                    )}{" "}
                                    · {row.taskId.slice(-8)}
                                  </small>
                                </div>
                                <div className="brief-date">
                                  <small>{fieldName(row.field)}</small>
                                  {row.before} <ArrowRight size={14} />{" "}
                                  <mark>{row.value}</mark>
                                </div>
                                {slot && (
                                  <small className="brief-check">
                                    <Clock3 size={13} />
                                    {t(
                                      "保留执行时段",
                                      "Keep scheduled time",
                                    )}{" "}
                                    {slot.start.replace("T", " ")} –{" "}
                                    {slot.end.slice(0, 10) ===
                                    slot.start.slice(0, 10)
                                      ? slot.end.slice(11)
                                      : slot.end.replace("T", " ")}{" "}
                                    {slot.zone}
                                  </small>
                                )}
                                <div className="brief-excerpt">
                                  <small>
                                    {row.sourceTitle} ·{" "}
                                    {t(
                                      "第 " + row.startLine + " 行",
                                      "Line " + row.startLine,
                                    )}
                                  </small>
                                  <span>{row.quote}</span>
                                </div>
                              </div>
                            </label>
                          );
                        })}
                        <div className="brief-between">
                          <small>
                            {t(
                              "仅改这篇笔记的所选日期",
                              "Only selected dates in this note",
                            )}
                          </small>
                          <button
                            className="primary"
                            disabled={busy || !selected.length}
                            onClick={() => submit(group)}
                          >
                            {t(
                              "确认改期 " + selected.length + " 项",
                              "Confirm dates (" + selected.length + ")",
                            )}
                          </button>
                        </div>
                      </section>
                    );
                  })}
                </>
              ) : (
                !error && (
                  <p className="brief-callout">
                    {taskReceipts.length
                      ? t(
                          "没有其他可确认的改期。",
                          "No other date changes to confirm.",
                        )
                      : t(
                          "没有可直接改期的任务。请检查任务是否仍有效，以及原句是否明确提及该任务的截止日或跟进日。",
                          "No eligible changes. Check that the task is active and the source gives its due date or follow-up date explicitly.",
                        )}
                  </p>
                )
              )}
            </>
          )}
        </section>
      )}
    </>
  );
}

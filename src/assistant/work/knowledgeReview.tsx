import { previewExcerpts } from "../../space/organizeApi";
import type { WorkAttachment } from "./api";
import { useState } from "react";
import { ArrowRight, Pause, Play, RefreshCw } from "lucide-react";
import { translate as t } from "../../i18n";
import type { Job, Queue, QueueControl } from "../../space/organizeApi";

export type Position = {
  token: string;
  tab: "wiki" | "graph" | "review";
  scroll: number;
  checked: string[];
};
const sessions = new Map<string, Position>();
const ledger = (project: string) => "inkstone.review.v1." + project;
// Store display choices only. The native token and the current source hashes
// still have to match at save time. Never persist drafts, quotes or paths.
export function remember(project: string, snapshot: Position) {
  sessions.set(project, snapshot);
  try {
    localStorage.setItem(ledger(project), JSON.stringify(snapshot));
  } catch {
    /* private WebView */
  }
}
export function recall(project: string, job: Job): Position | undefined {
  if (!job.result || job.stale || !job.token) return;
  try {
    const value =
      sessions.get(project) ??
      JSON.parse(localStorage.getItem(ledger(project)) ?? "null");
    if (
      !value ||
      value.token !== job.token ||
      !["wiki", "graph", "review"].includes(value.tab) ||
      !Number.isFinite(value.scroll) ||
      value.scroll < 0 ||
      !Array.isArray(value.checked)
    )
      return;
    const valid = new Set(
      [...job.result.facts, ...job.result.topics].map((it) => it.id),
    );
    if (value.checked.some((id: string) => !valid.has(id))) return;
    return value;
  } catch {
    return;
  }
}
// Prioritize source diversity. A dense first topic must not take every slot.
export function separateSources<T extends { doc: string }>(items: T[]) {
  const bySource = new Map<string, T[]>();
  for (const item of items) {
    if (!bySource.has(item.doc)) bySource.set(item.doc, []);
    bySource.get(item.doc)!.push(item);
  }
  const result: T[] = [];
  for (let i = 0; result.length < items.length; i++)
    for (const list of bySource.values()) if (list[i]) result.push(list[i]);
  return result;
}

export function ProgressStrip({
  job,
  queue: q,
  busy,
  run,
  edit,
}: {
  job: Job;
  queue: Queue;
  busy: boolean;
  run: (action: QueueControl) => void;
  edit: () => void;
}) {
  const [warning, setWarning] = useState("");
  const control = (action: QueueControl) => {
    if (action === "queueNext" && job.canUndo && warning !== job.token) {
      setWarning(job.token);
      return;
    }
    setWarning("");
    run(action);
  };
  const ready = Math.max(
    0,
    q.pending - (q.active ? job.docs.length + job.skipped : 0),
  );
  const total = q.scanning ? q.total : q.size;
  const done = q.scanning ? q.scanned : q.reviewed;
  return (
    <section
      className="wk-progress"
      aria-label={t("批次进度", "Queue progress")}
    >
      <div className="wk-queue-title">
        <strong>
          {q.paused
            ? t("已暂停", "Paused")
            : q.scanning
              ? t("正在检查原文", "Scanning sources")
              : q.watch
                ? t("持续跟踪", "Watching for edits")
                : t("分批整理", "Batch queue")}
        </strong>
        <span>
          {q.scanning ? t("已扫描", "Scanned") : t("已处理", "Reviewed")} {done}{" "}
          / {total}
        </span>
        <button disabled={busy} onClick={edit}>
          {t("更换范围", "Change scope")}
        </button>
      </div>
      <progress max={Math.max(1, total)} value={done} />
      <div className="wk-queue-title">
        <span>
          {t("等待核对", "Waiting")} {ready} · {t("已跳过", "Skipped")}{" "}
          {q.skipped} · {t("不可读", "Unavailable")} {q.failed.length}
        </span>
        <span>
          {q.imports
            ? t("含后续导入", "Includes new imports")
            : t("仅所选范围", "Selected only")}
        </span>
      </div>
      {warning === job.token && (
        <p role="status">
          {t(
            "继续后将无法撤销上批写入。",
            "Continuing ends undo for the last batch.",
          )}
        </p>
      )}
      <div className="wk-queue-actions">
        {!q.paused && !q.active && ready > 0 && (
          <button
            className="work-primary"
            disabled={busy}
            onClick={() => control("queueNext")}
          >
            {warning === job.token
              ? t("确认继续", "Continue")
              : t("核对下一批", "Review next")}{" "}
            <ArrowRight size={14} />
          </button>
        )}
        {!q.paused && q.active && job.stale && (
          <button
            className="work-primary"
            disabled={busy}
            onClick={() => control("queueLocal")}
          >
            {t("重新生成本批", "Rebuild this batch")}
          </button>
        )}
        {!q.paused && q.active && !job.stale && (
          <button disabled={busy} onClick={() => control("queueSkip")}>
            {t("跳过本批", "Skip this batch")}
          </button>
        )}
        {!q.scanning && !q.paused && (
          <button disabled={busy} onClick={() => control("queueScan")}>
            <RefreshCw size={14} />
            {t("检查更新", "Check changes")}
          </button>
        )}
        {!q.scanning && !q.paused && q.failed.length > 0 && (
          <button disabled={busy} onClick={() => control("queueRetry")}>
            {t("重试不可读项", "Retry unavailable")}
          </button>
        )}
        {(q.watch || q.scanning || q.paused) && (
          <button
            disabled={busy}
            onClick={() => control(q.paused ? "queueResume" : "queuePause")}
          >
            {q.paused ? (
              <>
                <Play size={14} />
                {t("继续检查", "Resume")}
              </>
            ) : (
              <>
                <Pause size={14} />
                {t("暂停", "Pause")}
              </>
            )}
          </button>
        )}
      </div>
    </section>
  );
}

export function ExcerptReview({
  project,
  items,
  disabled,
  check,
}: {
  project: string;
  items: WorkAttachment[];
  disabled: boolean;
  check: () => void;
}) {
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [sketch, show] = useState<{
    project: string;
    items: WorkAttachment[];
    result: NonNullable<Job["result"]>;
  }>();
  if (!items.length) return null;
  const current =
    sketch &&
    sketch.project === project &&
    sketch.items.length === items.length &&
    items.every((item, i) => item === sketch.items[i])
      ? sketch.result
      : null;
  async function read() {
    setReading(true);
    setError("");
    try {
      const result = await previewExcerpts(
        project,
        items.map((a) => a.text),
      );
      show({ project, items, result });
    } catch {
      setError(
        t(
          "请检查当前空间和摘录范围。最多 12 条，合计不超过 1 MB。",
          "Check the active space and select up to 12 excerpts totaling 1 MB.",
        ),
      );
    } finally {
      setReading(false);
    }
  }
  return (
    <section
      className="wk-progress"
      aria-label={t("工作摘录", "Work excerpts")}
    >
      <div className="wk-queue-title">
        <strong>
          {t("工作摘录", "Work excerpts")} · {items.length}
        </strong>
        <button
          disabled={reading || disabled}
          onClick={() => (current ? show(undefined) : void read())}
        >
          {reading
            ? t("正在整理…", "Reading…")
            : current
              ? t("收起预览", "Close preview")
              : t("预览专题与关系", "Preview topics and links")}
        </button>
      </div>
      <span>
        {t(
          "仅在本机预览已选摘录，不写入空间或加入跟踪。",
          "Only selected excerpts are previewed locally. No saving or tracking.",
        )}
      </span>
      {error && <span role="alert">{error}</span>}
      {current && (
        <>
          {items.map((a, i) => {
            const facts = current.facts.filter((f) => f.doc === String(i));
            const topics = current.topics.filter((x) =>
              x.sections.some((s) => s.doc === String(i)),
            );
            return (
              <details className="wk-cite" key={i}>
                <summary>
                  {a.label} ·{" "}
                  {a.page
                    ? t("第 " + a.page + " 页", "Page " + a.page)
                    : t(
                        "第 " + a.chapter + " 章 · 第 " + a.paragraph + " 段",
                        "Chapter " + a.chapter + " · ¶" + a.paragraph,
                      )}{" "}
                </summary>
                {a.version && (
                  <small>
                    {t("来源版本", "Source revision")} · {a.version.slice(0, 8)}
                  </small>
                )}
                {facts.map((f) => (
                  <p key={f.id}>
                    {f.subject} · {f.field} → {f.value}
                  </p>
                ))}
                {topics.map((x) => (
                  <div key={x.id}>
                    <strong>{x.title}</strong>
                    {x.sections
                      .filter((s) => s.doc === String(i))
                      .map((s) => (
                        <blockquote key={s.line}>{s.quote}</blockquote>
                      ))}
                  </div>
                ))}
                {!topics.length && <blockquote>{a.text}</blockquote>}
              </details>
            );
          })}
          <div className="wk-queue-actions">
            <button disabled={disabled} onClick={check}>
              {t("回到工作查证摘录", "Check excerpts in Work")}
              <ArrowRight size={14} />
            </button>
          </div>
        </>
      )}
    </section>
  );
}

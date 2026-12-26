import { useState } from "react";
import {
  ArrowRight,
  ArrowLeft,
  Pause,
  Play,
  RefreshCw,
  Cloud,
  ListChecks,
} from "lucide-react";
import { useLocale, documentCount } from "../i18n";
import {
  type QueueControl,
  type Job,
  type Estimate,
  type Settings,
  goalNames,
} from "./organizeApi";
import { words } from "./organizeWords";

function amount(value: number) {
  return Number(value.toFixed(6)).toLocaleString(undefined, {
    maximumFractionDigits: 6,
  });
}
export function Workload({
  data,
  settings,
  busy,
  replace,
  back,
  start,
}: {
  data: Estimate;
  settings: Settings;
  busy: boolean;
  replace: boolean;
  back: () => void;
  start: () => void;
}) {
  const { language, t } = useLocale();
  const w = words(language);
  const names = goalNames();
  const suggested = data.relations
    ? names.graph
    : data.facts
      ? names.fields
      : data.topics
        ? names.wiki
        : null;
  return (
    <section className="org-box org-queue">
      <div className="sm-between">
        <h4>{w("plan")}</h4>
        <strong>
          {documentCount(data.size)} · {w("batch")} {Math.ceil(data.size / 20)}
        </strong>
      </div>
      <p>{settings.goals.map((g) => names[g]).join(" · ")}</p>
      <div className="org-mini">
        <b>
          {w("sampled")} · {documentCount(data.sample)}
        </b>
        <div>
          {names.fields} {data.facts} · {names.graph} {data.relations} ·{" "}
          {names.wiki} {data.topics} · {w("review")} {data.review}
        </div>
        {!!data.skipped && (
          <div>
            {w("failed")} · {data.skipped}
          </div>
        )}
        {suggested && (
          <strong>
            {w("suggestions")} · {suggested}
          </strong>
        )}
      </div>
      <div>
        {w("budget")} · {settings.limit}
        {!!settings.price && (
          <>
            {" "}
            · {w("expense")} ≤ {amount(settings.limit * settings.price)}
          </>
        )}
      </div>
      {settings.watch && (
        <b>
          {settings.includeImports
            ? w("watch")
            : t("改稿时更新本机草稿", "Refresh local drafts on edits")}
        </b>
      )}
      <p>{w("background")}</p>
      {replace && (
        <small className="org-warn">
          {t(
            "开始后将替换上一批草稿和维护范围，上一批保存将无法撤销。",
            "Starting replaces the previous draft and update scope. The previous save can no longer be undone.",
          )}
        </small>
      )}
      <div className="org-actions">
        <button type="button" className="sm-btn" disabled={busy} onClick={back}>
          <ArrowLeft size={14} />
          {t("调整范围", "Adjust scope")}
        </button>
        <button
          type="button"
          className="sm-btn sm-primary"
          disabled={busy}
          onClick={start}
        >
          {replace && t("替换上批并","Replace batch and ")}{w("enable")}
          <ArrowRight size={14} />
        </button>
      </div>
    </section>
  );
}

export function QueuePanel({
  job,
  busy,
  run,
  model,
  title,
}: {
  job: Job;
  busy: boolean;
  run: (action: QueueControl) => void;
  model: () => void;
  title: (id: string) => string | undefined;
}) {
  const { language, t } = useLocale();
  const [confirm, setConfirm] = useState(false);
  const [replaceAsked, askReplace] = useState(false);
  const w = words(language);
  const q = job.queue!;
  const idle = !q.paused && !q.scanning;
  const next = !q.active && q.pending > 0;
  return (
    <section className="org-box org-queue">
      <div className="sm-between">
        <h4>
          <ListChecks size={16} /> {w("full")} · {documentCount(q.size)}
        </h4>
        <button
          type="button"
          className="sm-btn"
          disabled={busy}
          onClick={() => run(q.paused ? "queueResume" : "queuePause")}
        >
          {q.paused ? <Play size={14} /> : <Pause size={14} />}
          {q.paused ? w("resume") : w("pause")}
        </button>
      </div>
      <div role="status">
        <div className="sm-between">
          <span>
            {w("progress")} {q.scanned} / {q.total}
          </span>
          <span>
            {w("reviewed")} {q.reviewed} · {w("review")} {q.pending}
            {" · "}{t("已保存批次覆盖 ","Saved batch documents ")}{Math.max(0,q.reviewed-(q.skipped||0))}
            {!!q.skipped && (
              <>
                {" "}
                · {w("skipped")} {q.skipped}
              </>
            )}
          </span>
        </div>
        <progress value={q.scanned} max={q.total || 1} />
        <small>{t("本轮未扫描 ","Not scanned ")}{Math.max(0,q.total-q.scanned)} · {t("待核队列约 ","Review batches ")}{Math.ceil(q.pending/20)} · {t("未能读取 ","Unreadable ")}{q.failed.length}</small>
      </div>
      <small>
        {q.watch
          ? q.imports
            ? w("watch")
            : t("改稿时更新本机草稿", "Refresh local drafts on edits")
          : t("仅本机", "Local only")}
      </small>
      <small>{q.paused ? t("暂停期间保留进度，恢复后继续处理。","Progress is kept. Resume to continue.") : t("暂停将停止后续扫描，已保存成果保留。","Pause prevents further scans and keeps saved results.")}</small>
      {!!q.budget && (
        <small>
          {t("模型请求", "Model requests")} · {q.used} / {q.budget}
          {!!q.price && (
            <>
              {" "}
              · {w("expense")} {amount(q.price * q.used)} /{" "}
              {amount(q.price * q.budget)}
            </>
          )}
        </small>
      )}
      {!!q.failed.length && (
        <details className="org-source">
          <summary>
            {w("failed")} · {q.failed.length}
          </summary>
          <ul>
            {q.failed.slice(0, 100).map((id) => (
              <li key={id}>{title(id) ?? t("已移除", "Removed")}</li>
            ))}
          </ul>
        </details>
      )}
      {!q.paused && (
        <div className="org-actions">
          {idle && (
            <button
              className="sm-link"
              type="button"
              disabled={busy}
              onClick={() => run("queueScan")}
            >
              <RefreshCw size={14} />
              {w("scan")}
            </button>
          )}
          {idle && !!q.failed.length && (
            <button
              className="sm-btn"
              type="button"
              disabled={busy}
              onClick={() => run("queueRetry")}
            >
              {w("retry")}
            </button>
          )}
          {q.active &&
            !job.stale &&
            !job.remote &&
            !!job.model &&
            q.used < q.budget &&
            !job.skipped && (
              <button
                className="sm-btn"
                type="button"
                disabled={busy}
                onClick={model}
              >
                <Cloud size={14} />
                {w("model")}
              </button>
            )}
          {q.active && (job.stale || job.remote) && (
            <button
              className="sm-btn"
              type="button"
              disabled={busy}
              onClick={() => run("queueLocal")}
            >
              {w("local")}
            </button>
          )}
          {q.active && !job.stale && !confirm && (
            <button
              className="sm-btn"
              type="button"
              disabled={busy}
              onClick={() => setConfirm(true)}
            >
              {w("next")}
            </button>
          )}
          {next && (
            <button
              className="sm-btn sm-primary"
              type="button"
              disabled={busy}
              onClick={() => job.canUndo ? askReplace(true) : run("queueNext")}
            >
              {w("start")} · {Math.min(20, q.pending)}
              <ArrowRight size={14} />
            </button>
          )}
        </div>
      )}
      {!q.paused && q.active && !job.stale && confirm && (
        <div className="org-actions">
          <span>{w("confirm")}</span>
          <button
            type="button"
            className="sm-btn"
            disabled={busy}
            onClick={() => setConfirm(false)}
          >
            {t("取消", "Cancel")}
          </button>
          <button
            type="button"
            className="sm-btn"
            disabled={busy}
            onClick={() => run("queueSkip")}
          >
            {w("next")}
          </button>
        </div>
      )}
      {next && job.canUndo && !q.paused && (
        <div className="org-source">
          <small>{t("进入下一批会结束上批撤销机会。已保存的结果和维护范围保留。","The previous undo expires on the next batch. Saved results and monitoring scope stay intact.")}</small>
          {replaceAsked && <>
            <p>{t("上批涉及 ","Previous batch ")}{job.docs.map(d=>d.title).join(" · ")}</p>
            <div className="org-actions">
              <button type="button" className="sm-btn" disabled={busy} onClick={()=>askReplace(false)}>{t("取消","Cancel")}</button>
              <button type="button" className="sm-btn sm-primary" disabled={busy} onClick={()=>run("queueNext")}>{t("结束上批撤销并继续","Expire undo and continue")}</button>
            </div>
          </>}
        </div>
      )}
    </section>
  );
}

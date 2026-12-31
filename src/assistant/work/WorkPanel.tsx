import { useState } from "react";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  ClipboardCheck,
  FileText,
  Monitor,
  Pause,
  Play,
  ShieldCheck,
  Square,
  SquarePen,
  Trash2,
} from "lucide-react";
import Answer from "../../Answer";
import CopyTextButton from "../../CopyTextButton";
import { systemMessage, translate as t } from "../../i18n";
import { workApi, type Control, type Run, type WorkItem } from "./api";
import {
  errorMessage,
  finished,
  runLabel,
  type WorkController,
} from "./useWork";
import DesktopTarget from "./DesktopTarget";
import ItemPreview from "./ItemPreview";
import WorkComposer, {
  kindLabel,
  type Model,
  type Sources,
} from "./WorkComposer";
import WorkDialog from "./WorkDialog";

type OpenPlanning = (where: "calendar" | "tasks", day?: string) => void;

export default function WorkPanel({
  work,
  model,
  sources,
  configure,
  planning,
  collapsed,
}: {
  work: WorkController;
  model?: Model;
  sources?: Sources;
  configure: () => void;
  planning: OpenPlanning;
  collapsed: boolean;
}) {
  const run = work.current;
  return (
    <div className="work-panel">
      <div className="workbench-page-bar">
        <span className="workbench-page-title" title={run?.goal}>
          {run?.goal || t("新工作", "New work")}
        </span>
        {run && (
          <span role="status" className="work-state">
            {runLabel(run.status)}
          </span>
        )}
        {collapsed && run && (
          <button onClick={() => work.select("")}>
            <SquarePen size={15} />
            {t("新工作", "New work")}
          </button>
        )}
      </div>
      <div key={run?.id ?? work.generation} className="work-scroll">
        <div className="work-page">
          {!!work.problem && (
            <p role="alert">
              {work.problem}{" "}
              <button onClick={() => void work.refresh()}>
                {t("重试", "Retry")}
              </button>
            </p>
          )}
          {run ? (
            <Progress work={work} run={run} planning={planning} />
          ) : (
            <WorkComposer
              work={work}
              model={model}
              sources={sources}
              configure={configure}
            />
          )}
        </div>
      </div>
      {work.incoming && (
        <WorkDialog
          title={t("替换工作草稿？", "Replace this draft?")}
          close={work.discardIncoming}
        >
          <p>
            {t(
              "当前草稿的目标和材料尚未提交。替换后将丢弃这些内容。",
              "The current goal and sources have not been submitted. Replacing this draft discards them.",
            )}
          </p>
          <div className="work-buttons work-end">
            <button onClick={work.discardIncoming}>
              {t("保留草稿", "Keep draft")}
            </button>
            <button
              className="work-primary"
              onClick={() => work.incoming && work.replace(work.incoming)}
            >
              {t("替换草稿", "Replace draft")}
            </button>
          </div>
        </WorkDialog>
      )}
    </div>
  );
}

function itemLabel(item: WorkItem) {
  const date = item.start.replace("T", " ");
  const end = item.end.replace("T", " ");
  const details =
    item.kind === "event"
      ? date +
        " – " +
        (date.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end)
      : item.kind === "task"
        ? date
        : item.kind === "report"
          ? "Markdown"
          : item.state === "pending"
            ? t("另选空白窗口，不发送", "Choose a blank window. Nothing sent.")
            : "";
  return [kindLabel(item.kind), details].filter(Boolean).join(" · ");
}
const iconByKind = {
  report: FileText,
  task: ClipboardCheck,
  event: CalendarDays,
  desktop: Monitor,
};
const itemState = (item: WorkItem) =>
  ({
    pending: "",
    done: t("已完成", "Complete"),
    skipped: t("已跳过", "Skipped"),
    uncertain: t("待核对", "Check result"),
  })[item.state];

function Progress({
  work,
  run,
  planning,
}: {
  work: WorkController;
  run: Run;
  planning: OpenPlanning;
}) {
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [unchecked, setUnchecked] = useState<number[]>([]);
  const [preview, setPreview] = useState<{ index: number; run: Run }>();
  const [desktop, setDesktop] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const { id, status, items, log, answer, sources } = run;
  const pending = items.flatMap((i, n) => (i.state === "pending" ? [n] : []));
  const selected = pending.filter((n) => !unchecked.includes(n));
  const writes = selected.filter((n) => items[n].kind !== "desktop");
  const desktopItem = items.find(
    (i) => i.kind === "desktop" && i.state === "pending",
  );
  const uncertain = items.some((i) => i.state === "uncertain");
  const canReview =
    status === "review" && !run.readOnly && !run.external && !uncertain;
  const ready = canReview && run.desktopReady && !!desktopItem;
  const waiting = canReview && !ready && !applying && !run.full;
  const done = finished(run);
  async function execute(action: () => Promise<Run | void>, apply = false) {
    if (busy || (apply && applying)) return;
    const lock = apply ? setApplying : setBusy;
    lock(true);
    setError("");
    try {
      const result = await action();
      if (result) work.accept(result);
    } catch (e) {
      setError(errorMessage(e));
      void work.refresh();
    } finally {
      lock(false);
    }
  }
  const control = (action: Control) =>
    void execute(() => workApi.control(id, action));
  return (
    <>
      <div className="work-buttons work-run-info">
        <span>{new Date(run.created).toLocaleString()}</span>
        {run.readOnly && <span>{t("只读", "Read only")}</span>}
        {run.web && <span>{t("可读取链接", "Link access")}</span>}
        {run.full && (
          <button
            className="work-revoke"
            disabled={busy}
            onClick={() => control("revoke")}
          >
            <ShieldCheck size={15} />
            {t("撤回完全访问", "Revoke full access")}
          </button>
        )}
      </div>
      {run.full && (
        <p>
          {t("本次允许自动执行", "Authorized this run")} ·{" "}
          {(run.auto ?? [])
            .map((k) => kindLabel(k as WorkItem["kind"]))
            .join(" · ")}
        </p>
      )}
      {run.external && (
        <p>
          {t("来自", "From")} {run.external} ·{" "}
          {t(
            "同意后会把检索片段发给默认模型，结果可由该连接读取。",
            "Approving sends retrieved excerpts to the default model. This connection can read the result.",
          )}
        </p>
      )}
      <h1 className="work-goal">{run.goal}</h1>
      {log.length > 0 && (
        <details className="work-log">
          <summary>
            <ChevronRight size={14} />
            {systemMessage(log[log.length - 1])}
          </summary>
          <ol>
            {log.map((step, n) => (
              <li key={n}>{systemMessage(step)}</li>
            ))}
          </ol>
        </details>
      )}
      {answer && (
        <div className="work-answer">
          <Answer
            text={answer}
            sources={[]}
            onOpen={() => {}}
            viewKey={"work/" + id}
          />
        </div>
      )}
      <div className="work-buttons work-meta">
        {answer && (
          <CopyTextButton text={answer} label={t("复制结果", "Copy result")} />
        )}
        {sources.length > 0 && (
          <details className="work-log">
            <summary>
              <ChevronRight size={14} />
              {t("查看依据", "Sources")} · {sources.length}
            </summary>
            <ol>
              {sources.map((source, i) => (
                <li key={i}>{source}</li>
              ))}
            </ol>
          </details>
        )}
      </div>
      {items.length > 0 && (
        <>
          <h2>
            {canReview
              ? t("确认本次写入", "Review changes")
              : t("执行记录", "Results")}
          </h2>
          {items.map((item, n) => {
            const Icon = iconByKind[item.kind] ?? FileText;
            return (
              <div className="work-item" key={n}>
                {waiting && item.state === "pending" && (
                  <input
                    type="checkbox"
                    checked={!unchecked.includes(n)}
                    aria-label={item.title}
                    disabled={busy}
                    onChange={(e) =>
                      setUnchecked(
                        e.target.checked
                          ? unchecked.filter((i) => i !== n)
                          : [...unchecked, n],
                      )
                    }
                  />
                )}
                <Icon size={16} />
                <div className="work-item-caption">
                  <strong>{item.title}</strong>
                  <small>{itemLabel(item)}</small>
                  {item.receipt && <small>{systemMessage(item.receipt)}</small>}
                </div>
                <div className="work-item-actions">
                  {item.state !== "pending" && (
                    <span>
                      {item.state === "done" ? (
                        <CheckCircle2 size={14} />
                      ) : item.state === "uncertain" ? (
                        <CircleAlert size={14} />
                      ) : null}
                      {itemState(item)}
                    </span>
                  )}
                  <button
                    disabled={busy || applying}
                    onClick={() => setPreview({ index: n, run })}
                  >
                    {t("预览", "Preview")}
                  </button>
                  {item.state === "done" && item.kind === "report" && (
                    <button
                      disabled={busy}
                      onClick={() => void execute(() => workApi.reveal(id, n))}
                    >
                      {t("定位文件", "Show file")}
                    </button>
                  )}
                  {item.state === "done" && item.kind === "task" && (
                    <button onClick={() => planning("tasks")}>
                      {t("查看任务", "View tasks")}
                    </button>
                  )}
                  {item.state === "done" && item.kind === "event" && (
                    <button
                      onClick={() =>
                        planning("calendar", item.start.slice(0, 10))
                      }
                    >
                      {t("查看日历", "View calendar")}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}
      {run.error && <p role="alert">{systemMessage(run.error)}</p>}
      {error && <p role="alert">{error}</p>}
      {uncertain && status !== "applying" && (
        <p>
          {t(
            "请核实实际结果，避免重复写入。重新核对只检查本地记录。",
            "Check the actual result before trying again. Rechecking only inspects local records.",
          )}
        </p>
      )}
      {waiting && selected.length < pending.length && (
        <p>
          {t(
            "未勾选的项目将在确认后跳过。",
            "Unchecked items will be skipped when you confirm.",
          )}
        </p>
      )}
      {waiting &&
        desktopItem &&
        selected.some((n) => items[n].kind === "desktop") && (
          <p>
            {t(
              "电脑操作还需指定「文本编辑」中的空白窗口。",
              "To fill TextEdit, choose a blank window in the next step.",
            )}
          </p>
        )}
      <div className="work-buttons work-actions">
        {ready && (
          <>
            <button
              className="work-primary"
              disabled={busy}
              onClick={() => setDesktop(true)}
            >
              <Monitor size={16} />
              {t("指定窗口", "Choose window")}
            </button>
            <button disabled={busy} onClick={() => control("skipDesktop")}>
              {t("跳过电脑操作", "Skip desktop step")}
            </button>
          </>
        )}
        {waiting && pending.length > 0 && (
          <button
            className="work-primary"
            disabled={busy || !selected.length}
            onClick={() =>
              void execute(() => workApi.apply(run, selected), true)
            }
          >
            {selected.length === 1 && items[selected[0]].kind === "desktop"
              ? t("确认并选择窗口", "Confirm desktop step")
              : t("确认写入", "Apply") + " · " + writes.length}
            <ArrowRight size={15} />
          </button>
        )}
        {uncertain && (status === "review" || status === "stopped") && (
          <button
            className="work-secondary"
            disabled={busy}
            onClick={() => control("reconcile")}
          >
            {t("重新核对", "Recheck")}
          </button>
        )}
        {status === "running" && (
          <button
            className="work-secondary"
            disabled={busy}
            onClick={() => control("pause")}
          >
            <Pause size={14} />
            {t("暂停", "Pause")}
          </button>
        )}
        {(status === "paused" || (status === "failed" && !items.length)) && (
          <button
            className="work-primary"
            disabled={busy}
            onClick={() => control("resume")}
          >
            <Play size={14} />
            {run.external
              ? t("同意并继续", "Approve and continue")
              : status === "paused"
                ? t("继续工作", "Resume")
                : t("重试", "Retry")}
          </button>
        )}
        {!done && (
          <button disabled={busy} onClick={() => control("stop")}>
            <Square size={14} />
            {t("停止工作", "Stop work")}
          </button>
        )}
        {done && !run.external && (
          <>
            <button
              className="work-secondary"
              disabled={busy}
              onClick={() => work.compose({ goal: run.goal })}
            >
              <SquarePen size={15} />
              {t("复用目标", "Reuse goal")}
            </button>
            {answer && (
              <button
                disabled={busy}
                onClick={() =>
                  work.compose({
                    label: t("上次工作结果", "Previous result"),
                    context: answer,
                  })
                }
              >
                {t("基于结果新建工作", "Start with result")}
              </button>
            )}
          </>
        )}
        {done && (
          <button
            className="work-delete"
            disabled={busy}
            title={t("删除记录", "Delete record")}
            aria-label={t("删除记录", "Delete record")}
            onClick={() => setConfirm(true)}
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>
      {preview && (
        <ItemPreview
          run={preview.run}
          index={preview.index}
          close={() => setPreview(undefined)}
          update={work.accept}
        />
      )}
      {desktop && ready && desktopItem && (
        <DesktopTarget
          run={run}
          text={desktopItem.body}
          close={() => setDesktop(false)}
          update={work.accept}
          refresh={work.refresh}
        />
      )}
      {confirm && (
        <WorkDialog
          title={t("删除工作记录？", "Delete work record?")}
          close={() => setConfirm(false)}
        >
          <p>
            {t(
              "工作记录将被永久删除。已保存的文件、任务和日程会保留。",
              "Permanently delete this record. Saved files, tasks and events will remain.",
            )}
          </p>
          <div className="work-buttons work-end">
            <button onClick={() => setConfirm(false)}>
              {t("取消", "Cancel")}
            </button>
            <button
              className="work-secondary"
              onClick={() => {
                setConfirm(false);
                void execute(async () => {
                  await workApi.delete(id);
                  work.forget(id);
                });
              }}
            >
              {t("删除", "Delete")}
            </button>
          </div>
        </WorkDialog>
      )}
    </>
  );
}

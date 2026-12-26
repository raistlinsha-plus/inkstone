import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  CheckCircle2,
  FilePenLine,
  RotateCcw,
  Send,
  Trash2,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale, translate as t } from "../i18n";
import type { LibraryDocument, LibraryView } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import type { AnswerSourceLink } from "../content/answerSourceLink";
import BriefPreparation from "./BriefPreparation";
import ReviewPassages, { RequestContent } from "./BriefReview";
import {
  clearDerivedDrafts,
  hasBriefDrafts,
  jobReferences,
  prunePurgedDrafts,
  reviewKey,
  storeDraft,
  type BriefSeed,
} from "./briefDraft";
import type { BriefInput, BriefJob, BriefSummary } from "./briefTypes";
import type { BriefApply, BriefReview, WriteReceipt } from "./briefWriteTypes";
import BriefTasks, { pendingTasks, taskDraftKey } from "./BriefTasks";
import type { BriefReschedule } from "./briefWriteTypes";
import "./brief-workbench.css";

type Props = BriefSeed & {
  library: LibraryView;
  onClose: () => void;
  onRefresh: (receipt?: WriteReceipt) => Promise<unknown>;
  onOpen: (doc: LibraryDocument) => void;
  onSource?: (source: AnswerSourceLink) => void;
  onCalendar?: (documentId: string, taskId: string, day: string) => void;
  onBusyChange?: (busy: boolean) => void;
  tasksEnabled?: boolean;
};
type Action =
  "loading" | "planning" | "generating" | "applying" | "undoing" | "forgetting";
type Prompt = "stop" | "forget" | WriteReceipt;
function stateLabel(status: BriefSummary["status"]) {
  return {
    ready: t("待发送", "Ready to send"),
    running: t("生成中", "Generating"),
    review: t("审阅与回执", "Review and receipts"),
    failed: t("生成失败", "Failed"),
    stopped: t("已停止", "Stopped"),
    interrupted: t("已中断", "Interrupted"),
  }[status];
}
function historyLabel(item: BriefSummary, taskCount: number) {
  if (item.noteStatus === "applied")
    return (
      t("简报已更新", "Note updated") +
      (taskCount
        ? t(
            " · " + taskCount + " 项改期待处理",
            " · " + taskCount + " date changes pending",
          )
        : "")
    );
  if (item.noteStatus === "undone") return t("正文已撤销", "Note reverted");
  if (item.noteStatus === "uncertain") return t("结果待核对", "Check receipt");
  return stateLabel(item.status);
}
function Receipt({
  receipt,
  job,
  busy,
  open,
  undo,
}: {
  receipt: WriteReceipt;
  job: BriefJob;
  busy: boolean;
  open: () => void;
  undo: () => void;
}) {
  const count = receipt.changes.length;
  const skipped = job.suggestions.length - count;
  const done = receipt.status === "applied";
  return (
    <section className="brief-stack brief-receipt">
      <div className="brief-between">
        <strong className="brief-check">
          {receipt.status !== "uncertain" && <CheckCircle2 size={18} />}
          {done
            ? t(
                "已更新《" + receipt.documentTitle + "》" + count + " 段",
                "Updated " + count + " in “" + receipt.documentTitle + "”",
              )
            : receipt.status === "undone"
              ? t("已撤销正文修改", "Note changes undone")
              : t("写入结果待核对", "Check the note before continuing")}
        </strong>
        {done && skipped > 0 && (
          <small>
            {t("另 " + skipped + " 段保留原文", skipped + " left unchanged")}
          </small>
        )}
      </div>
      {receipt.warning && <p role="alert">{receipt.warning}</p>}
      <details>
        <summary>{t("查看写入前后", "Compare saved changes")}</summary>
        {receipt.changes.map((change) => (
          <div className="brief-excerpt" key={change.paragraphId}>
            <small>{t("写入前", "Before")}</small>
            <pre>{change.before}</pre>
            <small>{t("写入后", "After")}</small>
            <pre>{change.after}</pre>
          </div>
        ))}
      </details>
      <div className="brief-actions">
        <button disabled={busy} onClick={open}>
          {t("打开笔记", "Open note")}
        </button>
        {done && (
          <button className="brief-link" disabled={busy} onClick={undo}>
            <RotateCcw size={14} />
            {t("撤销这次正文修改", "Undo note changes")}
          </button>
        )}
      </div>
    </section>
  );
}

export default function BriefWorkbench(props: Props) {
  const { library, projectId, onClose, onOpen, onRefresh, onBusyChange } =
    props;
  const { t } = useLocale();
  const [jobs, setJobs] = useState<BriefSummary[]>([]);
  const [checkingDrafts, setCheckingDrafts] = useState(() =>
    hasBriefDrafts(props.libraryId),
  );
  const [pending, setPending] = useState<Record<string, number>>({});
  const [job, setJob] = useState<BriefJob>();
  const [review, setReview] = useState<BriefReview>();
  const [revise, setRevise] = useState<BriefJob>();
  const [action, setAction] = useState<Action>();
  const [error, setError] = useState("");
  const [prompt, setPrompt] = useState<Prompt>();
  const [stopping, setStopping] = useState(false);
  const [receipts, setReceipts] = useState<WriteReceipt[]>([]);
  const busy = !!action;
  const lock = useRef(false);
  const currentRequest = useRef("");
  const heading = useRef<HTMLHeadingElement>(null);
  const project = library.projects.find(
    (p) => p.id === projectId && !p.archived,
  );
  const documents = library.documents.filter(
    (d) =>
      project &&
      d.projectId === projectId &&
      d.status === "ready" &&
      isTaskNote(d.path),
  );
  const title = t("更新已有简报", "Update a brief");
  const noteReceipt = receipts.find((r) => r.kind === "note");
  const hasReceipts =
    !!noteReceipt ||
    (props.tasksEnabled && receipts.some((r) => r.kind === "tasks"));
  const reviewStage =
    job?.status === "review" && !hasReceipts && !job.staleSources;
  const phase = !job
    ? t("选稿与资料", "Choose sources")
    : hasReceipts
      ? t("写入回执", "Receipt")
      : reviewStage
        ? t("逐段审阅", "Review changes")
        : t("发送前核对", "Preview request");
  const generating = action === "generating";
  const keepDates =
    typeof prompt === "object" &&
    prompt.kind === "note" &&
    receipts.some((r) => r.kind === "tasks" && r.status !== "undone");
  const promptTitle =
    prompt === "forget"
      ? t("清除这次记录？", "Clear this update?")
      : prompt === "stop"
        ? t("停止生成？", "Stop generating?")
        : keepDates
          ? t(
              "保留任务新日期并撤销正文？",
              "Keep the new task dates and undo note changes?",
            )
          : typeof prompt === "object" && prompt.kind === "tasks"
            ? t("撤销这次改期？", "Undo these date changes?")
            : t("撤销正文修改？", "Undo note changes?");
  useEffect(() => {
    let active = true;
    void invoke<BriefSummary[]>("brief_jobs", { projectId })
      .then(async (list) => {
        if (
          active &&
          checkingDrafts &&
          project &&
          list.every((j) => j.projectId === projectId)
        ) {
          try {
            const purged = await invoke<string[]>("brief_purged_documents", {
              projectId,
            });
            if (active && purged.length) {
              const fresh = await invoke<LibraryView>("library_list");
              if (active) prunePurgedDrafts(props, library, fresh, purged);
            }
          } catch {
            /* Offline or incomplete snapshots must preserve all local drafts. */
          }
        }
        if (active && props.tasksEnabled)
          setPending(
            Object.fromEntries(
              list.map((j) => [
                j.id,
                pendingTasks(j.id, props.libraryId).length,
              ]),
            ),
          );
        if (active)
          setJobs((old) => [
            ...old,
            ...list.filter((row) => !old.some((j) => j.id === row.id)),
          ]);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setCheckingDrafts(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);
  useEffect(() => {
    if (job || revise) heading.current?.focus();
  }, [job?.id, phase, revise]);
  useEffect(() => {
    if (!job || job.staleSources) return;
    let active = true;
    const revalidate = () => {
      if (lock.current) return;
      void invoke<BriefJob>("brief_job", { jobId: job.id })
        .then((latest) => {
          if (!active || lock.current || !latest.staleSources) return;
          setJob(latest);
          storeDraft(reviewKey(job.id, props.libraryId), null);
        })
        .catch((e) => {
          if (active && !lock.current) setError(String(e));
        });
    };
    window.addEventListener("focus", revalidate);
    return () => {
      active = false;
      window.removeEventListener("focus", revalidate);
    };
  }, [job]);
  function install(
    next?: BriefJob,
    check?: BriefReview,
    history: WriteReceipt[] = check?.receipts ?? [],
  ) {
    setJob(next);
    setReview(check);
    setReceipts(history);
    setRevise(undefined);
    if (next) {
      const { id, projectId, targetId, targetTitle, status, brief } = next;
      setJobs((old) => [
        {
          id,
          projectId,
          targetId,
          targetTitle,
          status,
          brief,
          noteStatus: history.find((r) => r.kind === "note")?.status,
        },
        ...old.filter((j) => j.id !== next.id),
      ]);
      if (next.staleSources || history.length)
        storeDraft(reviewKey(next.id, props.libraryId), null);
    }
  }
  async function perform(kind: Action, run: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setAction(kind);
    setError("");
    onBusyChange?.(true);
    try {
      await run();
    } catch (e) {
      setError(String(e));
    } finally {
      lock.current = false;
      setAction(undefined);
      onBusyChange?.(false);
      if (kind === "generating") {
        currentRequest.current = "";
        setPrompt(undefined);
        setStopping(false);
      }
    }
  }
  async function load(jobId: string, existing?: BriefJob) {
    const next = existing ?? (await invoke<BriefJob>("brief_job", { jobId }));
    if (next.projectId !== projectId)
      throw Error(
        t("这次更新属于其他空间。", "This update belongs to another space."),
      );
    if (next.status !== "review") {
      install(next);
      return;
    }
    try {
      if (!next.staleSources) {
        install(next, await invoke<BriefReview>("brief_review", { jobId }));
        return;
      }
    } catch (e) {
      setError(String(e));
    }
    // A missing target or revoked evidence must not hide past receipts.
    install(
      next,
      undefined,
      await invoke<WriteReceipt[]>("brief_receipts", { jobId }),
    );
  }
  function openJob(id: string) {
    if (!id) {
      setError("");
      install();
      heading.current?.focus();
      return;
    }
    void perform("loading", () => load(id));
  }
  function plan(input: BriefInput, key: string) {
    void perform("planning", async () => {
      const next = await invoke<BriefJob>("brief_plan", { input });
      install(next);
      if (!storeDraft(key, null))
        setError(
          t("旧草稿未能清除。", "Could not clear the preparation draft."),
        );
    });
  }
  function revisePlan() {
    if (!job) return;
    setRevise(job);
    setJob(undefined);
    setReview(undefined);
    setReceipts([]);
    setError("");
  }
  function generate() {
    if (!job) return;
    void perform("generating", async () => {
      const requestId = crypto.randomUUID();
      currentRequest.current = requestId;
      try {
        const next = await invoke<BriefJob>("brief_generate", {
          jobId: job.id,
          requestId,
        });
        await load(job.id, next);
      } catch (e) {
        await load(job.id);
        throw e;
      }
    });
  }
  function stop() {
    const requestId = currentRequest.current;
    if (!requestId || stopping) return;
    setStopping(true);
    void invoke("cancel_chat", { requestId }).catch((e) => {
      if (currentRequest.current === requestId) {
        setStopping(false);
        setError(String(e));
      }
    });
  }
  async function record(receipt: WriteReceipt) {
    setReceipts((old) => [
      receipt,
      ...old.filter((item) => item.id !== receipt.id),
    ]);
    storeDraft(reviewKey(receipt.jobId, props.libraryId), null);
    if (receipt.kind === "note")
      setJobs((old) =>
        old.map((item) =>
          item.id === receipt.jobId
            ? { ...item, noteStatus: receipt.status }
            : item,
        ),
      );
    try {
      await onRefresh(receipt);
    } catch (e) {
      setError(
        t(
          "回执已保存。刷新工作台失败。",
          "Receipt saved. Workspace refresh failed.",
        ) +
          " " +
          String(e),
      );
    }
  }
  function apply(input: BriefApply) {
    void perform("applying", async () => {
      const fresh = await invoke<BriefJob>("brief_job", { jobId: input.jobId });
      if (fresh.staleSources) {
        await load(input.jobId, fresh);
        return;
      }
      const check = await invoke<BriefReview>("brief_review", {
        jobId: input.jobId,
      });
      if (
        check.targetHash !== input.expectedHash ||
        check.receipts.length ||
        input.changes.some((c) =>
          check.conflicts.some((v) => v.paragraphId === c.paragraphId),
        )
      ) {
        install(fresh, check);
        return;
      }
      try {
        await record(await invoke<WriteReceipt>("brief_apply", { ...input }));
      } catch (e) {
        await load(input.jobId);
        throw e;
      }
    });
  }
  function reschedule(input: BriefReschedule) {
    void perform("applying", async () => {
      try {
        await record(
          await invoke<WriteReceipt>("brief_reschedule", { ...input }),
        );
      } catch (e) {
        // Reload the ledger before permitting a retry. The host may already have saved the file.
        await load(input.jobId);
        throw e;
      }
    });
  }
  function confirm() {
    setPrompt(undefined);
    if (!job || !prompt) return;
    if (prompt === "stop") {
      stop();
      return;
    }
    if (prompt === "forget") {
      void perform("forgetting", async () => {
        await invoke("brief_forget", { jobId: job.id });
        const cleared = [
          storeDraft(reviewKey(job.id, props.libraryId), null),
          storeDraft(taskDraftKey(job.id, props.libraryId), null),
          clearDerivedDrafts(job.id, props.libraryId),
        ];
        if (!cleared.every(Boolean))
          setError(
            t(
              "更新记录已删除，部分本机草稿未能清除。",
              "Update deleted. Some local drafts could not be cleared.",
            ),
          );
        setJobs((old) => old.filter((item) => item.id !== job.id));
        install();
      });
      return;
    }
    void perform("undoing", async () => {
      try {
        await record(
          await invoke<WriteReceipt>("brief_undo", {
            receiptId: prompt.id,
            keepTaskDates: keepDates,
          }),
        );
      } catch (e) {
        await load(job.id);
        throw e;
      }
    });
  }
  function openDocument(id: string) {
    const doc = documents.find((d) => d.id === id);
    if (!doc) {
      setError(
        t(
          "笔记不可用。请先检查所在空间或回收站。",
          "Note unavailable. Check the space or trash first.",
        ),
      );
      return;
    }
    onClose();
    onOpen(doc);
  }
  function close() {
    if (generating && !stopping) setPrompt("stop");
    else if (!lock.current) onClose();
  }
  function escape() {
    const expanded = document.activeElement?.closest("details[open]");
    if (expanded instanceof HTMLDetailsElement) {
      expanded.open = false;
      expanded.querySelector("summary")?.focus();
      return;
    }
    close();
  }
  return createPortal(
    <>
      <ModalDialog
        className="brief-workbench"
        label={title}
        onClose={close}
        onEscape={escape}
        dismissOnBackdrop={false}
        busy={busy && !generating}
      >
        <header className="brief-header">
          <div className="brief-heading">
            <h2 ref={heading} tabIndex={-1}>
              <FilePenLine size={19} />
              {title}
            </h2>
            <small>
              {[project?.title, job?.targetTitle, phase]
                .filter(Boolean)
                .join(" / ")}
            </small>
          </div>
          <div className="brief-actions">
            {!!jobs.length && (
              <select
                aria-label={t("本机更新记录", "Local updates")}
                value={job?.id ?? ""}
                disabled={busy}
                onChange={(e) => openJob(e.target.value)}
              >
                <option value="">
                  {job
                    ? t("新建更新", "New update")
                    : t("继续上次或查看回执", "Resume or view receipts")}
                </option>
                {jobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.targetTitle} · {historyLabel(j, pending[j.id] ?? 0)} ·{" "}
                    {j.brief?.slice(0, 38)} · {j.id.slice(-6)}
                  </option>
                ))}
              </select>
            )}
            {job && (
              <button
                className="brief-icon"
                title={t("清除记录", "Clear update")}
                aria-label={t("清除记录", "Clear update")}
                disabled={busy || job.status === "running"}
                onClick={() => setPrompt("forget")}
              >
                <Trash2 size={16} />
              </button>
            )}
            <button
              className="brief-icon"
              disabled={busy && !generating}
              aria-label={t("关闭", "Close")}
              onClick={close}
            >
              <X size={18} />
            </button>
          </div>
        </header>
        {error && (
          <div role="alert" className="brief-error">
            {error}
          </div>
        )}
        {busy && !generating && (
          <div role="status" className="brief-progress">
            {action === "applying" || action === "undoing"
              ? t(
                  "正在核对并保存，请等待回执…",
                  "Checking and saving. Please wait for a receipt…",
                )
              : t("正在核对本机记录…", "Checking local records…")}
          </div>
        )}
        {checkingDrafts ? (
          <div className="brief-body" role="status">
            {t("正在读取本机进度…", "Reading saved progress…")}
          </div>
        ) : !job ? (
          <BriefPreparation
            seed={props}
            revise={revise}
            documents={documents}
            busy={busy}
            onPlan={plan}
          />
        ) : hasReceipts ? (
          <>
            <div className="brief-body">
              {noteReceipt && props.tasksEnabled && <small>
                {t("正文变动 ","Note changes ")}{noteReceipt.changes.length} · {t("已应用改期 ","Applied date changes ")}{receipts.filter(r=>r.kind==="tasks" && r.status==="applied").reduce((n,r)=>n+r.changes.length,0)}
                {receipts.some(r=>r.kind==="tasks" && r.status==="applied") && noteReceipt.status==="applied" &&
                  t(" · 完整回退请先撤销下方改期，再撤销正文。"," · For a full rollback, undo the date changes below before undoing the note.")}
                {receipts.some(r=>r.kind==="tasks" && r.status==="uncertain") && t(" · 请先核实改期回执。"," · Check the date receipt first.")}
              </small>}
              {noteReceipt && (
                <Receipt
                  receipt={noteReceipt}
                  job={job}
                  busy={busy}
                  open={() => openDocument(job.targetId)}
                  undo={() => setPrompt(noteReceipt)}
                />
              )}
              {props.tasksEnabled && (
                <BriefTasks
                  key={job.id}
                  jobId={job.id}
                  references={jobReferences(job)}
                  libraryId={props.libraryId}
                  enabled={
                    noteReceipt?.status === "applied" && !job.staleSources
                  }
                  busy={busy}
                  receipts={receipts}
                  onOpen={openDocument}
                  onApply={reschedule}
                  onUndo={setPrompt}
                  onPending={(count) =>
                    setPending((old) =>
                      old[job.id] === count ? old : { ...old, [job.id]: count },
                    )
                  }
                  onCalendar={
                    props.onCalendar
                      ? (documentId, taskId, day) => {
                          onClose();
                          props.onCalendar?.(documentId, taskId, day);
                        }
                      : undefined
                  }
                />
              )}
              {job.staleSources && (
                <small>
                  {t(
                    "原资料已失效，仍可核对写入记录。",
                    "Sources expired. The saved receipt is still available.",
                  )}
                </small>
              )}
            </div>
            <footer className="brief-footer">
              <button disabled={busy} onClick={() => openJob("")}>
                {t("新建更新", "New update")}
              </button>
              <button className="primary" disabled={busy} onClick={close}>
                {t("完成", "Done")}
              </button>
            </footer>
          </>
        ) : job.staleSources ? (
          <>
            <div className="brief-body">
              {t(
                "资料或专题版本无法核对，原依据已隐藏。请重新选材并核对。",
                "The source version could not be verified. Previous evidence is hidden. Select current sources to continue.",
              )}
            </div>
            <footer className="brief-footer">
              <button onClick={revisePlan} disabled={busy}>
                {t("重新选材", "Revise sources")}
              </button>
            </footer>
          </>
        ) : reviewStage && review ? (
          <ReviewPassages
            key={job.id}
            job={job}
            review={review}
            libraryId={props.libraryId}
            busy={busy}
            onRevise={revisePlan}
            onStale={() => {
              install({
                ...job,
                staleSources: true,
                topicTitle: null,
                reports: [],
                suggestions: [],
                unresolved: [],
              });
              heading.current?.focus();
            }}
            onApply={apply}
          />
        ) : (
          <>
            <div className="brief-body">
              <div className="brief-callout">
                <strong>
                  {job.model} · {job.recipient}
                </strong>
                <p>
                  {t(
                    "只发送以下要求、目标段落和资料，最多 1 次文本请求。生成后逐段确认，原稿不会自动修改。",
                    "Only the instructions, passages and excerpts below will be sent in one text request. Review each change before saving.",
                  )}
                </p>
                {job.status === "failed" && (
                  <p role="status">{t(
                    "这次没有得到可审阅的结果，原稿未修改。请检查下方内容，重新发送可能再次计费。",
                    "No reviewable result. Your note is unchanged. Check the selection before retrying. A retry may incur another charge.",
                  )}</p>
                )}
                {job.attempts > 0 && (
                  <small>
                    {stateLabel(job.status)} ·{" "}
                    {t(
                      "已尝试 " + job.attempts + " 次",
                      job.attempts + " attempts",
                    )}
                  </small>
                )}
              </div>
              <RequestContent job={job} />
            </div>
            <footer className="brief-footer">
              {generating ? (
                <>
                  <span role="status">
                    {stopping
                      ? t("正在停止…", "Stopping…")
                      : t(
                          "正在生成建议并核对原句…",
                          "Drafting changes and checking quotes…",
                        )}
                  </span>
                  <button disabled={stopping} onClick={() => setPrompt("stop")}>
                    {t("停止生成", "Stop generating")}
                  </button>
                </>
              ) : (
                <>
                  <button disabled={busy} onClick={revisePlan}>
                    <ArrowLeft size={14} />
                    {t("调整选材", "Edit sources")}
                  </button>
                  {job.status === "running" || job.status === "review" ? (
                    <button disabled={busy} onClick={() => openJob(job.id)}>
                      {t("重新核对", "Check again")}
                    </button>
                  ) : (
                    <button
                      disabled={busy}
                      className="primary"
                      onClick={generate}
                    >
                      <Send size={14} />
                      {job.attempts
                        ? t("重新发送 · 1 次请求", "Retry · 1 request")
                        : t("确认发送并生成建议", "Send and suggest changes")}
                    </button>
                  )}
                </>
              )}
            </footer>
          </>
        )}
      </ModalDialog>
      {prompt && (
        <ModalDialog
          className="brief-workbench brief-subdialog"
          label={promptTitle}
          onClose={() => setPrompt(undefined)}
        >
          <h2>{promptTitle}</h2>
          <div className="brief-body">
            <p>
              {prompt === "stop"
                ? t(
                    "准备内容会保留。已发送的请求仍可能计费。",
                    "The request will be kept. The provider may still bill requests already sent.",
                  )
                : prompt === "forget"
                  ? t(
                      "会清除这次更新及其选材草稿、审阅进度、关联记录和撤销凭证。已保存的文件不会改变。",
                      "This removes the update and its preparation drafts, review, associations and undo history. Saved notes will stay as they are.",
                    )
                  : keepDates
                    ? t(
                        "任务已有改期。可以取消并先撤销改期，也可以只撤销正文、保留新日期。",
                        "Cancel and undo the date changes first, or undo only the note and keep the new dates.",
                      )
                    : t(
                        "会先核对现值。之后手动改过的内容将保留。",
                        "Current values will be checked. Later edits will be preserved.",
                      )}
            </p>
          </div>
          <footer className="brief-footer">
            <button data-autofocus onClick={() => setPrompt(undefined)}>
              {prompt === "stop"
                ? t("继续生成", "Continue")
                : t("取消", "Cancel")}
            </button>
            <button className="primary" onClick={confirm}>
              {prompt === "stop"
                ? t("确认停止", "Stop now")
                : prompt === "forget"
                  ? t("确认清除", "Clear update")
                  : keepDates
                    ? t("保留日期并撤销正文", "Keep dates and undo note")
                    : t("确认撤销", "Confirm undo")}
            </button>
          </footer>
        </ModalDialog>
      )}
    </>,
    document.body,
  );
}

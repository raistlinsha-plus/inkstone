import { useLocale } from "../../i18n";
import { SkillStart, SkillTrail, runTitle } from "./SkillFlow";
import WorkKnowledge from "./WorkKnowledge";
import { SaveRecipe } from "./Recipes";
import { useState, useMemo, useEffect, useRef } from "react";
import { answerEntries, mergePassages } from "./research";
import { EvidencePane, ThreadView, StorageMeter } from "./ThreadView";
import {
  processing,
  threadId,
  outcomeLabel,
  retryStorage,
} from "./workThreads";
import {
  ArrowRight,
  BookOpen,
  MoreHorizontal,
  History,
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
import {
  workApi,
  modelChoice,
  type Control,
  type Run,
  type WorkItem,
} from "./api";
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
import WorkChanges from "./WorkChanges";
import WorkDialog from "./WorkDialog";
import { WorkSidebar } from "./WorkNavigation";

export function tally(writes: number, zh: boolean) {
  return zh
    ? writes
      ? "本次写入 " + writes + " 项，另有 1 项需指定「文本编辑」空白窗口。"
      : "仅填入草稿。下一步请选择「文本编辑」空白窗口。"
    : writes
      ? "Apply " +
        writes +
        " now. Choose a blank TextEdit window separately for one draft."
      : "Draft only. Choose a blank TextEdit window next.";
}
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
  const id = run ? threadId(run) : "";
  const title = work.knowledge
    ? t("整理知识库", "Organize knowledge")
    : work.turns[0]
      ? runTitle(work.turns[0])
      : undefined;
  const [reference, setReference] = useState<{ turn: string; index: number }>();
  const evidence = work.turns.find((x) => x.id === reference?.turn)?.evidence;
  const selected = evidence?.find((x) => x.id === reference?.index);
  const { access } = work;
  const granted = access.active.includes(id);
  const grantScope = JSON.stringify([
    model?.address,
    model?.reference,
    model?.model,
    sources?.root,
  ]);
  const previous = useRef({ id, grantScope });
  useEffect(() => {
    const last = previous.current;
    if (
      last.id &&
      (last.id !== id || last.grantScope !== grantScope) &&
      access.active.includes(last.id)
    )
      void access.revoke(last.id);
    previous.current = { id, grantScope };
  }, [id, grantScope]);
  const others = access.active.length - Number(granted);
  return (
    <div className="work-panel">
      <div className="workbench-page-bar">
        {work.compact && (
          <button
            aria-label={t("最近工作", "Recent work")}
            title={t("最近工作", "Recent work")}
            aria-haspopup="dialog"
            onClick={() => work.openHistory(true)}
          >
            <History size={16} />
          </button>
        )}
        <span className="workbench-page-title" title={title}>
          {title || t("新工作", "New work")}
        </span>
        {run &&
          (processing(run) ||
            run.status === "review" ||
            run.status === "paused") && (
            <span role="status" className="work-state">
              {runLabel(run.status)}
            </span>
          )}
        {granted && (
          <button
            className="work-revoke"
            disabled={access.revoking}
            onClick={() => void access.revoke(id)}
          >
            <ShieldCheck size={14} />
            {t("完全授权 · 收回", "Full access · revoke")}
          </button>
        )}
        {others > 0 && (
          <button
            className="work-revoke"
            disabled={access.revoking}
            onClick={() => void access.revoke("")}
          >
            {t("收回全部授权", "Revoke all grants")} · {access.active.length}
          </button>
        )}
        {collapsed && !work.compact && run && (
          <button onClick={() => work.select("")}>
            <SquarePen size={15} />
            {t("新工作", "New work")}
          </button>
        )}
      </div>
      {work.knowledge ? (
        <WorkKnowledge
          key={JSON.stringify([sources?.project, work.knowledge.requestId])}
          work={work}
          sources={sources}
          request={work.knowledge}
        />
      ) : (
        <div className="work-body">
          <div className="work-conversation">
            <ThreadView
              key={id}
              id={id}
              positions={work.positions.current}
              last={run}
            >
              {!!work.problem && (
                <p role="alert">
                  {work.problem}{" "}
                  <button onClick={() => void work.refresh()}>
                    {t("重试", "Retry")}
                  </button>
                </p>
              )}
              {!run && (
                <div className="work-welcome">
                  <h1>
                    {t("今天想完成什么？", "What would you like to get done?")}
                  </h1>
                  <p>
                    {t(
                      "说说你的目标，或添加一份资料开始。",
                      "Describe your goal or add a source to begin.",
                    )}
                  </p>
                  <SkillStart work={work} />
                </div>
              )}
              {work.turns.map((turn) => (
                <article
                  className="work-turn"
                  id={"work-turn-" + turn.id}
                  key={turn.id}
                >
                  <Progress
                    configure={configure}
                    work={work}
                    run={turn}
                    planning={planning}
                    workspace={sources}
                    model={model}
                    setSourceId={(index) =>
                      setReference({ turn: turn.id, index })
                    }
                  />
                </article>
              ))}
            </ThreadView>
            {run?.external ? (
              <div className="work-external-foot">
                <button onClick={() => work.select("")}>
                  <SquarePen size={15} />
                  {t("新建本地工作", "Start a local thread")}
                </button>
              </div>
            ) : (
              <div className="work-dock">
                <WorkComposer
                  key={id + ":" + work.generation}
                  work={work}
                  model={model}
                  sources={sources}
                  configure={configure}
                />
              </div>
            )}
          </div>
          {selected && evidence && reference && (
            <EvidencePane
              evidence={evidence}
              selected={selected}
              choose={(index) => setReference({ ...reference, index })}
              close={() => setReference(undefined)}
              workspace={sources}
            />
          )}
        </div>
      )}
      {work.skillConflict && (
        <WorkDialog
          close={work.cancelSkill}
          title={t("如何使用这个技能？", "Use this skill")}
        >
          <p>
            {t(
              "已选的材料和引文会保留。可以保留原目标并附加技能，也可以替换目标。",
              "Keep sources and passages. Add the skill or replace just the goal.",
            )}
          </p>
          <div className="work-buttons work-end">
            <button onClick={work.cancelSkill}>
              {t("保留草稿", "Keep draft")}
            </button>
            <button
              onClick={() =>
                work.pickSkill(work.skillConflict!, undefined, "replace")
              }
            >
              {t("替换草稿", "Replace draft")}
            </button>
            <button
              className="work-primary"
              onClick={() =>
                work.pickSkill(work.skillConflict!, undefined, "merge")
              }
            >
              {t("附加技能", "Add skill")}
            </button>
          </div>
        </WorkDialog>
      )}
      {work.compact && work.historyOpen && (
        <WorkDialog
          title={t("工作列表", "Work history")}
          drawer
          close={() => work.openHistory(false)}
        >
          <WorkSidebar work={work} />
        </WorkDialog>
      )}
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
            {!!work.incoming.references?.length && !work.incoming.context && (
              <button
                onClick={() =>
                  work.replace({
                    ...work.draft.current,
                    references: mergePassages(
                      work.draft.current.references ?? [],
                      work.incoming?.references ?? [],
                    ),
                  })
                }
              >
                {t("追加到草稿", "Add to existing draft")}
              </button>
            )}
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
  setSourceId,
  configure,
  workspace,
  model,
  work,
  run,
  planning,
}: {
  work: WorkController;
  run: Run;
  setSourceId: (id: number) => void;
  configure: () => void;
  workspace?: Sources;
  model?: Model;
  planning: OpenPlanning;
}) {
  const [busy, setBusy] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState("");
  const [unchecked, setUnchecked] = useState<number[]>([]);
  const [preview, setPreview] = useState<{ index: number; run: Run }>();
  const [desktop, setDesktop] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [amending, amend] = useState<{ before: Run; goal: string }>();
  const { id, status, items, log, answer, sources } = run;
  const citations = useMemo(() => answerEntries(run.evidence), [run.evidence]);
  const pending = items.flatMap((i, n) => (i.state === "pending" ? [n] : []));
  const duplicate = (n: number) => !!run.duplicates?.includes(n);
  const selected = pending.filter(
    (n) => !unchecked.includes(n) && !duplicate(n),
  );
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
      if (work.access.active.length) void work.access.check();
    } catch (e) {
      setError(errorMessage(e));
      void work.refresh();
    } finally {
      lock(false);
    }
  }
  const { language } = useLocale();
  const diskRetry =
    retryStorage(run) || (!!run.localQuery && run.status === "failed");
  const retryGoal =
    run.localQuery === "both" && run.outcome === "partial"
      ? run.storage
        ? t("电池健康度", "Battery health")
        : t("本机磁盘容量", "Disk capacity")
      : run.goal;
  const canResume =
    !run.localQuery &&
    !run.computerAction &&
    !run.builtInOnly &&
    !diskRetry &&
    (status === "paused" ||
      (status === "failed" && !items.length && run.outcome !== "unverified"));
  const latest = run.id === work.current?.id;
  const summary =
    processing(run) && log.length
      ? systemMessage(log[log.length - 1])
      : outcomeLabel(run) || runLabel(status);

  const pinned = run.destination;
  const changed =
    !!pinned &&
    (pinned.model !== model?.model ||
      pinned.address !== model?.address ||
      pinned.reference !== model?.reference);
  const control = (action: Control) => {
    if (action === "resume" && (!model || changed)) return;
    void execute(() =>
      workApi.control(
        id,
        action,
        action === "resume" && model ? modelChoice(model) : undefined,
      ),
    );
  };
  return (
    <>
      <div className="work-goal">{run.goal}</div>
      <SkillTrail run={run} />
      <details
        className={
          "work-log work-process" +
          (processing(run) ? " is-running" : "") +
          (run.outcome === "unverified" || run.outcome === "partial"
            ? " needs-review"
            : "")
        }
      >
        <summary>
          <ChevronRight size={14} />
          <span role="status">{summary}</span>
          {!!log.length && (
            <small>
              {" "}
              · {log.length}{" "}
              {t("条记录", log.length === 1 ? "entry" : "entries")}
            </small>
          )}
        </summary>
        <div className="work-buttons work-run-info">
          <span>{new Date(run.created).toLocaleString()}</span>
          {run.readOnly && <span>{t("仅分析", "Analyze only")}</span>}
          {run.web && <span>{t("可读取链接", "Link access")}</span>}
          {pinned && (
            <span
              title={[pinned.name, pinned.address].filter(Boolean).join(" · ")}
            >
              {t("本次模型", "Run model")} · {pinned.model}
            </span>
          )}
        </div>
        {!!log.length && (
          <ol>
            {log.map((step, n) => (
              <li key={n}>{systemMessage(step)}</li>
            ))}
          </ol>
        )}
      </details>
      {run.full && (
        <button
          className="work-revoke"
          disabled={busy}
          onClick={() => control("revoke")}
        >
          <ShieldCheck size={15} />
          {t("撤回自动执行", "Revoke automation")}
        </button>
      )}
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
      {run.storage && <StorageMeter data={run.storage} />}
      {answer && (
        <div className="work-answer">
          <Answer
            text={answer}
            sources={citations}
            onOpen={(entry) => setSourceId(entry.id)}
            viewKey={"work/" + id}
          />
        </div>
      )}
      <div className="work-buttons work-meta">
        {answer && (
          <CopyTextButton text={answer} label={t("复制结果", "Copy result")} />
        )}
        {run.evidence?.length && run.evidence.length >= sources.length ? (
          <button
            className="work-open-evidence"
            onClick={() => setSourceId(run.evidence![0].id)}
          >
            <BookOpen size={14} />
            {t("查看依据", "Sources")} · {run.evidence.length}
          </button>
        ) : (
          sources.length > 0 && (
            <details className="work-log">
              <summary>
                <ChevronRight size={14} />
                {t("查看依据", "Sources")} · {sources.length}
              </summary>
              <ol>
                {sources.map((source, i) => (
                  <li key={i}>
                    {run.evidence?.[i] ? (
                      <button
                        className="work-cite"
                        onClick={() => setSourceId(run.evidence![i].id)}
                      >
                        {source}
                      </button>
                    ) : (
                      source
                    )}
                  </li>
                ))}
              </ol>
            </details>
          )
        )}
        {(status === "done" || status === "stopped") &&
          !run.readOnly &&
          !run.external &&
          !run.builtInOnly &&
          !run.localQuery && (
            <WorkChanges
              key={run.id}
              run={run}
              workspace={workspace}
              model={model}
              accept={work.accept}
            />
          )}
        {done && (
          <details className="work-log work-more">
            <summary
              aria-label={t("更多操作", "More actions")}
              title={t("更多操作", "More actions")}
            >
              <MoreHorizontal size={17} />
            </summary>
            <div className="work-buttons">
              {run.status === "done" && !run.external && (
                <SaveRecipe run={run} />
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
          </details>
        )}
      </div>
      {!!run.receipts?.length && (
        <details className="work-receipts">
          <summary>
            {t("电脑操作记录", "Computer actions")} · {run.receipts.length}
          </summary>
          {run.receipts.map((r) => (
            <p key={r.actionId}>
              <strong>
                {
                  {
                    verified: t("已核实", "Verified"),
                    unknown: t("待核对", "Check needed"),
                    pending: t("处理中", "Pending"),
                    rejected: t("已拒绝", "Rejected"),
                    undone: t("已撤销", "Undone"),
                  }[r.state]
                }
              </strong>{" "}
              · {r.tool} · {r.target}
            </p>
          ))}
        </details>
      )}
      {run.canCheckMove && (
        <button
          className="work-secondary"
          disabled={busy}
          onClick={() => control("checkMove")}
        >
          {t("只读核对文件位置", "Check file location")}
        </button>
      )}
      {run.undoMove && (
        <button
          className="work-secondary"
          disabled={busy || processing(work.current)}
          onClick={() => void execute(() => workApi.undoMove(id))}
        >
          {t("撤销移动", "Undo move")}
        </button>
      )}
      {latest && diskRetry && (
        <button
          className="work-secondary"
          disabled={busy || work.starting}
          onClick={() =>
            void execute(async () => {
              work.setStarting(true);
              try {
                return await workApi.create({
                  goal: retryGoal,
                  locale: language,
                  builtInOnly: true,
                  parentId: run.id,
                  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  context: "",
                  files: [],
                  web: false,
                  readOnly: true,
                  full: false,
                  auto: [],
                });
              } finally {
                work.setStarting(false);
              }
            })
          }
        >
          {t("重新查询", "Check again")}
        </button>
      )}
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
                    checked={selected.includes(n)}
                    aria-label={item.title}
                    disabled={busy || duplicate(n)}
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
                  {item.state === "pending" && duplicate(n) && (
                    <small className="wc-hit">
                      {t(
                        "同名同时间的事项已存在。已排除，可在预览中修改。",
                        "An item with this title and date already exists. Excluded. Edit it in Preview.",
                      )}
                    </small>
                  )}
                  {!!item.references?.length ? (
                    <small className="work-ref-list">
                      {t("依据", "Sources")}
                      {item.references.map((n) => (
                        <button
                          type="button"
                          className="work-cite"
                          key={n}
                          onClick={() => setSourceId(n)}
                        >
                          [{n}]
                        </button>
                      ))}
                    </small>
                  ) : (
                    item.state === "pending" && (
                      <small>
                        {t(
                          "未标注依据，请核对",
                          "No source cited. Check before applying.",
                        )}
                      </small>
                    )
                  )}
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
          <p>{t(tally(writes.length, true), tally(writes.length, false))}</p>
        )}
      {canResume && (
        <div role="status" style={{ overflowWrap: "anywhere" }}>
          {changed && (
            <p>
              {t("原模型", "Original model")} · <strong>{pinned.model}</strong>{" "}
              · {pinned.name} · {pinned.address}
            </p>
          )}
          {model?.model && (
            <p>
              {changed
                ? t("当前默认", "Current default")
                : t("继续时发送至", "Resume with")}{" "}
              · <strong>{model.model}</strong> · {model.name} · {model.address}
            </p>
          )}
          {!model?.model || changed ? (
            <div className="work-buttons">
              <span>
                {changed
                  ? t(
                      "请切回原服务和模型后继续，材料尚未发送给新服务。",
                      "Switch back to the original service and model. Materials were not sent to another service.",
                    )
                  : t(
                      "请先设置默认问答模型。",
                      "Choose a default chat model first.",
                    )}
              </span>
              <button disabled={busy} onClick={configure}>
                {t("模型设置", "Model settings")}
              </button>
            </div>
          ) : (
            !pinned &&
            !run.external && (
              <p>
                {t(
                  "旧版工作未记录原服务。确认后将用上方模型重新处理原材料。",
                  "This older run has no saved provider. Confirm to reprocess the original materials with the model above.",
                )}
              </p>
            )
          )}
        </div>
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
        {waiting && selected.length < pending.length && !!selected.length && (
          <button
            disabled={busy}
            onClick={() =>
              void execute(async () => {
                const updated = await workApi.redirect(
                  run,
                  null,
                  pending.filter((i) => !selected.includes(i)),
                );
                setUnchecked([]);
                return updated;
              })
            }
          >
            {t(
              "只保留勾选项，暂不写入",
              "Keep selected drafts without applying",
            )}
          </button>
        )}
        {!run.external &&
          !items.length &&
          ["paused", "failed"].includes(status) && (
            <button
              disabled={busy}
              onClick={() => amend({ before: run, goal: run.goal })}
            >
              <SquarePen size={14} />
              {t("修改目标", "Edit goal")}
            </button>
          )}
        {amending && (
          <WorkDialog
            title={t("修改工作目标", "Change work goal")}
            busy={busy}
            close={() => amend(undefined)}
          >
            <label>
              {t("新的目标", "New goal")}
              <textarea
                rows={5}
                maxLength={8000}
                value={amending.goal}
                onChange={(e) => amend({ ...amending, goal: e.target.value })}
              />
            </label>
            <p>
              {t(
                "保留原材料，撤回自动执行。保存后点击继续，重新核对材料。",
                "Keep the original sources and revoke automatic actions. Resume after saving to recheck sources.",
              )}
            </p>
            {error && <p role="alert">{error}</p>}
            <div className="work-buttons work-end">
              <button onClick={() => amend(undefined)} disabled={busy}>
                {t("取消", "Cancel")}
              </button>
              <button
                className="work-primary"
                disabled={busy || !amending.goal.trim()}
                onClick={() =>
                  void execute(async () => {
                    const updated = await workApi.redirect(
                      amending.before,
                      amending.goal,
                      [],
                    );
                    amend(undefined);
                    return updated;
                  })
                }
              >
                {t("保存修改", "Save changes")}
              </button>
            </div>
          </WorkDialog>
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
        {(status === "running" || status === "applying" || applying) && (
          <button
            className="work-secondary"
            disabled={busy}
            onClick={() => control("pause")}
          >
            <Pause size={14} />
            {t("暂停", "Pause")}
          </button>
        )}
        {canResume && (
          <button
            className="work-primary"
            disabled={busy || changed || !model?.model}
            onClick={() => control("resume")}
          >
            <Play size={14} />
            {run.external || !pinned
              ? t("同意并继续", "Approve and continue")
              : status === "paused"
                ? t("继续工作", "Resume")
                : t("重试", "Retry")}
          </button>
        )}
        {!done && (!latest || run.external || !processing(run)) && (
          <button disabled={busy} onClick={() => control("stop")}>
            <Square size={14} />
            {t("停止工作", "Stop work")}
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

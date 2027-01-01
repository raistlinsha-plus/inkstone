import {useUndoLabel,type UndoSource} from "../calendar/undoLabel";
import { useSeriesMove, RescheduleCancelled } from "../tasks/SeriesMove";
import { useTaskTree } from "./useTaskTree";
import {
  BranchActions,
  BranchFields,
  BranchNotes,
  BranchToggle,
  TaskLists,
  TreeTools,
  TreePanel,
  TreeGrip,
} from "./TaskTreeUI";
import { changeLists } from "./tree";
import type { PersonalRecord } from "./personal";
import { readOrder, saveOrder } from "./timelineOrder";
import type { PlanningSource } from "../tasks/project";
import { createPortal } from "react-dom";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChartGantt,
  CornerDownLeft,
  FileText,
  Hourglass,
  Columns3,
  List,
  ListChecks,
  MessageCircle,
  Plus,
  RefreshCw,
  Sun,
  Undo2,
  UserRound,
} from "lucide-react";
import type { PlanningSession, TaskEditing } from "../calendar/planningSession";
import type { CalendarPatch } from "../calendar/ProjectCalendar";
import {
  addDays,
  currentTimeZone,
  dateInZone,
  type CalendarDocument,
} from "../content/calendar";
import {
  appendTrackedTasks,
  changeTrackedTask,
  taskStatus,
  withStatus,
  setTaskPlan,
  type TaskDraft,
  type TaskHelpDraft,
} from "../content/tasks";
import { isTaskNote } from "../library/mediaTypes";
import { isImeEvent } from "../platform/ime";
import { translate as t, useLocale } from "../i18n";
import ModalDialog from "../ModalDialog";
import TaskForm from "./TaskForm";
import TaskBoard from "./TaskBoard";
import { statusItems, statusKeys } from "./progress";
import TaskTimeline from "./TaskTimeline";
import {
  projectTasks,
  taskFormKey,
  taskViewState,
  type TaskView,
} from "./project";
import TaskDates from "./TaskDates";
import "./task-workspace.css";

const allViews: TaskView[] = [
  "today",
  "upcoming",
  "all",
  "personal",
  "pending",
  "active",
  "done",
  "waiting",
  "unscheduled",
  "chat",
];

function initialView(spaceId: string, ganttDay?: string): TaskView {
  try {
    const stored = localStorage.getItem("inkstone:task-view:" + spaceId);
    if (allViews.includes(stored as TaskView)) return stored as TaskView;
  } catch {
    /* View preferences are optional. */
  }
  return ganttDay ? "all" : "today";
}

interface Props {
  onShowCalendar?: () => void;
  currentProject?: string;
  initialGanttDay?: string;
  focusTask?: { path: string; id: string };
  onFocusHandled?: () => void;
  session?: PlanningSession;
  navigationHost?: HTMLElement | null;
  spaceId: string;
  documents: CalendarDocument[];
  busy: boolean;
  onPatch: (patch: CalendarPatch) => Promise<void>;
  onQuickAdd: (draft: TaskDraft, target?: CalendarDocument) => Promise<void>;
  onOpen: (target: PlanningSource) => void;
  onCalendar: (day: string) => void;
  onUndo: () => void;
  undoSource?:UndoSource;
  canUndo: boolean;
  onRefresh: () => void;
  onPersonalChanges?: (changes: PersonalRecord[]) => void;
  onAskForHelp: (task: TaskHelpDraft) => void;
}

export default function TaskList({
  onShowCalendar, currentProject,
  initialGanttDay,
  focusTask,
  onFocusHandled,
  session,
  navigationHost,
  spaceId,
  documents,
  busy,
  onPatch: commitPatch,
  onQuickAdd,
  onOpen,
  onCalendar,
  onUndo,
  undoSource,
  canUndo,
  onRefresh,
  onPersonalChanges,
  onAskForHelp,
}: Props) {
  const { language } = useLocale();
  const { onPatch, dialog: seriesDialog } = useSeriesMove(
    documents,
    commitPatch,
  );
  const [view, setView] = useState(() => initialView(spaceId, initialGanttDay));
  const [layout, setLayout] = useState<"list" | "board" | "gantt">(
    initialGanttDay ? "gantt" : session?.layout ?? "list",
  );
  useEffect(()=>{if(session)session.layout=layout},[layout,session]);
  const boardView = layout !== "list";
  const timeline = layout === "gantt";
  const dismiss = useRef<() => void>(null);
  const [manualOrder, setManualOrder] = useState(() => readOrder(spaceId));

  const [sort, setSort] = useState(() => {
    try {
      return localStorage.getItem("inkstone:tree-order:" + spaceId) ?? "date";
    } catch {
      return "date";
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("inkstone:tree-order:" + spaceId, sort);
    } catch {}
  }, [sort, spaceId]);
  const [title, setTitle] = useState(session?.task?.title ?? "");
  const titleInput = useRef<HTMLInputElement>(null);
  const [target, setTarget] = useState(session?.task?.title ? session.task.target : "");
  const [detail, setDetail] = useState<TaskEditing | null>(
    session?.taskDetail?.form.changed ? session.taskDetail : null,
  );
  useEffect(() => {
    if (session) session.taskDetail = detail;
  }, [session, detail]);
  const undoLabel=useUndoLabel(undoSource);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState(false);
  const pending = useRef(false);
  const retry = useRef<{ signature: string; id: string } | undefined>(
    session?.task?.retry,
  );
  useEffect(() => {
    if (session) session.task = { title, target, retry: retry.current };
  }, [session, title, target, writing]);
  const [limit, setLimit] = useState(100);
  const [edit, setEdit] = useState<{ id: string; name: string }>();
  const [today, setToday] = useState(() => dateInZone());
  useEffect(() => {
    const update = () => setToday(dateInZone());
    const timer = window.setInterval(update, 60_000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);
  const zone = currentTimeZone();
  const rows = useMemo(
    () =>
      projectTasks(documents).map((row) => ({
        row,
        state: taskViewState(row, today, zone),
      })),
    [documents, today, zone],
  );
  const handledTask = useRef<Props["focusTask"]>(undefined);
  useEffect(() => {
    if (!focusTask || busy || handledTask.current === focusTask) return;
    handledTask.current = focusTask;
    const matches = rows.filter(
      ({ row }) =>
        row.document.path === focusTask.path && row.task.id === focusTask.id && (!row.document.projectId || row.document.projectId===currentProject),
    );
    const origin = matches[0]?.row;
    if (matches.length !== 1 || !origin || origin.task.duplicate) {
      setError(
        t(
          "当前笔记中的任务已变动，请回到原文核对。",
          "The task in this note changed. Check its source.",
        ),
      );
    } else if (detail?.form.changed) {
      if (
        detail.origin.task.id !== origin.task.id ||
        detail.origin.document.documentId !== origin.document.documentId
      )
        setError(
          t(
            "请先处理当前任务的未保存修改。",
            "Finish your open task edit first.",
          ),
        );
    } else {
      // Open by identity even if the current filter hides this row.
      // Keep the user's scope and layout when they return from details.
      setDetail({ origin, form: {} });
    }
    onFocusHandled?.();
  }, [busy, detail, focusTask, onFocusHandled, rows]);
  const statuses = statusItems();
  const views = {
    today: [Sun, t("今天", "Today")],
    upcoming: [CalendarDays, t("接下来", "Upcoming")],
    all: [ListChecks, t("全部任务", "All tasks")],
    personal: [UserRound, t("个人任务", "Personal tasks")],
    pending: statuses.open,
    active: statuses.active,
    done: statuses.done,
    waiting: [Hourglass, t("等回复", "Waiting")],
    unscheduled: [CalendarDays, t("未安排时段", "Unscheduled")],
    chat: [MessageCircle, t("来自问答", "From conversations")],
  } as const;
  const unplanned = rows.filter((r) => r.state.unscheduled).length;
  const compareTitle = useMemo(() => new Intl.Collator(language).compare, [language]);
  const ordered = useMemo(
    () =>
      rows.slice().sort((a, b) => {
        const order =
          sort === "title"
            ? 0
            : view === "upcoming"
              ? (a.state.next ?? "~").localeCompare(b.state.next ?? "~")
              : a.state.sort.localeCompare(b.state.sort);
        return (
          order ||
          compareTitle(a.row.task.title, b.row.task.title) ||
          a.row.task.line - b.row.task.line
        );
      }),
    [rows, sort, compareTitle, view],
  );
  const manual = sort === "manual" || manualOrder.length > 0;
  const tree = useTaskTree(ordered, {
    space: spaceId,
    layout,
    view,
    legacy: manualOrder,
    manual,
    manualSort: () => setSort("manual"),
    visible: (item) => item.state[view],
    onRefresh,
    onPersonalChanges,
    locked: busy || writing,
    complete: ({ task, document: doc }) =>
      onPatch({
        documentId: doc.documentId,
        expectedHash: doc.hash,
        content: changeTrackedTask(doc.content, task, withStatus(task, "done")),
      }),
    quickAdd: onQuickAdd,
    showAll: () => changeView("all"),
    open: (i) => openDetail(i.row),
  });
  const filtered = tree.visible.map((b) => b.item);
  const locked = busy || writing || tree.saving;
  const structural = manual || tree.data.sequence.some((b) => b.parent);
  const currentBranch = detail && tree.get(detail.origin);
  useEffect(() => {
    setLimit(100);
  }, [tree.query, tree.focus?.id, tree.selected.join(","), tree.unfiled]);

  const groups = new Map<string, typeof filtered>();
  for (const item of boardView ? [] : filtered.slice(0, limit)) {
    const heading = structural
      ? t("任务", "Tasks")
      : item.row.task.done
        ? t("已完成", "Completed")
        : view === "upcoming"
          ? item.state.next!
          : item.state.overdue
            ? t("已逾期", "Overdue")
            : item.state.today
              ? t("今天待办", "Today’s tasks")
              : item.state.sort === "~"
                ? t("待安排", "No date")
                : t("待办", "Open");
    groups.set(heading, [...(groups.get(heading) ?? []), item]);
  }
  const groupOrder = [
    t("已逾期", "Overdue"),
    t("今天待办", "Today’s tasks"),
    t("待办", "Open"),
    t("待安排", "No date"),
    t("已完成", "Completed"),
  ];
  const sections = Array.from(groups).sort(
    ([a], [b]) => groupOrder.indexOf(a) - groupOrder.indexOf(b),
  );
  function changeView(next: TaskView) {
    setView(next);
    setLimit(100);
    try {
      localStorage.setItem("inkstone:task-view:" + spaceId, next);
    } catch {
      /* Optional. */
    }
  }
  async function write(action: () => Promise<void>) {
    if (locked || pending.current) return;
    pending.current = true;
    setWriting(true);
    setError("");
    try {
      await action();
    } catch (err) {
      if (!(err instanceof RescheduleCancelled))
        setError(err instanceof Error ? err.message : String(err));
    } finally {
      pending.current = false;
      setWriting(false);
    }
  }
  async function create() {
    const name = title.trim();
    if (!name) return;
    const due =
      view === "today"
        ? today
        : view === "upcoming"
          ? addDays(today, 1)
          : undefined;
    const signature = JSON.stringify([target, name, due]);
    if (retry.current?.signature !== signature)
      retry.current = { signature, id: crypto.randomUUID() };
    const draft = { id: retry.current.id, title: name, due };
    if (target && view !== "personal") {
      const doc = documents.find(
        (d) => d.documentId === target && isTaskNote(d.path),
      );
      if (!doc)
        throw Error(
          t(
            "所选文档已移除，请选择其他文档。",
            "The selected document was removed. Choose another document.",
          ),
        );
      if (doc.deferred) await onQuickAdd(draft, doc);
      else
        await onPatch({
          documentId: doc.documentId,
          expectedHash: doc.hash,
          content: appendTrackedTasks(doc.content, [draft]),
        });
      if (tree.selected.length) {
        const next = tree.selected.reduce(
          (next, id) =>
            changeLists(
              next,
              [JSON.stringify([doc.documentId, draft.id])],
              id,
              true,
            ),
          tree.tree,
        );
        try {
          await tree.commit(next);
        } catch (e) {
          setError(
            t(
              "任务已写到原文，清单未更新。",
              "Task saved to the note. Lists could not be updated. ",
            ) + String(e),
          );
        }
      }
    } else if (tree.selected.length || tree.focus) {
      await tree.createTask(draft, tree.focus?.id ?? null, tree.selected);
    } else await onQuickAdd(draft);
    retry.current = undefined;
    setTitle("");
  }
  function closeDetail() {
    if (session) session.taskDetail = null;
    setDetail(null);
  }
  function openDetail(origin: (typeof rows)[number]["row"]) {
    if (detail?.form.changed) {
      setError(
        t(
          "请先保存或取消当前任务的修改。",
          "Save or cancel the current edit before switching.",
        ),
      );
      return;
    }
    setError("");
    setDetail({ origin, form: {} });
  }
  function clearEntry() {
    retry.current = undefined;
    setTitle("");
    setTarget("");
  }
  function nav(key: TaskView) {
    const [Icon, label] = views[key];
    return (
      <button
        key={key}
        type="button"
        aria-pressed={key === view}
        onClick={() => {
          tree.reset();
          changeView(key);
        }}
      >
        <Icon size={16} />
        <span>{label}</span>
        <small>{rows.filter((item) => item.state[key]).length}</small>
      </button>
    );
  }
  const currentDetail = documents.find(
    (d) => d.documentId === detail?.origin.document.documentId,
  );
  const showCreate = !["done", "active", "chat", "waiting"].includes(view);
  const navigation = (
    <nav className="task-navigation" aria-label={t("任务视图", "Task views")}>
      {seriesDialog}
      {navigationHost === undefined && <h2>{t("任务", "Tasks")}</h2>}
      {(["today", "upcoming", "all", "personal"] as const).map(nav)}
      <div className="task-nav-divider" />
      {(["pending", "active", "done"] as const).map(nav)}
      <div className="task-nav-divider" />
      {(["unscheduled", "waiting", "chat"] as const).map(nav)}
      <TaskLists tree={tree} />
    </nav>
  );
  return (
    <section
      className="task-workspace"
      aria-label={t("空间任务清单", "Space task list")}
    >
      {navigationHost === undefined
        ? navigation
        : navigationHost && createPortal(navigation, navigationHost)}
      <div className="task-desk">
        <header className="task-desk-head workbench-page-bar">
          <div className="workbench-page-caption">
            <h1 className="workbench-page-title">{views[view][1]}</h1>
            <p>
              {new Intl.DateTimeFormat(language, {
                weekday: "long",
                month: "long",
                day: "numeric",
              }).format(new Date(today + "T12:00:00"))}
            </p>
          </div>
          <div className="task-tools">
            <div
              className="mode-switch task-layout"
              role="group"
              aria-label={t("任务布局", "Task layout")}
            >
              <button
                type="button"
                className={!boardView ? "active" : ""}
                aria-pressed={!boardView}
                onClick={() => setLayout("list")}
              >
                <List size={15} />
                {t("列表", "List")}
              </button>
              <button
                type="button"
                className={boardView && !timeline ? "active" : ""}
                aria-pressed={!!boardView && !timeline}
                onClick={() => setLayout("board")}
              >
                <Columns3 size={15} />
                {t("看板", "Board")}
              </button>
              <button
                type="button"
                className={timeline ? "active" : ""}
                aria-pressed={timeline}
                onClick={() => setLayout("gantt")}
              >
                <ChartGantt size={15} />
                {t("甘特", "Gantt")}
              </button>
              {onShowCalendar && <button type="button" disabled={locked} aria-pressed={false} onClick={onShowCalendar}>
                <CalendarDays size={15} />{t("日历", "Calendar")}
              </button>}
            </div>
            <button
              type="button"
              disabled={locked || !canUndo}
              aria-label={t("撤销上次修改", "Undo last change")}
              title={undoLabel??t("撤销上次修改", "Undo last change")}
              aria-description={undoLabel}
              onClick={onUndo}
            >
              <Undo2 size={16} />
            </button>
            <button
              type="button"
              aria-label={t("刷新任务", "Refresh tasks")}
              title={t("刷新任务", "Refresh tasks")}
              disabled={locked}
              onClick={() => {
                void tree.reload();
                onRefresh();
              }}
            >
              <RefreshCw size={16} />
            </button>
            <select
              title={t("日期与名称在同级排序，手排保留父子层级。","Date and name sort siblings. Manual order preserves hierarchy.")}
              aria-label={t("任务排序", "Sort tasks")}
              value={manual ? "manual" : sort}
              onChange={(e) => {
                if (manual) {
                  setManualOrder([]);
                  saveOrder(spaceId, []);
                }
                setSort(e.target.value);
              }}
            >
              {(tree.tree.nodes.length > 0 || manual) && (
                <option value="manual">{t("手动排序", "Manual order")}</option>
              )}
              <option value="date">{t("按日期", "By date")}</option>
              <option value="title">{t("按名称", "By name")}</option>
            </select>
          </div>
        </header>
        <div
          className={
            "task-desk-inner" +
            (timeline ? " has-timeline" : boardView ? " has-task-board" : "")
          }
        >
          <TreeTools tree={tree} />
          {showCreate && (
            <form
              className={"task-quick-entry"+(title || target ? " task-quick-active":"")}
              onSubmit={(e) => {
                e.preventDefault();
                if (!title.trim() || locked || pending.current) return;
                titleInput.current?.focus({ preventScroll: true });
                void write(create);
              }}
            >
              <div className="task-quick-control">
                <label className="task-quick-title">
                  <Plus size={17} aria-hidden="true" />
                  <input
                    ref={titleInput}
                    aria-label={t("任务标题", "Task title")}
                    value={title}
                    maxLength={1500}
                    readOnly={locked}
                    placeholder={t("添加任务…", "Add a task…")}
                    onChange={(e) => setTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (isImeEvent(e.nativeEvent)) {
                        if (e.key === "Enter") e.preventDefault();
                        return;
                      }
                      if (e.key === "Escape" && !locked) clearEntry();
                    }}
                  />
                </label>
                <button
                  type="submit"
                  className="task-quick-submit"
                  aria-label={t("添加任务", "Add task")}
                  hidden={!title.trim()}
                  disabled={locked || !title.trim()}
                >
                  {t("添加", "Add")}
                  <CornerDownLeft size={13} aria-hidden="true" />
                </button>
              </div>
              {view !== "personal" && (
                <label>
                  <span title={t("连续录入沿用此位置。重新打开或切换空间后，空白输入默认存到个人任务。", "Keep this destination for consecutive entries. A new session defaults to personal tasks.")}>
                    {t("保存位置", "Destination")}
                  </span>{" "}
                  <select
                    aria-label={t("新增任务保存到", "Save new tasks to")}
                    disabled={locked}
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    <option value="">
                      {t(
                        "个人任务（不关联文档）",
                        "Personal task · No document",
                      )}
                    </option>
                    {target &&
                      !documents.some(
                        (d) => d.documentId === target && isTaskNote(d.path),
                      ) && (
                        <option value={target} disabled>
                          {busy
                            ? t(
                                "正在读取所选文档…",
                                "Loading selected document…",
                              )
                            : t(
                                "所选文档不可用",
                                "Selected document unavailable",
                              )}
                        </option>
                      )}
                    {documents
                      .filter((d) => isTaskNote(d.path))
                      .map((d) => (
                        <option key={d.documentId} value={d.documentId}>
                          {d.title}
                        </option>
                      ))}
                  </select>
                  {view === "today"
                    ? t("今天截止", "Due today")
                    : view === "upcoming"
                      ? t("明天截止", "Due tomorrow")
                      : t("无截止日", "No due date")}
                </label>
              )}
            </form>
          )}
          {error && (
            <p className="calendar-error" role="alert">
              {error}
            </p>
          )}
          {timeline && (
            <TaskTimeline
              session={session}
              key={spaceId}
              initialDay={initialGanttDay}
              tree={tree}
              order={manualOrder}
              onOrder={(ids) => {
                setManualOrder(ids);
                if (!saveOrder(spaceId, ids))
                  setError(
                    t(
                      "排序仅本次生效，本机暂时无法保存偏好。",
                      "The new order applies to this session only.",
                    ),
                  );
              }}
              rows={filtered}
              locked={locked}
              today={today}
              zone={zone}
              onEdit={openDetail}
              onOpen={onOpen}
              onCalendar={onCalendar}
              onPlan={({ document: doc, task }, plan) => {
                if (
                  !rows.some(
                    ({ row }) =>
                      row.document.documentId === doc.documentId &&
                      row.document.hash === doc.hash &&
                      row.task.id === task.id &&
                      row.task.line === task.line &&
                      !row.task.duplicate &&
                      !row.task.planConflict,
                  )
                ) {
                  setError(
                    t(
                      "原文已变化，请刷新后再调整计划。",
                      "Source changed. Refresh before editing.",
                    ),
                  );
                  return;
                }
                void write(() =>
                  onPatch({
                    documentId: doc.documentId,
                    expectedHash: doc.hash,
                    content: setTaskPlan(doc.content, task.id, plan),
                  }),
                );
              }}
            />
          )}
          {boardView && !timeline && (
            <TaskBoard
              key={view}
              tree={tree}
              rows={filtered}
              zone={zone}
              locked={locked}
              onEdit={openDetail}
              onOpen={onOpen}
              onMove={(row, next) => {
                const { document: doc, task } = row;
                void write(async () =>
                  tree.check(tree.get(row)!, !!next.done, () =>
                    onPatch({
                      documentId: doc.documentId,
                      expectedHash: doc.hash,
                      content: changeTrackedTask(doc.content, task, next),
                    }),
                  ),
                );
              }}
            />
          )}
          {!boardView && !sections.length && (
            <p className="task-quiet" role="status">
              {busy ? (
                t("正在读取任务…", "Loading tasks…")
              ) : view === "today" && unplanned ? (
                <>
                  {t("今天没有安排。", "Nothing scheduled today.")}
                  <button
                    type="button"
                    className="task-inline-action"
                    onClick={() => changeView("unscheduled")}
                  >
                    {t("查看未安排时段的任务", "Show unscheduled tasks")} ·{" "}
                    {unplanned}
                  </button>
                </>
              ) : (
                <>
                  {t("这里还没有任务。", "No tasks in this view.")}
                  <button type="button" className="task-inline-action" onClick={()=>{tree.reset();changeView("all");}}>
                    {t("清除筛选并查看全部任务","Clear filters and show all tasks")}
                  </button>
                </>
              )}
            </p>
          )}
          {sections.map(([heading, items]) => (
            <section className="task-group" key={heading}
              data-branches={items.some(({row})=>tree.get(row)?.children.length)||undefined}>
              <h3>
                {heading} <small>{items.length}</small>
              </h3>
              <ul>
                {items.map(({ row, state }) => {
                  const { task, document: doc } = row;
                  const status = taskStatus(task);
                  const b = tree.get(row)!;
                  const indent = Math.max(
                    0,
                    b.depth - (tree.focus?.depth ?? 0),
                  );
                  const selection = tree.selection;

                  const changeStatus = (next: typeof status) =>
                    void write(async () =>
                      tree.check(b, next === "done", () =>
                        onPatch({
                          documentId: doc.documentId,
                          expectedHash: doc.hash,
                          content: changeTrackedTask(
                            doc.content,
                            task,
                            withStatus(task, next),
                          ),
                        }),
                      ),
                    );
                  return (
                    <li
                      key={doc.documentId + ":" + task.id + ":" + task.line}
                      className={"tr-row " + (task.done ? "task-complete" : "")}
                      data-tr-id={b.id}
                      style={{ paddingInlineStart: Math.min(indent, 4) * 15 }}
                    >
                      {selection ? (
                        <input
                          type="checkbox"
                          className="task-batch-choice"
                          aria-label={t("选择", "Select") + " · " + task.title}
                          disabled={locked || task.duplicate}
                          checked={selection.has(b.id)}
                          onChange={() => {
                            const ids = new Set(selection);
                            if (!ids.delete(b.id)) ids.add(b.id);
                            tree.setSelection(ids);
                          }}
                        />
                      ) : (
                        <TreeGrip tree={tree} b={b} />
                      )}
                      <BranchToggle tree={tree} b={b} />
                      <label className="task-completion" data-state={status}
                        title={task.done?t("重新打开任务","Reopen task"):t("标记为已完成","Mark complete")}>
                      <input
                        type="checkbox"
                        aria-label={task.title}
                        checked={task.done}
                        disabled={locked || task.duplicate}
                        onChange={() =>
                          changeStatus(task.done ? "open" : "done")
                        }
                      />
                      <span aria-hidden="true"><Check size={13} strokeWidth={2.6}/></span>
                      </label>
                      <div className="task-row-content">
                        {edit?.id === b.id ? (
                          <input
                            className="tr-inline"
                            autoFocus
                            aria-label={t("编辑任务标题", "Edit task title")}
                            value={edit.name}
                            maxLength={1500}
                            onChange={(e) =>
                              setEdit({ ...edit, name: e.target.value })
                            }
                            title={t("回车或移开焦点保存，Esc 取消", "Enter or leave to save, Esc to cancel")}
                            readOnly={writing}
                            onBlur={() => {
                              if (!edit.name.trim()) {
                                setError(t("请填写任务标题，或按 Esc 取消。", "Enter a title or press Esc to cancel."));
                                return;
                              }
                              if (edit.name.trim() === task.title) { setEdit(undefined); return; }
                              void write(async () => {
                                await onPatch({
                                  documentId: doc.documentId,
                                  expectedHash: doc.hash,
                                  content: changeTrackedTask(doc.content, task, { ...task, title: edit.name.trim() }),
                                });
                                setEdit(old => old?.id === b.id ? undefined : old);
                              });
                            }}
                            onKeyDown={(e) => {
                              if (isImeEvent(e.nativeEvent)) return;
                              if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setEdit(undefined);
                              } else if (e.key === "Enter") {
                                e.preventDefault();
                                if (edit.name.trim()) e.currentTarget.blur();
                              }
                            }}
                          />
                        ) : (
                          <button
                            className="task-row-title"
                            title={t("回车打开详情 · F2 改名 · Alt+Enter 新建同级", "Enter opens details · F2 renames · Alt+Enter creates a sibling")}
                            aria-keyshortcuts="F2 Alt+Enter"
                            onKeyDown={(e) => {
                              if (
                                isImeEvent(e.nativeEvent) ||
                                task.duplicate ||
                                tree.locked
                              )
                                return;
                              if (e.key === "F2") {
                                e.preventDefault();
                                setEdit({ id: b.id, name: task.title });
                              }
                              if (
                                e.key === "Enter" && e.altKey &&
                                !e.metaKey &&
                                !e.ctrlKey
                              ) {
                                e.preventDefault();
                                tree.child(b, true);
                              }
                            }}
                            type="button"
                            disabled={locked}
                            onClick={() => openDetail(row)}
                          >
                            {task.title}
                            {task.duplicate && (
                              <small> · {t("ID 重复", "Duplicate ID")}</small>
                            )}
                          </button>
                        )}
                        <BranchNotes b={b} tree={tree} />
                        {doc.personal ? (
                          state.chat && (
                            <small className="task-row-source">
                              <MessageCircle size={13} />
                              {t("来自问答", "From conversations")}
                            </small>
                          )
                        ) : (
                          <button
                            type="button"
                            className="task-row-source"
                            title={t("打开原文", "Open source document")}
                            onClick={() =>
                              onOpen({
                                path: doc.path, ...(doc.projectId ? {documentId:doc.documentId}:{}),
                                line: task.line,
                                taskId: task.id,
                              })
                            }
                          >
                            {state.chat ? (
                              <MessageCircle size={13} />
                            ) : (
                              <FileText size={13} />
                            )}{" "}
                            {doc.title} ↗
                          </button>
                        )}
                      </div>
                      <TaskDates task={task} state={state} zone={zone} view={view} today={today} />
                      <label className="task-row-status" data-state={status}>
                        {statuses[status][1]}
                        <ChevronDown aria-hidden="true" size={12} />
                        <select
                          aria-label={
                            t("任务状态", "Task status") + " · " + task.title
                          }
                          value={status}
                          disabled={locked || task.duplicate}
                          onChange={(e) => {
                            const next = statusKeys.find(
                              (key) => key === e.target.value,
                            );
                            if (next) changeStatus(next);
                          }}
                        >
                          {statusKeys.map((key) => (
                            <option key={key} value={key}>
                              {statuses[key][1]}
                            </option>
                          ))}
                        </select>
                      </label>
                      <BranchActions tree={tree} b={b} />
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {!boardView && filtered.length > limit && (
            <button onClick={() => setLimit(limit + 100)}>
              {t("显示更多", "Show more")} · {limit}/{filtered.length}
            </button>
          )}
        </div>
      </div>
      {detail && (
        <ModalDialog
          className="task-detail-sheet"
          label={t("任务详情", "Task details")}
          busy={locked}
          onClose={() => dismiss.current?.()}
        >
          <TaskForm
              onRefresh={onRefresh}
            branch={
              currentBranch && !currentBranch.item.row.task.duplicate ? (
                <BranchFields tree={tree} b={currentBranch} />
              ) : undefined
            }
            onRemoveBranch={
              currentBranch?.item.row.document.personal &&
              (currentBranch.children.length ||
                currentBranch.lists.length ||
                currentBranch.parent)
                ? () => tree.action(currentBranch, "delete")
                : undefined
            }
            dismiss={dismiss}
            key={taskFormKey(detail.origin)}
            form={detail.form}
            showPlan={timeline}
            document={detail.origin.document}
            current={currentDetail}
            onOpenSource={() =>
              onOpen({
                path: detail.origin.document.path, ...(detail.origin.document.projectId ? {documentId:detail.origin.document.documentId}:{}),
                line: detail.origin.task.line,
                taskId: detail.origin.task.id,
              })
            }
            origin={detail.origin}
            onCalendar={onCalendar}
            onPatch={async (patch) => {
              if (
                currentBranch &&
                detail.origin.document.personal &&
                patch.occurrences?.length &&
                (currentBranch.lists.length || currentBranch.parent)
              ) {
                const next = {
                  ...tree.tree,
                  nodes: [
                    ...tree.tree.nodes,
                    ...patch.occurrences.map((c) => ({
                      id: JSON.stringify(["personal:" + c.id, c.id]),
                      parentId: currentBranch.parent?.id ?? null,
                      lists: currentBranch.lists,
                    })),
                  ],
                };
                await tree.commit(next, [
                  {
                    id: detail.origin.task.id,
                    expectedHash: patch.expectedHash,
                    content: patch.content,
                  },
                  ...patch.occurrences.map((c) => ({ ...c, expectedHash: "" })),
                ]);
              } else await onPatch(patch);
            }}
            busy={locked}
            onClose={closeDetail}
            onAskForHelp={(task) => {
              closeDetail();
              onAskForHelp(task);
            }}
          />
        </ModalDialog>
      )}
      {tree.panel && (
        <TreePanel
          key={tree.panel.mode}
          tree={tree}
          today={
            view === "today"
              ? today
              : view === "upcoming"
                ? addDays(today, 1)
                : ""
          }
          closeDetail={() => {
            if (!detail?.form.changed) closeDetail();
          }}
        />
      )}
    </section>
  );
}

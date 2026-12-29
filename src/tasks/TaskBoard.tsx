import type { TaskTree } from "./useTaskTree";
import { BranchNotes, BranchActions } from "./TaskTreeUI";
import { useEffect, useRef, useState } from "react";
import { ChevronDown, FileText, MessageCircle } from "lucide-react";
import TaskDates from "./TaskDates";
import {
  taskStatus,
  withStatus,
  type TaskDraft,
  type TaskStatus,
} from "../content/tasks";
import { statusItems, statusKeys } from "./progress";
import { translate as t } from "../i18n";
import type { PlanningSource, ProjectTask, taskViewState } from "./project";
import "./task-board.css";

type Item = { row: ProjectTask; state: ReturnType<typeof taskViewState> };

interface Props {
  rows: Item[];
  tree?: TaskTree;
  zone: string;
  locked: boolean;
  onEdit: (row: ProjectTask) => void;
  onOpen: (target: PlanningSource) => void;
  onMove: (row: ProjectTask, next: TaskDraft) => void;
}

export default function TaskBoard({
  rows,
  tree,
  zone,
  locked,
  onEdit,
  onOpen,
  onMove,
}: Props) {
  const drag = useRef<{
    row: ProjectTask;
    x: number;
    y: number;
    id: number;
    active: boolean;
  } | null>(null);
  const [ghost, setGhost] = useState<{ title: string; x: number; y: number }>();
  const suppressClick = useRef(false);
  function endDrag() {
    drag.current = null;
    setHover(null);
    setGhost(undefined);
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") endDrag();
    }
    window.addEventListener("blur", endDrag);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("blur", endDrag);
      window.removeEventListener("keydown", key);
    };
  }, []);
  useEffect(() => {
    if (locked) endDrag();
  }, [locked]);
  const [hover, setHover] = useState<TaskStatus | null>(null);
  const [limits, setLimits] = useState({ open: 50, active: 50, done: 50 });
  const [warning, setWarning] = useState("");
  const statuses = statusItems();
  const columns = statusKeys.map((key) => {
    const [Icon, name] = statuses[key];
    return [key, name, Icon] as const;
  });

  function move(row: ProjectTask, to: TaskStatus) {
    const { task, document: doc } = row;
    if (locked || task.duplicate || to === taskStatus(task)) return;
    // A refresh may finish during a drag. Only move its original version.
    if (
      !rows.some(
        ({ row: current }) =>
          current.document.documentId === doc.documentId &&
          current.document.hash === doc.hash &&
          current.task.id === task.id &&
          current.task.line === task.line &&
          !current.task.duplicate,
      )
    ) {
      setWarning(
        t(
          "任务已变化，请核对原文后重试。",
          "Task changed. Check its source and try again.",
        ),
      );
      return;
    }
    setWarning("");
    onMove(row, withStatus(task, to));
  }

  // Keep internal moves out of the native Finder drop bridge.
  function track(event: React.PointerEvent<HTMLDivElement>, commit = false) {
    const d = drag.current;
    if (!d || event.pointerId !== d.id) return;
    const { clientX: x, clientY: y } = event;
    if (x < 0 || x >= window.innerWidth || y < 0 || y >= window.innerHeight)
      return endDrag();
    if (!d.active && Math.hypot(x - d.x, y - d.y) < 5) {
      if (commit) endDrag();
      return;
    }
    d.active = suppressClick.current = true;
    const target = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>("[data-task-list]");
    if (target?.dataset.taskList && tree) {
      if (commit) {
        endDrag();
        const item = tree.get(d.row);
        if (item) tree.assign([item.id], target.dataset.taskList);
      } else {
        setHover(null);
        setGhost({
          title: t("加入清单", "Add to list") + " · " + d.row.task.title,
          x: x + 12,
          y: y + 10,
        });
      }
      return;
    }
    const lane = document
      .elementFromPoint(x, y)
      ?.closest<HTMLElement>(".task-lane");
    const status =
      lane && event.currentTarget.contains(lane)
        ? statusKeys.find(
            (k) => k === lane.dataset.status && k !== taskStatus(d.row.task),
          )
        : undefined;
    if (commit) {
      endDrag();
      if (status) move(d.row, status);
    } else {
      setHover(status ?? null);
      setGhost({
        title: d.row.task.title,
        x: Math.min(x + 12, window.innerWidth - 225),
        y: Math.min(y + 10, window.innerHeight - 54),
      });
    }
  }

  return (
    <>
      {warning && (
        <p role="alert" className="calendar-error">
          {warning}
        </p>
      )}
      {ghost && (
        <div
          className="task-drag-ghost"
          aria-hidden="true"
          style={{ left: ghost.x, top: ghost.y }}
        >
          {ghost.title}
        </div>
      )}
      <div
        className="task-board"
        onPointerMove={(e) => track(e)}
        onPointerUp={(e) => track(e, true)}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onClickCapture={(e) => {
          if (suppressClick.current && e.detail > 0) {
            e.preventDefault();
            e.stopPropagation();
            suppressClick.current = false;
          }
        }}
        onPointerDownCapture={() => {
          suppressClick.current = false;
        }}
      >
        {columns.map(([key, label, Icon]) => {
          const items = rows.filter(({ row }) => taskStatus(row.task) === key);
          return (
            <section
              key={key}
              className="task-lane"
              aria-label={label}
              data-status={key}
              data-target={hover === key}
            >
              <h3>
                <Icon size={15} />
                {label}
                <small>{items.length}</small>
              </h3>
              {!items.length && <p>{t("暂无任务", "No tasks")}</p>}
              {items.slice(0, limits[key]).map(({ row, state }) => {
                const { task, document: doc } = row;
                const disabled = locked || task.duplicate;
                return (
                  <article
                    key={[doc.documentId, task.id, task.line].join(":")}
                    className="task-card"
                    data-movable={!disabled}
                    data-dragging={
                      !!ghost &&
                      drag.current?.row.task.id === task.id &&
                      drag.current.row.document.documentId === doc.documentId
                    }
                    onDragStart={(e) => e.preventDefault()}
                    onPointerDown={(e) => {
                      const target = e.target as HTMLElement;
                      if (
                        drag.current ||
                        disabled ||
                        e.button !== 0 ||
                        target.closest("footer,.tr-meta,.tr-actions")
                      )
                        return;
                      drag.current = {
                        row,
                        x: e.clientX,
                        y: e.clientY,
                        id: e.pointerId,
                        active: false,
                      };
                      target.setPointerCapture?.(e.pointerId);
                    }}
                  >
                    <button
                      type="button"
                      className="task-card-title"
                      disabled={disabled}
                      onClick={() => onEdit(row)}
                    >
                      {task.title}
                    </button>
                    {task.duplicate && (
                      <small>
                        {t(
                          "ID 重复，请核对原文",
                          "Duplicate ID. Check source.",
                        )}
                      </small>
                    )}
                    {tree && <BranchNotes tree={tree} b={tree.get(row)!} />}
                    <TaskDates task={task} state={state} zone={zone} />
                    <footer>
                      {doc.personal ? (
                        <span className="task-personal-mark">
                          {state.chat
                            ? t("来自问答", "From conversations")
                            : t("个人任务", "Personal task")}
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="task-card-source"
                          title={
                            t("打开原文", "Open source document") +
                            " · " +
                            doc.path
                          }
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
                          )}
                          <span>{doc.title}</span>
                        </button>
                      )}
                      {tree && <BranchActions tree={tree} b={tree.get(row)!} />}
                      <label className="task-card-move">
                        {t("移动", "Move")}
                        <ChevronDown size={13} />
                        <select
                          value=""
                          disabled={disabled}
                          aria-label={
                            t("移动任务", "Move task") + " · " + task.title
                          }
                          onChange={(event) => {
                            const to = columns.find(
                              ([status]) => status === event.target.value,
                            );
                            if (to) move(row, to[0]);
                          }}
                        >
                          <option disabled value="">
                            {t("移至…", "Move to…")}
                          </option>
                          {columns.map(
                            ([status, name]) =>
                              status !== key && (
                                <option key={status} value={status}>
                                  {name}
                                </option>
                              ),
                          )}
                        </select>
                      </label>
                    </footer>
                  </article>
                );
              })}
              {items.length > limits[key] && (
                <button
                  type="button"
                  className="task-inline-action"
                  onClick={() =>
                    setLimits({ ...limits, [key]: limits[key] + 50 })
                  }
                >
                  {t("显示更多", "Show more")} · {limits[key]}/{items.length}
                </button>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}

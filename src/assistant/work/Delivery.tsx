import { useEffect, useRef, useState } from "react";
import { CornerDownRight, ArrowUp, Pencil, X } from "lucide-react";
import { translate as t } from "../../i18n";
import { modelChoice, workApi, type WorkInput } from "./api";
import type { WorkController } from "./useWork";
import { errorMessage } from "./useWork";
import { processing, threadId, type QueuedGoal } from "./workThreads";

type Message = Omit<WorkInput, "zone" | "parentId">;

// Keep queued messages as text only. No file tokens, research services,
// elevated grants, or implicit retries travel with a queued message.
export function useDelivery(
  work: WorkController,
  message: Message,
  ready: boolean,
  report: (e: string) => void,
  clear: () => void,
) {
  const current = work.current;
  const id = current ? threadId(current) : "";
  const running = processing(current);
  const pin = JSON.stringify([
    message.destination ?? null,
    !!message.builtInOnly,
  ]);
  const busy = useRef(false);
  const [queue, setQueue] = useState<QueuedGoal[]>(
    () => (id && work.queues.current.get(id)) || [],
  );
  const store = (next: QueuedGoal[]) => {
    if (next.length) work.queues.current.set(id, next);
    else work.queues.current.delete(id);
    setQueue(next);
  };
  const canQueue =
    ready &&
    !!current &&
    !current.external &&
    !message.web &&
    !message.skillId &&
    !message.full &&
    !message.computerFull &&
    !message.builtInOnly &&
    !message.context &&
    !message.files.length &&
    !message.research;
  function append() {
    if (!canQueue || !current) {
      report(
        t(
          "排队仅支持普通文字。请先取消附加材料、检索和自动授权。",
          "Only plain text can queue. Remove sources, search and elevated access first.",
        ),
      );
      return;
    }
    if (queue.length >= 8) {
      report(
        t(
          "队列已满。请先处理已有消息。",
          "Queue full. Review earlier messages first.",
        ),
      );
      return;
    }
    store([
      ...queue,
      {
        goal: message.goal,
        readOnly: message.readOnly,
        destination: pin,
        after: current.id,
      },
    ]);
    clear();
  }
  const safe =
    !!current &&
    !current.external &&
    !message.computerFull &&
    !message.builtInOnly &&
    !message.full &&
    !work.access.error &&
    !work.access.active.includes(id) &&
    !current.items.some((i) => i.state === "uncertain");
  const canSteer = (q: QueuedGoal) =>
    safe &&
    current?.status === "running" &&
    q.after === current.id &&
    q.destination === pin;
  const mayAdvance =
    safe &&
    current?.status === "done" &&
    !["partial", "unverified", "stopped"].includes(current.outcome ?? "") &&
    !current.error &&
    queue[0]?.after === current.id &&
    queue[0]?.destination === pin;
  async function deliver(queued?: QueuedGoal, steer = false) {
    const permitted = queued ? (steer ? canSteer(queued) : mayAdvance) : ready;
    if (busy.current || work.starting || !permitted) return;
    busy.current = true;
    work.setStarting(true);
    report("");
    try {
      const input: Message = queued
        ? {
            goal: queued.goal,
            locale: message.locale,
            context: "",
            files: [],
            web: false,
            readOnly: queued.readOnly,
            full: false,
            auto: [],
            ...(message.destination
              ? { destination: modelChoice(message.destination) }
              : {}),
          }
        : message;
      if (current && processing(current)) {
        const interrupted = await workApi.control(current.id, "stop");
        work.accept(interrupted);
        void work.access.check();
        if (
          interrupted.status !== "stopped" ||
          interrupted.receipts?.some(
            (r) => r.state === "unknown" || r.state === "pending",
          ) ||
          interrupted.items.some((i) => i.state === "uncertain")
        ) {
          throw Error(
            t(
              "请先核对本轮操作，再发送新要求。",
              "Check the current operation before continuing.",
            ),
          );
        }
      }
      const next = { ...input };
      if (current && processing(current)) {
        delete next.computerFull;
        next.full = false;
        next.auto = [];
      }
      const result = await workApi.create({
        ...next,
        ...(current && !current.external ? { parentId: current.id } : {}),
        zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      work.accept(result);
      if (queued) {
        store(
          queue
            .filter((q) => q !== queued)
            .map((q) => ({
              ...q,
              after: q.after === current?.id ? result.id : "",
            })),
        );
      } else {
        clear();
      }
      if (!current || threadId(result) !== id) work.select(threadId(result));
      if (input.computerFull || work.access.active.length)
        void work.access.check();
    } catch (e) {
      if (queued) store(queue.map((q) => ({ ...q, after: "" })));
      report(errorMessage(e));
      if (message.computerFull) void work.access.check();
      if (current) void work.refresh();
    } finally {
      work.setStarting(false);
      busy.current = false;
    }
  }
  useEffect(() => {
    if (!mayAdvance || work.starting) return;
    // Allow a user to cancel or edit a queued turn before dispatch.
    const timer = window.setInterval(() => {
      if (
        !document.hidden &&
        document.hasFocus() &&
        !document.querySelector('[role="dialog"]')
      )
        void deliver(queue[0]);
    }, 450);
    return () => window.clearInterval(timer);
  }, [mayAdvance, queue, work.starting]);
  return {
    send: () => void deliver(),
    append,
    canSteer,
    steer: (q: QueuedGoal) => void deliver(q, true),
    canQueue,
    running,
    queue,
    store,
    mayAdvance,
  };
}

export function Queue({
  delivery,
  onEdit,
  dirty,
  locked,
}: {
  delivery: ReturnType<typeof useDelivery>;
  onEdit: (text: string, readOnly: boolean) => void;
  dirty: boolean;
  locked: boolean;
}) {
  const { queue, store, running, mayAdvance } = delivery;
  if (!queue.length) return null;
  return (
    <div className="work-queue">
      <small>
        {(running && delivery.canSteer(queue[0])) || mayAdvance
          ? t(
              "已排队 · 本轮成功后在此窗口继续",
              "Queued · runs here after success",
            )
          : t("排队已暂停 · 点编辑可继续", "Queue paused · edit to continue")}
      </small>
      {queue.map((q, i) => {
        const rest = queue.filter((_, n) => n !== i);
        return (
          <div className="work-queue-item" key={i}>
            <CornerDownRight size={14} />
            <span title={q.goal}>{q.goal}</span>
            {delivery.canSteer(q) && (
              <button
                disabled={locked}
                aria-label={
                  t("改为立即执行", "Run queued message now") + " " + (i + 1)
                }
                title={t(
                  "停止本轮，改为执行此消息",
                  "Stop this turn and run this message instead",
                )}
                onClick={() => delivery.steer(q)}
              >
                <ArrowUp size={14} />
              </button>
            )}
            <button
              disabled={locked || dirty}
              aria-label={
                t("编辑排队消息", "Edit queued message") + " " + (i + 1)
              }
              title={
                dirty
                  ? t(
                      "请先处理输入框中的草稿",
                      "Handle the current draft first",
                    )
                  : t("放回输入框", "Move to input")
              }
              onClick={() => {
                store(rest.map((x) => ({ ...x, after: "" })));
                onEdit(q.goal, q.readOnly);
              }}
            >
              <Pencil size={14} />
            </button>
            <button
              disabled={locked}
              aria-label={t("取消排队", "Remove from queue") + " " + (i + 1)}
              onClick={() => store(rest)}
            >
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

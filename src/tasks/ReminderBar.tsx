import { useEffect, useState } from "react";
import { Bell, Clock3, X } from "lucide-react";
import { invoke } from "../platform/ipc";
import { translate as t } from "../i18n";
import { dueReminder } from "./recurrence";

const seenKey = "inkstone:reminders-seen-v1";
const pendingKey = "inkstone:reminders-pending-v1";
type Reminder = NonNullable<ReturnType<typeof dueReminder>>;

// Only anonymous occurrence keys and snooze times persist. Titles are always
// re-read from the authoritative task list, including after a restart.
function read(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
function restore() {
  const seen = read(seenKey),
    pending = read(pendingKey);
  return {
    seen: new Set<string>(
      Array.isArray(seen) ? seen.filter((id) => typeof id === "string") : [],
    ),
    pending: (pending && typeof pending === "object" && !Array.isArray(pending)
      ? pending
      : {}) as Record<string, number>,
  };
}
function persist(queue: ReturnType<typeof restore>) {
  try {
    localStorage.setItem(seenKey, JSON.stringify([...queue.seen].slice(-2048)));
    localStorage.setItem(pendingKey, JSON.stringify(queue.pending));
  } catch {
    /* In-memory handling still works when storage is unavailable. */
  }
}

export default function ReminderBar({
  open,
  enabled,
}: {
  open: (id: string) => Promise<boolean> | boolean | void;
  enabled: boolean;
}) {
  const [queue] = useState(restore);
  const [items, setItems] = useState<Reminder[]>([]);
  const [opening, setOpening] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setItems([]);
      return;
    }
    let live = true,
      running = false,
      refresh = false;
    const check = async () => {
      if (document.hidden) return;
      if (running) {
        refresh = true;
        return;
      }
      running = true;
      try {
        const rows = await invoke("personal_task_list", { reminders: true });
        if (!live || document.hidden || !Array.isArray(rows)) return;
        const now = new Date();
        const next: Record<string, number> = {},
          hits: Reminder[] = [];
        for (const row of rows) {
          const item = dueReminder(row.content, now, queue.pending);
          if (!item || queue.seen.has(item.id) || Object.hasOwn(next, item.id))
            continue;
          const until = Number(queue.pending[item.id]) || 0;
          next[item.id] = until;
          if (until <= now.getTime()) hits.push(item);
        }
        // Deleted, completed, disabled or rescheduled tasks leave the queue.
        if (JSON.stringify(queue.pending) !== JSON.stringify(next)) {
          queue.pending = next;
          persist(queue);
        }
        setItems(hits);
      } catch {
        /* retry after unlock or wake */
      } finally {
        running = false;
        if (live && refresh) {
          refresh = false;
          void check();
        }
      }
    };
    const timer = setInterval(check, 60000);
    const initial = setTimeout(check, 3000);
    window.addEventListener("focus", check);
    window.addEventListener("inkstone:personal-tasks-changed", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      clearTimeout(initial);
      clearInterval(timer);
      window.removeEventListener("focus", check);
      window.removeEventListener("inkstone:personal-tasks-changed", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [enabled, queue]);
  function handle(id: string, snooze = false) {
    if (snooze) queue.pending[id] = Date.now() + 600000;
    else {
      queue.seen.add(id);
      delete queue.pending[id];
    }
    setItems((old) => old.filter((item) => item.id !== id));
    persist(queue);
    setFailed(false);
  }
  async function go(item: Reminder) {
    setOpening(item.id);
    setFailed(false);
    try {
      if ((await open(item.taskId)) !== false) handle(item.id);
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setOpening("");
    }
  }

  return items.length && enabled ? (
    <section
      className="task-reminder-toast"
      aria-label={t("个人任务提醒", "Task reminders")}
    >
      <strong role="status">
        <Bell size={15} />
        {t(items.length + " 项待处理", items.length + " pending")}
      </strong>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              title={item.title}
              disabled={!!opening}
              onClick={() => void go(item)}
            >
              {item.title}
            </button>
            <button
              type="button"
              title={t("10 分钟后提醒", "Remind in 10 minutes")}
              aria-label={
                t("10 分钟后提醒 ", "Remind in 10 minutes · ") + item.title
              }
              disabled={!!opening}
              onClick={() => handle(item.id, true)}
            >
              <Clock3 size={15} />
            </button>
            <button
              type="button"
              title={t("关闭提醒", "Dismiss reminder")}
              aria-label={t("关闭提醒 ", "Dismiss reminder · ") + item.title}
              disabled={!!opening}
              onClick={() => handle(item.id)}
            >
              <X size={15} />
            </button>
          </li>
        ))}
      </ul>
      {failed && (
        <small role="alert">
          {t("暂时无法打开，请重试。", "Couldn’t open this task. Try again.")}
        </small>
      )}
    </section>
  ) : null;
}

import { useState, useEffect } from "react";
import { invoke, type Recipe, type Grant } from "../../platform/ipc";
import { BookMarked, Plus, AlarmClock, MoreHorizontal } from "lucide-react";
import WorkDialog from "./WorkDialog";
import { translate as t } from "../../i18n";
import type { Run } from "./api";
import { errorMessage, type WorkController } from "./useWork";
import "./recipes.css";

const signal = "inkstone-recipes-changed";
export function suggestion(run?: Run): Recipe {
  const kinds = new Set(run?.items.map((i) => i.kind));
  const steps = [
    t(
      "核对各资料的来源、日期与最新更正。区分已确认事实和待核实事项。",
      "Check sources, dates and corrections. Separate confirmed facts from open questions.",
    ),
  ];
  const types = new Set(
    run?.evidence?.map((e) =>
      e.bookId
        ? t("书摘", "book excerpt")
        : e.page
          ? t("PDF 页", "PDF page")
          : e.url
            ? t("公开链接", "public link")
            : t("文档或选段", "document or excerpt"),
    ),
  );
  if (types.size)
    steps.unshift(
      t("所需材料", "Sources to choose") + " · " + [...types].join(" / "),
    );
  if (kinds.has("task"))
    steps.push(
      t(
        "提取明确由我负责的未完成事项，列出任务和截止日。",
        "Identify my open tasks and deadlines.",
      ),
    );
  if (kinds.has("event"))
    steps.push(
      t(
        "核对起止时间、地点与冲突，拟定日程。",
        "Verify times, locations and conflicts. Propose events.",
      ),
    );
  if (kinds.has("desktop"))
    steps.push(
      t(
        "整理一份可在文本编辑中继续修改的草稿。",
        "Prepare an editable TextEdit draft.",
      ),
    );
  return {
    id: crypto.randomUUID(),
    name: "",
    steps: steps.join("\n"),
    format: kinds.has("report")
      ? t(
          "按结论、依据和待办整理为 Markdown 报告。",
          "Markdown report with conclusions, sources and next actions.",
        )
      : t("分项列出结论和对应的出处。", "List findings with sources."),
    share: [],
    remindAt: null,
  };
}
function timeField(time: number | null) {
  if (!time) return "";
  const d = new Date(time);
  return new Date(time - d.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function Form({ initial, close }: { initial: Recipe; close: () => void }) {
  const [r, change] = useState(initial);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [deleting, confirm] = useState(false);
  const [grants, connections] = useState<Grant[]>([]);
  useEffect(() => {
    void invoke("external_grants")
      .then((all) =>
        connections(
          all.filter((g) => g.work && (!g.expires || g.expires > Date.now())),
        ),
      )
      .catch(() => {});
  }, []);
  const unresolved = r.share.some(
    (id) => !grants.some((grant) => grant.id === id),
  );
  async function save(remove = false) {
    if (busy || (!remove && unresolved)) return;
    setBusy(true);
    setError("");
    try {
      await invoke(
        "work_recipes",
        remove
          ? { remove: r.id }
          : {
              save: {
                ...r,
                name: r.name.trim(),
                steps: r.steps.trim(),
                format: r.format.trim(),
              },
            },
      );
      window.dispatchEvent(new Event(signal));
      close();
    } catch (e) {
      setBusy(false);
      setError(errorMessage(e));
    }
  }
  return (
    <WorkDialog
      title={
        initial.name
          ? t("编辑工作模板", "Edit template")
          : t("保存为工作模板", "Save as template")
      }
      close={close}
      busy={busy}
    >
      <p>
        {t(
          "只保存下方填写的内容。下次使用时重新选材料，不沿用授权。",
          "Only these fields are saved. Choose fresh sources and permissions on each use.",
        )}
      </p>
      <label>
        {t("名称", "Name")}
        <input
          value={r.name}
          maxLength={60}
          placeholder={t("例如，版本评审", "e.g. Release review")}
          onChange={(e) => change({ ...r, name: e.target.value })}
        />
      </label>
      <label>
        {t("执行步骤", "Steps")}
        <textarea
          rows={4}
          value={r.steps}
          maxLength={2400}
          onChange={(e) => change({ ...r, steps: e.target.value })}
        />
      </label>
      <label>
        {t("交付格式", "Output format")}
        <textarea
          rows={2}
          value={r.format}
          maxLength={500}
          onChange={(e) => change({ ...r, format: e.target.value })}
        />
      </label>
      <label>
        {t("下次在工作页提醒我（可选）", "Remind me in Work (optional)")}
        <input
          type="datetime-local"
          value={timeField(r.remindAt)}
          onChange={(e) =>
            change({ ...r, remindAt: Date.parse(e.target.value) || null })
          }
        />
      </label>
      {!!r.share.length && (
        <div className="recipe-sharing">
          <p role="status">
            {unresolved
              ? t(
                  "尚未核实全部共享连接。请稍候，或取消共享后保存。",
                  "Some connections are unverified. Wait or stop sharing before saving.",
                )
              : t(
                  "保存后，以下连接可读取修改过的内容。",
                  "These connections will see your edits when you save.",
                )}
            {" "}
            {grants.filter((g) => r.share.includes(g.id)).map((g) => g.name).join(" · ")}
          </p>
          <button disabled={busy} onClick={() => change({ ...r, share: [] })}>
            {t("取消全部共享", "Stop sharing with all")}
          </button>
        </div>
      )}
      {!!grants.length && (
        <details>
          <summary>
            {t("允许指定连接读取和试用模板", "Share with selected connections")}{" "}
            · {r.share.length}
          </summary>
          <p>
            {t(
              "这些连接可读取模板名称、步骤和格式。请移除隐私内容。",
              "These connections can read the name, steps and format. Remove private details.",
            )}
          </p>
          {grants.map((g) => (
            <label className="recipe-grant" key={g.id}>
              <input
                type="checkbox"
                checked={r.share.includes(g.id)}
                onChange={(e) =>
                  change({
                    ...r,
                    share: e.target.checked
                      ? [...r.share, g.id]
                      : r.share.filter((id) => id !== g.id),
                  })
                }
              />
              {g.name} · {g.space} · {g.id.slice(-8)}
            </label>
          ))}
        </details>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="work-buttons work-end">
        {initial.name && (
          <button
            disabled={busy}
            onClick={() => (deleting ? void save(true) : confirm(true))}
          >
            {deleting
              ? t("确定删除模板", "Confirm deletion")
              : t("删除模板", "Delete template")}
          </button>
        )}
        <button
          className="work-primary"
          disabled={
            busy || unresolved || !r.name.trim() || !r.steps.trim() || !r.format.trim()
          }
          onClick={() => void save()}
        >
          {t("保存模板", "Save template")}
        </button>
      </div>
    </WorkDialog>
  );
}
export function SaveRecipe({ run }: { run: Run }) {
  const [r, set] = useState<Recipe>();
  return (
    <>
      <button onClick={() => set(suggestion(run))}>
        <BookMarked size={14} />
        {t("存为模板", "Save as template")}
      </button>
      {r && <Form initial={r} close={() => set(undefined)} />}
    </>
  );
}
export function Recipes({ work }: { work: WorkController }) {
  const [list, put] = useState<Recipe[]>([]),
    [editing, edit] = useState<Recipe>(),
    [now, clock] = useState(Date.now()),
    [error, fail] = useState("");
  useEffect(() => {
    let live = true;
    const load = () => {
      void invoke("work_recipes", {}).then(
        (rows) => {
          if (live && Array.isArray(rows)) {
            put(rows);
            clock(Date.now());
            fail("");
          }
        },
        (e) => {
          if (live) fail(errorMessage(e));
        },
      );
    };
    load();
    window.addEventListener(signal, load);
    return () => {
      live = false;
      window.removeEventListener(signal, load);
    };
  }, []);
  useEffect(() => {
    const next = Math.min(
      ...list.map((r) =>
        r.remindAt && r.remindAt > now ? r.remindAt : Infinity,
      ),
    );
    if (!isFinite(next)) return;
    const timer = setTimeout(
      () => clock(Date.now()),
      Math.max(0, Math.min(2147483647, next - Date.now() + 10)),
    );
    return () => clearTimeout(timer);
  }, [list, now]);
  async function dismiss(r: Recipe) {
    if (r.remindAt == null) return;
    try {
      await invoke("work_recipes", { dismiss: [r.id, r.remindAt] });
      window.dispatchEvent(new Event(signal));
    } catch (e) {
      fail(errorMessage(e));
    }
  }
  return (
    <div className="work-recipes">
      {list.map((r) => (
        <div className="recipe-row" key={r.id}>
          <button
            disabled={work.starting}
            title={r.steps}
            onClick={() => work.compose({ goal: r.steps + "\n\n" + r.format })}
          >
            <BookMarked size={14} />
            <span>{r.name}</span>
          </button>
          <button
            aria-label={t("编辑", "Edit") + " " + r.name}
            onClick={() => edit(r)}
          >
            <MoreHorizontal size={14} />
          </button>
          {!!r.remindAt && r.remindAt <= now && (
            <button className="recipe-due" onClick={() => void dismiss(r)}>
              <AlarmClock size={14} />
              {t("提醒已到 · 知道了", "Reminder due · Dismiss")}
            </button>
          )}
        </div>
      ))}
      <button onClick={() => edit(suggestion())}>
        <Plus size={15} />
        {t("新建模板", "New template")}
      </button>
      {editing && <Form initial={editing} close={() => edit(undefined)} />}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

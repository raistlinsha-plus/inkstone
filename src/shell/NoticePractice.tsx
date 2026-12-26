import {createPortal} from "react-dom";
import { useRef, useState } from "react";
import type { LibraryProject } from "../library";
import { X } from "lucide-react";
import { appendTrackedTasks } from "../content/tasks";
import { useLocale, systemMessage } from "../i18n";
import ModalDialog from "../ModalDialog";
import "./notice-practice.css";

type Props = {
  spaces: LibraryProject[];
  initialProject: string;
  close: () => void;
  save: (projectId: string, title: string, text: string) => Promise<void>;
};

export default function NoticePractice({
  spaces,
  initialProject,
  close,
  save,
}: Props) {
  const { t } = useLocale();
  // A catalogue refresh must not redirect a prepared note to another space.
  const [projectId, setProjectId] = useState(initialProject);
  const destination = spaces.find((p) => !p.archived && p.id === projectId);
  const [source, setSource] = useState<number>();
  const [revised, setRevised] = useState(false);
  const defaultTask = t("把新的集合时间和地点发给摄影师","Send the new time and meeting point to the photographer");
  const [task, setTask] = useState(defaultTask);
  const [confirmExit, setConfirmExit] = useState(false);
  const changed = revised || task !== defaultTask;
  function requestExit() {
    if (saving.current) return;
    if (changed) setConfirmExit(true);
    else close();
  }
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const title = t("周末拍摄集合安排", "Weekend photo shoot");
  const before = t(
    "周六 14:00 在灯塔集合。",
    "Meet at the lighthouse on Saturday at 14:00.",
  );
  const after = t(
    "周六 15:30 在东门集合。",
    "Meet at the east gate on Saturday at 15:30.",
  );
  const unchanged = t(
    "18:00 一起吃晚饭，周一前交稿。",
    "Dinner at 18:00. Submit photos by Monday.",
  );
  const notices = [
    {
      date: t("周二 · 拍摄通知（虚构）", "Tuesday · Shoot (fictional)"),
      text: before + " " + unchanged,
    },
    {
      date: t("周五 · 变更通知（虚构）", "Friday · Update (fictional)"),
      text: after + " " + t("其余安排不变。", "All other plans stay the same."),
    },
  ];
  const heading = t("双通知练习", "Compare two notices");
  async function submit() {
    if (saving.current || !revised || !task.trim() || !destination) return;
    saving.current = true;
    setBusy(true);
    setError("");
    try {
      const body = [
        "# " + title,
        after + " " + unchanged,
        "## " + t("核对依据（练习资料）", "Sources (practice material)"),
        ...notices.map((n) => "> " + n.date + " · " + n.text),
        "## " + t("下一步", "Next step"),
      ].join("\n\n");
      const content = appendTrackedTasks(body, [
        { id: crypto.randomUUID(), title: task.trim() },
      ]);
      await save(destination.id, title + ".md", content);
    } catch (e) {
      setError(systemMessage(e instanceof Error ? e.message : String(e)));
      saving.current = false;
      setBusy(false);
    }
  }
  return (
    <ModalDialog
      className="notice-practice"
      label={heading}
      busy={busy}
      onClose={requestExit}
      dismissOnBackdrop={false}
    >
      {confirmExit && createPortal(
        <ModalDialog label={t("放弃本次练习？","Discard this practice?")} onClose={() => setConfirmExit(false)} dismissOnBackdrop={false}>
          <h2>{t("放弃本次练习？","Discard this practice?")}</h2>
          <p>{t("修订和任务尚未保存。放弃后不会创建笔记，当前修改将丢失。","Your edits and task are unsaved. Discarding loses these changes without creating a note.")}</p>
          <div className="modal-actions">
            <button type="button" className="button" data-autofocus onClick={() => setConfirmExit(false)}>{t("继续练习","Keep practicing")}</button>
            <button type="button" className="button danger" onClick={close}>{t("放弃练习","Discard practice")}</button>
          </div>
        </ModalDialog>, document.body)}
      <div
        className="modal-heading"
        data-workspace-dirty={changed || undefined}
        data-workspace-busy={busy || undefined}
      >
        <h2>{heading}</h2>
        <button
          className="icon-button"
          onClick={requestExit}
          disabled={busy}
          aria-label={t("关闭练习", "Close practice")}
        >
          <X size={17} />
        </button>
      </div>
      <p>
        {t(
          "离线示例，不调用模型。关闭练习会丢弃未保存的内容。",
          "Offline practice without a model. Closing discards unsaved edits.",
        )}
      </p>
      <h3>
        {t(
          "1 · 周末拍摄改了安排。哪条通知能确认集合地点？",
          "1 · Plans changed. Which notice confirms the meeting point?",
        )}
      </h3>
      <div className="notice-sources">
        {notices.map((n, i) => (
          <button
            key={i}
            type="button"
            aria-pressed={source === i}
            disabled={busy}
            onClick={() => {
              if (source !== i) {
                setSource(i);
                setRevised(false);
                setError("");
              }
            }}
          >
            <strong>{n.date}</strong>
            {n.text}
          </button>
        ))}
      </div>
      <p role="status">
        {source === 0 &&
          t(
            "这是最初的安排。再看看周五的变更。",
            "This is the original plan. Check Friday’s update.",
          )}
        {source === 1 &&
          t(
            "周五更新了时间和地点，晚饭时间和交稿截止日不变。",
            "Friday changed the time and gate. Dinner and the deadline stay the same.",
          )}
      </p>
      {source === 1 && (
        <>
          <h3>{t("2 · 修订集合安排", "2 · Revise the plan")}</h3>
          <div className="notice-revision">
            {!revised && <del>{before}</del>}
            <p>
              <ins>{after}</ins> {unchanged}
            </p>
          </div>
          <button
            className="button small"
            disabled={busy}
            onClick={() => setRevised(!revised)}
          >
            {revised
              ? t("撤销修订", "Undo revision")
              : t("应用这处修订", "Apply revision")}
          </button>
        </>
      )}
      {revised && (
        <>
          <label>
            <strong>{t("3 · 记一条跟踪任务", "3 · Add a tracked task")}</strong>
            <input
              maxLength={160}
              disabled={busy}
              value={task}
              onChange={(e) => {
                setTask(e.target.value);
                setError("");
              }}
            />
          </label>
          <label className="practice-destination">
            <strong>{t("保存到空间", "Save to space")}</strong>
            <select
              disabled={busy}
              value={destination?.id ?? ""}
              onChange={(e) => {
                setProjectId(e.target.value);
                setError("");
              }}
            >
              {!destination && (
                <option value="" disabled>
                  {t("请选择空间", "Choose a space")}
                </option>
              )}
              {spaces
                .filter((p) => !p.archived)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
          </label>
          {destination ? (
            <p>
              <strong>{destination.title} · {title}.md</strong><br/>
              {t("将在此空间写入 1 篇笔记和 1 项任务。","This creates one note and one task in this space.")}
              {t(
                "新笔记将保留两条通知和任务，不设置提醒。",
                "The new note includes both notices and a task without a reminder.",
              )}
            </p>
          ) : (
            <p role="alert">
              {t(
                "原空间已不可用，请重新选择保存位置。",
                "This space is unavailable. Choose another destination.",
              )}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="modal-actions">
            <button
              className="button primary"
              disabled={busy || !task.trim() || !destination}
              onClick={() => void submit()}
            >
              {busy
                ? t("正在保存…", "Saving…")
                : t("保存为新笔记并打开", "Save and open new note")}
            </button>
          </div>
        </>
      )}
    </ModalDialog>
  );
}

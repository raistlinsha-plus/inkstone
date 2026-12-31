import { useState } from "react";
import { translate as t } from "../../i18n";
import CopyTextButton from "../../CopyTextButton";
import { type Run, workApi } from "./api";
import { kindLabel } from "./WorkComposer";
import WorkDialog from "./WorkDialog";
import { errorMessage } from "./useWork";

export default function ItemPreview({
  run,
  index,
  close,
  update,
}: {
  run: Run;
  index: number;
  close: () => void;
  update: (run: Run) => void;
}) {
  const original = run.items[index];
  const [item, setItem] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const editable =
    run.status === "review" && item.state === "pending" && !run.external;
  const event = item.kind === "event";
  const changed =
    original.title !== item.title ||
    original.start !== item.start ||
    original.end !== item.end ||
    original.body !== item.body;
  const valid =
    !!item.title.trim() &&
    Array.from(item.title).length <= 120 &&
    (!event || (item.start && item.end && item.start < item.end)) &&
    (item.kind === "task" || event || !!item.body.trim()) &&
    Array.from(item.body).length <=
      (event ? 2000 : item.kind === "desktop" ? 10000 : 60000);
  async function save() {
    setBusy(true);
    setError("");
    try {
      update(await workApi.edit(run, index, item));
      close();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <WorkDialog title={kindLabel(item.kind)} close={close} busy={busy}>
      <label data-workspace-dirty={changed}>
        {t("标题", "Title")}
        <input
          readOnly={!editable}
          disabled={busy}
          value={item.title}
          onChange={(e) => setItem({ ...item, title: e.target.value })}
        />
      </label>
      {(event || item.kind === "task") && (
        <div className="work-buttons">
          <label>
            {event ? t("开始", "Starts") : t("截止日期", "Due date")}
            <input
              type={event ? "datetime-local" : "date"}
              readOnly={!editable}
              disabled={busy}
              value={item.start}
              onChange={(e) => setItem({ ...item, start: e.target.value })}
            />
          </label>
          {event && (
            <label>
              {t("结束", "Ends")}
              <input
                type="datetime-local"
                readOnly={!editable}
                disabled={busy}
                value={item.end}
                onChange={(e) => setItem({ ...item, end: e.target.value })}
              />
            </label>
          )}
        </div>
      )}
      {item.kind !== "task" && (editable || item.body) && (
        <label>
          {t("内容", "Content")}
          <textarea
            rows={9}
            readOnly={!editable}
            disabled={busy}
            value={item.body}
            onChange={(e) => setItem({ ...item, body: e.target.value })}
          />
        </label>
      )}
      {editable && (
        <p>
          {valid
            ? t(
                "保存只会更新草稿，写入前还需确认。",
                "Saving updates this draft. Applying still requires confirmation.",
              )
            : t(
                "请检查标题、内容长度和起止时间。",
                "Check the title, content length and dates.",
              )}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="work-buttons work-end">
        <CopyTextButton
          showText
          text={item.body || item.title}
          label={t("复制内容", "Copy content")}
        />
        <button disabled={busy} onClick={close}>
          {changed
            ? t("放弃修改", "Discard changes")
            : t("关闭预览", "Close preview")}
        </button>
        {editable && (
          <button
            className="work-primary"
            disabled={busy || !changed || !valid}
            onClick={() => void save()}
          >
            {t("保存修改", "Save changes")}
          </button>
        )}
      </div>
    </WorkDialog>
  );
}

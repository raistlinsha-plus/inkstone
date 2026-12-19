import { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { CalendarSync, X } from "lucide-react";
import { scopeLabels, type Scope } from "../calendar/repeatRules";
import type { CalendarDocument } from "../content/calendar";
import type { CalendarPatch } from "../calendar/ProjectCalendar";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import {
  dates,
  previewMove,
  rescheduleRequest,
  type Request,
} from "./reschedule";
import "./series-move.css";
export class RescheduleCancelled extends Error {}
type Prompt = {
  req: Request;
  resolve: (patch: CalendarPatch) => void;
  cancel: () => void;
};
export function useSeriesMove(
  documents: CalendarDocument[],
  commit: (patch: CalendarPatch) => Promise<void>,
) {
  const [prompt, setPrompt] = useState<Prompt>();
  const waiting = useRef<Prompt | undefined>(undefined);
  useEffect(
    () => () => {
      waiting.current?.cancel();
    },
    [],
  );
  async function onPatch(patch: CalendarPatch) {
    const req = rescheduleRequest(documents, patch);
    if (!req) return commit(patch);
    const selected = await new Promise<CalendarPatch>((resolve, reject) => {
      const cancel = () => reject(new RescheduleCancelled());
      waiting.current = { req, resolve, cancel };
      setPrompt(waiting.current);
    }).finally(() => {
      waiting.current = undefined;
      setPrompt(undefined);
    });
    return commit(selected);
  }
  const dialog = prompt
    ? createPortal(<SeriesDialog {...prompt} />, document.body)
    : null;
  return { onPatch, dialog };
}
function SeriesDialog({ req, resolve, cancel }: Prompt) {
  const [scope, setScope] = useState<Scope>("one");
  const [linked, setLinked] = useState(false);
  const preview = useMemo(() => {
    try {
      return previewMove(req, scope, linked);
    } catch (e) {
      return e instanceof Error ? e : new Error(String(e));
    }
  }, [req, scope, linked]);
  const name = t("调整重复任务", "Reschedule recurring task");
  const old = dates(req.before, req.source.content);
  const labels = [
    t("计划", "Plan"),
    t("截止", "Due"),
    t("执行", "Time"),
    t("跟进", "Follow-up"),
    t("提醒", "Reminder"),
  ];
  const now =
    preview instanceof Error
      ? old
      : dates(preview.current, preview.result.content);
  return (
    <ModalDialog label={name} className="series-move" onClose={cancel}>
      <header>
        <CalendarSync size={18} />
        <strong>{name}</strong>
        <button type="button" aria-label={t("关闭", "Close")} onClick={cancel}>
          <X size={16} />
        </button>
      </header>
      <p>
        {req.after.title} · {t("第 " + req.n + " 次", "Occurrence " + req.n)}
      </p>
      <div className="series-choices">
        {(Object.keys(scopeLabels()) as Scope[]).map((key) => (
          <button
            type="button"
            aria-pressed={scope === key}
            key={key}
            onClick={() => setScope(key)}
          >
            {scopeLabels()[key]}
          </button>
        ))}
      </div>
      {req.linkable && (
        <label>
          <input
            type="checkbox"
            checked={linked}
            onChange={(e) => setLinked(e.target.checked)}
          />
          {t(
            "其他日期同步" +
              (req.common < 0 ? "提前" : "推迟") +
              " " +
              Math.abs(req.common) +
              " 天",
            "Shift other dates by " + req.common + " days",
          )}
        </label>
      )}
      {preview instanceof Error ? (
        <p role="alert">{preview.message}</p>
      ) : (
        <>
          <dl>
            {now.map(
              (s, i) =>
                (s || old[i]) && (
                  <div key={i}>
                    <dt>{labels[i]}</dt>
                    <dd>
                      {old[i] !== s ? (
                        <>
                          <del>{old[i] || "—"}</del> →{" "}
                          <strong>{s || "—"}</strong>
                        </>
                      ) : (
                        s
                      )}
                    </dd>
                  </div>
                ),
            )}
          </dl>
          {preview.updates.length > 0 && (
            <details>
              <summary>
                {t("查看其余改期", "Show other changes")} ·{" "}
                {preview.updates.length}
              </summary>
              {preview.updates.map(({ index, task, content }) => (
                <p key={task.id}>
                  #{index}　
                  {dates(task, content).slice(0, 4).filter(Boolean).join(" · ")}
                </p>
              ))}
            </details>
          )}
          <small>
            {t(
              "同系列只同步日期偏移。保留已完成和单独改期的其他任务。",
              "Only date shifts carry over. Other completed or individually moved tasks stay put.",
            )}{" "}
            {req.skip.length > 0 &&
              t(
                "保留 " + req.skip.length + " 项。",
                req.skip.length + " preserved.",
              )}
          </small>
        </>
      )}
      <footer>
        <button type="button" onClick={cancel}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="primary"
          type="button"
          disabled={preview instanceof Error}
          onClick={() => !(preview instanceof Error) && resolve(preview.result)}
        >
          {t("确认改期", "Apply")}
          {!(preview instanceof Error) && " · " + (1 + preview.updates.length)}
        </button>
      </footer>
    </ModalDialog>
  );
}

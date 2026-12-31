import { createContext, useContext, useMemo, useState } from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";
import ModalDialog from "../ModalDialog";
import { systemMessage, useLocale } from "../i18n";
import type { PlanningSource } from "../tasks/project";
import type {
  CalendarDocument,
  CalendarWarning,
  CalendarBlockWarning,
} from "../content/calendar";

export const CalendarPreviewWarnings = createContext<CalendarBlockWarning[]>(
  [],
);
const preference = "inkstone:calendar:acknowledged:v1";
function readAcknowledged() {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(preference) ?? "[]");
    if (Array.isArray(data))
      return new Set(data.filter((k) => typeof k === "string").slice(-500));
  } catch {
    // Keep the current session usable when storage is unavailable.
  }
  return new Set<string>();
}

type Notice = string | (CalendarBlockWarning & { document: CalendarDocument });
function collectNotices(
  documents: CalendarDocument[],
  warnings: CalendarWarning[],
  preview: CalendarBlockWarning[],
): Notice[] {
  if (!warnings.length && !preview.length) return [];
  const sources = new Map(documents.map((doc) => [doc.documentId, doc]));
  const rows: Notice[] = [];
  const seen = new Set<string>();
  const changed = new Set<string>();
  for (const issue of [...warnings, ...preview]) {
    if (typeof issue === "string") {
      rows.push(issue);
      continue;
    }
    const source = sources.get(issue.documentId);
    const location = issue.documentId + ":" + issue.line;
    if (!source || seen.has(location)) continue;
    // A task save/undo may shift a broken fence. Native edits cannot introduce
    // new invalid blocks. Keep the original notice until the next refresh,
    // without adding a duplicate for the updated line or following stale offsets.
    if (source.hash !== issue.sourceHash) changed.add(source.documentId);
    else if (changed.has(source.documentId)) continue;
    seen.add(location);
    rows.push({ ...issue, document: source });
  }
  return rows;
}

export function useSourceNotices(
  documents: CalendarDocument[],
  warnings: CalendarWarning[],
  openSource: (source: PlanningSource, hash: string) => void,
  disabled: boolean,
) {
  const { t } = useLocale();
  // The calendar already parsed the visible blocks. Reuse its diagnostics,
  // but never force Markdown parsing when users just open their task list.
  const preview = useContext(CalendarPreviewWarnings);
  const rows = useMemo(
    () => collectNotices(documents, warnings, preview),
    [documents, warnings, preview],
  );
  const [acknowledged, setAcknowledged] = useState(readAcknowledged);
  const [show, setShow] = useState(false);
  const [limit, setLimit] = useState(30);
  function toggle(key: string) {
    const next = new Set(acknowledged);
    if (!next.delete(key)) next.add(key);
    setAcknowledged(next);
    try {
      // Only opaque IDs are saved, never names, paths, messages or note text.
      localStorage.setItem(
        preference,
        JSON.stringify(Array.from(next).slice(-500)),
      );
    } catch {
      // State in this window still reflects the user's choice.
    }
  }
  const count = useMemo(
    () =>
      rows.filter(
        (row) => typeof row === "string" || !acknowledged.has(row.key),
      ).length,
    [rows, acknowledged],
  );
  const label = t("来源提示", "Source notices");
  const close = () => {
    setShow(false);
    setLimit(30);
  };
  const dialog =
    show &&
    rows.length > 0 &&
    createPortal(
      <ModalDialog className="plan-notices" label={label} onClose={close}>
        <header>
          <h3>{label}</h3>
          <button
            type="button"
            aria-label={t("关闭", "Close")}
            data-autofocus
            onClick={close}
          >
            <X size={16} />
          </button>
        </header>
        <ul>
          {rows.slice(0, limit).map((row, i) =>
            typeof row === "string" ? (
              <li key={i}>{systemMessage(row)}</li>
            ) : (
              <li key={row.key}>
                <strong>
                  {row.document.title}
                  {row.sourceHash === row.document.hash &&
                    " · " + t(`第 ${row.line} 行`, `Line ${row.line}`)}
                </strong>
                <p>
                  {t(
                    "这段日程暂时无法显示，原文已保留。",
                    "These events can't be displayed. The source is unchanged.",
                  )}
                </p>
                <details>
                  <summary>{t("技术详情", "Technical details")}</summary>
                  <p>{systemMessage(row.detail)}</p>
                </details>
                <div>
                  {!!row.document.path && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        close();
                        openSource(
                          {
                            documentId: row.documentId,
                            path: row.document.path,
                            line: row.line,
                          },
                          row.sourceHash,
                        );
                      }}
                    >
                      {t("打开原文", "Open original")}
                    </button>
                  )}
                  <button type="button" onClick={() => toggle(row.key)}>
                    {acknowledged.has(row.key)
                      ? t("恢复提醒", "Restore notice")
                      : t("不再提醒", "Dismiss notice")}
                  </button>
                </div>
              </li>
            ),
          )}
          {rows.length > limit && (
            <li>
              <button
                type="button"
                onClick={() => setLimit((previous) => previous + 30)}
              >
                {t("显示更多", "Show more")}
              </button>
            </li>
          )}
        </ul>
      </ModalDialog>,
      document.body,
    );
  return {
    count,
    label,
    dialog,
    available: rows.length > 0,
    open: () => setShow(true),
  };
}

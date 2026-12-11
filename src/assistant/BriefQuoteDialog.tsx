import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useLocale } from "../i18n";
import ModalDialog from "../ModalDialog";
import { lineLabel } from "./briefDraft";
import type {
  BriefDocument,
  BriefEvidence,
  BriefJob,
  BriefRange,
} from "./briefTypes";

type Props = {
  job: BriefJob;
  evidence: BriefEvidence;
  trigger: HTMLElement;
  onClose: () => void;
  onStale: () => void;
};
type SourceLine = { number: number; text: string; read: boolean };
function lineAt(range: BriefRange, line: number) {
  return range.text.split(/\r?\n/)[line - range.startLine];
}

// A topic only authorizes its published quotes. For selected local notes,
// surrounding lines are shown separately from the excerpt sent to the model.
async function inspect(job: BriefJob, ev: BriefEvidence) {
  const latest = await invoke<BriefJob>("brief_job", { jobId: job.id });
  if (
    latest.staleSources ||
    latest.projectId !== job.projectId ||
    latest.id !== job.id
  )
    return;
  const report = latest.reports.find(
    (r) =>
      r.documentId === ev.documentId &&
      r.hash === ev.hash &&
      r.startLine <= ev.startLine &&
      r.endLine >= ev.endLine &&
      lineAt(r, ev.startLine) === ev.quote,
  );
  if (!report) return;
  let ranges: BriefRange[] = [report];
  if (!latest.topic) {
    const doc = await invoke<BriefDocument>("brief_document", {
      projectId: latest.projectId,
      documentId: report.documentId,
    });
    if (
      doc.hash !== report.hash ||
      doc.documentId !== report.documentId ||
      !doc.excerpts.some(
        (r) =>
          r.id === report.id &&
          r.startLine === report.startLine &&
          r.text === report.text,
      )
    )
      return;
    if (!report.partialLine)
      ranges = doc.excerpts.filter(
        (r) =>
          !r.partialLine &&
          r.endLine >= ev.startLine - 3 &&
          r.startLine <= ev.endLine + 3,
      );
  }
  const lines: SourceLine[] = [];
  for (const range of ranges) {
    const start = Math.max(range.startLine, ev.startLine - 3);
    const end = Math.min(range.endLine, ev.endLine + 3);
    for (let n = start; n <= end; n++) {
      const text = lineAt(range, n);
      if (text !== undefined)
        lines.push({
          number: n,
          text,
          read: report.startLine <= n && n <= report.endLine,
        });
    }
  }
  return { report, lines };
}
export default function BriefQuoteDialog({
  job,
  evidence,
  trigger,
  onClose,
  onStale,
}: Props) {
  const { t } = useLocale();
  const [context, setContext] = useState<Awaited<ReturnType<typeof inspect>>>();
  const invalidate = useRef(onStale);
  invalidate.current = onStale;
  useEffect(() => {
    let active = true;
    void inspect(job, evidence)
      .then((value) => {
        if (!active) return;
        if (value) setContext(value);
        else invalidate.current();
      })
      .catch(() => {
        if (active) invalidate.current();
      });
    return () => {
      active = false;
    };
  }, [job, evidence]);
  const label = t("原句与上下文", "Quote in context");
  return (
    <ModalDialog
      className="brief-workbench brief-subdialog"
      label={label}
      onClose={onClose}
      returnFocus={trigger}
    >
      <h2>{context?.report.title ?? label}</h2>
      {context && (
        <small>
          {lineLabel(evidence)}
          {job.topic && " · " + job.topicTitle + " · v" + job.topic.revision}
          {context.report.partialLine &&
            t(" · 仅显示本次节选", " · Selected excerpt only")}
        </small>
      )}
      <div className="brief-body">
        {!context ? (
          <small role="status">
            {t("正在核对原文版本…", "Checking the source version…")}
          </small>
        ) : (
          <>
            {context.lines.some((l) => !l.read) && (
              <small>
                {t(
                  "标有“未发送”的相邻行只在本机显示。",
                  "Adjacent lines marked “Not sent” are shown locally only.",
                )}
              </small>
            )}
            {context.lines.map(({ number, text, read }) => (
              <div
                className="brief-line"
                key={number}
                ref={(el) => {
                  if (el && number === evidence.startLine)
                    el.scrollIntoView?.({ block: "center" });
                }}
              >
                <small>{number}</small>
                <pre>
                  {!read && (
                    <small className="brief-unsent">
                      {t("未发送", "Not sent")}
                    </small>
                  )}
                  {number === evidence.startLine ? <mark>{text}</mark> : text}
                </pre>
              </div>
            ))}
          </>
        )}
      </div>
      <footer className="brief-footer">
        <button data-autofocus onClick={onClose}>
          {t("返回审阅", "Back to review")}
        </button>
      </footer>
    </ModalDialog>
  );
}

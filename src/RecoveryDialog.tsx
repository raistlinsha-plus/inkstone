import type { LibraryDocument } from "./library";
import { msg, translate as t } from "./i18n";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { RefreshCw, X } from "lucide-react";
import ModalDialog from "./ModalDialog";
export interface RecoveryReport {
  checkedAt: number;
  items: {
    operationId: string;
    documentId: string | null;
    projectId: string | null;
    kind: string;
    status: "recovered" | "interrupted" | "needs-review" | "metadata-pending";
    retryable: boolean;
    message: string;
  }[];
}
export default function RecoveryDialog({
  initial,
  documents = [],
  onOpen,
  onClose,
  onReport,
  onBusy,
}: {
  initial: RecoveryReport | null;
  documents?: LibraryDocument[];
  onOpen?: (doc: LibraryDocument) => void;
  onClose: () => void;
  onReport: (report: RecoveryReport) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [report, setReport] = useState(initial),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const retries = report?.items.filter((i) => i.retryable).length ?? 0;
  const active = useRef(true),
    flight = useRef(false);
  useEffect(
    () => () => {
      active.current = false;
    },
    [],
  );
  const load = async (retry = false) => {
    if (flight.current) return;
    flight.current = true;
    setBusy(true);
    setError("");
    onBusy(true);
    try {
      const next = await invoke<RecoveryReport>(
        retry ? "library_retry_recovery" : "library_recovery_report",
      );
      if (active.current) {
        setReport(next);
        onReport(next);
      }
    } catch (e) {
      if (active.current) setError(String(e));
    } finally {
      flight.current = false;
      if (active.current) setBusy(false);
      onBusy(false);
    }
  };
  useEffect(() => {
    if (!initial) void load();
  }, []);
  const labels = {
    recovered: "已恢复",
    interrupted: "操作中断，当前内容保留",
    "needs-review": "需要核对",
    "metadata-pending": "正文已保存，元数据待恢复",
  };
  return (
    <ModalDialog
      label={msg("恢复与诊断")}
      onClose={onClose}
      busy={busy}
      className="recovery-modal"
    >
      <div className="modal-heading">
        <div>
          <span className="eyebrow">LOCAL RECOVERY</span>
          <h2>{msg("恢复与诊断")}</h2>
        </div>
        <button
          className="icon-button"
          disabled={busy}
          aria-label={msg("关闭恢复与诊断")}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <p className="muted">
        {msg(
          "每项独立核对。重试只补齐可以确认的操作，不会用旧正文覆盖当前内容。",
        )}
      </p>
      {error && (
        <p className="panel-warning" role="alert">
          {error}
        </p>
      )}
      {busy && <p role="status">{msg("正在核对恢复记录…")}</p>}
      {report?.items.length === 0 && (
        <p className="empty-state">{msg("没有待处理的恢复记录。")}</p>
      )}
      <div className="recovery-items">
        {report?.items.map((item) => {
          const doc = documents.find(
            (d) =>
              d.id === item.documentId &&
              (!item.projectId || item.projectId === d.projectId),
          );
          return (
            <article key={item.operationId}>
              <div className="section-heading">
                <strong>{labels[item.status]}</strong>
                <small>
                  {item.retryable ? msg("可安全重试") : msg("核对结果")}
                </small>
              </div>
              {doc && (
                <p className="recovery-path">
                  <strong>{doc.title}</strong> ·{" "}
                  {new Date(
                    doc.updated < 1e12 ? doc.updated * 1000 : doc.updated,
                  ).toLocaleString()}
                  <br />
                  {doc.path}
                </p>
              )}
              <p>{item.message}</p>
              {doc?.status === "ready" && onOpen && (
                <button
                  className="button small"
                  disabled={busy}
                  onClick={() => onOpen(doc)}
                >
                  {t("打开文档核对", "Open document")}
                </button>
              )}
              {!item.retryable && item.status !== "recovered" && (
                <small>
                  {t(
                    "请核对文档及备份，保留诊断信息。",
                    "Review the document and backups, and keep the diagnostic information.",
                  )}
                </small>
              )}
              <details>
                <summary>{msg("诊断身份")}</summary>
                <p>
                  {msg("操作：")}
                  {item.operationId}
                  <br />
                  {msg("类型：")}
                  {item.kind}
                  <br />
                  {msg("文档：")}
                  {item.documentId ?? msg("未关联")}
                </p>
              </details>
            </article>
          );
        })}
      </div>
      <div className="modal-actions">
        <button className="button" disabled={busy} onClick={() => void load()}>
          <RefreshCw size={14} />
          {msg("重新核对")}
        </button>
        <div />
        <button
          className="button primary"
          disabled={busy || !report?.items.some((i) => i.retryable)}
          onClick={() => void load(true)}
        >
          {retries
            ? t("重试 " + retries + " 项", "Retry " + retries)
            : t("暂无可重试项", "Nothing to retry")}
        </button>
      </div>
    </ModalDialog>
  );
}

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { Download, RefreshCw } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { translate as t, systemMessage } from "../i18n";
import { useRead } from "../space/state";
import "./delivery.css";

type Preview = {
  files: string[];
  documents: number;
  originals: number;
  warnings: string[];
  bytes: number;
  digest: string;
};
export default function BundleDialog({
  projectId,
  documentId,
  title,
  onClose,
}: {
  projectId: string;
  documentId: string | null;
  title: string;
  onClose: () => void;
}) {
  const [linked, setLinked] = useState(false);
  const [originals, setOriginals] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const writing = useRef(false);
  const args = { projectId, documentId, options: { linked, originals } };
  const response = useRead(JSON.stringify([args, refresh]), () =>
    invoke<Preview>("library_bundle_preview", args),
  );
  const preview = response?.value;
  const label = t("核对导出清单", "Review ZIP contents");
  const save = async () => {
    if (!preview || writing.current) return;
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      await invoke("library_export", {
        ...args,
        bundle: true,
        digest: preview.digest,
      });
      onClose();
    } catch (reason) {
      setError(systemMessage(String(reason)));
    } finally {
      setBusy(false);
      writing.current = false;
    }
  };
  return createPortal(
    <ModalDialog
      className="library-bundle"
      label={label}
      onClose={onClose}
      busy={busy}
    >
      <h2>{label}</h2>
      <p className="bundle-summary">
        {title} ·{" "}
        {documentId
          ? t("本文与嵌入图片", "This note and embedded images")
          : t("空间内全部可用文档、附件及阅读目录", "Available notes, attachments and a reading index")}
      </p>
      <div className="bundle-options">
        {documentId && (
          <label>
            <input
              type="checkbox"
              disabled={busy}
              checked={linked}
              onChange={(e) => {
                setLinked(e.target.checked);
                setError("");
              }}
            />
            {t(
              "包含本空间的关联文档及其后续链接",
              "Include linked notes and their links in this space",
            )}
          </label>
        )}
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={originals}
            onChange={(e) => {
              setOriginals(e.target.checked);
              setError("");
            }}
          />
          {t(
            "包含保留的 PDF、Word 原件和图片原图",
            "Include retained PDF, Word and photo originals",
          )}
        </label>
      </div>
      <div role="status">
        {preview
          ? t(
              `${preview.documents} 篇文档，共 ${preview.files.length} 个文件`,
              `${preview.documents} notes · ${preview.files.length} files`,
            ) +
            " · " +
            (preview.bytes / 1024).toLocaleString(undefined, {
              maximumFractionDigits: 1,
            }) +
            " KB"
          : !response &&
            t("正在检查引用和附件…", "Checking links and attachments…")}
      </div>
      {preview && (
        <div className="bundle-files" tabIndex={0}>
          {preview.warnings.length > 0 && (
            <div className="bundle-warning">
              <strong>
                {t(
                  "请核对未打包的链接或版本已变化的出处",
                  "Review omitted links or changed source revisions",
                )}
              </strong>
              {preview.warnings.map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
          )}
          <ul>
            {preview.files.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {(error || response?.error) && (
        <p role="alert">{error || response?.error}</p>
      )}
      {preview && <div className={originals ? "panel-warning" : "muted"} role="status">
        {originals ? t("含原件", "Originals included") + " · " + preview.originals : t("不含原件", "No originals")}
        {documentId && " · " + t("关联文档", "Linked notes") + " " + Math.max(0, preview.documents - 1)}
        {(linked || originals) && <button className="text-button" disabled={busy} onClick={() => {setOriginals(false);setLinked(false);setError("")}}>
          {t("仅正文与嵌入图片", "Notes and embedded images only")}
        </button>}
      </div>}
      <div className="modal-actions">
        <button
          className="button"
          disabled={busy || !response}
          onClick={() => {
            setError("");
            setRefresh((n) => n + 1);
          }}
        >
          <RefreshCw size={14} />
          {t("刷新清单", "Refresh")}
        </button>
        <div />
        <button className="button" disabled={busy} onClick={onClose}>
          {t("取消", "Cancel")}
        </button>
        <button
          className="button primary"
          disabled={!preview || busy || !!error}
          onClick={() => void save()}
        >
          <Download size={14} />
          {t("导出 ZIP…", "Export ZIP…")}
        </button>
      </div>
    </ModalDialog>,
    document.body,
  );
}

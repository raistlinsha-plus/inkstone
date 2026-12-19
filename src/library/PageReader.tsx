import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ScanText, X } from "lucide-react";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import "./page-reader.css";

export default function PageReader({
  id,
  commit,
}: {
  id: string;
  commit: (text: string) => void;
}) {
  const [show, setShow] = useState(false),
    [page, setPage] = useState("1");
  const [scan, setScan] = useState<{ text: string; jpeg: string }>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const close = () => {
    setShow(false);
    setScan(undefined);
    setError("");
  };
  async function read() {
    if (busy) return;
    setBusy(true);
    setError("");
    setScan(undefined);
    try {
      const data = await invoke<{ text: string; jpeg: string }>(
        "library_scan_page",
        { documentId: id, page: Number(page) },
      );
      setScan(data);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        className="icon-button"
        type="button"
        title={t("识别 PDF 页面", "Read PDF page")}
        aria-label={t("识别 PDF 页面", "Read PDF page")}
        onClick={() => setShow(true)}
      >
        <ScanText size={16} />
      </button>
      {show && (
        <ModalDialog
          className="page-reader"
          busy={busy}
          dismissOnBackdrop={false}
          onClose={close}
          label={t("识别 PDF 页面", "Read PDF page")}
        >
          <header className="modal-heading">
            <h2>{t("识别 PDF 页面", "Read PDF page")}</h2>
            <button
              className="icon-button"
              aria-label={t("关闭", "Close")}
              disabled={busy}
              onClick={close}
            >
              <X size={16} />
            </button>
          </header>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void read();
            }}
          >
            <label>
              {t("页码", "Page")}{" "}
              <input
                data-autofocus
                type="number"
                min={1}
                max={2000}
                required
                disabled={busy}
                value={page}
                onChange={(e) => {
                  setPage(e.target.value);
                  setScan(undefined);
                  setError("");
                }}
              />
            </label>
            <button className="button" disabled={busy}>
              {busy
                ? t("识别中…", "Reading…")
                : t("在本机识别", "Read on device")}
            </button>
            <small>
              {t(
                "仅处理所选一页，原件保留。",
                "Processes one page locally. The original stays intact.",
              )}
            </small>
          </form>
          {error && <p role="alert">{error}</p>}
          {scan && (
            <div className="page-ocr">
              <img
                alt={t("原始页面", "Original page")}
                src={"data:image/jpeg;base64," + scan.jpeg}
              />
              <textarea
                aria-label={t("核对文字", "Check text")}
                placeholder={t(
                  "没有识别到文字，可手动补充",
                  "No text found. Enter text here.",
                )}
                value={scan.text}
                onChange={(e) => setScan({ ...scan, text: e.target.value })}
              />
            </div>
          )}
          <footer className="modal-actions">
            <button className="button" disabled={busy} onClick={close}>
              {t("取消", "Cancel")}
            </button>
            <button
              className="button primary"
              disabled={!scan?.text.trim() || busy}
              onClick={() => {
                try {
                  const plain = scan!.text
                    .trim()
                    .split(/\r?\n/)
                    .map(
                      (line) =>
                        "> " + line.replace(/[\\*\[\]`<>_!|#~-]/g, "\\$&"),
                    )
                    .join("\n");
                  commit(
                    "## " +
                      t(
                        "第 " + page + " 页 · 识别文字",
                        "Page " + page + " · OCR",
                      ) +
                      "\n\n" +
                      plain +
                      "\n",
                  );
                  close();
                } catch (e) {
                  setError(String(e));
                }
              }}
            >
              {t("追加到笔记", "Append to note")}
            </button>
          </footer>
        </ModalDialog>
      )}
    </>
  );
}

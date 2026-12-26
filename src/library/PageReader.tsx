import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { invoke } from "../platform/ipc";
import { ScanText, X } from "lucide-react";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import "./page-reader.css";

let requestedPage: { id: string; page: number; expires: number } | undefined;
export function preparePdfReader(id: string, page: number) {
  requestedPage = { id, page, expires: Date.now() + 30000 };
}
// The native Vision call may outlive its dialog. Keep only a busy bit globally, never page content.
const listeners = new Set<() => void>();
let outstanding = false;
function scanPending(value: boolean) {
  outstanding = value;
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const pending = () => outstanding;

type ReaderProps = { id: string; commit: (text: string) => void };
export default function PageReader(props: ReaderProps) {
  return <DocumentReader key={props.id} {...props} />;
}
function DocumentReader({ id, commit }: ReaderProps) {
  const token = useRef(0);
  const occupied = useSyncExternalStore(subscribe, pending);
  useEffect(
    () => () => {
      token.current++;
    },
    [],
  );
  const seed =
    requestedPage?.id === id && Date.now() <= requestedPage.expires
      ? requestedPage.page
      : undefined;
  const [show, setShow] = useState(!!seed),
    [page, setPage] = useState(String(seed || 1));
  const [scan, setScan] = useState<{ text: string; jpeg: string }>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const close = () => {
    token.current++;
    setBusy(false);
    requestedPage = undefined;
    setShow(false);
    setScan(undefined);
    setError("");
  };
  async function read() {
    if (busy || outstanding) return;
    const current = ++token.current;
    scanPending(true);
    setBusy(true);
    setError("");
    setScan(undefined);
    try {
      const data = await invoke("library_scan_page", {
        documentId: id,
        page: Number(page),
      });
      if (current === token.current) setScan(data);
    } catch (e) {
      if (current === token.current) setError(String(e));
    } finally {
      scanPending(false);
      if (current === token.current) setBusy(false);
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
          dismissOnBackdrop={false}
          onClose={close}
          label={t("识别 PDF 页面", "Read PDF page")}
        >
          <header className="modal-heading">
            <h2>{t("识别 PDF 页面", "Read PDF page")}</h2>
            <button
              className="icon-button"
              aria-label={t("关闭", "Close")}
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
            <button className="button" disabled={occupied}>
              {busy
                ? t("识别中…", "Reading…")
                : t("在本机识别", "Read on device")}
            </button>
            <small role="status">
              {occupied
                ? t(
                    "正在本机识别，关闭后仍会继续处理，但不会写入笔记。",
                    "Scanning on device. Closing won’t stop the scan or write to your note.",
                  )
                : t(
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
            <button className="button" onClick={close}>
              {busy ? t("结束等待", "Stop waiting") : t("取消", "Cancel")}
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

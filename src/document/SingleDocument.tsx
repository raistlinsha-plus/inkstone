import { createPortal } from "react-dom";
import { useState, useRef } from "react";
import { FilePenLine, Save, X, ExternalLink } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { invoke } from "../platform/ipc";
import { isImeEvent } from "../platform/ime";
import { useLocale } from "../i18n";
import TextEditor, { type EditorHandle } from "../TextEditor";
import type { FileData } from "../types";

export function SingleDocument({ fail }: { fail: (error: unknown) => void }) {
  const { t } = useLocale(),
    [picked, set] = useState<{ file: FileData; token: string } | null>(null);
  const [value, edit] = useState(""),
    [busy, lock] = useState(false),
    [error, warn] = useState("");
  const [checking, check] = useState(false),
    [composing, compose] = useState(false),
    [notice, notify] = useState("");
  const pending = useRef(false);
  const ref = useRef<EditorHandle>(null);
  async function run(fn: () => Promise<void>) {
    if (pending.current || composing || ref.current?.isComposing?.()) return;
    pending.current = true;
    lock(true);
    warn("");
    notify("");
    try {
      await fn();
    } catch (e) {
      if (picked) warn(String(e));
      else fail(e);
    } finally {
      pending.current = false;
      lock(false);
    }
  }
  function choose() {
    void run(async () => {
      const r = await invoke("choose_single_document");
      if (r) {
        edit(r.file.content);
        set(r);
        check(false);
      }
    });
  }
  const title = t("打开单个文件", "Open single file");
  if (!picked)
    return (
      <button
        className="quick-search-trigger"
        title={title}
        aria-label={title}
        disabled={busy}
        onClick={choose}
      >
        <FilePenLine size={15} />
        <span>{t("打开文件", "Open file")}</span>
      </button>
    );
  const { token, file } = picked;
  const dirty = file.content !== value;
  const live = () => ref.current?.getContent() ?? value;
  async function close() {
    await invoke("single_document_close", { token });
    set(null);
    edit("");
    check(false);
  }
  function dismiss() {
    if (busy || ref.current?.isComposing?.()) return;
    if (live() !== file.content) {
      check(true);
      return;
    }
    void run(close);
  }
  function saveCopy() {
    void run(async () => {
      if (
        await invoke("export_peer_copy", { name: file.path, content: live() })
      )
        notify(
          t(
            "已另存副本，原文件未修改。",
            "Copy saved. The original is unchanged.",
          ),
        );
    });
  }
  function save(exit = false) {
    if (ref.current?.isComposing?.()) return;
    void run(async () => {
      const content = live();
      if (content === file.content) {
        if (exit) await close();
        return;
      }
      const hash = await invoke("single_document_save", {
        token,
        content,
        expectedHash: file.hash,
      });
      set({ token, file: { ...file, content, hash } });
      check(false);
      if (exit && live() === content) await close();
    });
  }
  return createPortal(
    <ModalDialog
      className="single-document"
      dismissOnBackdrop={false}
      label={title}
      busy={busy}
      onClose={dismiss}
    >
      <div className="beside-title">
        <FilePenLine size={16} />
        <b>
          {file.path}
          {dirty ? " •" : ""}
        </b>
        <button className="button" disabled={busy} onClick={saveCopy}>
          <ExternalLink size={14} />
          {t("另存副本", "Save copy")}
        </button>
        <button
          className="button primary"
          disabled={busy || !dirty}
          onClick={() => save()}
        >
          <Save size={14} />
          {t("保存", "Save")}
        </button>
        <button aria-label={t("关闭", "Close")} onClick={dismiss}>
          <X size={16} />
        </button>
      </div>
      <div
        className="editor-container"
        data-workspace-dirty={dirty}
        data-workspace-busy={busy || composing}
        inert={busy}
        onCompositionStartCapture={() => compose(true)}
        onCompositionEndCapture={() => compose(false)}
        onKeyDownCapture={(e) => {
          if (
            !isImeEvent(e.nativeEvent) &&
            (e.metaKey || e.ctrlKey) &&
            e.key.toLowerCase() === "s"
          ) {
            e.preventDefault();
            save();
          }
        }}
      >
        <TextEditor
          content={value}
          mode="source"
          path={file.path}
          viewKey={token}
          handleRef={ref}
          onChange={(v) => {
            edit(v);
            notify("");
          }}
          onError={warn}
        />
      </div>
      {error && <div role="alert">{error}</div>}
      {notice && <small role="status">{notice}</small>}
      {checking ? (
        <div className="modal-actions">
          <span>
            {t("保存对原文件的修改？", "Save changes to the original?")}
          </span>
          <button className="button" onClick={() => check(false)}>
            {t("继续编辑", "Keep editing")}
          </button>
          <button className="button" onClick={() => void run(close)}>
            {t("放弃修改", "Discard changes")}
          </button>
          <button className="button primary" onClick={() => save(true)}>
            {t("保存并关闭", "Save and close")}
          </button>
        </div>
      ) : (
        <small>
          {t(
            "本地原件 · 未加入空间 · 手动保存",
            "Local original · Outside spaces · Manual save",
          )}
        </small>
      )}
    </ModalDialog>,
    document.body,
  );
}

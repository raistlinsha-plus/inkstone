import { useLayoutEffect, useRef, useState } from "react";
import { translate as t } from "../i18n";
import { pasteNoteImage } from "../library/pasteNoteImage";
import "./image-insertion.css";

type Target = { content: string; insert: (text: string) => void };
type Draft = { file: File; markdown?: string };
type Options = {
  documentId?: string;
  path: string;
  viewKey: string;
  capture: () => Target;
  focus: () => void;
  current: () => string | undefined;
  onError: (msg: string) => void;
};
export function useImageInsertion({
  documentId,
  path,
  viewKey,
  capture,
  focus,
  current,
  onError,
}: Options) {
  const run = useRef<symbol | null>(null);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState<{ draft: Draft; message: string }>();
  // Captured selection offsets, files and relative paths belong to one note.
  // Invalidate even if the new note happens to have identical Markdown.
  useLayoutEffect(() => {
    setPending(false);
    setRetry(undefined);
    return () => {
      run.current = null;
    };
  }, [documentId, path, viewKey]);

  async function addImage(
    target: Target,
    load: () => Promise<File | undefined>,
    saved?: Draft,
  ) {
    if (run.current) return;
    const token = Symbol();
    run.current = token;
    setPending(true);
    let draft = saved;
    try {
      if (!draft) {
        const file = await load();
        if (run.current !== token) return;
        if (!file) {
          focus();
          return;
        }
        draft = { file };
      }
      if (target.content !== current())
        throw Error(t("原文已变化。", "The note changed."));
      // A late text edit may invalidate the destination after attachment storage.
      // Retain that path for retry. Never remove an attachment another note may use.
      draft.markdown ??= await pasteNoteImage(documentId, draft.file, path);
      if (run.current !== token) return;
      target.insert(draft.markdown);
      setRetry(undefined);
    } catch (e) {
      if (run.current !== token) return;
      const message = e instanceof Error ? e.message : String(e);
      if (draft) setRetry({ draft, message });
      else onError(message);
    } finally {
      if (run.current === token) {
        run.current = null;
        setPending(false);
      }
    }
  }
  const status = pending ? (
    <div role="status" className="image-pending">
      <span>{t("正在插入图片…", "Inserting image…")}</span>
      <button
        type="button"
        className="button"
        onClick={() => {
          run.current = null;
          setPending(false);
          focus();
        }}
      >
        {t("取消", "Cancel")}
      </button>
    </div>
  ) : retry ? (
    <div role="alert" className="image-pending image-retry">
      <span>
        {retry.draft.markdown
          ? t("图片已保存，尚未插入。", "Image saved but not inserted.")
          : t("图片未插入。", "Image not inserted.")}{" "}
        {retry.message}
      </span>
      <button
        type="button"
        className="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          try {
            void addImage(capture(), async () => retry.draft.file, retry.draft);
          } catch (e) {
            onError(String(e));
          }
        }}
      >
        {t("在光标处重试", "Retry at cursor")}
      </button>
      <button
        type="button"
        className="button"
        onClick={() => {
          setRetry(undefined);
          focus();
        }}
      >
        {t("取消", "Cancel")}
      </button>
    </div>
  ) : null;
  return { addImage, status };
}

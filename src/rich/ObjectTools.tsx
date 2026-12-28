import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlignLeft,
  AlignCenter,
  AlignRight,
  BetweenHorizontalStart,
  BetweenVerticalStart,
  Rows3,
  Columns3,
  TableProperties,
  Image,
  X,
  ChevronDown,
  Replace,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../i18n";
import { dismissDetailsOnOutside } from "../platform/menu";
import { parseMarkdown, type MarkdownNode } from "../content/blocks";
import { decodeLocalImageUrl } from "../content/urls";
import ModalDialog from "../ModalDialog";
import type { EditorObject, Picture, TableAction } from "./objectCommands";
import { isTauri } from "@tauri-apps/api/core";
import { selectLocalImage, pasteNoteImagePath } from "../library/pasteNoteImage";
import { isImeEvent } from "../platform/ime";

export function ObjectTools({
  object,
  run,
  image,
}: {
  object: EditorObject;
  run: (id: TableAction) => void;
  image: (info: Picture) => void;
}) {
  if (object.kind === "image")
    return (
      <button
        className="ed-context"
        type="button"
        aria-label={t("编辑图片", "Edit image")}
        aria-keyshortcuts="Alt+F10" title={t("编辑图片", "Edit image")+" · Alt+F10"}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => image(object.picture)}
      >
        <Image size={16} />
        <span className="toolbar-label">{t("图片", "Image")}</span>
      </button>
    );
  const action = (
    id: TableAction,
    Icon: typeof AlignLeft,
    name: string,
    disabled = false,
    align = false,
  ) => (
    <button
      type="button"
      title={name}
      aria-label={name}
      aria-pressed={align ? object.align === id : undefined}
      disabled={disabled}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.currentTarget.closest("details")!.open = false;
        run(id);
      }}
    >
      <Icon size={16} />
      {!align && name}
    </button>
  );
  return (
    <details
      className="ed-context"
      ref={dismissDetailsOnOutside}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !isImeEvent(e.nativeEvent)) {
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary
        role="button"
        aria-label={t("编辑表格", "Edit table")}
        aria-keyshortcuts="Alt+F10" title={t("编辑表格", "Edit table")+" · Alt+F10"}
      >
        <TableProperties size={16} />
        <span className="toolbar-label">{t("表格", "Table")}</span>
        <ChevronDown size={13} />
      </summary>
      <div className="ed-table-menu">
        {action("add-row", BetweenHorizontalStart, t("下方加行", "Row below"))}
        {action("add-col", BetweenVerticalStart, t("右侧加列", "Column right"))}
        {action("delete-row", Rows3, t("删除行", "Delete row"), object.header)}
        {action(
          "delete-col",
          Columns3,
          t("删除列", "Delete column"),
          object.singleColumn,
        )}
        {action("batch-row", Rows3, t("批量编辑行", "Edit rows"))}
        {action("batch-col", Columns3, t("批量编辑列", "Edit columns"))}
        <div>
          <span>{t("列对齐", "Column")}</span>
          {action("left", AlignLeft, t("左对齐", "Align left"), false, true)}
          {action("center", AlignCenter, t("居中对齐", "Center"), false, true)}
          {action("right", AlignRight, t("右对齐", "Align right"), false, true)}
        </div>
      </div>
    </details>
  );
}

function adjacentPhotos(markdown: string, initial: Picture) {
  const photos: Picture[] = [];
  function walk(node: MarkdownNode & { title?: string }) {
    if (
      node.type === "image" &&
      node.url &&
      !/^(?:[a-z]+:|\/\/)/i.test(node.url)
    )
      photos.push({
        src: node.url,
        alt: node.alt ?? "",
        caption: node.title ?? "",
        pos: node.position.start.offset,
      });
    node.children?.forEach(walk);
  }
  walk(parseMarkdown(markdown));
  return photos.filter((p) => p.src !== initial.src);
}

import {useContext} from "react";
import {NoteImageContext} from "../assistant/InsertSavedImage";
export function PictureDialog({
  path,
  documentId,
  initial,
  markdown,
  close,
  save,
}: {
  path: string;
  documentId?: string;
  initial: Picture;
  markdown: string;
  close: () => void;
  save: (picture: Picture) => void;
}) {
  const gallery = useContext(NoteImageContext);
  const [draft, setDraft] = useState(initial);
  const [page, setPage] = useState(0);
  const others = useMemo(
    () => adjacentPhotos(markdown, initial),
    [markdown, initial],
  );
  const active = page === 0 ? draft : others[page - 1];
  const move = (by: number) => {
    setZoom(false);
    setPage((page + by + others.length + 1) % (others.length + 1));
  };
  const [preview, setPreview] = useState("");
  const [zoom, setZoom] = useState(false);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picker = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setPreview("");
    if (file && page === 0) {
      const url = URL.createObjectURL(file);
      setPreview(url);
      return () => URL.revokeObjectURL(url);
    }
    let live = true;
    void invoke<string>("resolve_image", {
      documentPath: path,
      url: decodeLocalImageUrl(active.src),
    })
      .then((url) => {
        if (live) setPreview(url);
      })
      .catch(() => {
        if (live) setPreview("");
      });
    return () => {
      live = false;
    };
  }, [active.src, file, path, page]);
  const title = t("编辑图片", "Edit image");
  async function apply() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const src =
        file && documentId
          ? await pasteNoteImagePath(documentId, file)
          : draft.src;
      save({ ...draft, src });
      close();
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }
  return createPortal(
    <ModalDialog
      label={title}
      className="ed-image-dialog"
      onClose={close}
      busy={busy}
    >
      <header>
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-button"
          onClick={close}
          disabled={busy}
          aria-label={t("关闭", "Close")}
        >
          <X size={16} />
        </button>
      </header>
      {preview ? (
        <div className="ed-image-preview" data-zoom={zoom}>
          <img src={preview} alt={active.alt} />
        </div>
      ) : (
        <small>
          {t(
            "仅预览笔记内可读取的本地图片",
            "Preview is limited to local note images",
          )}
        </small>
      )}
      <div className="ed-image-actions">
        {preview && documentId && !file && draft === initial && gallery?.annotate && <button type="button" className="button small" onClick={() => {close();gallery.annotate?.(active.alt)}}>{t("本地批注","Annotate locally")}</button>}
        {preview && (
          <button
            type="button"
            className="button small"
            onClick={() => setZoom(!zoom)}
          >
            {zoom ? <ZoomOut size={15} /> : <ZoomIn size={15} />}
            {zoom ? t("适应窗口", "Fit") : t("查看原图", "Actual size")}
          </button>
        )}
        {others.length > 0 && (
          <span className="ed-image-pager">
            <button
              type="button"
              className="icon-button"
              aria-label={t("上一张", "Previous image")}
              onClick={() => move(-1)}
            >
              <ChevronLeft size={15} />
            </button>
            {page + 1} / {others.length + 1}
            <button
              type="button"
              className="icon-button"
              aria-label={t("下一张", "Next image")}
              onClick={() => move(1)}
            >
              <ChevronRight size={15} />
            </button>
          </span>
        )}
        {!page && documentId && (
          <>
            <input
              ref={picker}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) {
                  setFile(f);
                  setZoom(false);
                }
                e.target.value = "";
              }}
            />
            <button
              type="button"
              className="button small"
              disabled={busy}
              onClick={async () => {
                if (!isTauri()) return picker.current?.click();
                try {
                  const next = await selectLocalImage();
                  if(next){ setError(""); setFile(next); setZoom(false); }
                } catch (e) { setError(String(e)); }
              }}
            >
              <Replace size={15} />
              {t("替换图片", "Replace")}
            </button>
          </>
        )}
      </div>
      {page === 0 ? (
        <>
          <label>
            {t("替代文字", "Alt text")}
            <input
              disabled={busy}
              value={draft.alt}
              maxLength={1000}
              onChange={(e) => setDraft({ ...draft, alt: e.target.value })}
            />
          </label>
          <label>
            {t("图注", "Caption")}
            <input
              disabled={busy}
              value={draft.caption}
              maxLength={1000}
              onChange={(e) => setDraft({ ...draft, caption: e.target.value })}
            />
          </label>
        </>
      ) : (
        <p>{active.caption || active.alt}</p>
      )}
      {file && <p role="status">{t("替换后请核对替代文字和图注。","Check the alt text and caption after replacing the image.")}</p>}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={close}
        >
          {t("取消", "Cancel")}
        </button>
        {page === 0 ? (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => void apply()}
          >
            {t("应用", "Apply")}
          </button>
        ) : (
          <button
            type="button"
            className="button primary"
            disabled={busy}
            onClick={() => move(-page)}
          >
            {t("返回编辑图片", "Back to image")}
          </button>
        )}
      </footer>
    </ModalDialog>,
    document.body,
  );
}

import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ChevronDown,
  ClipboardPaste,
  FileText,
  Folder,
  Network,
  PanelsTopLeft,
  X,
} from "lucide-react";
import { blankBoard, encode } from "../board/board";
import { msg, translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import { imeBoundary } from "../platform/ime";
import { boardName, imageName, mindName } from "./mediaTypes";
import "./space-name-dialog.css";
import "./creation.css";

export type NewDocumentRequest = {
  kind: "note" | "map" | "board" | "paste";
  folders: string[];
  text?: string;
};
export type NewEntry = { title: string; folder: string; content: string };
type Kind = NewDocumentRequest["kind"] | "folder";

const labels = () => ({
  note: [msg("新建文档"), t("未命名文档", "Untitled document")],
  map: [t("新建脑图", "New mind map"), t("未命名脑图", "Untitled mind map")],
  board: [
    t("新建白板", "New whiteboard"),
    t("未命名白板", "Untitled whiteboard"),
  ],
  paste: [
    t("粘贴为文档", "Paste as document"),
    t("剪贴笔记", "Clipboard note"),
  ],
  folder: [t("新建文件夹", "New folder"), t("未命名文件夹", "Untitled folder")],
});

export const icons = {
  note: FileText,
  map: Network,
  board: PanelsTopLeft,
  paste: ClipboardPaste,
  folder: Folder,
};

const formats = () => [
  ["md", "Markdown"],
  ["txt", msg("纯文本")],
  ["mmd", "Mermaid"],
  ["json", "JSON"],
  ["markdown", ".markdown"],
];
function fileTitle(kind: Kind, raw: string, format: string) {
  const name = raw.trim();
  if (kind === "folder") return name;
  if (kind === "board" || kind === "map") {
    const base = name.replace(/(?:\.(?:board|mindmap))?\.(md|markdown)$/i, "");
    return base ? base + (kind === "board" ? ".board.md" : ".mindmap.md") : "";
  }
  if (kind === "paste" && /\.(md|markdown)$/i.test(name)) return name;
  if (kind === "note" && /\.(md|markdown|mmd|txt|json)$/i.test(name))
    return name;
  return name + "." + format;
}

// Mirror the managed library's character limit and the folder layout's
// UTF-8 path limits. The native checks remain authoritative on submit.
function nameIssue(
  kind: Kind,
  name: string,
  title: string,
  dest: string,
  folders: string[],
) {
  if (!name.trim()) return "";
  if (/[\\/\0\n\r]/.test(title) || [".", ".."].includes(name.trim()))
    return t(
      "名称不能使用路径分隔符、单点或双点。",
      "Use a name without path separators, other than . or ..",
    );
  if (kind === "folder") {
    const path = [dest, title].filter(Boolean).join("/");
    if (folders.includes(path))
      return t(
        "此位置已有同名文件夹。",
        "A folder with that name already exists here.",
      );
    const bytes = new TextEncoder();
    if (bytes.encode(title).length > 120)
      return t(
        "文件夹名称过长，请缩短到 120 字节以内。",
        "Shorten the folder name to 120 bytes or less.",
      );
    if (path.split("/").length > 12 || bytes.encode(path).length > 600)
      return t(
        "文件夹路径过长或层级过深，请换一个位置。",
        "Choose a shorter or less deeply nested location.",
      );
    return "";
  }
  if (!title || /^\.(md|markdown|mmd|txt|json)$/i.test(title))
    return t("请填写标题。", "Enter a title.");
  if ([...title].length > 120)
    return t(
      "标题含后缀最多 120 字。",
      "Use up to 120 characters including the extension.",
    );
  if (
    (kind === "note" || kind === "paste") &&
    (boardName(title) || imageName(title) || mindName(title))
  )
    return t(
      "此后缀用于白板、脑图或图片，请换一个名称。",
      "This suffix is reserved for whiteboards, maps or images. Choose another name.",
    );
  return "";
}

export function CreateEntry({
  kind,
  space,
  folder,
  folders,
  initialText,
  busy,
  error,
  close,
  submit,
}: {
  kind: Kind;
  space: string;
  folder: string;
  folders: string[];
  initialText?: string;
  busy: boolean;
  error: string;
  close: () => void;
  submit: (request: NewEntry) => void;
}) {
  const [label, example] = labels()[kind];
  const [name, setName] = useState(example);
  const [dest, setDest] = useState(folder);
  const [body, setBody] = useState(initialText ?? "");
  const [format, setFormat] = useState("md");
  const field = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const Icon = icons[kind];
  useLayoutEffect(() => {
    nameInput.current?.select();
  }, []);
  useLayoutEffect(() => {
    if (!busy && error) nameInput.current?.focus();
  }, [error, busy]);
  const title = fileTitle(kind, name, format);
  const issue = nameIssue(kind, name, title, dest, folders);
  const invalid = !!issue || !name.trim() || (kind === "paste" && !body.trim());
  function save() {
    if (invalid || busy) return;
    const stem = title.replace(/\.(board|mindmap)\.md$/i, "");
    const content =
      kind === "board"
        ? encode(blankBoard(stem))
        : kind === "map"
          ? "# " + stem + "\n\n- " + t("第一个想法", "First idea") + "\n"
          : kind === "paste"
            ? body
            : "";
    submit({ title, folder: dest, content });
  }
  return createPortal(
    <ModalDialog
      className="space-name-dialog create-entry"
      label={label}
      busy={busy}
      onClose={close}
      dismissOnBackdrop={false}
    >
      <form
        {...imeBoundary}
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="ce-header">
          <span className={"ce-icon ce-" + kind}>
            <Icon size={18} />
          </span>
          <h2>{label}</h2>
          <button
            type="button"
            aria-label={t("关闭", "Close")}
            disabled={busy}
            onClick={close}
          >
            <X size={17} />
          </button>
        </div>
        <div className="ce-title">
          <div className="ce-field">
            <label htmlFor={field}>
              {kind === "folder"
                ? t("文件夹名称", "Folder name")
                : t("标题", "Title")}
            </label>
            <input
              id={field}
              ref={nameInput}
              data-autofocus
              autoComplete="off"
              readOnly={busy}
              spellCheck={false}
              value={name}
              placeholder={example}
              aria-invalid={!!issue}
              aria-describedby={error || issue ? field + "-error" : undefined}
              onChange={(e) => {
                const value = e.target.value;
                setName(value);
                const suffix = value.match(/\.(md|markdown|mmd|txt|json)$/i);
                if (kind === "note" && suffix)
                  setFormat(suffix[1].toLowerCase());
              }}
            />
          </div>
          {kind === "note" && (
            <div className="ce-field">
              <label htmlFor={field + "-format"}>
                {t("文档格式", "File format")}
              </label>
              <div className="ce-select">
                <select
                  id={field + "-format"}
                  aria-label={t("文档格式", "File format")}
                  value={format}
                  disabled={busy}
                  onChange={(e) => {
                    setFormat(e.target.value);
                    setName(name.replace(/\.(md|markdown|mmd|txt|json)$/i, ""));
                  }}
                >
                  {formats().map(([ext, caption]) => (
                    <option key={ext} value={ext}>
                      {caption}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden size={15} />
              </div>
            </div>
          )}
        </div>
        {kind === "paste" && (
          <textarea
            readOnly={busy}
            required
            aria-label={t("粘贴的文本", "Pasted text")}
            placeholder={t("在这里粘贴文本…", "Paste your text here…")}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        )}
        <label htmlFor={field + "-folder"}>{t("创建位置", "Create in")}</label>
        <div className="ce-select">
          <select
            id={field + "-folder"}
            disabled={busy}
            value={dest}
            onChange={(e) => setDest(e.target.value)}
            title={[space, dest].filter(Boolean).join(" / ")}
          >
            <option value="">
              {space} / {t("根目录", "Root")}
            </option>
            {[...new Set([...folders, folder])].filter(Boolean).map((path) => (
              <option key={path} value={path}>
                {space} / {path.split("/").join(" / ")}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden size={15} />
        </div>
        {!issue && !error && kind !== "folder" && name.trim() && (
          <p className="ce-filename" title={title}>
            {t("文件名", "File name")}　<bdi>{title}</bdi>
          </p>
        )}
        {(issue || error) && (
          <p role="alert" id={field + "-error"}>
            {issue || error}
          </p>
        )}
        <div className="space-name-dialog-actions">
          <button type="button" onClick={close} disabled={busy}>
            {msg("取消")}
          </button>
          <button type="submit" disabled={busy || invalid}>
            {busy ? t("创建中…", "Creating…") : msg("创建")}
          </button>
        </div>
      </form>
    </ModalDialog>,
    document.body,
  );
}

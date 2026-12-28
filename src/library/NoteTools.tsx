import { invoke } from "../platform/ipc";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Search, X, Link2, GitBranch, ArrowUpRight } from "lucide-react";
import { label as displayName } from "./mediaTypes";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import {
  makeMap,
  materialForMap,
  noteLink,
  locateOrigin,
  type Origin,
} from "../content/noteSnapshot";
import {
  Backlinks,
  targetAt,
  type NoteSpace,
  type Snapshot,
} from "./NoteLinks";

import { ReferencePicker, ReferenceReview } from "./CardReferences";
import { references } from "../content/cardReferences";

type Mode = "link" | "sources" | "map" | "cards" | "review";
export interface OpenTools {
  mode: Mode;
  filter?: string;
  replace?: (next: string) => void;
  content: string;
  selection: string;
  insert: (text: string) => void;
}

export function NoteTools({
  space,
  draft,
  onClose,
}: {
  space: NoteSpace;
  draft: OpenTools;
  onClose: () => void;
}) {
  const { current, documents } = space;
  const [mode, setMode] = useState(draft.mode);
  const hasRefs = useMemo(() => {
    try {
      return references(draft.content).length > 0;
    } catch {
      return false;
    }
  }, [draft.content]);
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState(
    current.title.replace(/\.m(?:arkdown|d)$/i, ""),
  );
  const [selection, setSelection] = useState(!!draft.selection);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [count, setCount] = useState(50);
  const rows = useMemo(() => {
    if (mode !== "map") return [];
    try {
      return materialForMap(draft.content, selection ? draft.selection : "");
    } catch (e) {
      return String(e);
    }
  }, [mode, draft, selection]);
  const options = documents.filter(
    (d) =>
      d.projectId === current.projectId &&
      d.status === "ready" &&
      d.id !== current.id &&
      d.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const suffixes = new Map<string, number>();
  for (const doc of options) {
    const parts = doc.path.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const suffix = parts.slice(-i).join("/");
      suffixes.set(suffix, 1 + (suffixes.get(suffix) ?? 0));
    }
  }
  function distinguish(path: string) {
    const parts = path.split("/");
    for (let i = 2; i < parts.length; i++) {
      const suffix = parts.slice(-i).join("/");
      if (suffixes.get(suffix) === 1) return suffix;
    }
    return path;
  }
  const label = t("笔记关联", "Note connections");
  async function create() {
    if (typeof rows === "string" || busy) return;
    setBusy(true);
    try {
      const name = title
        .trim()
        .replace(/\.mindmap\.md$/i, "")
        .trim();
      if (!name || /[\\/\r\n]/.test(name))
        throw Error(
          t("请填写不含路径的脑图名称。", "Provide a name without a path."),
        );
      await space.createMap(
        name + ".mindmap.md",
        makeMap(name, current.id, rows),
        draft.content,
      );
      onClose();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return createPortal(
    <ModalDialog
      label={label}
      className="nt-dialog"
      onClose={onClose}
      busy={busy}
    >
      <header>
        <strong>{label}</strong>
        <button
          disabled={busy}
          className="nt-x"
          onClick={onClose}
          aria-label={t("关闭", "Close")}
        >
          <X size={17} />
        </button>
      </header>
      <div className="nt-tabs">
        {(["link", "cards", "sources", "review", "map"] as const)
          .filter((m) => m !== "review" || hasRefs)
          .map((m) => (
            <button
              key={m}
              disabled={busy}
              aria-pressed={mode === m}
              onClick={() => {
                setMode(m);
                setError("");
              }}
            >
              {m === "link"
                ? t("插入链接", "Insert link")
                : m === "cards"
                  ? t("引用资料", "Embed")
                  : m === "review"
                    ? t("核对来源", "Review")
                    : m === "sources"
                      ? t("引用此文", "References")
                      : t("生成脑图", "Create mind map")}
            </button>
          ))}
      </div>
      {mode === "cards" ? (
        <ReferencePicker
          space={space}
          draft={{ ...draft, filter: query }}
          close={onClose}
          busy={busy}
          lock={setBusy}
        />
      ) : mode === "review" ? (
        <ReferenceReview
          space={space}
          draft={draft}
          close={onClose}
          busy={busy}
          lock={setBusy}
        />
      ) : mode === "link" ? (
        <>
          <label className="nt-filter">
            <Search size={15} />
            <input
              data-autofocus
              type="search"
              value={query}
              placeholder={t(
                "在当前空间查找文档…",
                "Search titles in this space…",
              )}
              aria-label={t("查找文档", "Find notes")}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.key !== "Enter") return;
                e.preventDefault();
                if (query.includes("#")) setMode("cards");
                else if (options.length === 1) {
                  try {
                    draft.insert(
                      noteLink(current.path, options[0].path, options[0].title),
                    );
                    onClose();
                  } catch (e) {
                    setError(String(e));
                  }
                }
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setCount(50);
              }}
            />
          </label>
          <small>
            {t(
              "选择笔记、图片或白板，插入后在正文中按住 ⌘ 或 Ctrl 点击打开。",
              "Choose a note, image or board. In the editor, ⌘-click or Ctrl-click to open.",
            )}
          </small>
          {query.includes("#") && (
            <button className="button small" onClick={() => setMode("cards")}>
              {t("查找文中标题或段落", "Find heading or passage")}
            </button>
          )}
          <div className="nt-results">
            {!options.length && (
              <small>
                {t(
                  "当前空间没有匹配的文档。",
                  "No matching documents in this space.",
                )}
              </small>
            )}
            {options.slice(0, count).map((doc) => (
              <button
                key={doc.id}
                title={doc.path}
                aria-label={displayName(doc.title)}
                aria-description={distinguish(doc.path)}
                onClick={() => {
                  try {
                    draft.insert(noteLink(current.path, doc.path, doc.title));
                    onClose();
                  } catch (e) {
                    setError(String(e));
                  }
                }}
              >
                <span>
                  {displayName(doc.title)}
                  <small
                    style={{
                      display: "block",
                      overflowWrap: "anywhere",
                      whiteSpace: "normal",
                    }}
                  >
                    {distinguish(doc.path)}
                  </small>
                </span>
                <Link2 size={16} />
              </button>
            ))}
            {options.length > count && (
              <button onClick={() => setCount(count + 50)}>
                {t("查看更多", "Show more")}
              </button>
            )}
          </div>
        </>
      ) : mode === "sources" ? (
        <Backlinks
          {...space}
          open={(doc, target) => {
            onClose();
            space.open(doc, target);
          }}
        />
      ) : (
        <>
          <label>
            {t("副本名称", "Name of copy")}
            <input
              value={title}
              maxLength={100}
              disabled={busy}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="nt-tabs">
            {[false, true].map((v) => (
              <button
                key={String(v)}
                disabled={busy || (v && !draft.selection)}
                aria-pressed={selection === v}
                onClick={() => setSelection(v)}
              >
                {v ? t("所选段落", "Selected text") : t("文章标题", "Headings")}
              </button>
            ))}
          </div>
          {typeof rows === "string" ? (
            <p role="alert">{rows}</p>
          ) : rows.length ? (
            <div className="nt-extract">
              {rows.map((row, i) => (
                <div
                  key={i}
                  style={{ paddingInlineStart: (row.depth - 1) * 14 }}
                >
                  {row.label}
                </div>
              ))}
            </div>
          ) : (
            <small>
              {t(
                "请先添加文章标题，或选中几行正文后再创建脑图。",
                "Add headings or select a passage before creating a map.",
              )}
            </small>
          )}
          <small>
            {t(
              "仅在本机创建独立副本。选择节点后点「回到原文」可对照来源。",
              "Creates a separate local copy. Select a node and choose Go to source to compare.",
            )}
          </small>
          <footer>
            <button
              className="button primary"
              disabled={
                busy ||
                typeof rows === "string" ||
                !rows.length ||
                !title.trim()
              }
              onClick={() => void create()}
            >
              <GitBranch size={15} />
              {t("创建可编辑脑图", "Create editable map")}
            </button>
          </footer>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </ModalDialog>,
    document.body,
  );
}

export interface OriginRequest {
  origin: Origin;
  documentId: string;
  node: string;
  name: string;
}
export function OriginReview({
  request,
  space,
  onClose,
  onRefresh,
}: {
  request: OriginRequest;
  space: NoteSpace;
  onClose: () => void;
  onRefresh: (value: string, source: Origin) => void;
}) {
  const doc = space.documents.find(
    (d) =>
      d.id === request.documentId &&
      d.projectId === space.current.projectId &&
      d.status === "ready",
  );
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (doc)
      invoke("note_source_snapshot", { documentId: doc.id })
        .then((v) => {
          if (active) setSnapshot(v);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    return () => {
      active = false;
    };
  }, [doc?.id]);
  const lines = snapshot?.content.split(/\r?\n/) ?? [];
  const found = locateOrigin(lines, request.origin);
  const line = found || request.origin.line;
  const now = lines[line - 1];
  const next = now
    ?.trim()
    .replace(/^#{1,6}\s+/, "")
    .trim();
  const label = t("对照来源", "Compare source");
  return createPortal(
    <ModalDialog label={label} className="nt-dialog" onClose={onClose}>
      <header>
        <strong>
          {label} · {request.name}
        </strong>
        <button
          className="nt-x"
          onClick={onClose}
          aria-label={t("关闭", "Close")}
        >
          <X size={17} />
        </button>
      </header>
      <small>{t("创建时的原文", "Original excerpt")}</small>
      <div className="nt-extract">{request.origin.excerpt}</div>
      {!doc ? (
        <small>
          {t(
            "原文不在当前空间，请检查回收站或备份。",
            "Source unavailable. Check trash or backups.",
          )}
        </small>
      ) : snapshot ? (
        <>
          <small>
            {doc.title} {line > 0 && ` · L${line}`} ·{" "}
            {found
              ? t("原句仍在", "Exact match")
              : t(
                  "未找到唯一原句，请核对当前内容",
                  "No unique match. Review current text.",
                )}
          </small>
          {now && <div className="nt-extract">{now}</div>}
          <footer>
            <button
              className="button"
              onClick={() => {
                onClose();
                space.open(
                  doc,
                  targetAt(doc, now !== undefined ? line : 1, snapshot.hash),
                );
              }}
            >
              <ArrowUpRight size={15} />
              {t("打开来源", "Open source")}
            </button>
            {!found && next && (
              <button
                className="button primary"
                onClick={() => {
                  try {
                    onRefresh(Array.from(next).slice(0, 100).join(""), {
                      line,
                      excerpt: now,
                    });
                    onClose();
                  } catch (e) {
                    setError(String(e));
                  }
                }}
              >
                {t("用此行更新节点", "Update from this line")}
              </button>
            )}
          </footer>
        </>
      ) : (
        !error && <small>{t("正在查找来源…", "Finding source…")}</small>
      )}
      {error && <p role="alert">{error}</p>}
    </ModalDialog>,
    document.body,
  );
}

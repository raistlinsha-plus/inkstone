import { useEffect, useId, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowRight,
  FileText,
  MessageSquareText,
  Search,
  TextQuote,
  X,
} from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale } from "../i18n";
import { isImeEvent } from "../platform/ime";
import type { LibraryView } from "../library";
import type { Workspace, SearchResult, FileEntry } from "../types";
import "./quick-search.css";

type HistoryHit = {
  id: string;
  title: string;
  general: boolean;
  scopeLabel: string;
};
export type SearchDestination =
  | { kind: "file"; path: string; passage?: SearchResult }
  | { kind: "history"; id: string; general: boolean }
  | { kind: "full"; query: string };
type Props = {
  workspace: Workspace;
  library: LibraryView;
  returnFocus?: HTMLElement;
  onClose: () => void;
  onOpen: (
    result: SearchDestination,
    projectId: string | null,
  ) => Promise<boolean>;
};
function flatten(files: FileEntry[]): { path: string; title: string }[] {
  return files.flatMap((f) =>
    f.directory ? flatten(f.children) : [{ path: f.path, title: f.name }],
  );
}
const displayError = (e: unknown) => String(e).replace(/^Error: /, "");
function snippet(text: string, term: string) {
  const offset = text.toLowerCase().indexOf(term.toLowerCase());
  const start = Math.max(0, offset - 35);
  return (
    (start ? "…" : "") +
    text
      .slice(start, start + 120)
      .replace(/\s+/g, " ")
      .trim() +
    (start + 120 < text.length ? "…" : "")
  );
}
export default function QuickSearch({
  workspace,
  library,
  returnFocus,
  onClose,
  onOpen,
}: Props) {
  const { t } = useLocale();
  const [project, setProject] = useState(workspace.managedProjectId || "");
  const [tab, setTab] = useState<"files" | "history">("files");
  const [value, setValue] = useState("");
  const [selected, setSelected] = useState(0);
  const [opening, setOpening] = useState(false);
  const [failure, setFailure] = useState("");
  const [result, setResult] = useState<{
    key: string;
    passages?: SearchResult[];
    history?: HistoryHit[];
    error?: string;
  }>();
  const input = useRef<HTMLInputElement>(null);
  const resultsId = useId();
  const term = value.trim(),
    key = JSON.stringify([tab, project, term]);
  const projects = library.projects.filter((p) => !p.archived);
  const titles = useMemo(() => {
    if (tab !== "files" || !term) return [];
    const candidates = project
      ? library.documents.filter(
          (d) => d.projectId === project && d.status === "ready",
        )
      : flatten(workspace.files);
    const lower = term.toLowerCase();
    return candidates
      .filter(
        (d) =>
          d.title.toLowerCase().includes(lower) ||
          d.path.toLowerCase().includes(lower),
      )
      .slice(0, 12);
  }, [tab, term, project, library.documents, workspace.files]);
  useEffect(() => {
    setSelected(0);
    setFailure("");
    if (tab === "files" && !term) return;
    let live = true;
    const timer = setTimeout(async () => {
      try {
        const args = { projectId: project || null, query: term };
        const next =
          tab === "files"
            ? {
                passages: await invoke<SearchResult[]>(
                  "quick_search_passages",
                  args,
                ),
              }
            : {
                history: await invoke<HistoryHit[]>(
                  "quick_search_history",
                  args,
                ),
              };
        if (live) setResult({ key, ...next });
      } catch (e) {
        if (live) setResult({ key, error: displayError(e) });
      }
    }, 160);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key, tab, project, term]);
  const current = result?.key === key ? result : undefined;
  type Row = {
    key: string;
    title: string;
    detail: string;
    group: string;
    target: SearchDestination;
  };
  const rows: Row[] = titles.map((d) => ({
    key: "file" + d.path,
    title: d.title,
    detail: d.path !== d.title ? d.path : "",
    group: t("文档", "Documents"),
    target: { kind: "file", path: d.path },
  }));
  for (const hit of current?.passages || [])
    rows.push({
      key: "passage" + hit.id,
      title:
        (hit.title || hit.path) + " · " + t("行 ", "line ") + hit.startLine,
      detail: snippet(hit.text, term),
      group: t("正文片段", "Passages"),
      target: { kind: "file", path: hit.path, passage: hit },
    });
  for (const hit of current?.history || [])
    rows.push({
      key: hit.id,
      title: hit.title,
      detail: hit.general ? t("普通问答", "General chat") : hit.scopeLabel,
      group: t("会话", "Conversations"),
      target: { kind: "history", id: hit.id, general: hit.general },
    });
  const active = Math.min(selected, rows.length - 1);
  useEffect(() => {
    if (active >= 0)
      document
        .getElementById(resultsId + "-" + active)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [active, resultsId]);
  const enter = async (target: SearchDestination) => {
    if (opening) return;
    setOpening(true);
    try {
      if (await onOpen(target, project || null)) onClose();
      else
        setFailure(
          t(
            "暂时无法打开，请检查当前文档或稍后重试。",
            "Could not open this item. Check the current document and try again.",
          ),
        );
    } catch (error) {
      setFailure(displayError(error));
    } finally {
      setOpening(false);
    }
  };
  const loading = !current && (tab === "history" || !!term);
  return (
    <ModalDialog
      label={t("搜索工作台", "Search workspace")}
      onClose={onClose}
      busy={opening}
      returnFocus={returnFocus}
      className="quick-search"
    >
      <div className="quick-search-head">
        <Search size={19} aria-hidden="true" />
        <input
          ref={input}
          role="combobox"
          data-autofocus
          maxLength={200}
          value={value}
          aria-label={
            tab === "files"
              ? t("查找标题或原文", "Find a title or passage")
              : t("查找会话或提问", "Find a chat or question")
          }
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={resultsId}
          aria-activedescendant={
            active >= 0 ? resultsId + "-" + active : undefined
          }
          placeholder={
            tab === "files"
              ? t("查找标题或原文…", "Find a title or passage…")
              : t(
                  "查找会话标题或以前的提问…",
                  "Find a chat or an earlier question…",
                )
          }
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (isImeEvent(e.nativeEvent) || isImeEvent(e)) return;
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              setSelected((i) =>
                Math.max(
                  0,
                  Math.min(
                    rows.length - 1,
                    i + (e.key === "ArrowDown" ? 1 : -1),
                  ),
                ),
              );
            } else if (e.key === "Enter" && active >= 0) {
              e.preventDefault();
              void enter(rows[active].target);
            }
          }}
        />
        <button
          type="button"
          className="icon-button"
          onClick={onClose}
          disabled={opening}
          aria-label={t("关闭搜索", "Close search")}
        >
          <X size={16} />
        </button>
      </div>
      <div className="quick-search-filters">
        <div role="group" aria-label={t("查找内容", "Search for")}>
          {(["files", "history"] as const).map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={tab === k}
              onClick={() => {
                setTab(k);
                input.current?.focus();
              }}
            >
              {k === "files"
                ? t("空间资料", "Space files")
                : t("会话历史", "Chat history")}
            </button>
          ))}
        </div>
        <select
          value={project}
          aria-label={t("搜索空间", "Search in space")}
          onChange={(e) => {
            setProject(e.target.value);
            input.current?.focus();
          }}
        >
          {!workspace.managedProjectId && (
            <option value="">{workspace.name}</option>
          )}
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
        </select>
      </div>
      <div
        className="quick-search-results"
        role="listbox"
        id={resultsId}
        aria-label={t("搜索结果", "Search results")}
        aria-busy={loading}
      >
        {rows.map((row, i) => (
          <div key={row.key} role="presentation">
            {row.group !== rows[i - 1]?.group && (
              <div className="quick-search-group" aria-hidden="true">
                {row.group}
              </div>
            )}
            <button
              type="button"
              role="option"
              id={resultsId + "-" + i}
              aria-selected={i === active}
              tabIndex={-1}
              disabled={opening}
              aria-label={row.group + " · " + row.title}
              onPointerMove={() => setSelected(i)}
              onClick={() => void enter(row.target)}
            >
              {row.target.kind === "history" ? (
                <MessageSquareText size={17} />
              ) : row.target.kind === "file" && row.target.passage ? (
                <TextQuote size={17} />
              ) : (
                <FileText size={17} />
              )}
              <span>
                <strong>{row.title}</strong>
                {row.detail && <small>{row.detail}</small>}
              </span>
            </button>
          </div>
        ))}
      </div>
      <div className="quick-search-status" role="status">
        {failure ||
          current?.error ||
          (loading
            ? t("正在本机查找…", "Searching locally…")
            : rows.length
              ? t("找到 " + rows.length + " 项", rows.length + " results")
              : !term && tab === "files"
                ? t(
                    "输入关键词，查找这个空间的文档和已索引正文。",
                    "Enter a term to find documents and indexed passages in this space.",
                  )
                : t("没有找到匹配项", "No matches"))}
      </div>
      {tab === "files" && (
        <button
          type="button"
          className="quick-search-full"
          disabled={opening}
          onClick={() => void enter({ kind: "full", query: term })}
        >
          {t("进入完整资料检索", "Open detailed search")}
          <ArrowRight size={15} />
        </button>
      )}
    </ModalDialog>
  );
}

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryDocument } from "../library";
import type { SearchResult } from "../types";
import { translate as t } from "../i18n";
import { ArrowUpRight } from "lucide-react";
import "./note-tools.css";

export type GoToNote = (doc: LibraryDocument, target: SearchResult) => void;
export interface NoteSpace {
  current: LibraryDocument;
  documents: LibraryDocument[];
  open: GoToNote;
  createMap: (title: string, source: string, original: string) => Promise<void>;
}
export interface Snapshot {
  content: string;
  hash: string;
}
export interface Hit {
  id: string;
  line: number;
  snippet: string;
  hash: string;
}
interface Data {
  hits: Hit[];
  limited: boolean;
  skipped: number;
}
export function targetAt(
  doc: LibraryDocument,
  line: number,
  hash: string,
): SearchResult {
  return {
    id: 0,
    text: "",
    path: doc.path,
    heading: "",
    startLine: line,
    endLine: line,
    score: 1,
    hash,
  };
}
export function useHits(documentId: string, query?: string) {
  const [state, setState] = useState<{
    key: string;
    data?: Data;
    error?: string;
  }>();
  const key = JSON.stringify([documentId, query]);
  useEffect(() => {
    if (query === "") return;
    let active = true;
    const timer = setTimeout(
      () => {
        invoke<Data>("note_context", { documentId, imagesQuery: query ?? null })
          .then((data) => {
            if (active) setState({ key, data });
          })
          .catch((e) => {
            if (active) setState({ key, error: String(e) });
          });
      },
      query ? 270 : 0,
    );
    return () => {
      clearTimeout(timer);
      active = false;
    };
  }, [documentId, key, query]);
  return state?.key === key ? state : undefined;
}
export function hitSummary(data?: Data) {
  if (!data) return "";
  return [
    data.limited ? t("已达查询上限", "Search limit reached") : "",
    data.skipped
      ? t(
          `跳过 ${data.skipped} 份不可读文件`,
          `Skipped ${data.skipped} unreadable files`,
        )
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Backlinks({
  documents,
  current,
  open,
}: Pick<NoteSpace, "documents" | "current" | "open">) {
  const state = useHits(current.id);
  const byId = new Map(
    documents
      .filter((d) => d.status === "ready" && d.projectId === current.projectId)
      .map((d) => [d.id, d]),
  );
  if (state?.error) return <p role="alert">{state.error}</p>;
  if (!state?.data)
    return (
      <small role="status">
        {t(
          "正在核对当前空间的已保存笔记…",
          "Checking saved notes in this space…",
        )}
      </small>
    );
  const { data } = state;
  const rows = data.hits.filter((h) => byId.has(h.id));
  const count = new Set(rows.map((h) => h.id)).size;
  return (
    <div className="nt-results">
      <small>
        {rows.length
          ? t(
              `${count} 篇已保存笔记引用了这里 · ${rows.length} 处`,
              `Referenced by ${count} saved notes · ${rows.length} links`,
            )
          : t(
              "没有找到引用这里的已保存笔记。",
              "No references in saved notes.",
            )}{" "}
        {hitSummary(data)}
      </small>
      {rows.map((h, index) => {
        const note = byId.get(h.id)!;
        return (
          <button
            key={note.id + ":" + index}
            onClick={() => open(note, targetAt(note, h.line, h.hash))}
          >
            <span>
              {note.title}{" "}
              <small>
                · {t("第 ", "Line ")}
                {h.line}
                {t(" 行", "")}
              </small>
              <small>{h.snippet}</small>
            </span>
            <ArrowUpRight size={15} />
          </button>
        );
      })}
    </div>
  );
}

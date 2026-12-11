import { useState, useEffect, useRef, useId } from "react";
import { label } from "../library/mediaTypes";
import { layout } from "../library/Organization";
import { msg, translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import type { LibraryDocument } from "../library";

// The native Wiki policy counts the union of previously authorized and newly selected IDs.
const wikiLimit = 1000;
export default function WikiDocumentPicker({
  documents,
  selectedIds,
  filter,
  onFilter,
  onChange,
  busy,
  mode = "policy",
  authorized = [],
}: {
  documents: LibraryDocument[];
  selectedIds: string[];
  filter: string;
  onFilter: (filter: string) => void;
  onChange: (ids: string[]) => void;
  busy: boolean;
  mode?: "office" | "topic" | "policy";
  authorized?: string[];
}) {
  const [selectedOnly, setSelectedOnly] = useState(false);
  const [places, setPlaces] = useState<{
    project: string;
    locations: Record<string, string>;
  }>();
  const [folderError, setFolderError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const prefix = useId();
  const project = documents[0]?.projectId;
  const limit = mode === "office" ? 5 : wikiLimit;
  useEffect(() => {
    let active = true;
    setPlaces(undefined);
    setFolderError(false);
    if (project && mode !== "policy") {
      void layout(project)
        .then((result) => {
          if (!active) return;
          if (result?.locations)
            setPlaces({ project, locations: result.locations });
          else setFolderError(true);
        })
        .catch(() => {
          if (active) setFolderError(true);
        });
    }
    return () => {
      active = false;
    };
  }, [project, mode, attempt]);
  function returnToResults() {
    setSelectedOnly(false);
    requestAnimationFrame(() => (search.current ?? toggle.current)?.focus());
  }
  useEffect(() => {
    if (!selectedOnly) return;
    const close = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        isImeEvent(event) ||
        !pane.current?.contains(document.activeElement)
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      returnToResults();
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [selectedOnly]);

  const selected = new Set(selectedIds);
  const existing = new Set(mode === "topic" ? authorized : []);
  const used = new Set([...existing, ...selected]);
  const remaining = Math.max(0, limit - used.size);
  const query = filter.trim().toLocaleLowerCase();
  const matches = documents.filter((doc) =>
    label(doc.title).toLocaleLowerCase().includes(query),
  );
  const shown = selectedOnly
    ? documents.filter((doc) => selected.has(doc.id))
    : matches;
  const matchIds = new Set(matches.map((doc) => doc.id));
  const unchecked = matches.filter((doc) => !selected.has(doc.id));
  const allChecked = matches.length > 0 && !unchecked.length;
  const someChecked = unchecked.length < matches.length;
  const exceedsLimit =
    unchecked.filter((doc) => !used.has(doc.id)).length > remaining;
  const placesReady = places?.project === project && !!places;
  const titles = new Set<string>(),
    repeated = new Set<string>();
  for (const doc of documents) {
    const name = label(doc.title);
    if (titles.has(name)) repeated.add(name);
    titles.add(name);
  }
  function removeMatches() {
    onChange(selectedIds.filter((id) => !matchIds.has(id)));
  }
  if (!documents.length && !selectedIds.length)
    return (
      <small>
        {mode === "office"
          ? t(
              "此空间没有可选的 Markdown 笔记。",
              "This space has no available Markdown notes.",
            )
          : msg("请先在当前空间导入或新建文档。")}
      </small>
    );

  return (
    <div className="source-selector" ref={pane}>
      {!selectedOnly && (
        <label className="source-search">
          {msg("筛选资料")}
          <input
            type="search"
            ref={search}
            value={filter}
            disabled={busy}
            placeholder={t("搜索文档标题…", "Search document titles…")}
            onChange={(e) => onFilter(e.target.value)}
          />
        </label>
      )}
      <div className="source-selector-summary">
        <small role="status">
          {t(
            `已选 ${selected.size} / ${limit} · ${shown.length} 项结果`,
            `Selected ${selected.size} / ${limit} · ${shown.length} ${shown.length === 1 ? "result" : "results"}`,
          )}
        </small>
        <button
          type="button"
          ref={toggle}
          aria-pressed={selectedOnly}
          onClick={() =>
            selectedOnly ? returnToResults() : setSelectedOnly(true)
          }
        >
          {selectedOnly
            ? t("返回搜索结果", "Back to results")
            : t("查看已选", "View selected")}
        </button>
      </div>
      {folderError && (
        <small>
          {t("目录未能读取", "Folders unavailable")}{" "}
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            {t("重试", "Retry")}
          </button>
        </small>
      )}
      <div className="wiki-picker">
        {!selectedOnly && mode !== "office" && (
          <div className="wiki-picker-actions">
            <label>
              <input
                type="checkbox"
                aria-label={
                  query
                    ? t(
                        `全选筛选结果，共 ${matches.length} 篇`,
                        `Select all ${matches.length} matching documents`,
                      )
                    : t(
                        `全选 ${matches.length} 篇资料`,
                        `Select all ${matches.length} documents`,
                      )
                }
                checked={allChecked}
                ref={(el) => {
                  if (el) el.indeterminate = someChecked && !allChecked;
                }}
                disabled={busy || !matches.length || exceedsLimit}
                onChange={(e) =>
                  e.target.checked
                    ? onChange([...selectedIds, ...unchecked.map((d) => d.id)])
                    : removeMatches()
                }
              />
              {query
                ? t("全选筛选结果", "Select all matches")
                : t("全选", "Select all")}
            </label>
            <button
              type="button"
              disabled={busy || !(query ? someChecked : selected.size)}
              onClick={() => (query ? removeMatches() : onChange([]))}
            >
              {query
                ? t("清除筛选内已选", "Clear selected matches")
                : t("清除已选", "Clear selection")}
            </button>
          </div>
        )}
        {((mode === "topic" && exceedsLimit) ||
          (mode === "office" && !remaining)) && (
          <small className="source-picker-limit">
            {mode === "topic"
              ? t(
                  `还可新增授权 ${remaining} 篇，可继续选择已授权资料。`,
                  `You can authorize ${remaining} more documents. Already authorized documents remain available.`,
                )
              : t(
                  "已选满 5 篇，移除一篇后可继续选择。",
                  "Five documents selected. Remove one to choose another.",
                )}
          </small>
        )}
        <div className="wiki-document-list">
          {shown.map((doc) => {
            const folder = placesReady
              ? places.locations[doc.id] || t("空间根目录", "Space root")
              : "";
            const description = prefix + doc.id;
            const name = label(doc.title);
            return (
              <label key={doc.id} className="source-choice">
                <input
                  type="checkbox"
                  checked={selected.has(doc.id)}
                  aria-label={
                    folder && repeated.has(name) ? name + " · " + folder : name
                  }
                  aria-describedby={description}
                  disabled={
                    busy ||
                    (!selected.has(doc.id) &&
                      !existing.has(doc.id) &&
                      !remaining)
                  }
                  onChange={(e) =>
                    onChange(
                      e.target.checked
                        ? [...selectedIds, doc.id]
                        : selectedIds.filter((id) => id !== doc.id),
                    )
                  }
                />
                <span>{name}</span>
                <small id={description}>
                  {[
                    folder,
                    mode === "topic"
                      ? existing.has(doc.id)
                        ? t("已授权", "Authorized")
                        : t("新增授权", "New authorization")
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </label>
            );
          })}
          {!shown.length && (
            <small>
              {selectedOnly
                ? t("尚未选择资料。", "No documents selected.")
                : msg("没有匹配的资料。")}{" "}
              {!selectedOnly && query && (
                <button
                  type="button"
                  onClick={() => {
                    onFilter("");
                    search.current?.focus();
                  }}
                >
                  {t("清空搜索", "Clear search")}
                </button>
              )}
            </small>
          )}
        </div>
      </div>
    </div>
  );
}

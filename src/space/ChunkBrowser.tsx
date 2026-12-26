import { useState } from "react";
import {
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Link2,
  RotateCcw,
  Scissors,
  Search,
  Undo2,
} from "lucide-react";
import { translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import {
  chunkApi,
  type SpaceDocument,
  type Change,
  type Edit,
  type Piece,
  type Page,
} from "./chunkApi";
import { lines, stateLabel, strategyLabel, useRead } from "./state";

interface Props {
  root: string;
  doc: SpaceDocument;
  initialLine?: number;
  hitHash?: string;
  readOnly: boolean;
  busy: boolean;
  onReview: (change: Change) => void;
  onTrial: () => void;
  onOpen?: (path: string, line: number) => void;
}
const limit = 24;
export default function ChunkBrowser(props: Props) {
  const { root, doc, initialLine, onReview, onTrial, readOnly, busy } = props;
  const [line, setLine] = useState(
    initialLine && initialLine > 0 ? initialLine : undefined,
  );
  const [query, setQuery] = useState("");
  const [input, setInput] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [retry, setRetry] = useState(0);
  const request = {
    root,
    path: doc.path,
    offset,
    limit,
    ...(line ? { line } : {}),
    ...(query ? { query } : {}),
  };
  const read = useRead(JSON.stringify([request, retry]), () =>
    chunkApi.page(request),
  );
  const page = read?.value;
  const chosen =
    page?.items.find((p) => p.index === selected) ?? page?.items[0];
  const detail = useRead(
    !page || page.stale || !chosen
      ? null
      : JSON.stringify([root, doc.path, page.revision, chosen.index, retry]),
    () => chunkApi.page({ root, path: doc.path, detail: chosen!.index }),
  );
  const item = detail?.value?.items.find((p) => p.index === chosen?.index);
  const obsolete =
    page?.stale ||
    detail?.value?.stale ||
    (detail?.value && page?.revision !== detail.value.revision);
  const refresh = () => {
    setSelected(null);
    setOffset(0);
    setRetry((n) => n + 1);
  };
  const find = (text: string) => {
    setLine(undefined);
    setQuery(text.trim());
    setSelected(null);
    setOffset(0);
  };
  const conflict = page?.strategy === "conflict" || doc.strategy === "conflict";
  const retryButton = (
    <button className="sm-link" onClick={refresh}>
      {t("重新读取", "Reload")}
    </button>
  );
  const automatic = () =>
    onReview({
      kind: "preview",
      reset: conflict || page?.strategy === "manual" || doc.excludedCount > 0,
      request: {
        root,
        paths: [doc.path],
        strategy: "auto",
        maxChars: page?.maxChars || 1600,
        revision: page?.revision,
      },
    });
  return (
    <div className="sm-stack sm-chunk-content">
      <header className="sm-between">
        <div>
          <h3 title={doc.path}>{doc.title}</h3>
          <small>
            {t("关键词", "Keyword")} · {stateLabel(doc.keywordState)}
            {" · "}
            {t("向量", "Vectors")} · {stateLabel(doc.vectorState)}
          </small>
        </div>
        <button className="sm-btn" onClick={onTrial}>
          {t("预览如何切分", "Try splitting")}
        </button>
      </header>
      <div className="sm-meta">
        <span>
          {doc.chunkCount} {t("片已入索引", "indexed")}
        </span>
        <span>
          {doc.vectorCount} {t("条已存向量", "stored vectors")}
        </span>
        <span>
          {doc.excludedCount} {t("片已排除", "excluded")}
        </span>
        {(page?.strategy || doc.strategy) && (
          <span>{strategyLabel(page?.strategy || doc.strategy!)}</span>
        )}
      </div>
      <details className="sm-fold">
        <summary>{t("路径与版本", "Path and versions")}</summary>
        <div>{doc.path}</div>
        <div>
          {t("正文指纹", "Source hash")} ·{" "}
          {page?.sourceHash || doc.sourceHash || "—"}
        </div>
        <div>
          {t("索引指纹", "Indexed hash")} ·{" "}
          {page?.indexedHash || doc.indexedHash || "—"}
        </div>
        <div>
          {t("最近更新", "Last indexed")} ·{" "}
          {doc.indexedAt
            ? new Date(doc.indexedAt * 1000).toLocaleString()
            : "—"}
        </div>
      </details>
      {(doc.error || doc.reason) && (
        <p className={doc.error ? "sm-warning" : ""}>
          {doc.error || doc.reason}
        </p>
      )}
      {!read ? (
        <p role="status">{t("正在读取切片…", "Loading chunks…")}</p>
      ) : read.error ? (
        <p role="alert" className="sm-warning">
          {read.error} {retryButton}
        </p>
      ) : (
        page && (props.hitHash && page.sourceHash !== props.hitHash ? (
          <p role="alert" className="sm-warning">{t(
            "命中后文档已更新。请返回试查原问题，再检查对应切片。",
            "This document changed after the search. Run the question again to locate its current chunk.",
          )}</p>
        ) : (
          <>
            {(obsolete || conflict) && (
              <div className="sm-warning" role="alert">
                {conflict
                  ? t(
                      "原文已变，无法唯一定位手动边界。请先核对原文，再决定是否恢复自动切分。",
                      "The source changed and manual boundaries are ambiguous. Check the source before resetting them.",
                    )
                  : t(
                      "正文或索引版本已变，已停止显示旧定位。可重新读取，或先预览更新。",
                      "The source or index changed. Old anchors are hidden. Reload or preview an update.",
                    )}{" "}
                {retryButton}
              </div>
            )}
            {!obsolete && !conflict && (
              <>
                <form
                  className="sm-query"
                  onSubmit={(e) => {
                    e.preventDefault();
                    find(input);
                  }}
                >
                  <input
                    type="search"
                    aria-label={t("查找切片", "Search chunks")}
                    placeholder={t(
                      "查找切片中的原词…",
                      "Find words in chunks…",
                    )}
                    value={input}
                    onChange={(e) => {
                      setInput(e.target.value);
                      if (!e.target.value) find("");
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && isImeEvent(e))
                        e.preventDefault();
                    }}
                  />
                  <button className="sm-btn" type="submit">
                    <Search size={15} />
                    {t("查找", "Find")}
                  </button>
                  {(query || line) && (
                    <button
                      type="button"
                      className="sm-link"
                      onClick={() => {
                        setInput("");
                        find("");
                      }}
                    >
                      {t("显示全部", "Show all")}
                    </button>
                  )}
                </form>
                <div className="sm-between">
                  <small>
                    {line
                      ? t("定位第 " + line + " 行", "Line " + line)
                      : query
                        ? t("匹配", "Matches") + " “" + query + "”"
                        : t("全部切片", "All chunks")}{" "}
                    · {page.total}
                  </small>
                  {page.total > limit && (
                    <div className="sm-row">
                      <button
                        className="sm-icon"
                        aria-label={t("上一页", "Previous page")}
                        disabled={offset === 0}
                        onClick={() => {
                          setOffset(Math.max(0, offset - limit));
                          setSelected(null);
                        }}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      <small>
                        {Math.floor(offset / limit) + 1} /{" "}
                        {Math.ceil(page.total / limit)}
                      </small>
                      <button
                        className="sm-icon"
                        aria-label={t("下一页", "Next page")}
                        disabled={offset + limit >= page.total}
                        onClick={() => {
                          setOffset(offset + limit);
                          setSelected(null);
                        }}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  )}
                </div>
                {page.items.length ? (
                  <div
                    className="sm-list sm-pieces"
                    key={JSON.stringify(request)}
                  >
                    {page.items.map((p) => (
                      <button
                        key={p.index}
                        aria-pressed={chosen?.index === p.index}
                        onClick={() => setSelected(p.index)}
                        title={p.heading || p.preview}
                      >
                        <small>#{p.index + 1}</small>
                        <span>{p.preview || p.heading || "—"}</span>
                        <small>
                          {lines(p)} ·{" "}
                          {p.excluded
                            ? t("已排除", "Excluded")
                            : p.vector
                              ? t("有向量", "Vector")
                              : t("仅关键词", "Keyword")}
                        </small>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="sm-note">
                    {query || line
                      ? t(
                          "没有对应的切片，请清除筛选条件。",
                          "No matching chunks. Clear the filter to see all.",
                        )
                      : t(
                          "还没有可查看的切片。可以先在本机试切，直接问本篇不需要建索引。",
                          "No chunks yet. Try a local preview. Direct reading needs no index.",
                        )}
                  </p>
                )}
                {chosen &&
                  (!detail ? (
                    <p role="status">{t("正在读取原文…", "Loading source…")}</p>
                  ) : detail.error || !item || item.text == null ? (
                    <p className="sm-warning" role="alert">
                      {detail.error ??
                        t(
                          "该片段已变化，请重试。",
                          "This chunk changed. Please retry.",
                        )}{" "}
                      {retryButton}
                    </p>
                  ) : (
                    <PieceDetail
                      key={page.revision + "-" + item.index}
                      {...props}
                      page={page}
                      piece={item}
                    />
                  ))}
              </>
            )}
            {!readOnly && (
              <div className="sm-row sm-bottom">
                {(conflict ||
                  page.strategy === "manual" ||
                  doc.excludedCount > 0) && (
                  <button
                    className="sm-btn"
                    disabled={busy}
                    onClick={automatic}
                  >
                    <RotateCcw size={15} />
                    {t("恢复自动切分", "Reset to automatic")}
                  </button>
                )}
                {page.canUndo && (
                  <button
                    className="sm-btn"
                    disabled={busy || !!obsolete || conflict}
                    onClick={() =>
                      onReview({
                        kind: "undo",
                        root,
                        path: doc.path,
                        revision: page.revision,
                      })
                    }
                  >
                    <Undo2 size={15} />
                    {t("回退上次更新", "Roll back last update")}
                  </button>
                )}
              </div>
            )}
          </>
        ))
      )}
    </div>
  );
}
function PieceDetail({
  piece,
  page,
  root,
  doc,
  busy,
  readOnly,
  onReview,
  onOpen,
}: Props & { piece: Piece; page: Page }) {
  const [at, setAt] = useState(0);
  const [compare, setCompare] = useState(true);
  const text = piece.text ?? "";
  // Rust counts Unicode scalar values. UTF-16 offsets would split emoji in half.
  const chars = Array.from(text);
  const left = chars.slice(0, at).join(""),
    right = chars.slice(at).join("");
  const following = page.items.find((p) => p.index === piece.index + 1);
  const last = piece.index + 1 >= doc.chunkCount + doc.excludedCount;
  const edit = (action: Edit["action"]) =>
    onReview({
      kind: "preview",
      original: piece,
      request: {
        root,
        paths: [doc.path],
        strategy: "keep",
        maxChars: page.maxChars || 1600,
        revision: page.revision,
        edits: [
          { action, index: piece.index, ...(action === "split" ? { at } : {}) },
        ],
      },
    });
  return (
    <section
      className="sm-stack sm-piece"
      aria-label={t("切片详情", "Chunk details")}
    >
      <div className="sm-between">
        <strong>
          #{piece.index + 1} · {lines(piece)} · {piece.chars} {t("字", "chars")}
        </strong>
        {onOpen && (
          <button
            className="sm-link"
            onClick={() => onOpen(doc.path, piece.startLine)}
          >
            {t("回到原文", "Open source")}
            <ArrowUpRight size={14} />
          </button>
        )}
      </div>
      {piece.heading && <small>{piece.heading}</small>}
      <pre className="sm-excerpt">
        {at ? (
          <>
            {left}
            <mark aria-label={t("拆分边界", "Split boundary")}>│</mark>
            {right}
          </>
        ) : (
          text
        )}
      </pre>
      {at ? (
        <div className="sm-split">
          <label>
            {t("在第 " + at + " 字后拆分", "Split after character " + at)}
            <input
              type="range"
              min={1}
              max={chars.length - 1}
              aria-label={t("拆分位置", "Split position")}
              value={at}
              onChange={(e) => setAt(Number(e.target.value))}
            />
          </label>
          <button className="sm-btn" onClick={() => setAt(0)}>
            {t("取消拆分", "Cancel split")}
          </button>
          <button
            className="sm-btn sm-primary"
            disabled={busy || !left.trim() || !right.trim()}
            onClick={() => edit("split")}
          >
            {t("预览拆分", "Preview split")}
          </button>
        </div>
      ) : (
        <div className="sm-row">
          {!readOnly && (
            <>
              <button
                className="sm-btn"
                disabled={busy || piece.excluded || chars.length < 2}
                onClick={() => setAt(Math.floor(chars.length / 2))}
              >
                <Scissors size={15} />
                {t("拆分", "Split")}
              </button>
              <button
                className="sm-btn"
                disabled={busy || piece.excluded || last || following?.excluded}
                onClick={() => edit("merge")}
              >
                <Link2 size={15} />
                {t("与下一片合并", "Merge with next")}
              </button>
              <button
                className="sm-btn"
                disabled={busy}
                onClick={() => edit(piece.excluded ? "restore" : "exclude")}
              >
                {piece.excluded ? <Eye size={15} /> : <EyeOff size={15} />}
                {piece.excluded
                  ? t("恢复检索", "Restore search")
                  : t("排除检索", "Exclude from search")}
              </button>
              {!piece.excluded && <small>{t("仅从索引检索中排除，原文仍会保留。","Excludes this chunk from index searches. The original stays intact.")}</small>}
            </>
          )}
          <button
            className="sm-link"
            aria-expanded={compare}
            onClick={() => setCompare(!compare)}
          >
            {compare
              ? t("收起原文", "Hide source")
              : t("对照原文", "Compare source")}
          </button>
        </div>
      )}
      {compare && (
        <div className="sm-source">
          <small>
            {t("原文对照", "Original text")} · {lines(piece)}
          </small>
          {piece.source != null ? (
            <pre>{piece.source}</pre>
          ) : (
            <p>
              {t(
                "原文暂不可用，请核对来源。",
                "Source unavailable. Check the document.",
              )}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

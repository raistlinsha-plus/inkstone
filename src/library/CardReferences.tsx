import { useEffect, useMemo, useState } from "react";
import { invoke } from "../platform/ipc";
import {
  ArrowLeft,
  ArrowUpRight,
  BookMarked,
  RefreshCcw,
  Search,
} from "lucide-react";
import {
  cardBlock,
  cardParts,
  isCard,
  modeName,
  references,
  resolvePart,
  type CardPart,
  type CopyMode,
  type Reference,
} from "../content/cardReferences";
import { sourceDocument } from "../content/readingNotes";
import { translate as t, systemMessage } from "../i18n";
import { targetAt, type NoteSpace, type Snapshot } from "./NoteLinks";
import type { OpenTools } from "./NoteTools";
import type { LibraryDocument } from "../library";
import { isTaskNote } from "./mediaTypes";
import "./card-references.css";

const read = (documentId: string) =>
  invoke("note_source_snapshot", { documentId });
function snapshot(
  doc: LibraryDocument | undefined,
  set: (s?: Snapshot) => void,
  error: (e: string) => void,
  current?: Reference,
) {
  let active = true;
  set(undefined);
  error("");
  if (doc)
    void read(doc.id)
      .then((s) => {
        if (active) set(s);
      })
      .catch((e) => {
        if (active) error(systemMessage(String(e)));
      });
  else if (current)
    error(
      t(
        "找不到原文，已保留摘录。",
        "Source unavailable. The quote is preserved.",
      ),
    );
  return () => {
    active = false;
  };
}

interface Props {
  space: NoteSpace;
  draft: OpenTools;
  close: () => void;
  busy: boolean;
  lock: (b: boolean) => void;
}

export function ReferencePicker({ space, draft, close, busy, lock }: Props) {
  const [query, search] = useState(draft.filter ?? "");
  const [onlyCards, filter] = useState(false);
  const [chosen, choose] = useState<string>();
  const [limit, more] = useState(50);
  const doc = chosen
    ? sourceDocument(space.documents, space.current, chosen)
    : undefined;
  const options = space.documents.filter(
    (d) =>
      d.projectId === space.current.projectId &&
      d.id !== space.current.id &&
      d.status === "ready" &&
      isTaskNote(d.path) &&
      (!onlyCards || isCard(d.title)) &&
      d.title.toLowerCase().includes(query.split("#")[0].trim().toLowerCase()),
  );
  if (doc)
    return (
      <ChoosePart
        key={doc.id}
        {...{ space, draft, close, doc, busy, lock }}
        filter={query.split("#").slice(1).join("#")}
        back={() => choose(undefined)}
      />
    );
  return (
    <>
      <div className="cr-search">
        <label className="nt-filter">
          <Search size={15} />
          <input
            data-autofocus
            type="search"
            value={query}
            onChange={(e) => {
              search(e.target.value);
              more(50);
            }}
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !e.nativeEvent.isComposing &&
                options.length === 1
              )
                choose(options[0].id);
            }}
            placeholder={t(
              "笔记名 #标题或段落",
              "Note name #heading or passage",
            )}
            aria-label={t("搜索资料", "Find material")}
          />
        </label>
        <button
          className="button small"
          aria-pressed={onlyCards}
          onClick={() => {
            filter(!onlyCards);
            more(50);
          }}
        >
          <BookMarked size={15} />
          {t("只看卡片", "Cards only")}
        </button>
      </div>
      <small>
        {t(
          "选中原文后，可用「记下想法 → 存为知识卡片」保存独立的 .card.md 笔记。",
          "Select text, then use Add thought → Save as card to save a standalone .card.md note.",
        )}
      </small>
      <div className="nt-results">
        {options.slice(0, limit).map((d) => (
          <button key={d.id} onClick={() => choose(d.id)}>
            <span>
              {d.title}
              <small>{d.path}</small>
            </span>
            <ArrowUpRight size={15} />
          </button>
        ))}
        {!options.length && (
          <small>{t("没有匹配的资料。", "No matching material.")}</small>
        )}
        {options.length > limit && (
          <button onClick={() => more(limit + 50)}>
            {t("查看更多", "Show more")}
          </button>
        )}
      </div>
    </>
  );
}

function ChoosePart({
  space,
  draft,
  close,
  doc,
  busy,
  lock,
  filter,
  back,
  item,
}: Props & {
  doc: LibraryDocument;
  filter: string;
  back?: () => void;
  item?: Reference;
}) {
  const [mode, setMode] = useState<CopyMode>(item?.mode ?? "snapshot");
  const [query, search] = useState(filter);
  const [snap, setSnap] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [index, setIndex] = useState<number>();
  const [limit, more] = useState(60);
  const [auto, resolve] = useState<CardPart>();
  useEffect(
    () => snapshot(doc, setSnap, setError, item),
    [doc.id, doc.updated, item],
  );
  const result = useMemo(() => {
    try {
      return { parts: snap ? cardParts(snap.content) : [] };
    } catch (e) {
      return { error: String(e), parts: [] };
    }
  }, [snap]);
  useEffect(() => {
    let active = true;
    resolve(undefined);
    if (item && snap)
      void resolvePart(item, snap.content, snap.hash, result.parts)
        .then((p) => {
          if (active) resolve(p);
        })
        .catch(() => {});
    return () => {
      active = false;
    };
  }, [item, snap, result]);
  const parts = result.parts.filter((part) =>
    part.excerpt.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const chosen =
    parts.find((p) => p.start === index) ??
    (auto && parts.includes(auto)
      ? auto
      : !item
        ? (parts.find((p) => !p.heading) ?? parts[0])
        : undefined);
  async function insert() {
    if (!chosen || !snap || busy) return;
    lock(true);
    setError("");
    try {
      const block = await cardBlock(
        doc.title,
        doc.id,
        snap.hash,
        snap.content,
        chosen,
        mode,
      );
      const fresh = await read(doc.id);
      if (fresh.hash !== snap.hash) {
        setSnap(fresh);
        setIndex(undefined);
        throw Error(
          t("原文已更新，请重新核对。", "Source changed. Check again."),
        );
      }
      if (item) {
        if (!draft.replace)
          throw Error(t("重新打开后重试。", "Reopen this note and retry."));
        const next =
          draft.content.slice(0, item.start) +
          (draft.content.includes("\r\n")
            ? block.replace(/\n/g, "\r\n")
            : block) +
          draft.content.slice(item.end);
        draft.replace(next);
      } else draft.insert(block);
      close();
    } catch (e) {
      setError(systemMessage(String(e)));
    } finally {
      lock(false);
    }
  }
  return (
    <>
      <div className="cr-search">
        {back && (
          <button
            className="button small"
            disabled={busy}
            aria-label={t("返回", "Back")}
            onClick={back}
          >
            <ArrowLeft size={15} />
          </button>
        )}
        <strong>{doc.title}</strong>
        {snap && (
          <button
            className="button small"
            disabled={busy}
            onClick={() => {
              close();
              space.open(doc, targetAt(doc, chosen?.line ?? 1, snap.hash));
            }}
          >
            {t("打开来源", "Open source")}
          </button>
        )}
      </div>
      {item && (
        <details open>
          <summary>{t("原摘录", "Saved quote")}</summary>
          <div className="nt-extract cr-before">{item.excerpt}</div>
        </details>
      )}
      {(error || result.error) && <p role="alert">{error || result.error}</p>}
      {!snap && !error && (
        <small role="status">
          {t("正在读取已保存的版本…", "Reading the saved version…")}
        </small>
      )}
      {snap && !result.error && (
        <>
          <label className="nt-filter">
            <Search size={15} />
            <input
              type="search"
              value={query}
              disabled={busy}
              onChange={(e) => {
                search(e.target.value);
                more(60);
              }}
              aria-label={t("查找段落", "Find passage")}
              placeholder={t("查找标题或段落", "Find a heading or passage")}
            />
          </label>
          <div className="nt-results cr-parts">
            {parts.slice(0, limit).map((part) => (
              <button
                disabled={busy}
                aria-pressed={part === chosen}
                key={part.start}
                title={part.excerpt.slice(0, 600)}
                onClick={() => setIndex(part.start)}
              >
                <small>L{part.line}</small>
                <span>{part.excerpt}</span>
              </button>
            ))}
            {parts.length > limit && (
              <button disabled={busy} onClick={() => more(limit + 60)}>
                {t("查看更多", "Show more")}
              </button>
            )}
            {!parts.length && (
              <small>
                {t(
                  "没有可用的文字段落。可先将原文选段存为卡片。",
                  "No matching text. Try saving a selected passage as a card first.",
                )}
              </small>
            )}
          </div>
          {chosen ? (
            <div className="nt-extract cr-before">{chosen.excerpt}</div>
          ) : (
            <small>
              {t(
                "请选择新版中的对应段落。",
                "Choose the corresponding passage.",
              )}
            </small>
          )}
          <div className="nt-tabs">
            {(["snapshot", "follow", "text"] as const).map((m) => (
              <button
                key={m}
                disabled={busy}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
              >
                {modeName(m)}
              </button>
            ))}
          </div>
          <small>
            {mode === "follow"
              ? t(
                  "自动显示可定位的新版原句。替换笔记中的摘录时需确认。",
                  "Preview verified updates automatically. Changing the saved quote requires confirmation.",
                )
              : mode === "snapshot"
                ? t(
                    "保留当前原句和出处，来源更新时提醒核对。",
                    "Keep the original quote and source. Review future changes.",
                  )
                : t(
                    "只复制文字，之后可独立修改，不带出处和附件。",
                    "Independent plain text without links or attachments.",
                  )}
          </small>
          <footer>
            <button
              disabled={busy || !chosen}
              className="button primary"
              onClick={() => void insert()}
            >
              {item
                ? t("替换这一处", "Replace this quote")
                : t("插入正文", "Insert in note")}
            </button>
          </footer>
        </>
      )}
    </>
  );
}

export function ReferenceReview(props: Props) {
  const items = useMemo(
    () => references(props.draft.content),
    [props.draft.content],
  );
  const [selected, select] = useState(0);
  const item = items[selected];
  if (!item)
    return (
      <small>
        {t("本文暂无资料引用。", "No embedded references in this note.")}
      </small>
    );
  const doc = sourceDocument(
    props.space.documents,
    props.space.current,
    item.source.documentId,
  );
  return (
    <>
      {items.length > 1 && (
        <select
          aria-label={t("选择引用", "Select reference")}
          value={selected}
          disabled={props.busy}
          onChange={(e) => select(Number(e.target.value))}
        >
          {items.map((row, i) => (
            <option value={i} key={row.start}>
              {i + 1} · {row.label} · {row.excerpt.slice(0, 25)}
            </option>
          ))}
        </select>
      )}
      {doc ? (
        <ChoosePart
          key={item.start}
          {...props}
          item={item}
          doc={doc}
          filter=""
        />
      ) : (
        <>
          <small>
            {t(
              "来源已移除或不在此空间。原摘录仍保留。",
              "Source removed or unavailable in this space. The saved quote remains.",
            )}
          </small>
          <div className="nt-extract">{item.excerpt}</div>
        </>
      )}
    </>
  );
}

// Keep a local, read-only overlay. Do not include a followed note in the
// document content, assistant prompt, rendered export, or undo history.
export function SourceUpdates({
  space,
  content,
  review,
}: {
  space: NoteSpace;
  content: string;
  review: () => void;
}) {
  const [status, set] = useState("");
  const [nonce, retry] = useState(0);
  const version = useMemo(
    () =>
      space.documents
        .map((d) => d.id + ":" + d.updated + ":" + d.status)
        .join("|"),
    [space.documents],
  );
  useEffect(() => {
    let active = true;
    set("");
    const timer = setTimeout(async () => {
      try {
        const items = references(content);
        let changes = 0;
        let preview = "";
        const cache = new Map<string, Snapshot | null>();
        let limited = false;
        let budget = 600000;
        for (const item of items.slice(0, 48)) {
          const doc = sourceDocument(
            space.documents,
            space.current,
            item.source.documentId,
          );
          if (!doc) {
            changes++;
            continue;
          }
          if (!cache.has(doc.id)) {
            if (cache.size >= 10 || budget <= 0) {
              limited = true;
              continue;
            }
            const result = await read(doc.id).catch(() => null);
            if (!active) return;
            if (result) budget -= result.content.length;
            cache.set(
              doc.id,
              result && result.content.length <= 300000 ? result : null,
            );
          }
          const snap = cache.get(doc.id);
          if (snap?.hash === item.source.hash) continue;
          changes++;
          if (!preview && snap && item.mode === "follow") {
            const part = await resolvePart(
              item,
              snap.content,
              snap.hash,
              cardParts(snap.content),
            );
            if (part) preview = doc.title + " · " + part.excerpt.slice(0, 260);
          }
        }
        if (items.length > 48) limited = true;
        if (active && (changes || limited))
          set(
            [
              changes
                ? t(
                    changes + " 处引用待核对",
                    changes + " references to review",
                  )
                : "",
              limited ? t("部分检查", "Partial check") : "",
              preview,
            ]
              .filter(Boolean)
              .join(" · "),
          );
      } catch {
        if (active) set(t("未能完整检查来源", "Source check incomplete"));
      }
    }, 650);
    const focus = () => retry((n) => n + 1);
    window.addEventListener("focus", focus);
    return () => {
      active = false;
      clearTimeout(timer);
      window.removeEventListener("focus", focus);
    };
  }, [content, space.current.id, version, nonce]);
  return status ? (
    <button className="cr-updates" onClick={review} title={status}>
      <RefreshCcw size={14} />
      <span>{status}</span>
      {t("查看差异", "Review")}
    </button>
  ) : null;
}

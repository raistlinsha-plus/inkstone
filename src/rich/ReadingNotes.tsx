import {
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { confirm } from "@tauri-apps/plugin-dialog";
import { BookOpen, PenLine, X } from "lucide-react";
import { invoke } from "../platform/ipc";
import { isImeEvent } from "../platform/ime";
import { translate as t, systemMessage } from "../i18n";
import type { LibraryDocument } from "../library";
import { isTaskNote } from "../library/mediaTypes";
import {
  answerSourceUrl,
  type AnswerSourceLink,
} from "../content/answerSourceLink";
import {
  attachedReadings,
  candidates,
  inspectAnchor,
  normalized,
  passageAt,
  readingBlock,
  readingSource,
  sourceDocument,
  type Passage,
} from "../content/readingNotes";
import type { EditorHandle } from "../Editor";
import ModalDialog from "../ModalDialog";
import "../assistant/note-clip.css";
import "./reading-notes.css";

export interface ReadingHandle {
  capture: () => void;
  sources: (link?: AnswerSourceLink) => void;
}

interface Props {
  handle: Ref<ReadingHandle>;
  docs: LibraryDocument[];
  doc: LibraryDocument;
  editor: () => EditorHandle | null;
  snapshot: () => { content: string; hash: string };
  begin: () => boolean;
  end: () => void;
  refresh: () => Promise<void>;
  changed: (
    before: string,
    hash: string,
    after: string,
    nextHash: string,
  ) => void;
  open: (doc: LibraryDocument, source?: AnswerSourceLink) => Promise<boolean>;
  warn: (message: string) => void;
}

type Attached = ReturnType<typeof attachedReadings>[number];
type View =
  | { kind: "capture"; passage: Passage; hash: string; title: string }
  | { kind: "sources"; items: Attached[] }
  | {
      kind: "review";
      item: Attached;
      doc: LibraryDocument;
      body: string;
      hash: string;
      moved: boolean;
    }
  | { kind: "saved"; doc: LibraryDocument };

const unavailable = () =>
  t(
    "原文暂不可用。摘录和想法仍保存在此。",
    "Source unavailable. Your quote and thoughts are kept here.",
  );
const changed = () =>
  t(
    "笔记已变化或有未恢复的草稿，请先打开核对。",
    "The note changed or has a pending draft. Reopen it to review.",
  );

async function version(doc: LibraryDocument) {
  const fresh = await invoke("library_answer_source", { documentId: doc.id });
  if (
    !fresh ||
    fresh.archived ||
    fresh.document.id !== doc.id ||
    fresh.document.projectId !== doc.projectId ||
    fresh.document.status !== "ready" ||
    fresh.document.path !== doc.path
  )
    throw Error(unavailable());
  return fresh.hash;
}

export function ReadingButton({
  selection,
  action,
}: {
  selection: boolean;
  action: () => void;
}) {
  const label = selection
    ? t("记下想法", "Add thought")
    : t("回到原文", "Back to source");
  return (
    <button
      type="button"
      className="button small reading-action"
      title={
        selection
          ? label +
            t("或存为知识卡片", " or save a card") +
            (/Mac/.test(navigator.platform) ? " · ⇧⌘J" : " · Ctrl+Shift+J")
          : label
      }
      aria-keyshortcuts={selection ? "Meta+Shift+J Control+Shift+J" : undefined}
      aria-label={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={action}
    >
      {selection ? <PenLine size={15} /> : <BookOpen size={15} />}
      <span>{label}</span>
    </button>
  );
}

export default function ReadingNotes(props: Props) {
  const { doc, docs } = props;
  const [view, show] = useState<View>();
  const [thought, write] = useState("");
  const [title, rename] = useState("");
  const [target, choose] = useState("");
  const card = target === "card";
  const [targetHash, setTargetHash] = useState("");
  const [query, search] = useState("");
  const [offset, select] = useState(-1);
  const [busy, wait] = useState(false);
  const [error, say] = useState("");
  const lock = useRef(false);
  const destinations = useMemo(() => {
    const candidates = docs.filter(
      (d) =>
        d.id !== doc.id &&
        d.projectId === doc.projectId &&
        d.status === "ready" &&
        isTaskNote(d.path),
    );
    const names = new Map<string, number>();
    for (const d of candidates)
      names.set(d.title, (names.get(d.title) ?? 0) + 1);
    return candidates
      .sort((a, b) => b.opened - a.opened || b.updated - a.updated)
      .map((d) => ({
        id: d.id,
        label:
          (names.get(d.title) ?? 0) > 1
            ? d.title + " · " + d.id.slice(-6)
            : d.title,
      }));
  }, [docs, doc.id, doc.projectId]);
  const dirty =
    view?.kind === "capture" && (!!thought || title !== view.title || !!target);
  const list = useMemo(
    () => (view?.kind === "review" ? candidates(view.body, query) : []),
    [view, query],
  );

  async function run(action: () => Promise<void>, mutate = false) {
    if (lock.current) return;
    if (mutate && !props.begin()) {
      say(
        t("请等待当前操作完成。", "Wait for the current operation to finish."),
      );
      return;
    }
    lock.current = true;
    wait(true);
    say("");
    try {
      await action();
    } catch (e) {
      say(systemMessage(e instanceof Error ? e.message : String(e)));
    } finally {
      if (mutate) props.end();
      lock.current = false;
      wait(false);
    }
  }

  function close() {
    if (lock.current) return;
    if (!dirty) {
      show(undefined);
      return;
    }
    void run(async () => {
      if (
        await confirm(
          t(
            "放弃这次未保存的想法和修改？",
            "Discard your unsaved thought and changes?",
          ),
          { kind: "warning", title: t("记下想法", "Add thought") },
        )
      )
        show(undefined);
    });
  }

  useImperativeHandle(props.handle, () => ({
    capture() {
      if (view || lock.current) return;
      try {
        const current = props.snapshot();
        const editor = props.editor();
        const pos = editor?.capturePosition();
        const selected = editor?.selectedText() ?? "";
        if (!selected.trim()) {
          editor?.focus();
          props.warn(
            t(
              "先在正文中选中一段文字，再点「记下想法」。",
              "Select a passage in the note, then choose Add thought.",
            ),
          );
          return;
        }
        const head =
          pos && normalized(current.content.slice(0, pos.selection)).length;
        const anchor =
          pos?.anchor != null
            ? normalized(current.content.slice(0, pos.anchor)).length
            : head != null && pos?.visual
              ? head +
                (pos.visual.head > pos.visual.anchor ? -1 : 1) *
                  normalized(selected).length
              : undefined;
        const p = passageAt(current.content, selected, head, anchor);
        if (!p)
          throw Error(
            t(
              "请在源码中选中可定位的正文，最多 16000 字。",
              "Select up to 16,000 characters of identifiable text in Source.",
            ),
          );
        const name =
          [...doc.title.replace(/\.m(?:d|arkdown)$/i, "")]
            .slice(0, 44)
            .join("") + t(" · 读书笔记", " · Reading note");
        show({ kind: "capture", passage: p, hash: current.hash, title: name });
        write("");
        rename(name);
        choose("");
        setTargetHash("");
        say("");
      } catch (e) {
        props.warn(e instanceof Error ? e.message : String(e));
      }
    },
    sources(link) {
      if (view || lock.current) return;
      try {
        const items = attachedReadings(props.editor()?.getContent() ?? "");
        const chosen = link
          ? items.find((item) => item.url === answerSourceUrl(link))
          : items.length === 1
            ? items[0]
            : undefined;
        if (!items.length || (link && !chosen))
          throw Error(
            t(
              "未找到有效出处，请检查原始链接。",
              "No valid source link found.",
            ),
          );
        say("");
        show({ kind: "sources", items });
        if (chosen) void inspect(chosen);
      } catch (e) {
        props.warn(e instanceof Error ? e.message : String(e));
      }
    },
  }));

  function inspect(item: Attached) {
    return run(async () => {
      const source = sourceDocument(docs, doc, item.source.documentId);
      if (!source) throw Error(unavailable());
      const hash = await version(source);
      const file = await invoke("read_file", { path: source.path });
      if (file.hash !== hash || file.missing || file.draft)
        throw Error(changed());
      const body = normalized(file.content);
      const result = await inspectAnchor(item.source, body, hash, item.excerpt);
      if (result === "exact") {
        if (await props.open(source, item.source)) show(undefined);
        return;
      }
      search(item.excerpt);
      select(result === "moved" ? body.indexOf(item.excerpt) : -1);
      show({
        kind: "review",
        doc: source,
        body,
        hash,
        item,
        moved: result === "moved",
      });
    });
  }

  function submit() {
    if (view?.kind !== "capture") return;
    void run(async () => {
      const base = title.trim().replace(/\.md$/i, "");
      const name = card ? base.replace(/\.card$/i, "").trim() : base;
      if (
        (!target || card) &&
        (!name || /[\\/\r\n]/.test(name) || !isTaskNote(name + ".md"))
      )
        throw Error(t("请填写普通笔记名称。", "Enter an ordinary note title."));
      if (
        props.snapshot().hash !== view.hash ||
        (await version(doc)) !== view.hash
      )
        throw Error(changed());
      const p = view.passage;
      const link = await readingSource(
        doc.id,
        view.hash,
        p.body,
        p.start,
        p.excerpt,
      );
      const block = readingBlock(p, link, doc.title, thought);
      let saved: LibraryDocument;
      if (target && !card) {
        const destination = sourceDocument(docs, doc, target);
        if (
          !destination ||
          !targetHash ||
          (await version(destination)) !== targetHash
        )
          throw Error(changed());
        const receipt = await invoke("reading_note_update", {
          change: {
            projectId: destination.projectId,
            documentId: destination.id,
            path: destination.path,
            expectedHash: targetHash,
            addition: block,
          },
        });
        saved = destination;
        if (receipt.warning) say(receipt.warning);
      } else {
        saved = await invoke("library_create_document", {
          projectId: doc.projectId,
          title: name + (card ? ".card.md" : ".md"),
          content: "# " + name + "\n\n" + block + "\n",
        });
      }
      show({ kind: "saved", doc: saved });
      try {
        await props.refresh();
      } catch {
        say(
          t(
            "已保存，列表尚未更新。请刷新文档列表。",
            "Saved. Refresh the document list.",
          ),
        );
      }
    }, true);
  }

  function follow(relink: boolean) {
    if (view?.kind !== "review" || offset < 0) return;
    void run(async () => {
      if ((await version(view.doc)) !== view.hash) throw Error(changed());
      const source = await readingSource(
        view.doc.id,
        view.hash,
        view.body,
        offset,
        query,
      );
      if (relink) {
        const current = props.snapshot();
        const old = view.item.url;
        const next = answerSourceUrl(source)!;
        if (current.content.split(old).length !== 2 || next === old)
          throw Error(changed());
        const receipt = await invoke("reading_note_update", {
          change: {
            projectId: doc.projectId,
            documentId: doc.id,
            path: doc.path,
            addition: next,
            replaces: old,
            expectedHash: current.hash,
          },
        });
        show({ kind: "saved", doc: view.doc });
        props.changed(
          current.content,
          current.hash,
          current.content.replace(old, next),
          receipt.hash,
        );
        show(undefined);
        props.warn(
          t(
            "出处关联已更新，保留了原摘录。",
            "Link updated. The original quote was retained.",
          ),
        );
      } else if (await props.open(view.doc, source)) show(undefined);
    }, relink);
  }

  if (!view) return null;
  const heading =
    view.kind === "capture"
      ? t("记下想法", "Add thought")
      : view.kind === "saved"
        ? card
          ? t("知识卡片已保存", "Card saved")
          : t("读书笔记已保存", "Reading note saved")
        : t("回到原文", "Back to source");
  return (
    <ModalDialog
      className="note-clip reading-note"
      label={heading}
      onClose={close}
      busy={busy}
      dismissOnBackdrop={false}
    >
      <div
        className="modal-heading"
        data-workspace-dirty={dirty}
        data-workspace-busy={busy}
      >
        <h2>{heading}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t("关闭", "Close")}
          disabled={busy}
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      {view.kind === "capture" && (
        <>
          <details>
            <summary>
              {doc.title}
              {view.passage.chapter && " ／ " + view.passage.chapter} ·{" "}
              {view.passage.excerpt.slice(0, 36)}
              {view.passage.excerpt.length > 36 && "…"}
            </summary>
            <blockquote>{view.passage.excerpt}</blockquote>
          </details>
          <label>
            {t(
              "想法（可留空，只保存摘录）",
              "Thought (optional, leave blank for quote only)",
            )}
            <textarea
              data-autofocus
              rows={4}
              maxLength={16000}
              disabled={busy}
              value={thought}
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (
                  !isImeEvent(e.nativeEvent) &&
                  !e.repeat &&
                  e.key === "Enter" &&
                  (e.ctrlKey || e.metaKey)
                ) {
                  e.preventDefault();
                  submit();
                }
              }}
            />
          </label>
          <label>
            {t("保存到当前空间", "Save in this space")}
            <select
              disabled={busy}
              value={target}
              onChange={(e) => {
                const id = e.target.value;
                if (id === "card" && title === view.title) {
                  const name = Array.from(
                    view.passage.excerpt
                      .replace(/[\\/:*?"<>|\[\]#\s]+/g, " ")
                      .trim(),
                  )
                    .slice(0, 22)
                    .join("")
                    .replace(/[。.,，；;!?！？ ]+$/, "");
                  if (name) rename(name);
                }
                choose(id);
                setTargetHash("");
                say("");
                const d = sourceDocument(docs, doc, id);
                if (d)
                  void run(async () => {
                    setTargetHash(await version(d));
                  });
              }}
            >
              <option value="">
                {t("另存为新笔记", "Save as a new note")}
              </option>
              <option value="card">{t("存为知识卡片", "Save as card")}</option>
              {destinations.map((d) => (
                <option key={d.id} value={d.id}>
                  {t("追加至", "Append to")} · {d.label}
                </option>
              ))}
            </select>
          </label>
          {!target || card ? (
            <label>
              {card
                ? t("卡片名称（.card.md）", "Card title (.card.md)")
                : t("新笔记名称", "New note title")}
              <input
                disabled={busy}
                value={title}
                maxLength={80}
                onChange={(e) => rename(e.target.value)}
              />
            </label>
          ) : (
            <small>
              {t(
                "将追加到所选笔记末尾，保留已有内容。",
                "This will append to the end of the selected note.",
              )}
            </small>
          )}
        </>
      )}
      {view.kind === "sources" &&
        view.items.map((item, i) => (
          <button
            key={i}
            className="reading-origin"
            disabled={
              busy || !sourceDocument(docs, doc, item.source.documentId)
            }
            onClick={() => void inspect(item)}
          >
            {item.label}
            <small>
              {sourceDocument(docs, doc, item.source.documentId)
                ? item.excerpt.slice(0, 120)
                : unavailable()}
            </small>
          </button>
        ))}
      {view.kind === "review" && (
        <>
          <p>
            {view.moved
              ? t(
                  "原文已更新。仅找到一处与摘录及上下文一致的段落，请核对。",
                  "Source changed. One match with identical context. Review it first.",
                )
              : t(
                  "原文或摘录已变化，无法自动定位。选择正确位置，或输入新版原文的一段文字查找。",
                  "Source or quote changed. Choose a match or search for a passage from the current version.",
                )}
          </p>
          <blockquote>{view.item.excerpt}</blockquote>
          <label>
            {t("在新版原文中查找", "Find in the current source")}
            <textarea
              rows={2}
              disabled={busy}
              maxLength={16000}
              value={query}
              onChange={(e) => {
                search(e.target.value);
                select(-1);
              }}
            />
          </label>
          {list.length === 0 && (
            <small>
              {t(
                "未找到匹配，可先打开当前原文核对。",
                "No match. Open the current source to review.",
              )}
            </small>
          )}
          {list.length >= 50 && (
            <small>
              {t(
                "仅显示前 50 处，请补充上下文。",
                "First 50 matches. Add context to narrow the search.",
              )}
            </small>
          )}
          <div className="reading-matches">
            {list.map((hit) => (
              <label key={hit.offset}>
                <input
                  type="radio"
                  name="source-position"
                  checked={offset === hit.offset}
                  disabled={busy}
                  onChange={() => select(hit.offset)}
                />
                <span>
                  L{hit.line} · {hit.context}
                </span>
              </label>
            ))}
          </div>
          <small>
            {t(
              "重新关联只更新这条链接，保留原摘录和想法。",
              "Relinking updates only this link, preserving your quote and thought.",
            )}
          </small>
        </>
      )}
      {view.kind === "saved" && <p role="status">{view.doc.title}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="modal-actions">
        {view.kind === "capture" && (
          <>
            <button className="button" disabled={busy} onClick={close}>
              {t("取消", "Cancel")}
            </button>
            <button
              className="button primary"
              disabled={busy || (target && !card ? !targetHash : !title.trim())}
              onClick={submit}
            >
              {card
                ? t("保存卡片", "Save card")
                : target
                  ? t("确认追加", "Confirm append")
                  : t("保存读书笔记", "Save reading note")}
            </button>
          </>
        )}
        {view.kind === "review" && (
          <>
            <button
              className="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (await props.open(view.doc)) show(undefined);
                })
              }
            >
              {t("打开当前原文", "Open current source")}
            </button>
            <button
              className="button"
              disabled={busy || offset < 0}
              onClick={() => follow(true)}
            >
              {t("重新关联", "Relink")}
            </button>
            <button
              className="button primary"
              disabled={busy || offset < 0}
              onClick={() => follow(false)}
            >
              {t("查看所选位置", "View selected passage")}
            </button>
          </>
        )}
        {view.kind === "saved" && (
          <>
            <button className="button" onClick={close} disabled={busy}>
              {t("继续阅读", "Continue reading")}
            </button>
            <button
              className="button primary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  if (await props.open(view.doc)) show(undefined);
                })
              }
            >
              {t("打开笔记", "Open note")}
            </button>
          </>
        )}
      </div>
    </ModalDialog>
  );
}

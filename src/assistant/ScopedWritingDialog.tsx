import { useEffect, useMemo, useRef, useState } from "react";
import { invoke, type Commands } from "../platform/ipc";
import { Check, ChevronLeft, Copy, FilePenLine, Undo2, X } from "lucide-react";
import ModalDialog from "../ModalDialog";
import type { LibraryDocument, LibraryView } from "../library";
import type { Settings } from "../types";
import { isTaskNote } from "../library/mediaTypes";
import { translate as t } from "../i18n";
import {
  applyRewrite,
  approvedScope,
  changedPart,
  charCount,
  checkRewrite,
  noteText,
  recipient,
  replacement,
  sourceLabel,
  type Applied,
  type Delivery,
  type EditorAccess,
  type Passage,
  type WritingStart,
} from "./scopedWriting";
import "./scoped-writing.css";

type Props = {
  start: WritingStart;
  access: EditorAccess;
  library: LibraryView;
  settings: Settings | null;
  onSettings: () => void;
  onOpen: (note: LibraryDocument) => Promise<boolean>;
  onRefresh: () => Promise<void>;
  onClose: () => void;
  onWriting?: (active: boolean) => void;
};
type Range = { id: string; start: number; count: number };
type NoteSave = Commands["scoped_save_note"]["args"];
type Review = {
  sources: Passage[];
  service: NonNullable<ReturnType<typeof recipient>>;
};
const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const stopped = () =>
  t(
    "已停止等待。请求可能已送达，无法撤回，未自动重发。",
    "Stopped waiting. The request may have reached the service. It cannot be recalled. No automatic retry.",
  );
const changed = () =>
  t(
    "接收服务或模型已变化，请重新核对。",
    "The service or model changed. Review again.",
  );
const instruction = (compose: boolean) =>
  compose
    ? t(
        "整理成一篇笔记，逐项引用原句和资料编号。区分变化、未变与冲突，没有先后依据时请明确说明。",
        "Draft a note with numbered quotes. Separate changes, unchanged facts and conflicts. Flag uncertain chronology.",
      )
    : t(
        "保留事实和原意，精简这段文字。",
        "Make the passage more concise and preserve its facts and meaning.",
      );

function Difference({ before, after }: { before: string; after: string }) {
  return (
    <div className="sw-diff">
      {[before, after].map((text, i) => {
        const [prefix, delta, suffix] = changedPart(text, i ? before : after);
        return (
          <section key={i}>
            <strong>{i ? t("改写后", "After") : t("原选段", "Before")}</strong>
            <p>
              {prefix}
              {i ? <ins>{delta}</ins> : <del>{delta}</del>}
              {suffix}
            </p>
          </section>
        );
      })}
    </div>
  );
}

export default function ScopedWritingDialog({
  start,
  access,
  library,
  settings,
  onSettings,
  onOpen,
  onRefresh,
  onClose,
  onWriting,
}: Props) {
  const rewrite = start.kind === "rewrite" ? start : undefined;
  const project = library.projects.find((item) => item.id === start.projectId);
  const docs = useMemo(
    () =>
      library.documents.filter(
        (d) =>
          d.projectId === start.projectId &&
          d.status === "ready" &&
          (isTaskNote(d.path) || /\.txt$/i.test(d.path)),
      ),
    [library.documents, start.projectId],
  );
  const [ids, setIds] = useState(start.kind === "compose" ? start.ids : []);
  const [query, setQuery] = useState("");
  const [task, setTask] = useState(() => instruction(!rewrite));
  const [review, setReview] = useState<Review>();
  const [draft, setDraft] = useState("");
  const [receipt, setReceipt] = useState<Delivery>();
  const [title, setTitle] = useState(() =>
    rewrite
      ? rewrite.title.replace(/\.(md|markdown|txt)$/i, "") +
        t(" · 改写", " · Rewrite")
      : t("资料整理", "Source notes"),
  );
  const [ranges, setRanges] = useState<Range[]>([]);
  const [busy, setBusy] = useState<
    "reading" | "sending" | "writing" | "opening" | "refreshing"
  >();
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [applied, setApplied] = useState<Applied>();
  const [saved, setSaved] = useState<LibraryDocument>();
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [alternate, setAlternate] = useState(false);
  const [discard, setDiscard] = useState(false);
  const [retried, setRetried] = useState(false);
  const [visible, setVisible] = useState(80);
  const dialogBody = useRef<HTMLDivElement>(null);
  const sentId = useRef("");
  const working = useRef(false);
  const [pending, setPending] = useState<NoteSave>();
  const [saveCopy, setSaveCopy] = useState(false);
  const mounted = useRef(false);
  const available = recipient(settings);
  const serviceChanged =
    !!review && JSON.stringify(available) !== JSON.stringify(review.service);
  const inputTotal =
    charCount(task) +
    (rewrite
      ? charCount(rewrite.text)
      : (review?.sources.reduce((n, s) => n + charCount(s.text), 0) ?? 0));
  const outOfBudget =
    !!review && inputTotal + 320 > review.service.target.contextChars;
  const dirtyRanges =
    review?.sources.some(
      (s, i) =>
        ranges[i]?.start !== s.start || ranges[i]?.count !== charCount(s.text),
    ) ?? false;
  const filtered = docs.filter((d) =>
    d.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const candidateName = title.trim().replace(/\.md$/i, "").trim();
  const canWrite = !!project && !project.archived;
  const readyIds =
    ids.length > 0 &&
    ids.length <= 5 &&
    ids.every((id) => docs.some((doc) => doc.id === id));
  const badRanges = ranges.some(
    (r, i) =>
      r.start < 0 ||
      r.count <= 0 ||
      !Number.isInteger(r.start) ||
      !Number.isInteger(r.count) ||
      r.start + r.count > (review?.sources[i]?.total ?? 0),
  );
  const name = rewrite
    ? t("改写选段", "Rewrite selection")
    : t("选资料写笔记", "Write from sources");

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (sentId.current)
        void invoke("cancel_chat", { requestId: sentId.current }).catch(
          () => {},
        );
    };
  }, []);
  useEffect(() => {
    if (dialogBody.current) dialogBody.current.scrollTop = 0;
  }, [!!receipt, !!review, alternate, !!saved, !!applied]);
  function close() {
    if (working.current) return;
    if (receipt && !saved && !applied) {
      setDiscard(!discard);
      return;
    }
    onClose();
  }
  function checkCurrentSources(sources: Passage[]) {
    if (!sources.length) return;
    const live = access.live();
    if (
      live &&
      access.workspace()?.managedProjectId === start.projectId &&
      sources.some(
        (s) =>
          s.path === live.path &&
          (live.hash !== s.hash ||
            live.saved !== live.content ||
            live.conflict ||
            live.missing),
      )
    )
      throw Error(
        t(
          "所选资料有未保存修改或版本变化，请先保存并重新核对。",
          "A source changed or has unsaved edits. Save it and review again.",
        ),
      );
  }
  async function prepare(updated?: Range[]) {
    if (!available || working.current) return;
    working.current = true;
    setBusy("reading");
    setError("");
    setStatus("");
    try {
      let sources: Passage[] = [];
      if (start.kind === "rewrite") await checkRewrite(access, start);
      else {
        const count = Math.max(
          1,
          Math.min(
            6000,
            Math.floor(
              (available.target.contextChars - 360 - charCount(task)) /
                ids.length,
            ),
          ),
        );
        const requested = updated ?? ids.map((id) => ({ id, start: 0, count }));
        sources = await invoke("scoped_sources", {
          projectId: start.projectId,
          ranges: requested,
        });
        if (
          sources.length !== ids.length ||
          sources.some((s, i) => s.id !== ids[i])
        )
          throw Error(
            t(
              "选择已变化，请重新核对。",
              "The selection changed. Review again.",
            ),
          );
        checkCurrentSources(sources);
      }
      setRanges(
        sources.map((s) => ({
          id: s.id,
          start: s.start,
          count: charCount(s.text),
        })),
      );
      setReview({ service: available, sources });
      setRetried(false);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(undefined);
      working.current = false;
    }
  }
  function stop() {
    const requestId = sentId.current;
    if (!requestId) return;
    sentId.current = "";
    void invoke("cancel_chat", { requestId }).catch(() => {});
    setStatus(stopped());
    setRetried(true);
    setBusy(undefined);
    working.current = false;
  }
  async function generate() {
    if (
      !review ||
      working.current ||
      serviceChanged ||
      dirtyRanges ||
      !task.trim() ||
      outOfBudget ||
      receipt
    )
      return;
    const id = "scoped-" + crypto.randomUUID();
    sentId.current = id;
    working.current = true;
    setBusy("sending");
    setError("");
    setStatus("");
    try {
      if (rewrite) await checkRewrite(access, rewrite);
      else checkCurrentSources(review.sources);
      if (sentId.current !== id || !mounted.current) return;
      const scope = approvedScope(start, review.sources);
      const answer = await invoke("scoped_generate", {
        requestId: id,
        scope,
        instruction: task,
        target: review.service.target,
      });
      if (sentId.current !== id || !mounted.current) return;
      if (
        answer.model !== review.service.target.model ||
        answer.address !== review.service.target.address ||
        JSON.stringify(answer.counts) !==
          JSON.stringify(
            rewrite
              ? [charCount(rewrite.text)]
              : review.sources.map((s) => charCount(s.text)),
          )
      )
        throw Error(
          t(
            "发送回执与预览不符，未写入。",
            "The response does not match the request preview. Nothing was written.",
          ),
        );
      setReceipt(answer);
      setDraft(answer.text);
    } catch (e) {
      if (sentId.current === id) {
        setError(
          message(e) +
            " " +
            t(
              "未写入或自动重发。网络中断时请求仍可能到达并计费。",
              "Nothing written or retried. An interrupted request may still reach the provider and incur charges.",
            ),
        );
        setRetried(true);
      }
    } finally {
      if (sentId.current === id) {
        sentId.current = "";
        working.current = false;
        setBusy(undefined);
      }
    }
  }
  async function changePassage() {
    if (!rewrite || !draft.trim() || working.current) return;
    working.current = true;
    setBusy("writing");
    setError("");
    setStatus("");
    try {
      const result = await applyRewrite(access, rewrite, draft, applied);
      setApplied(applied ? undefined : result);
      setStatus(
        applied
          ? t(
              "已撤销，原选段已恢复。",
              "Undone. The original passage was restored.",
            )
          : t(
              "已替换一处，沿用编辑器自动保存。",
              "One passage replaced. Editor autosave applies.",
            ),
      );
    } catch (e) {
      setError(message(e));
    } finally {
      working.current = false;
      setBusy(undefined);
    }
  }
  async function refresh() {
    setBusy("refreshing");
    setError("");
    try {
      await onRefresh();
      setNeedsRefresh(false);
    } catch (e) {
      setNeedsRefresh(true);
      setError(
        t("笔记已保存，列表刷新失败。", "Saved. The list could not refresh.") +
          " " +
          message(e),
      );
    } finally {
      setBusy(undefined);
    }
  }
  async function save() {
    if (
      !review ||
      !receipt ||
      !canWrite ||
      !start.projectId ||
      !candidateName ||
      !draft.trim() ||
      saved ||
      working.current
    )
      return;
    if (/[\\/\r\n]/.test(candidateName)) {
      setError(t("标题不应包含路径。", "Remove the path from the title."));
      return;
    }
    working.current = true;
    setBusy("writing");
    setError("");
    setStatus("");
    onWriting?.(true);
    let submitted = !!pending;
    try {
      // Retries check the original immutable submission, even after edits. A
      // receipt acknowledges one payload, never a later state of the form.
      const next: NoteSave = {
        operation: pending?.operation ?? crypto.randomUUID(),
        projectId: start.projectId,
        sources: review.sources,
        title: candidateName + ".md",
        content: noteText(candidateName, draft, review.sources),
      };
      let note: LibraryDocument | null = null;
      if (pending) {
        note = await invoke("scoped_save_note", { ...pending, checkOnly: true });
        if (pending.projectId !== next.projectId || pending.title !== next.title ||
            pending.content !== next.content || pending.sources !== next.sources) {
          setPending(undefined);
          setSaveCopy(true);
          setStatus(note
            ? t("上次提交的版本已保存。当前修改尚未保存，可另存为新笔记。", "The previous version was saved. Save your current edits as a new note.")
            : t("未查到上次保存的回执。当前修改已保留，可另存为新笔记。", "No receipt was found. Your edits are intact. Save them as a new note."));
          return;
        }
      }
      if (!note) {
        checkCurrentSources(review.sources);
        const snapshot = pending ?? next;
        setPending(snapshot);
        setSaveCopy(false);
        submitted = true;
        note = await invoke("scoped_save_note", snapshot);
      }
      if (!note || note.projectId !== next.projectId || note.status !== "ready")
        throw Error("SCOPED_NOTE_CONFLICT");
      setPending(undefined);
      setSaved(note);
      await refresh();
    } catch (e) {
      if (message(e).includes("SCOPED_NOTE_CONFLICT")) {
        setPending(undefined);
        setSaveCopy(true);
        setError(t("原笔记已变化或无法核对。当前草稿已保留，可另存为新笔记。", "The original note changed or could not be verified. Your draft is intact. Save it as a new note."));
      } else {
        setError(message(e) + (submitted ? " " + t(
          "重试时先核对上次保存结果，不会重新生成。",
          "Retrying checks the previous save first, without regenerating.",
        ) : ""));
      }
    } finally {
      working.current = false;
      setBusy(undefined);
      onWriting?.(false);
    }
  }
  async function openSaved() {
    if (!saved || working.current) return;
    working.current = true;
    setBusy("opening");
    setError("");
    try {
      if (await onOpen(saved)) onClose();
      else
        setError(
          t(
            "未打开，已保存的笔记仍保留。",
            "Not opened. The saved note is still available.",
          ),
        );
    } catch (e) {
      setError(message(e));
    } finally {
      working.current = false;
      setBusy(undefined);
    }
  }
  function updateRange(index: number, side: "start" | "end", value: number) {
    setRanges((prev) =>
      prev.map((r, i) =>
        i !== index
          ? r
          : side === "start"
            ? { ...r, start: value - 1, count: r.start + r.count - value + 1 }
            : { ...r, count: value - r.start },
      ),
    );
  }
  function back() {
    setReview(undefined);
    setRanges([]);
    setError("");
    setStatus("");
    setRetried(false);
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(
        rewrite && !alternate
          ? draft
          : noteText(candidateName, draft, review?.sources ?? []),
      );
      setStatus(t("已复制", "Copied"));
    } catch {
      setError(
        t(
          "未能访问剪贴板，请在预览中手动复制。",
          "Clipboard unavailable. Copy manually from the preview.",
        ),
      );
    }
  }
  const noteMode = !rewrite || alternate;
  return (
    <ModalDialog
      className="scoped-writing"
      label={name}
      busy={!!busy}
      dismissOnBackdrop={false}
      onClose={close}
    >
      <header className="modal-heading">
        <h2>
          <FilePenLine size={19} />
          {name}
        </h2>
        <button
          type="button"
          className="icon-button"
          disabled={!!busy}
          aria-label={t("关闭", "Close")}
          onClick={close}
        >
          <X size={18} />
        </button>
      </header>
      <div
        className="sw-body"
        ref={dialogBody}
        data-workspace-busy={!!busy}
        data-workspace-dirty={!!receipt && !saved && !applied}
      >
        {saved ? (
          <section className="sw-success">
            <Check size={20} />
            <h3>{t("已保存一篇新笔记", "One new note saved")}</h3>
            <p>
              {project?.title} / {saved.title}
            </p>
            <small>{t("原文未改动。", "Originals unchanged.")}</small>
          </section>
        ) : (
          <>
            {review && !receipt && (
              <section className="sw-disclosure">
                <h3>
                  {t("接收服务", "Recipient")} ·{" "}
                  {review.service.name || review.service.target.model}
                </h3>
                <p>
                  {review.service.name &&
                  review.service.name !== review.service.target.model
                    ? review.service.target.model + " · "
                    : ""}
                  {review.service.target.address}
                </p>
                <p>
                  {t(
                    "仅发送所选文字、要求和固定写作指令。文件名与版本仅供本机核对。",
                    "Only the selected text, instructions and a fixed writing prompt go to the model. File names and versions stay local.",
                  )}
                </p>
                <small>
                  {t(
                    "不附历史或记忆，不调用向量、重排和联网搜索。一次生成，费用未知，可能计费。",
                    "No history, memory, embeddings, reranking or web search. One request. Price unknown, charges may apply.",
                  )}
                </small>
                {serviceChanged && <p role="alert">{changed()}</p>}
                {outOfBudget && (
                  <p role="alert">
                    {t(
                      "选段和要求超过上下文预算，请缩短后再核对。",
                      "The model context is too short. Reduce the selection or instructions.",
                    )}
                  </p>
                )}
              </section>
            )}
            {!receipt && (
              <>
                {!review && !rewrite && (
                  <section className="sw-sources">
                    <h3>
                      {project?.title} · {t("已选", "Selected")} {ids.length} /
                      5
                    </h3>
                    <input
                      type="search"
                      data-autofocus
                      value={query}
                      placeholder={t("按标题筛选", "Filter by title")}
                      aria-label={t("筛选可选资料", "Filter available sources")}
                      onChange={(e) => {
                        setQuery(e.target.value);
                        setVisible(80);
                      }}
                    />
                    <div className="sw-source-list">
                      {filtered.slice(0, visible).map((doc) => (
                        <label key={doc.id}>
                          <input
                            type="checkbox"
                            checked={ids.includes(doc.id)}
                            disabled={
                              !!busy ||
                              (!ids.includes(doc.id) && ids.length >= 5)
                            }
                            onChange={() =>
                              setIds((current) =>
                                current.includes(doc.id)
                                  ? current.filter((id) => id !== doc.id)
                                  : [...current, doc.id],
                              )
                            }
                          />
                          <span>{doc.title}</span>
                        </label>
                      ))}
                      {filtered.length > visible && (
                        <button onClick={() => setVisible((v) => v + 80)}>
                          {t("显示更多", "Show more")}
                        </button>
                      )}
                      {!filtered.length && (
                        <small>
                          {t(
                            "没有匹配的文本资料。",
                            "No matching text sources.",
                          )}
                        </small>
                      )}
                    </div>
                    {!!ids.length && (
                      <div className="sw-picked">
                        {ids.map((id) => (
                          <button
                            key={id}
                            disabled={!!busy}
                            onClick={() =>
                              setIds((current) =>
                                current.filter((item) => item !== id),
                              )
                            }
                          >
                            <span>
                              {docs.find((d) => d.id === id)?.title ??
                                t("资料不可用", "Unavailable source")}
                            </span>{" "}
                            <X size={13} aria-hidden />
                          </button>
                        ))}
                      </div>
                    )}
                    <small>
                      {t(
                        "只读取勾选资料的已保存文本。长文先展示开头片段，可在下一步调整范围。",
                        "Only saved text in selected documents is read. Adjust long passages in the next step.",
                      )}
                    </small>
                  </section>
                )}
                {rewrite && (
                  <section>
                    <h3>
                      {rewrite.title} · {t("仅选段", "Selection only")}{" "}
                      {charCount(rewrite.text)} {t("字", "characters")}
                    </h3>
                    <pre>{rewrite.text}</pre>
                  </section>
                )}
                <label className="sw-field">
                  {t("写作要求", "Instructions")}
                  <textarea
                    value={task}
                    data-autofocus={rewrite ? "true" : undefined}
                    maxLength={1500}
                    rows={2}
                    readOnly={!!review || !!busy}
                    onChange={(e) => setTask(e.target.value)}
                  />
                </label>
              </>
            )}
            {!!review?.sources.length && (
              <section className="sw-ranges">
                <h3>
                  {receipt
                    ? t("取材范围与出处", "Source ranges")
                    : t("将发送的文字", "Text to send")}{" "}
                  · {review.sources.length} {t("篇", "documents")}
                </h3>
                {review.sources.map((s, i) => (
                  <details key={s.id} open={!receipt}>
                    <summary>{sourceLabel(s, i)}</summary>
                    <pre>{s.text}</pre>
                    {!receipt && (
                      <div className="sw-range">
                        <label>
                          {t("从第", "From")}
                          <input
                            type="number"
                            min={1}
                            max={s.total}
                            value={ranges[i].start + 1}
                            disabled={!!busy}
                            onChange={(e) =>
                              updateRange(i, "start", Number(e.target.value))
                            }
                          />
                        </label>
                        <label>
                          {t("至第", "To")}
                          <input
                            type="number"
                            min={1}
                            max={s.total}
                            value={ranges[i].start + ranges[i].count}
                            disabled={!!busy}
                            onChange={(e) =>
                              updateRange(i, "end", Number(e.target.value))
                            }
                          />
                          {t("字", "characters")}
                        </label>
                        {s.total > charCount(s.text) && (
                          <small>{t("仅发送片段", "Excerpt only")}</small>
                        )}
                      </div>
                    )}
                  </details>
                ))}
                {dirtyRanges && !receipt && (
                  <button
                    className="button small"
                    disabled={!!busy || badRanges}
                    onClick={() => void prepare(ranges)}
                  >
                    {badRanges
                      ? t("范围超出正文，请调整", "Adjust the range")
                      : t("更新片段预览", "Refresh excerpts")}
                  </button>
                )}
              </section>
            )}
            {!receipt && !review && !available && (
              <p>
                {t(
                  "需要默认问答服务，无需配置向量或重排。",
                  "A default chat model is needed. Embeddings and reranking are optional.",
                )}
              </p>
            )}
            {receipt && review && (
              <>
                <details className="sw-delivered">
                  <summary>
                    {t("实际已发送", "Sent")} · {receipt.model} ·{" "}
                    {receipt.counts.join(" + ")}{" "}
                    {t("字及写作要求", "characters plus instructions")}
                  </summary>
                  <small>{receipt.address}</small>
                  <p>{task}</p>
                  <small>
                    {t(
                      "未附历史、记忆和其他文件。",
                      "No history, memory or other documents were sent.",
                    )}
                  </small>
                </details>
                {rewrite && !noteMode && (
                  <Difference before={rewrite.text} after={draft} />
                )}
                {noteMode && (
                  <label className="sw-field">
                    {t("新笔记标题", "New note title")}
                    <input
                      type="text"
                      value={title}
                      disabled={!!busy}
                      maxLength={100}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                  </label>
                )}
                {!applied && (
                  <label className="sw-field">
                    {noteMode
                      ? t("笔记正文", "Note body")
                      : t("调整改写结果", "Edit the rewrite")}
                    <textarea
                      value={draft}
                      rows={noteMode ? 4 : 3}
                      disabled={!!busy}
                      onChange={(e) => setDraft(e.target.value)}
                    />
                  </label>
                )}
                {noteMode && (
                  <small>
                    {project?.title} ·{" "}
                    {review.sources.length > 0
                      ? t(
                          "另存会附上上方取材范围。编号由模型生成，请逐项对照原文。",
                          "The reviewed source list is appended. Check each model citation against the original.",
                        )
                      : t(
                          "仅保存改写结果，原文不动。",
                          "Save the rewrite only. The original stays intact.",
                        )}
                  </small>
                )}
              </>
            )}
          </>
        )}
      </div>
      <div className="sw-feedback">
        {!!busy && (
          <p role="status">
            {busy === "sending"
              ? t(
                  "正在生成，停止后仍可能计费…",
                  "Generating. Charges may apply after stopping…",
                )
              : busy === "writing"
                ? t("正在核对并写入…", "Checking and writing…")
                : t("正在读取…", "Loading…")}
          </p>
        )}
        {status && <p role="status">{status}</p>}
        {error && <p role="alert">{error}</p>}
        {discard && (
          <p role="alert">
            {t(
              "关闭将丢弃未保存的预览。",
              "Closing discards this unsaved preview.",
            )}
          </p>
        )}
      </div>
      <footer className="modal-actions">
        {discard ? (
          <>
            <button className="button" onClick={() => setDiscard(false)}>
              {t("继续编辑", "Keep editing")}
            </button>
            <button className="button danger" onClick={onClose}>
              {t("丢弃预览", "Discard preview")}
            </button>
          </>
        ) : saved ? (
          <>
            {needsRefresh && (
              <button
                className="button"
                disabled={!!busy}
                onClick={() => void refresh()}
              >
                {t("只刷新列表", "Refresh list only")}
              </button>
            )}
            <button
              className="button primary"
              disabled={!!busy}
              onClick={() => void openSaved()}
            >
              {t("打开新笔记", "Open new note")}
            </button>
          </>
        ) : busy === "sending" ? (
          <button className="button" onClick={stop}>
            {t("停止等待", "Stop waiting")}
          </button>
        ) : (
          <>
            {receipt && (
              <button
                className="sw-left"
                disabled={!!busy}
                onClick={() => void copy()}
              >
                <Copy size={15} />
                {t("复制", "Copy")}
              </button>
            )}
            {!receipt && review && (
              <button className="sw-left" disabled={!!busy} onClick={back}>
                <ChevronLeft size={16} />
                {t("调整范围与要求", "Adjust request")}
              </button>
            )}
            <button className="button" disabled={!!busy} onClick={close}>
              {applied ? t("完成", "Done") : t("取消", "Cancel")}
            </button>
            {!receipt &&
              !review &&
              (!available ? (
                <button
                  className="button primary"
                  disabled={!!busy}
                  onClick={onSettings}
                >
                  {t("连接问答模型", "Connect chat model")}
                </button>
              ) : (
                <button
                  className="button primary"
                  disabled={
                    !!busy ||
                    !task.trim() ||
                    (!rewrite && (!canWrite || !readyIds))
                  }
                  onClick={() => void prepare()}
                >
                  {t("核对发送范围", "Review request")}
                </button>
              ))}
            {!receipt && review && (
              <button
                className="button primary"
                disabled={
                  !!busy || dirtyRanges || serviceChanged || outOfBudget
                }
                onClick={() => void generate()}
              >
                {retried
                  ? t("再次发送，可能计费", "Send again, charges may apply")
                  : rewrite
                    ? t("发送并生成改写", "Send and rewrite")
                    : t("发送并生成草稿", "Send and draft")}
              </button>
            )}
            {receipt && rewrite && !alternate && !applied && canWrite && (
              <button
                className="button"
                disabled={!!busy}
                onClick={() => {
                  setAlternate(true);
                  setError("");
                }}
              >
                {t("另存新笔记", "Save separately")}
              </button>
            )}
            {receipt && rewrite && alternate && (
              <button
                className="button"
                disabled={!!busy}
                onClick={() => setAlternate(false)}
              >
                {t("返回对比", "Compare again")}
              </button>
            )}
            {receipt && !noteMode && rewrite && (
              <button
                className="button primary"
                disabled={
                  !!busy ||
                  !draft.trim() ||
                  (!applied && replacement(rewrite, draft) === rewrite.base)
                }
                onClick={() => void changePassage()}
              >
                {applied ? (
                  <>
                    <Undo2 size={15} />
                    {t("撤销替换", "Undo replacement")}
                  </>
                ) : (
                  t("替换这一段", "Replace passage")
                )}
              </button>
            )}
            {receipt && noteMode && (
              <button
                className="button primary"
                disabled={
                  !!busy || !candidateName || !draft.trim() || !canWrite
                }
                onClick={() => void save()}
              >
                {pending ? t("核对并重试", "Check and retry") : saveCopy
                  ? t("另存当前稿", "Save current draft separately")
                  : t("保存为新笔记", "Save as new note")}
              </button>
            )}
          </>
        )}
      </footer>
    </ModalDialog>
  );
}

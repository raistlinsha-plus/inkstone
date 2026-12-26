import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { X, ArrowUpRight } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { isChinese, useLocale } from "../i18n";
import type { LibraryDocument } from "../library";
import type { AnswerSourceLink } from "../content/answerSourceLink";
import { isTaskNote } from "../library/mediaTypes";
import "./meeting-followup.css";

type Kind = "decision" | "action" | "open";
interface Item {
  kind: Kind;
  title: string;
  quote: string;
  owner?: string;
  due?: string;
  line: number;
}
interface Task {
  taskId: string;
  documentId: string;
  documentTitle: string;
  title: string;
  hash: string;
  due?: string;
  done: boolean;
}
interface Receipt {
  index: number;
  status: string;
  title: string;
  documentId: string;
}
interface Snapshot {
  model: string;
  recipient: string;
  profile: string;
  hash: string;
  characters: number;
  generating: boolean;
  tasks: Task[];
  review?: { id: string; items: Item[] };
  receipts: Receipt[];
  earlier: { review: string; receipt: Receipt }[];
  previous: { id: string; title: string; open: string[]; tasks: string[] }[];
}
interface Props {
  project: string;
  source?: string;
  documents: LibraryDocument[];
  onClose: () => void;
  onRefresh: () => Promise<unknown>;
  onOpen: (doc: LibraryDocument) => void;
  onSource: (source: AnswerSourceLink) => void;
}
const taskKey = (task: Task) => task.documentId + ":" + task.taskId;
export default function MeetingFollowup({
  project,
  source,
  documents,
  onClose,
  onRefresh,
  onOpen,
  onSource,
}: Props) {
  const { t, language } = useLocale();
  const eligible = documents.filter(
    (d) =>
      d.projectId === project && d.status === "ready" && isTaskNote(d.path),
  );
  const rememberedKey = "inkstone:meeting-followup:" + project;
  const [doc, setDoc] = useState(() => {
    if (source) return source;
    try {
      const id = localStorage.getItem(rememberedKey);
      return eligible.find((d) => d.id === id)?.id ?? "";
    } catch {
      return "";
    }
  });
  const [filter, setFilter] = useState("");
  const options = eligible.filter(
    (d) =>
      d.id === doc ||
      d.title.toLocaleLowerCase().includes(filter.trim().toLocaleLowerCase()),
  );
  useEffect(() => {
    if (!doc) return;
    try {
      localStorage.setItem(rememberedKey, doc);
    } catch {
      /* optional preference */
    }
  }, [doc, rememberedKey]);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [choice, choose] = useState<Record<number, string>>({});
  const [writeReview, setWriteReview] = useState("");
  const [prior, setPrior] = useState("");
  const [busy, setBusy] = useState<"" | "generate" | "write">("");
  const busyRef = useRef(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, reload] = useState(0);
  useEffect(() => {
    let active = true;
    setSnapshot(undefined);
    setPrior("");
    choose({});
    if (!doc) return;
    let timer: ReturnType<typeof setTimeout>;
    const read = () =>
      invoke<Snapshot>("meeting_review", { project, source: doc })
        .then((value) => {
          if (!active) return;
          setSnapshot(value);
          if (value.generating) timer = setTimeout(read, 2500);
        })
        .catch((e) => {
          if (active) setError(String(e));
        });
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [project, doc, revision]);
  const refresh = () => reload((n) => n + 1);
  const selected = eligible.find((d) => d.id === doc);
  const run = async (
    command: "generate" | "apply" | "undo" | "save",
    index = 0,
    olderId?: string,
  ) => {
    if (!snapshot || !selected || busyRef.current) return;
    busyRef.current = true;
    setBusy(command === "generate" ? "generate" : "write");
    setError("");
    setNotice("");
    try {
      if (command === "generate") {
        await invoke("meeting_extract", {
          project,
          source: doc,
          hash: snapshot.hash,
          profile: snapshot.profile,
        });
      } else if (command === "save" && snapshot.review) {
        await invoke("meeting_save_note", {
          review: snapshot.review.id,
          english: !isChinese(language),
        });
        await onRefresh();
        setNotice(
          t(
            "会后事项笔记已保存在当前空间。",
            "Meeting follow-up note saved in this space.",
          ),
        );
      } else if (snapshot.review || olderId) {
        const task = snapshot.tasks.find((t) => taskKey(t) === choice[index]);
        await invoke(command === "apply" ? "meeting_apply" : "meeting_undo", {
          review: olderId ?? snapshot.review?.id,
          index,
          ...(command === "apply"
            ? {
                target: task ?? null,
                trial: writeReview === snapshot.review?.id,
              }
            : {}),
        });
        await onRefresh();
      }
      refresh();
    } catch (e) {
      setError(String(e));
      refresh();
    } finally {
      busyRef.current = false;
      setBusy("");
    }
  };
  const names = {
    decision: t("已决定", "Decisions"),
    action: t("待执行", "Actions"),
    open: t("待确认", "Open questions"),
  };
  const previous = snapshot?.previous.find((p) => p.id === prior);
  return (
    <ModalDialog
      label={t("整理会后事项", "Review meeting minutes")}
      className="office-workbench meeting-review"
      onClose={onClose}
      busy={busy === "write"}
    >
      <header>
        <h2>{t("整理会后事项", "Review meeting minutes")}</h2>
        <button
          aria-label={t("关闭", "Close")}
          disabled={busy === "write"}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </header>
      <div className="office-body">
        {eligible.length > 8 && (
          <input
            className="meeting-filter"
            type="search"
            aria-label={t("筛选纪要标题", "Filter meeting notes")}
            placeholder={t("筛选纪要标题…", "Filter meeting notes…")}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        )}
        <label>
          {t("会议纪要", "Meeting note")}
          <select
            value={doc}
            disabled={!!busy}
            onChange={(e) => {
              setError("");
              setNotice("");
              setDoc(e.target.value);
            }}
          >
            <option value="">
              {t("选择已保存的笔记", "Select a saved note")}
            </option>
            {options.map((d) => (
              <option value={d.id} key={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {selected && snapshot && (
          <>
            {!!snapshot.earlier?.length && (
              <details>
                <summary>
                  {t("先前纪要版本的写入", "Writes from earlier revisions")}
                </summary>
                {snapshot.earlier.map(({ review, receipt }) => (
                  <p key={review + receipt.index}>
                    {receipt.title}{" "}
                    <button
                      disabled={!!busy}
                      onClick={() => void run("undo", receipt.index, review)}
                    >
                      {t("撤销这一项", "Undo this action")}
                    </button>
                  </p>
                ))}
              </details>
            )}
            {snapshot.review?.items.some((i) => i.kind === "action") && (
              <label className="meeting-trial">
                <input
                  type="checkbox"
                  checked={writeReview === snapshot.review.id}
                  onChange={(e) =>
                    setWriteReview(e.target.checked ? snapshot.review!.id : "")
                  }
                />
                {t("试用逐项任务写入", "Try individual task updates")}
              </label>
            )}
            {snapshot.review && (
              <button disabled={!!busy} onClick={() => void run("save")}>
                {t("保存会后事项为笔记", "Save follow-up note")}
              </button>
            )}
            {!!snapshot.previous.length && (
              <details>
                <summary>
                  {t("接续上次会议", "Follow up a previous meeting")}
                </summary>
                <select
                  aria-label={t("上次纪要", "Previous note")}
                  value={prior}
                  onChange={(e) => setPrior(e.target.value)}
                >
                  <option value="">
                    {t("选择上次纪要", "Select previous minutes")}
                  </option>
                  {snapshot.previous.map((p) => (
                    <option value={p.id} key={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
                {previous && (
                  <>
                    <h4>{t("仍待执行", "Still open")}</h4>
                    <ul>
                      {previous.tasks.map((v, n) => (
                        <li key={n}>{v}</li>
                      ))}
                    </ul>
                    {!previous.tasks.length && (
                      <p>
                        {t(
                          "无未完成的关联任务。",
                          "No linked tasks remain open.",
                        )}
                      </p>
                    )}
                    <h4>{names.open}</h4>
                    <ul>
                      {previous.open.map((v, n) => (
                        <li key={n}>{v}</li>
                      ))}
                    </ul>
                  </>
                )}
              </details>
            )}
            {!snapshot.review ? (
              <section>
                <p>
                  {t("将此篇已保存纪要发送至", "Send this saved note to")}{" "}
                  {snapshot.model} · {snapshot.recipient} ·{" "}
                  {snapshot.characters} {t("字符", "characters")}
                </p>
                <button
                  className="button primary"
                  disabled={!!busy || snapshot.generating}
                  onClick={() => void run("generate")}
                >
                  {busy === "generate" || snapshot.generating
                    ? t(
                        "正在整理，可返回聊天",
                        "Preparing · you can return to chat",
                      )
                    : t("生成审阅草案", "Generate review")}
                </button>
              </section>
            ) : (
              (["decision", "action", "open"] as const).map((k) => (
                <section key={k}>
                  <h3>
                    {names[k]} ·{" "}
                    {snapshot.review!.items.filter((i) => i.kind === k).length}
                  </h3>
                  {k==="action" && snapshot.review!.items.some(i=>i.kind==="action") && <small>{t("逐项核对后再写入。接续只列出未完成任务，可不创建任务。","Review each action before saving. Only open tasks can be linked. You may skip task creation.")}</small>}
                  {snapshot.review!.items.map((i, n) => {
                    if (i.kind !== k) return null;
                    const receipt = snapshot.receipts.find(
                      (r) => r.index === n,
                    );
                    const target = snapshot.tasks.find(
                      (v) => taskKey(v) === choice[n],
                    );
                    const targetDoc = documents.find(
                      (d) =>
                        d.id === receipt?.documentId && d.status === "ready",
                    );
                    const terms = (s: string) =>
                      Array.from(
                        new Set(
                          s
                            .replace(/[\s·]/g, "")
                            .toLowerCase()
                            .match(/.{1,2}/gu) ?? [],
                        ),
                      );
                    const score = (task: Task) =>
                      terms(task.title).filter((w) =>
                        i.quote.toLowerCase().includes(w),
                      ).length;
                    const options = snapshot.tasks
                      .filter((v) => !v.done && v.documentId !== doc)
                      .sort((a, b) => score(b) - score(a));
                    return (
                      <article key={n}>
                        <strong>{i.title}</strong>
                        <button
                          className="meeting-source"
                          title={t("打开原文", "Open source")}
                          onClick={() =>
                            onSource({
                              documentId: doc,
                              hash: snapshot.hash,
                              startLine: i.line,
                              endLine: i.line,
                            })
                          }
                        >
                          <ArrowUpRight size={14} />
                          {t("行", "Line")} {i.line} · {i.quote}
                        </button>
                        {k === "action" && (
                          <>
                            <small>
                              {i.owner ||
                                t("负责人未说明", "Owner unspecified")}{" "}
                              ·{" "}
                              {i.due ||
                                t("截止日未说明", "No confirmed deadline")}
                            </small>
                            {!receipt &&
                              writeReview === snapshot.review!.id && (
                                <>
                                  <select
                                    aria-label={t("处理方式", "Apply action")}
                                    value={choice[n] ?? ""}
                                    disabled={!!busy}
                                    onChange={(e) =>
                                      choose((old) => ({
                                        ...old,
                                        [n]: e.target.value,
                                      }))
                                    }
                                  >
                                    <option value="">
                                      {t(
                                        "选择新建或已有任务",
                                        "Choose new or existing task",
                                      )}
                                    </option>
                                    <option value="new">
                                      {t(
                                        "在本空间新建任务",
                                        "Create task in this space",
                                      )}
                                    </option>
                                    {options.map((v) => (
                                      <option
                                        key={taskKey(v)}
                                        value={taskKey(v)}
                                      >
                                        {v.documentTitle} · {v.title} ·{" "}
                                        {v.due || "—"} · {v.taskId.slice(0, 6)}
                                      </option>
                                    ))}
                                  </select>
                                  {target && (
                                    <small>
                                      {target.title} · {target.due || "—"} →{" "}
                                      {i.due ?? target.due ?? "—"}
                                    </small>
                                  )}
                                  <button
                                    disabled={!choice[n] || !!busy}
                                    onClick={() => void run("apply", n)}
                                  >
                                    {t("确认这一项", "Confirm this action")}
                                  </button>
                                </>
                              )}
                            {receipt && (
                              <div className="meeting-receipt">
                                <span>
                                  {receipt.status === "removed"
                                    ? t("原任务笔记已删除", "Task note removed")
                                    : receipt.status === "undone"
                                      ? t("已撤销", "Undone")
                                      : receipt.status === "applied"
                                        ? t("已确认", "Applied")
                                        : t(
                                            "操作待核对",
                                            "Pending confirmation",
                                          )}{" "}
                                  · {receipt.title}
                                </span>
                                {targetDoc && (
                                  <button onClick={() => onOpen(targetDoc)}>
                                    {t("打开任务", "Open task")}
                                  </button>
                                )}
                                {receipt.status !== "removed" &&
                                  receipt.status !== "undone" && (
                                    <button
                                      disabled={!!busy}
                                      onClick={() =>
                                        void run(
                                          receipt.status === "pending"
                                            ? "apply"
                                            : "undo",
                                          n,
                                        )
                                      }
                                    >
                                      {receipt.status === "pending"
                                        ? t("继续确认", "Resume confirmation")
                                        : t("撤销这一项", "Undo this action")}
                                    </button>
                                  )}
                              </div>
                            )}
                          </>
                        )}
                      </article>
                    );
                  })}
                  {!snapshot.review!.items.some((i) => i.kind === k) && (
                    <p>
                      {k === "action"
                        ? t(
                            "这份纪要没有明确行动，任务写入为零。",
                            "No explicit assignments. No tasks written.",
                          )
                        : t("无", "None")}
                    </p>
                  )}
                </section>
              ))
            )}
          </>
        )}
      </div>
    </ModalDialog>
  );
}

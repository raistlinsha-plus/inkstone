import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { BookMarked, MessageCircleDashed, X } from "lucide-react";
import DateField from "../calendar/DateField";
import ModalDialog from "../ModalDialog";
import { isImeEvent } from "../platform/ime";
import { translate as t } from "../i18n";
import type { Turn } from "./types";
import "./personal-memory.css";

type Ref = { id: string; revision: number };
export type Card = Ref & {
  global: boolean;
  body: string;
  progress: boolean;
  enabled: boolean;
  expires: string | null;
  updated: string;
  source: string | null;
  formatOnly: boolean;
};
type Collection = {
  cards: Card[];
  suggestions: boolean;
  suggestion?: [string, string] | null;
};
type Edit = Pick<
  Card,
  "global" | "body" | "progress" | "enabled" | "expires" | "source"
> & { previous?: Ref };
// Progress cards are explicit-use. Keep their type visible in exports and older clients.
const kindPattern = /^【(决定|待确认|事实|Decision|Open|Fact)】/;
function kinds() {
  return [t("决定", "Decision"), t("待确认", "Open"), t("事实", "Fact")];
}
function kind(body: string) {
  const name = kindPattern.exec(body)?.[1];
  return name
    ? ["决定", "待确认", "事实", "Decision", "Open", "Fact"].indexOf(name) % 3
    : -1;
}
const empty: Edit = {
  global: false,
  body: "",
  progress: false,
  enabled: true,
  expires: null,
  source: null,
};
const ref = ({ id, revision }: Ref) => ({ id, revision });
const day = () => {
  const d = new Date();
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
};
const expiry = (card: Card) => !!card.expires && card.expires < day();
function editable(c: Card): Edit {
  const { global, body, progress, enabled, expires, source } = c;
  return { global, body, progress, enabled, expires, source, previous: ref(c) };
}
const token = (c: Ref) => c.id + "." + c.revision;
export function selectCards(
  cards: Card[],
  question: string,
  limited: boolean,
  explicit: string[],
  excluded: string[],
) {
  const terms = Array.from(
    new Set(
      question.toLowerCase().match(/[\u3400-\u9fff]{2}|[a-z0-9]{3,}/g) ?? [],
    ),
  );
  const priority = (c: Card) =>
    (explicit.includes(token(c)) ? 1000 : 0) +
    (c.global ? 0 : 1) +
    Math.min(20, terms.filter((s) => c.body.toLowerCase().includes(s)).length) *
      2;
  return cards
    .filter(
      (c) =>
        c.enabled &&
        !expiry(c) &&
        (!limited || (c.formatOnly && !c.progress)) &&
        (!c.progress || explicit.includes(token(c))) &&
        !excluded.includes(token(c)),
    )
    .sort(
      (a, b) => priority(b) - priority(a) || b.updated.localeCompare(a.updated),
    )
    .slice(0, 3);
}

type Provider = { model: string; baseUrl: string };
function PrivateChat({
  provider,
  commandSend,
  close,
}: {
  provider?: Provider;
  commandSend: boolean;
  close: () => void;
}) {
  type TemporaryReply = { text: string; finishReason: string };
  const [history, setHistory] = useState<[string, TemporaryReply][]>([]),
    [question, setQuestion] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const active = useRef(""),
    end = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  function stop() {
    const requestId = active.current;
    active.current = "";
    if (requestId) void invoke("cancel_chat", { requestId }).catch(() => {});
    setBusy(false);
  }
  useEffect(
    () => () => {
      if (active.current)
        void invoke("cancel_chat", { requestId: active.current }).catch(
          () => {},
        );
    },
    [],
  );
  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [history, busy]);
  useEffect(() => {
    if (!busy) input.current?.focus({ preventScroll: true });
  }, [busy]);
  async function send() {
    if (!provider || !question.trim() || active.current) return;
    const requestId = "temp-" + crypto.randomUUID();
    active.current = requestId;
    setBusy(true);
    setError("");
    try {
      const reply = await invoke<TemporaryReply>("assistant_temporary", {
        requestId,
        previous: history.slice(-8)
          .filter(([,answer]) => answer.finishReason === "stop")
          .map(([prompt,answer]) => [prompt,answer.text]),
        question,
        model: provider.model,
        address: provider.baseUrl,
      });
      if (active.current === requestId) {
        setHistory([...history, [question, reply]]);
        setQuestion("");
      }
    } catch (e) {
      if (active.current === requestId) setError(String(e));
    } finally {
      if (active.current === requestId) {
        active.current = "";
        setBusy(false);
      }
    }
  }
  return (
    <ModalDialog
      className="memory-dialog private-dialog"
      label={t("临时聊天", "Temporary chat")}
      dismissOnBackdrop={false}
      onClose={() => {
        stop();
        close();
      }}
    >
      <div className="modal-heading">
        <h2>{t("临时聊天", "Temporary chat")}</h2>
        <button
          type="button"
          onClick={() => {
            stop();
            close();
          }}
        >
          {t("结束并清空", "End and clear")}
        </button>
      </div>
      <p>
        {t(
          "仅发送本次聊天最近 8 轮中的完整问答和当前问题。不读写长期记忆，不查资料、不联网搜索，不进入最近会话。关闭后清空，服务商仍可能保留请求。",
          "Only completed exchanges from the last eight turns and your question go to the provider. No memory, sources, web search or chat history. Closing clears this window. Providers may retain requests.",
        )}
      </p>
      <small>
        {provider
          ? provider.model + " · " + provider.baseUrl
          : t("请先设置默认问答模型", "Configure a default chat model first")}
      </small>
      <div className="private-thread" role="log">
        {history.map(([q, a], index) => (
          <div key={index}>
            <p>{q}</p>
            <div>{a.text}</div>
            {a.finishReason !== "stop" && <small role="status">
              {a.finishReason === "length"
                ? t("回答已达长度上限，后续提问不会携带本轮。", "Length limit reached. This exchange will be omitted from follow-ups.")
                : t("回答未完成，后续提问不会携带本轮。", "Incomplete answer. This exchange will be omitted from follow-ups.")}
            </small>}
          </div>
        ))}
        {busy && (
          <p role="status">{t("等待模型回复…", "Waiting for the provider…")}</p>
        )}
        <div ref={end} />
      </div>
      {error && <p role="alert">{error}</p>}
      <textarea
        ref={input}
        data-autofocus
        maxLength={1500}
        aria-label={t("临时问题", "Temporary question")}
        placeholder={t("只在本次聊一聊…", "Ask just this once…")}
        value={question}
        disabled={busy}
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            (!commandSend || e.metaKey || e.ctrlKey) &&
            !isImeEvent(e.nativeEvent)
          ) {
            e.preventDefault();
            if (!e.repeat) void send();
          }
        }}
      />
      <div className="modal-actions">
        <small>
          {commandSend
            ? t("⌘ / Ctrl + Enter 发送", "⌘ / Ctrl + Enter to send")
            : t("Enter 发送", "Enter to send")}
        </small>
        <button
          className="button"
          disabled={busy || !history.length}
          onClick={() => {
            setHistory([]);
            setError("");
          }}
        >
          {t("清空本次对话", "Clear messages")}
        </button>
        {busy ? (
          <button className="button" onClick={stop}>
            {t("停止", "Stop")}
          </button>
        ) : (
          <button
            className="button primary"
            disabled={!provider || !question.trim()}
            onClick={() => void send()}
          >
            {t("发送", "Send")}
          </button>
        )}
      </div>
    </ModalDialog>
  );
}

export function usePersonalMemory({
  active,
  general,
  workspaceRoot,
  project,
  conversation,
  leaf,
  skip,
  limited,
  question,
  provider,
  commandSend = false,
  locked,
}: {
  active: boolean;
  general: boolean;
  workspaceRoot?: string;
  project?: string | null;
  conversation?: string;
  leaf?: string | null;
  skip: boolean;
  limited: boolean;
  question: string;
  provider?: Provider;
  commandSend?: boolean;
  locked: boolean;
}) {
  const owner = JSON.stringify([general, workspaceRoot, project]);
  const [data, setData] = useState<{ owner: string; value: Collection }>(),
    [error, setError] = useState(""),
    [modal, setModal] = useState<"manage" | "private">(),
    [search, setSearch] = useState(""),
    [edit, setEdit] = useState<Edit>(),
    [busy, setBusy] = useState(false),
    [clear, setClear] = useState<boolean>(),
    [confirm, setConfirm] = useState<Ref>(),
    [note, setNote] = useState("");
  const [explicit, setExplicit] = useState<string[]>([]),
    [excluded, setExcluded] = useState<string[]>([]);
  const seq = useRef(0);
  const collection = data?.owner === owner ? data.value : undefined;
  const local =
    general && !project
      ? t("通用问答", "General chat")
      : t("当前空间", "This space");
  const scope = (global: boolean) =>
    global ? t("所有问答", "All chats") : local;
  const cards = collection?.cards ?? [];
  const selected = skip
    ? []
    : selectCards(cards, question, limited, explicit, excluded);
  const pending = collection?.suggestion;
  const choices = cards.filter(
    (c) =>
      c.enabled && !expiry(c) && (!limited || (c.formatOnly && !c.progress)),
  );
  function close() {
    setModal(undefined);
    setEdit(undefined);
    setSearch("");
    setClear(undefined);
    setConfirm(undefined);
    setNote("");
  }
  function reset() {
    setExplicit([]);
    setExcluded([]);
  }
  async function refresh(change?: Record<string, unknown>) {
    const n = ++seq.current;
    if (change) setBusy(true);
    setError("");
    setNote("");
    try {
      const next = await invoke<Collection>("assistant_memories", {
        workspaceRoot,
        general,
        project,
        change,
      });
      if (n === seq.current && Array.isArray(next?.cards)) {
        setData({ owner, value: next });
        if (change) {
          setEdit(undefined);
          setClear(undefined);
          setConfirm(undefined);
        }
      }
    } catch (e) {
      if (n === seq.current) {
        setError(String(e));
        setData(undefined);
      }
    } finally {
      if (n === seq.current) setBusy(false);
    }
  }
  useEffect(() => {
    if (active) void refresh();
    return () => {
      seq.current++;
    };
  }, [active, owner, leaf, conversation]);
  useEffect(() => {
    reset();
    close();
  }, [owner, active]);
  const previous = useRef(conversation);
  useEffect(() => {
    // The first draft autosave assigns an id. It must preserve opt-outs.
    if (previous.current && previous.current !== conversation) reset();
    previous.current = conversation;
  }, [conversation]);
  function manage(draft?: Edit) {
    setModal("manage");
    setEdit(draft);
    if (!collection) void refresh();
  }
  function remember(turn: Turn) {
    manage({
      ...empty,
      body: Array.from(turn.question.replace(/\s+/g, " "))
        .slice(0, 240)
        .join(""),
      source: turn.id,
    });
  }
  function toggle(c: Card, use: boolean) {
    const id = token(c);
    setExplicit((p) =>
      [...p.filter((i) => i !== id), ...(use ? [id] : [])].slice(-3),
    );
    setExcluded((p) => [...p.filter((i) => i !== id), ...(use ? [] : [id])]);
  }
  const [resume, resuming] = useState(false);
  const progress = choices.filter((c) => c.progress);
  useEffect(() => resuming(false), [owner, active, conversation]);
  const strip =
    (choices.length > 0 || pending || (limited && cards.length > 0)) &&
    !skip ? (
      <div className="memory-strip">
        {choices.length > 0 ? (
          <details
            onToggle={(e) => {
              if (!e.currentTarget.open) resuming(false);
            }}
          >
            <summary>
              <BookMarked size={14} />
              {t("本轮记忆", "Memory this turn")} · {selected.length}
              {!!progress.length && (
                <span>
                  {" "}
                  · {t("接着聊", "Resume")} {progress.length}
                </span>
              )}
            </summary>
            <div className="memory-candidates">
              <small>
                {t(
                  "最多采用 3 条。进度需手动勾选，空间不足时可能省略。",
                  "Up to three. Select progress manually. Some may be omitted if context is full.",
                )}
              </small>
              <div className="memory-tools">
                {!!progress.length && (
                  <button
                    type="button"
                    aria-pressed={resume}
                    onClick={() => resuming(!resume)}
                  >
                    {resume
                      ? t("查看全部", "Show all")
                      : t("只看进度", "Progress only")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={locked || !selected.length}
                  onClick={() => {
                    setExplicit([]);
                    setExcluded(cards.map(token));
                  }}
                >
                  {t("本轮全部排除", "Exclude all this turn")}
                </button>
                <button
                  type="button"
                  disabled={locked}
                  onClick={() => setModal("private")}
                >
                  {t("改用临时聊天", "Temporary chat")}
                </button>
              </div>
              {(resume ? progress : choices).map((c) => (
                <div className="memory-one" key={c.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(c)}
                      disabled={locked}
                      onChange={(e) => toggle(c, e.target.checked)}
                    />
                    <span>
                      {c.body}
                      <small>
                        {scope(c.global)} ·{" "}
                        {new Date(c.updated).toLocaleDateString()} ·{" "}
                        {c.progress
                          ? t("接着做", "Resume")
                          : c.source
                            ? t("来自问题", "From a question")
                            : t("手动保存", "Manually saved")}
                      </small>
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => manage(editable(c))}
                  >
                    {t("更正", "Correct")}
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => manage()}>
                {t("管理记忆", "Manage memory")}
              </button>
            </div>
          </details>
        ) : limited && cards.length > 0 ? (
          <small>
            {t(
              "资料问答仅使用格式偏好",
              "Source questions use formatting only",
            )}
          </small>
        ) : null}
        {pending && (
          <div className="memory-hint">
            <button
              type="button"
              onClick={() =>
                manage({ ...empty, body: pending[0], source: pending[1] })
              }
            >
              {t("记住", "Remember")}「{pending[0]}」?
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void refresh({ op: "dismiss", value: pending[0] })}
            >
              {t("忽略", "Dismiss")}
            </button>
          </div>
        )}
      </div>
    ) : null;
  function update(values: Partial<Edit>) {
    setEdit((p) => ({ ...empty, ...p, ...values }));
  }
  const dialog =
    modal === "private" ? (
      <PrivateChat
        provider={provider}
        commandSend={commandSend}
        close={close}
      />
    ) : modal === "manage" ? (
      <ModalDialog
        label={t("记忆与进度", "Memory and progress")}
        className="memory-dialog"
        busy={busy}
        dismissOnBackdrop={!edit}
        onClose={close}
        onEscape={() => (edit ? setEdit(undefined) : close())}
      >
        <div className="modal-heading">
          <h2>
            {edit
              ? t("保存记忆", "Save memory")
              : t("记忆与进度", "Memory and progress")}
          </h2>
          <button
            type="button"
            aria-label={t("关闭", "Close")}
            disabled={busy}
            onClick={close}
          >
            <X size={16} />
          </button>
        </div>
        <p>
          {t(
            "启用的约定可随普通问答发给模型。只问资料时仅采用预设格式。忘记后不再附加，已发送的内容和已有会话仍可能保留。",
            "Enabled instructions can be sent with ordinary chat. Source questions only use preset formats. Forgetting prevents future attachment but does not retract earlier requests or chats.",
          )}
        </p>
        {error && (
          <p role="alert">
            {error}{" "}
            <button onClick={() => void refresh()}>
              {t("重新读取", "Reload")}
            </button>
          </p>
        )}
        {edit ? (
          <form
            className="memory-editor"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy && edit.body.replace(kindPattern, "").trim())
                void refresh({ op: "save", ...edit });
            }}
          >
            <label>
              {t("记住什么", "What to remember")}
              <input
                data-autofocus
                required
                maxLength={240}
                value={edit.body}
                placeholder={t(
                  "例如，先给结论，再说明依据",
                  "For example, give the conclusion first",
                )}
                onChange={(e) => update({ body: e.target.value })}
              />
            </label>
            <div
              className="memory-tools"
              role="group"
              aria-label={t("记忆类型", "Memory type")}
            >
              <button
                type="button"
                aria-pressed={!edit.progress}
                onClick={() =>
                  update({
                    progress: false,
                    body: edit.body.replace(kindPattern, ""),
                  })
                }
              >
                {t("偏好", "Preference")}
              </button>
              {kinds().map((name, i) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={edit.progress && kind(edit.body) === i}
                  disabled={
                    edit.body.replace(kindPattern, "").length +
                      name.length +
                      2 >
                    240
                  }
                  onClick={() =>
                    update({
                      progress: true,
                      global: false,
                      body:
                        "【" + name + "】" + edit.body.replace(kindPattern, ""),
                    })
                  }
                >
                  {name}
                </button>
              ))}
            </div>
            {edit.previous && (
              <small>
                {t(
                  "更正将替换此条记忆。已有会话不变，进度需要重新勾选。",
                  "Replaces this memory. Past chats stay intact. Select updated progress again.",
                )}
              </small>
            )}
            {!edit.previous && (
              <div className="memory-tools">
                {[
                  t("比较时使用表格", "Use tables for comparisons"),
                  t("先给结论，再说明依据", "Give the conclusion first"),
                  t("回答尽量简洁", "Keep answers concise"),
                ].map((body) => (
                  <button
                    type="button"
                    key={body}
                    onClick={() => update({ body, progress: false })}
                  >
                    {body}
                  </button>
                ))}
              </div>
            )}
            <div className="memory-fields">
              <label>
                {t("适用范围", "Scope")}
                <select
                  value={edit.global ? "all" : "local"}
                  onChange={(e) => update({ global: e.target.value === "all" })}
                >
                  <option value="local">{local}</option>
                  <option value="all">{scope(true)}</option>
                </select>
              </label>
              <div>
                {t("有效至", "Expires")}
                <DateField
                  aria-label={t("有效至", "Expires")}
                  value={edit.expires ?? ""}
                  hint={t("长期有效", "No expiry")}
                  onChange={(v) => update({ expires: v || null })}
                />
              </div>
            </div>
            <label className="memory-check">
              <input
                type="checkbox"
                checked={edit.progress}
                onChange={(e) =>
                  update({
                    progress: e.target.checked,
                    body: edit.body.replace(kindPattern, ""),
                  })
                }
              />
              {t(
                "作为进度卡，仅在选择「接着做」时带入",
                "Save as progress. Only include when I select Resume.",
              )}
            </label>
            <small>
              {edit.source
                ? t(
                    "来自问题。默认随原会话一起删除。",
                    "From a question. Deleted with the chat by default.",
                  )
                : t(
                    "手动保存，不随会话删除。",
                    "Manually saved. Kept when chats are deleted.",
                  )}
            </small>
            <div className="modal-actions">
              <button
                type="button"
                disabled={busy}
                onClick={() => setEdit(undefined)}
              >
                {t("取消", "Cancel")}
              </button>
              <button
                disabled={busy || !edit.body.replace(kindPattern, "").trim()}
                className="button primary"
              >
                {t("保存", "Save")}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="memory-tools">
              <input
                data-autofocus
                type="search"
                aria-label={t("搜索记忆", "Search memory")}
                placeholder={t("搜索记忆…", "Search memory…")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                type="button"
                className="button primary"
                onClick={() => manage(empty)}
              >
                {t("新建记忆", "New memory")}
              </button>
            </div>
            <div className="memory-list">
              {!cards.length && (
                <p>
                  {t(
                    "可以手动添加，也可以从一条问题旁选择「记住这条」。",
                    "Add a memory here or select Remember next to your question.",
                  )}
                </p>
              )}
              {cards
                .filter((c) =>
                  c.body.toLowerCase().includes(search.trim().toLowerCase()),
                )
                .map((c) => (
                  <section key={c.id}>
                    <strong>{c.body}</strong>
                    <small>
                      {scope(c.global)} ·{" "}
                      {c.progress
                        ? t("进度", "Progress")
                        : c.formatOnly
                          ? t("格式", "Format")
                          : t("普通问答", "Plain chat")}{" "}
                      ·{" "}
                      {c.source
                        ? t("来自问题", "Question")
                        : t("手动", "Manual")}{" "}
                      · {new Date(c.updated).toLocaleDateString()}{" "}
                      {c.expires && " · " + c.expires}{" "}
                      {expiry(c) && t("已过期", "Expired")}
                    </small>
                    <div>
                      {confirm?.id === c.id ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setConfirm(undefined)}
                          >
                            {t("取消", "Cancel")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void refresh({ op: "forget", previous: ref(c) })
                            }
                          >
                            {t("确认忘记", "Confirm forgetting")}
                          </button>
                        </>
                      ) : (
                        <>
                          {c.progress &&
                            choices.includes(c) &&
                            !locked &&
                            !skip && (
                              <button
                                type="button"
                                onClick={() => {
                                  toggle(c, true);
                                  close();
                                }}
                              >
                                {t("接着做", "Resume")}
                              </button>
                            )}
                          <button
                            type="button"
                            onClick={() => manage(editable(c))}
                          >
                            {t("编辑", "Edit")}
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              void refresh({
                                op: "save",
                                ...editable(c),
                                enabled: !c.enabled,
                              })
                            }
                          >
                            {c.enabled
                              ? t("暂停", "Pause")
                              : t("启用", "Enable")}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirm(ref(c))}
                          >
                            {t("忘记", "Forget")}
                          </button>
                        </>
                      )}
                    </div>
                  </section>
                ))}
            </div>
            {!(general && project) && (
              <label className="memory-check">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={!!collection?.suggestions}
                  onChange={(e) =>
                    void refresh({
                      op: "suggestions",
                      enabled: e.target.checked,
                    })
                  }
                />
                {t(
                  "本机建议 · 开启后 30 天内在两个会话重复纠正时提示，确认后保存",
                  "Suggest locally after the same correction in two chats within 30 days. Save only after confirmation.",
                )}
              </label>
            )}
            {clear != null ? (
              <div className="memory-tools">
                <span>
                  {t("永久清空", "Permanently clear")} · {scope(clear)}
                </span>
                <button onClick={() => setClear(undefined)}>
                  {t("取消", "Cancel")}
                </button>
                <button
                  disabled={busy}
                  onClick={() => void refresh({ op: "clear", global: clear })}
                >
                  {t("确认清空", "Confirm")}
                </button>
              </div>
            ) : (
              <div className="memory-tools">
                {[false, true].map((global) => (
                  <button
                    key={String(global)}
                    disabled={busy || !cards.some((c) => c.global === global)}
                    onClick={() => setClear(global)}
                  >
                    {t("清空", "Clear")} · {scope(global)}
                  </button>
                ))}
                <button
                  disabled={!cards.length}
                  onClick={() =>
                    void navigator.clipboard
                      .writeText(
                        JSON.stringify(
                          cards.map(
                            ({ body, global, progress, expires, enabled }) => ({
                              body,
                              global,
                              progress,
                              expires,
                              enabled,
                            }),
                          ),
                          null,
                          2,
                        ),
                      )
                      .then(
                        () => setNote(t("已复制 JSON", "JSON copied")),
                        () => setNote(t("复制失败", "Copy failed")),
                      )
                  }
                >
                  {t("复制导出", "Copy JSON")}
                </button>
              </div>
            )}
            {note && <small role="status">{note}</small>}
          </>
        )}
      </ModalDialog>
    ) : null;
  return {
    strip,
    dialog,
    remember,
    reset,
    refs: selected.map(ref),
    cards,
    tools: (
      <div className="memory-tools">
        <button type="button" onClick={() => manage()}>
          <BookMarked size={14} />
          {t("记忆与进度", "Memory and progress")}
        </button>
        <button type="button" onClick={() => setModal("private")}>
          <MessageCircleDashed size={14} />
          {t("临时聊天", "Temporary chat")}
        </button>
      </div>
    ),
  };
}

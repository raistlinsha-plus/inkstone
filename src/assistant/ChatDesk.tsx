import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import {
  BookMarked,
  Columns2,
  Copy,
  Plus,
  X,
  Pencil,
  Trash2,
} from "lucide-react";
import { invoke } from "../platform/ipc";
import { translate as t, systemMessage } from "../i18n";
import ModalDialog from "../ModalDialog";
import { modelsFor, type ModelCatalog } from "../modelCatalog";
import Answer from "../Answer";
import { isImeEvent } from "../platform/ime";
import "./chat-desk.css";

type Recipe = { title: string; body: string };
const STORE = "inkstone.prompts.v1";
function defaults(): Recipe[] {
  return [
    {
      title: t("总结与待办", "Summary and actions"),
      body: t(
        "用三句话概括要点，再列出待办、负责人和期限。未提及的字段留空。",
        "Write a three-sentence summary, then list actions, owners and deadlines. Leave missing fields blank.",
      ),
    },
    {
      title: t("校对润色", "Copy edit"),
      body: t(
        "在保留语气、专有名词和数据的前提下，给出一版更简洁的文字，并说明关键修改。",
        "Make this more concise, keeping tone, names and numbers intact. Explain important edits.",
      ),
    },
    {
      title: t("中英互译", "Translate"),
      body: t(
        "将中文译为自然的英文，英文译为简体中文。保留 Markdown、代码和公式，只返回译文。",
        "Translate between English and Simplified Chinese. Keep Markdown, code and equations. Return only the translation.",
      ),
    },
    {
      title: t("方案比较", "Compare options"),
      body: t(
        "用相同标准比较这些方案，给出优缺点、成本、适用条件，以及会改变建议的关键假设。",
        "Compare the options on the same criteria, including tradeoffs, costs, best fit and assumptions that would change the recommendation.",
      ),
    },
    {
      title: t("检查论证", "Review reasoning"),
      body: t(
        "分开列出事实、推断与假设。找出证据缺口和最强的反例，最后给出可验证的下一步。",
        "Separate facts, inferences and assumptions. Identify gaps and the strongest counterexample, then suggest a test.",
      ),
    },
    {
      title: t("代码审查", "Review code"),
      body: t(
        "审查下面的代码。请按影响程度列出错误、触发条件、最小修复和回归测试，标注不确定的结论。",
        "Review this code by severity. Include triggers, minimal fixes and regression tests, and flag uncertain conclusions.",
      ),
    },
  ];
}
function library(): Recipe[] {
  try {
    const rows = JSON.parse(localStorage.getItem(STORE) ?? "[]");
    if (Array.isArray(rows))
      return rows
        .filter(
          (r) =>
            typeof r?.title === "string" &&
            typeof r.body === "string" &&
            r.body.length <= 1500,
        )
        .slice(0, 80);
  } catch {}
  return [];
}
type Model = ReturnType<typeof modelsFor>[number];
type Result = {
  id: string;
  error?: string;
  text?: string;
  finishReason?: string;
  ms?: number;
};
function Compare({
  models,
  draft,
  selected,
  close,
  choose,
}: {
  models: Model[];
  draft: string;
  selected: string;
  close: () => void;
  choose: (r: string) => void;
}) {
  const [prompt, edit] = useState(draft),
    [picks, pick] = useState(() =>
      [...models]
        .sort(
          (a, b) =>
            Number(b.model.reference === selected) -
            Number(a.model.reference === selected),
        )
        .slice(0, 2),
    );
  const [rows, setRows] = useState<Record<string, Result>>({}),
    [notice, report] = useState(""),
    [confirm, ask] = useState(false);
  const live = useRef(new Map<string, string>());
  const started = Object.keys(rows).length > 0;
  function cancel(reference: string) {
    const requestId = live.current.get(reference);
    if (!requestId) return;
    live.current.delete(reference);
    void invoke("cancel_chat", { requestId }).catch(() =>
      report(
        t(
          "未确认服务停止，结果将被忽略。",
          "Stop unconfirmed. Ignoring the late response.",
        ),
      ),
    );
    setRows((v) => ({
      ...v,
      [reference]: { id: requestId, error: t("已请求停止", "Stop requested") },
    }));
  }
  useEffect(
    () => () => {
      for (const requestId of live.current.values())
        void invoke("cancel_chat", { requestId }).catch(() => {});
      live.current.clear();
    },
    [],
  );
  async function run({ model, service }: Model) {
    const ref = model.reference;
    if (live.current.has(ref)) return;
    const requestId = "temp-compare-" + crypto.randomUUID(),
      start = performance.now();
    live.current.set(ref, requestId);
    setRows((v) => ({ ...v, [ref]: { id: requestId } }));
    let value: Result;
    try {
      const result = await invoke("compare_question", {
        requestId,
        question: prompt.trim(),
        reference: ref,
        model: model.id,
        address: service.address,
      });
      if (!result.text.trim()) throw Error(t("没有返回正文", "Empty response"));
      value = { id: requestId, ...result, ms: performance.now() - start };
    } catch (e) {
      value = { id: requestId, error: systemMessage(String(e)) };
    }
    if (live.current.get(ref) !== requestId) return;
    live.current.delete(ref);
    setRows((v) => ({ ...v, [ref]: value }));
  }
  const title = t("多模型对比", "Compare models");
  function dismiss() {
    if (started || prompt !== draft) ask(true);
    else close();
  }
  return (
    <ModalDialog
      label={title}
      className="chatdesk compare-desk"
      onClose={dismiss}
      onEscape={() => (confirm ? ask(false) : dismiss())}
      dismissOnBackdrop={false}
    >
      <header>
        <h2>{title}</h2>
        <button aria-label={t("关闭", "Close")} onClick={dismiss}>
          <X size={16} />
        </button>
      </header>
      {confirm ? (
        <div role="alert" className="desk-actions">
          {started
            ? t(
                "关闭会请求停止并清除对比结果。",
                "Closing requests cancellation and clears results.",
              )
            : t("放弃在对比中修改的问题？", "Discard the edited question?")}
          <button onClick={() => ask(false)}>
            {t("继续查看", "Keep open")}
          </button>
          <button className="primary" onClick={close}>
            {t("关闭并清除", "Close and clear")}
          </button>
        </div>
      ) : null}
      {!started ? (
        <>
          <p>
            {t(
              "仅向勾选的模型发送下方文字。不会读取会话、附件、网页或书房资料。每个模型独立计费，结果不存入会话。",
              "Only the text below is sent. No chat history, attachments, web or library context. Each model may incur a charge. Results are temporary.",
            )}
          </p>
          <textarea
            aria-label={t("对比问题", "Compare question")}
            maxLength={1500}
            value={prompt}
            placeholder={t("输入同一个问题…", "Ask the same question…")}
            onChange={(e) => edit(e.target.value)}
          />
          <div className="desk-list">
            {models.map((m) => {
              const ref = m.model.reference,
                on = picks.some((x) => x.model.reference === ref);
              return (
                <label key={ref}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && picks.length >= 3}
                    onChange={() =>
                      pick(
                        on
                          ? picks.filter((x) => x.model.reference !== ref)
                          : [...picks, m],
                      )
                    }
                  />
                  <span>
                    <strong>{m.model.id}</strong>
                    <small>
                      {m.service.name} · {m.service.address}
                    </small>
                  </span>
                </label>
              );
            })}
          </div>
          <footer>
            {models.length < 2
              ? t(
                  "请先在设置中启用至少两个问答模型。",
                  "Enable at least two chat models in Settings.",
                )
              : t(
                  "选择 2–3 个模型，最多两个同时回答",
                  "Choose 2–3 models. Two can run at once.",
                )}
            <button
              className="primary"
              disabled={
                confirm ||
                !prompt.trim() ||
                prompt.length > 1500 ||
                picks.length < 2
              }
              onClick={() => picks.forEach((m) => void run(m))}
            >
              {t("发送给 ", "Send to ")}
              {picks.length}
              {t(" 个模型", " models")}
            </button>
          </footer>
        </>
      ) : (
        <>
          <details>
            <summary>
              {prompt.slice(0, 65)}
              {prompt.length > 65 ? "…" : ""}
            </summary>
            <p>{prompt}</p>
          </details>
          <div className="compare-columns">
            {picks.map((m) => {
              const ref = m.model.reference,
                row = rows[ref];
              return (
                <article key={ref}>
                  <header>
                    <strong>{m.model.id}</strong>
                    {row?.ms != null && (
                      <small>{(row.ms / 1000).toFixed(1)} s</small>
                    )}
                  </header>
                  <small>
                    {m.service.name} · {m.service.address}
                  </small>
                  {row?.text ? (
                    <>
                      <div className="model-output">
                        <Answer
                          text={row.text}
                          sources={[]}
                          onOpen={() => {}}
                          viewKey={row.id}
                          onError={report}
                        />
                      </div>
                      {row.finishReason !== "stop" && (
                        <small>
                          {t("回答可能未完成", "Possibly incomplete")}
                        </small>
                      )}
                      <footer>
                        <button
                          onClick={() =>
                            void navigator.clipboard.writeText(row.text!).then(
                              () => report(t("已复制", "Copied")),
                              () =>
                                report(
                                  t(
                                    "无法复制，请选择正文",
                                    "Select text to copy",
                                  ),
                                ),
                            )
                          }
                        >
                          <Copy size={14} />
                          {t("复制", "Copy")}
                        </button>
                        <button
                          disabled={!!live.current.size || confirm}
                          onClick={() => choose(ref)}
                        >
                          {t("后续用此模型", "Use for chat")}
                        </button>
                      </footer>
                    </>
                  ) : row?.error ? (
                    <>
                      <p role="alert">{row.error}</p>
                      <button disabled={confirm} onClick={() => void run(m)}>
                        {t("仅重试此模型", "Retry this model")}
                      </button>
                    </>
                  ) : (
                    <footer role="status">
                      {t("正在排队或生成…", "Queued or answering…")}
                      <button onClick={() => cancel(ref)}>
                        {t("停止", "Stop")}
                      </button>
                    </footer>
                  )}
                </article>
              );
            })}
          </div>
          <footer>
            <span role="status">
              {notice ||
                t(
                  "选用模型会保留输入框原稿，关闭后清除对比结果。",
                  "Selecting a model keeps the original draft and clears these results.",
                )}
            </span>
            <button
              disabled={!!live.current.size || confirm}
              onClick={() => {
                setRows({});
                report("");
              }}
            >
              {t("清空结果并调整", "Clear and edit")}
            </button>
          </footer>
        </>
      )}
    </ModalDialog>
  );
}
type Props = {
  draft: string;
  disabled: boolean;
  catalog?: ModelCatalog;
  selected: string;
  choose: (ref: string) => void;
  fill: (s: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
};
export default function ChatDesk({
  input,
  draft,
  disabled,
  catalog,
  selected,
  choose,
  fill,
}: Props) {
  const [mode, open] = useState<"prompts" | "compare">(),
    [items, update] = useState(library),
    [query, search] = useState(""),
    [index, focus] = useState(0);
  const [editor, edit] = useState<Recipe & { at: number }>(),
    [removing, remove] = useState<number>(),
    [error, fail] = useState("");
  const [discard, setDiscard] = useState(false);
  const [slash, trigger] = useState(false);
  function start(command = false) {
    setDiscard(false);
    trigger(command);
    fail("");
    search("");
    focus(0);
    edit(undefined);
    remove(undefined);
    update(library());
    open("prompts");
  }
  useEffect(() => {
    const field = input.current;
    if (!field || disabled) return;
    const handle = (e: KeyboardEvent) => {
      if (
        isImeEvent(e) ||
        e.key !== "/" ||
        e.altKey ||
        e.ctrlKey ||
        e.metaKey ||
        field.value ||
        e.repeat
      )
        return;
      e.preventDefault();
      start(true);
    };
    field.addEventListener("keydown", handle);
    return () => field.removeEventListener("keydown", handle);
  }, [input, disabled, mode]);
  const rows = [...items, ...defaults()]
    .map((item, at) => ({ ...item, at }))
    .filter((item) =>
      (item.title + " " + item.body)
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
    );
  function insert(value: string) {
    const next = value + (draft ? "\n\n" + draft : "");
    if (disabled || next.length > 1500) {
      fail(
        t(
          "插入后将超过 1500 字，请缩短草稿。",
          "Shorten the draft to fit the 1,500 character limit.",
        ),
      );
      return;
    }
    open(undefined);
    fill(next);
    requestAnimationFrame(() => {
      input.current?.focus();
      input.current?.setSelectionRange(next.length, next.length);
    });
  }
  function persist(next: Recipe[]) {
    if (next.length > 80) {
      fail(t("最多保存 80 条", "Up to 80 prompts"));
      return;
    }
    try {
      if (JSON.stringify(library()) !== JSON.stringify(items)) throw Error();
      localStorage.setItem(STORE, JSON.stringify(next));
    } catch {
      fail(
        t(
          "无法保存或库已变动，请重新打开。",
          "Storage unavailable or changed. Reopen to refresh.",
        ),
      );
      return;
    }
    setDiscard(false);
    update(next);
    edit(undefined);
    remove(undefined);
    search("");
    focus(0);
    fail("");
  }
  const title = t("提示词", "Prompts");
  const close = () => open(undefined);
  function escape() {
    if (editor) {
      const previous = items[editor.at] ?? { title: "", body: draft };
      if (discard) setDiscard(false);
      else if (editor.title !== previous.title || editor.body !== previous.body)
        setDiscard(true);
      else edit(undefined);
    } else if (removing != null) remove(undefined);
    else {
      close();
      if (slash && !draft) insert("/");
    }
  }
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => start()}
        title={t("空白输入框按 / 打开", "Press / in an empty message")}
      >
        <BookMarked size={15} />
        {title}
      </button>
      <button type="button" disabled={disabled} onClick={() => open("compare")}>
        <Columns2 size={15} />
        {t("模型对比", "Compare")}
      </button>
      {mode &&
        createPortal(
          mode === "compare" ? (
            <Compare
              models={modelsFor(catalog, "chat")}
              selected={selected || catalog?.defaults.chat || ""}
              draft={draft}
              close={close}
              choose={(ref) => {
                choose(ref);
                close();
              }}
            />
          ) : (
            <ModalDialog
              className="chatdesk prompt-desk"
              label={title}
              onClose={escape}
              dismissOnBackdrop={!editor}
            >
              <header>
                <h2>{title}</h2>
                <button aria-label={t("关闭", "Close")} onClick={escape}>
                  <X size={16} />
                </button>
              </header>
              {editor ? (
                <>
                  <input
                    autoFocus
                    maxLength={48}
                    aria-label={t("提示词名称", "Prompt title")}
                    placeholder={t("名称", "Title")}
                    value={editor.title}
                    onChange={(e) => edit({ ...editor, title: e.target.value })}
                  />
                  <textarea
                    maxLength={1500}
                    aria-label={t("提示词正文", "Instructions")}
                    placeholder={t(
                      "写下可复用的要求…",
                      "Reusable instructions…",
                    )}
                    value={editor.body}
                    onChange={(e) => edit({ ...editor, body: e.target.value })}
                  />
                  <small>
                    {t(
                      "明文保存在此设备上，所有空间可用。请勿存入密钥或隐私。",
                      "Plain text on this device across spaces. Keep secrets out.",
                    )}
                  </small>
                  <footer>
                    {discard ? (
                      <>
                        <button onClick={() => setDiscard(false)}>
                          {t("继续编辑", "Keep editing")}
                        </button>
                        <button
                          onClick={() => {
                            edit(undefined);
                            setDiscard(false);
                          }}
                        >
                          {t("放弃修改", "Discard changes")}
                        </button>
                      </>
                    ) : (
                      <button onClick={escape}>{t("取消", "Cancel")}</button>
                    )}
                    <button
                      className="primary"
                      disabled={!editor.title.trim() || !editor.body.trim()}
                      onClick={() => {
                        const next = [...items],
                          value = {
                            title: editor.title.trim(),
                            body: editor.body.trim(),
                          };
                        if (editor.at < 0) next.unshift(value);
                        else next[editor.at] = value;
                        persist(next);
                      }}
                    >
                      {t("保存", "Save")}
                    </button>
                  </footer>
                </>
              ) : (
                <>
                  <input
                    autoFocus
                    type="search"
                    aria-label={t("查找提示词", "Find a prompt")}
                    placeholder={t(
                      "按名称或内容查找…",
                      "Search by name or text…",
                    )}
                    value={query}
                    onChange={(e) => {
                      search(e.target.value);
                      focus(0);
                      remove(undefined);
                    }}
                    onKeyDown={(e) => {
                      if (isImeEvent(e.nativeEvent) || !rows.length) return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        insert(rows[index]?.body ?? rows[0].body);
                      }
                      if (["ArrowUp", "ArrowDown"].includes(e.key)) {
                        e.preventDefault();
                        const i =
                          (index +
                            (e.key === "ArrowUp" ? -1 : 1) +
                            rows.length) %
                          rows.length;
                        focus(i);
                        document
                          .getElementById("prompt-row-" + i)
                          ?.scrollIntoView?.({ block: "nearest" });
                      }
                    }}
                  />
                  <div className="desk-list">
                    {!rows.length && <p>{t("没有匹配项", "No matches")}</p>}
                    {rows.map((row, i) => (
                      <div
                        key={row.at}
                        id={"prompt-row-" + i}
                        data-current={i === index}
                      >
                        <button
                          className="recipe"
                          onClick={() => insert(row.body)}
                        >
                          <strong>{row.title}</strong>
                          <small>{row.body}</small>
                        </button>
                        {row.at < items.length &&
                          (removing === row.at ? (
                            <>
                              <button onClick={() => remove(undefined)}>
                                {t("取消", "Cancel")}
                              </button>
                              <button
                                onClick={() =>
                                  persist(items.filter((_, k) => k !== row.at))
                                }
                              >
                                {t("确认删除", "Delete")}
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                aria-label={t("编辑 ", "Edit ") + row.title}
                                onClick={() => edit(row)}
                              >
                                <Pencil size={15} />
                              </button>
                              <button
                                aria-label={t("删除 ", "Remove ") + row.title}
                                onClick={() => remove(row.at)}
                              >
                                <Trash2 size={15} />
                              </button>
                            </>
                          ))}
                      </div>
                    ))}
                  </div>
                  <footer>
                    <small>
                      {t(
                        "↑ ↓ 选择 · 回车插到草稿开头 · Esc 退出",
                        "↑ ↓ select · Enter to prepend · Esc to exit",
                      )}
                    </small>
                    <button
                      onClick={() => edit({ at: -1, title: "", body: draft })}
                    >
                      <Plus size={14} />
                      {draft
                        ? t("保存当前草稿", "Save draft as prompt")
                        : t("新建", "New")}
                    </button>
                  </footer>
                </>
              )}
              {error && <span role="alert">{error}</span>}
            </ModalDialog>
          ),
          document.body,
        )}
    </>
  );
}

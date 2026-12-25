import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ClipboardCheck,
  FilePlus2,
  FolderOpen,
  Plus,
  Search,
  Undo2,
  X,
} from "lucide-react";
import { useLocale, systemMessage } from "../i18n";
import type { LibraryDocument } from "../library";
import { DecisionDialog, type Seed } from "../knowledge/Decisions";
import CopyTextButton from "../CopyTextButton";
import "./desk.css";

type Props = {
  project: string;
  documents: LibraryDocument[];
  initial?: string[];
  busy: boolean;
  open?: (path: string, line: number) => void;
  refresh: () => void;
};
type Source = {
  id: string;
  path: string;
  title: string;
  hash: string;
  partial: boolean;
};
type Passage = {
  doc: string;
  kind: "support" | "against" | "budget" | "decision" | "task";
  quote: string;
  before?: string | null;
  after?: string | null;
  line: number;
  fen: string | null;
};
type Reading = { token: string; sources: Source[]; rows: Passage[] };
type Receipt = {
  receipt: string;
  title: string;
  path: string;
  created: boolean;
  indexed: boolean;
};
type Task = { title: string; source: number | null; due: string };
type Preview = { receipt: string; body: string };
const unique = (arr: number[]) => Array.from(new Set(arr));
const taskName = (s: string) =>
  s
    .replace(/^\s*(?:[-*]\s*)?(?:\[\s\]\s*|[^：:]{1,20}[：:]\s*)/u, "")
    .trim()
    .slice(0, 180);
export function money(cents: bigint, region: string) {
  const separator =
    new Intl.NumberFormat(region)
      .formatToParts(1.5)
      .find((part) => part.type === "decimal")?.value ?? ".";
  const n = cents < 0n ? -cents : cents;
  return (
    (cents < 0n ? "−" : "") +
    new Intl.NumberFormat(region).format(n / 100n) +
    (n % 100n ? separator + String(n % 100n).padStart(2, "0") : "")
  );
}
export default function Workbench({
  project,
  documents,
  initial,
  busy,
  open,
  refresh,
}: Props) {
  const { t, region } = useLocale();
  const docs = documents
    .filter(
      (d) =>
        d.projectId === project &&
        d.status === "ready" &&
        /\.(md|markdown|txt)$/i.test(d.path),
    )
    .sort((a, b) => b.updated - a.updated);
  const [ids, pick] = useState<string[]>(() =>
    [...new Set(initial)]
      .filter((i) => docs.some((d) => d.id === i))
      .slice(0, 12),
  );
  const [search, query] = useState("");
  const [count, more] = useState(8);
  const [v, show] = useState<Reading>();
  const [error, fail] = useState("");
  const [loading, wait] = useState(false);
  const [chosen, choose] = useState<number[]>([]);
  const [pair, compare] = useState<number[]>([]);
  const [title, rename] = useState(t("方案评审", "Proposal review"));
  const [custom, edit] = useState<string>();
  const [tasks, update] = useState<Task[]>([]);
  const [preview, check] = useState<Preview>();
  const [done, confirm] = useState<Receipt>();
  const [undone, restore] = useState(false);
  const [dirty, mark] = useState(false);
  const [seed, decide] = useState<Seed>();
  const [recorded, record] = useState(false);
  const [leave, ask] = useState(false);
  const [go, follow] = useState<{ path: string; line: number }>();
  const lock = loading || busy || leave || !!go;
  const partial = t(
    "部分内容超出范围，请打开原文核对。",
    "Some text was skipped. Check the sources.",
  );
  const labels = [
    t("原文依据", "Source passages"),
    t("修改建议", "Suggested changes"),
    t("任务", "Tasks"),
    partial,
  ];
  const headings = {
    against: t("反对意见与风险", "Objections and risks"),
    support: t("支持理由", "In favour"),
    task: t("待办", "To do"),
    budget: t("预算", "Budget"),
    decision: t("决定", "Decisions"),
  };
  const source = (r: Passage) => v!.sources.find((d) => d.id === r.doc)!;
  const has = (i: number) => chosen.includes(i);
  const amounts = v?.rows.flatMap((r, i) => (r.fen != null ? [i] : [])) ?? [];
  const delta =
    pair.length === 2
      ? BigInt(v!.rows[pair[1]].fen!) - BigInt(v!.rows[pair[0]].fen!)
      : null;
  const picked = unique([...pair, ...chosen]);
  const step = done ? 3 : preview ? 2 : v ? 1 : 0;
  const heading = useRef<HTMLHeadingElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const guard = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (go || leave) guard.current?.querySelector("button")?.focus();
  }, [go, leave]);
  useEffect(() => {
    if (step) heading.current?.focus();
    heading.current?.closest(".sm-body")?.scrollTo?.(0, 0);
  }, [step]);
  useEffect(() => {
    if (error) notice.current?.focus();
  }, [error]);
  const filtered = docs.filter((d) =>
    d.title.toLowerCase().includes(search.trim().toLowerCase()),
  );
  function reset() {
    show(undefined);
    check(undefined);
    confirm(undefined);
    restore(false);
    fail("");
    record(false);
    mark(false);
    ask(false);
    compare([]);
    choose([]);
    update([]);
    edit(undefined);
    follow(undefined);
  }
  const sample = (reading: Reading) => {
    const concern = reading.rows.find(
      (r, i) => picked.includes(i) && r.kind === "against",
    );
    return (
      (concern
        ? t(
            "先核对异议，再决定是否调整。",
            "Resolve this objection before deciding.",
          ) +
          " " +
          concern.quote
        : t(
            "核对方案的范围、依据和遗漏。",
            "Check the scope, evidence and gaps.",
          )) +
      (pair.length
        ? "\n" +
          t(
            "确认两份预算的费用口径一致。",
            "Confirm that the budgets cover the same costs.",
          )
        : "")
    );
  };
  const summary = custom ?? (v ? sample(v) : "");
  async function run(action: "read" | "preview" | "create" | "undo") {
    if (lock || pending.current) return;
    fail("");
    wait(true);
    pending.current = true;
    try {
      const request = {
        project,
        action,
        ids,
        token: v?.token,
        labels,
        picked,
        pair,
        tasks,
        title: title.trim(),
        summary,
        receipt: preview?.receipt,
      };
      if (action === "read") {
        const result = await invoke<Reading>("workbench_note", {
          request: { project, action, ids },
        });
        const numbers = result.rows.flatMap((r, i) =>
          r.fen != null ? [i] : [],
        );
        compare(numbers.length >= 2 ? numbers.slice(0, 2) : []);
        choose(result.rows.flatMap((_, i) => [i]).slice(0, 24));
        edit(undefined);
        show(result);
      } else if (action === "preview") {
        check(await invoke<Preview>("workbench_note", { request }));
      } else if (action === "create") {
        const receipt = await invoke<Receipt>("workbench_note", { request });
        confirm(receipt);
        mark(false);
        refresh();
      } else {
        const result = await invoke<{ indexed: boolean }>("workbench_note", {
          request: { project, action, receipt: done!.receipt },
        });
        restore(true);
        confirm({ ...done!, indexed: result.indexed });
        refresh();
      }
    } catch (e) {
      fail(systemMessage(String(e)));
    } finally {
      wait(false);
      pending.current = false;
    }
  }
  function newDecision() {
    const docs = new Set<string>();
    const hints = picked.flatMap((i) => {
      const r = v!.rows[i];
      if (docs.has(r.doc)) return [];
      docs.add(r.doc);
      return [
        {
          documentId: r.doc,
          hash: source(r).hash,
          startLine: r.line,
          endLine: r.line,
        },
      ];
    });
    decide({
      project,
      question: title.trim(),
      answer: "",
      workingDraft: summary,
      hints,
      comparison: false,
    });
  }
  function editTask(i: number, changes: Partial<Task>) {
    mark(true);
    update(tasks.map((a, n) => (n === i ? { ...a, ...changes } : a)));
  }
  function select(i: number) {
    mark(true);
    choose(has(i) ? chosen.filter((n) => n !== i) : [...chosen, i]);
  }
  function excerpt(r: Passage, compact = false) {
    const title = source(r).title;
    return (
      <details className="wk-context" key={r.doc + ":" + r.line}>
        <summary title={title + " · L" + r.line}>
          {compact ? "" : title + " · "}L{r.line}
        </summary>
        <div>
          {r.before && <p>{r.before}</p>}
          <p className="wk-quoted">{r.quote}</p>
          {r.after && <p>{r.after}</p>}
          {open && (
            <button
              className="sm-link"
              disabled={lock}
              onClick={() => location(r)}
            >
              {t("打开原文", "Open source")} <ArrowUpRight size={12} />
            </button>
          )}
        </div>
      </details>
    );
  }
  function location(r: Passage) {
    const dest = { path: source(r).path, line: r.line };
    if (dirty) follow(dest);
    else open?.(dest.path, dest.line);
  }
  const canPreview =
    picked.length > 0 &&
    picked.length <= 48 &&
    !!title.trim() &&
    !tasks.some((a) => !a.title.trim());
  const next = t("预览工作笔记", "Preview work note");
  const stages = [
    t("选择资料", "Select sources"),
    t("核对与起草", "Review & draft"),
    t("确认写入", "Confirm write"),
  ];
  const unused = t(
    "在本机读取保存的文本，不调用模型。",
    "Reads saved text locally. No model calls.",
  );
  const remove = t("移除", "Remove");
  return (
    <section
      className="desk work"
      data-rules-busy={loading}
      data-rules-dirty={dirty}
    >
      <div className="dk-row">
        <h3 tabIndex={-1} ref={heading}>
          <ClipboardCheck size={19} />
          {t("工作台", "Workbench")}
        </h3>
        {step === 1 && (
          <button
            className="sm-btn"
            disabled={lock}
            onClick={() => (dirty ? ask(true) : reset())}
          >
            <ArrowLeft size={14} />
            {t("重选资料", "Reselect")}
          </button>
        )}
        {step === 2 && (
          <button
            className="sm-btn"
            disabled={lock}
            onClick={() => {
              check(undefined);
              fail("");
            }}
          >
            <ArrowLeft size={14} />
            {t("继续编辑", "Keep editing")}
          </button>
        )}
      </div>
      {!done && (
        <ol className="wk-steps">
          {stages.map((s, i) => (
            <li
              key={s}
              aria-current={i === step ? "step" : undefined}
              data-past={i < step}
            >
              <span>{i < step ? <Check size={12} /> : i + 1}</span>
              {s}
            </li>
          ))}
        </ol>
      )}
      {loading && <div role="status">{t("处理中…", "Working…")}</div>}
      {error && (
        <div ref={notice} tabIndex={-1} role="alert" className="sm-warning">
          {error}
        </div>
      )}
      {leave && (
        <div className="dk-row sm-warning" ref={guard}>
          <span>{t("放弃草稿？", "Discard draft?")}</span>
          <button
            className="sm-btn"
            disabled={loading}
            onClick={() => ask(false)}
          >
            {t("取消", "Cancel")}
          </button>
          <button className="sm-btn" disabled={loading} onClick={reset}>
            {t("放弃草稿", "Discard draft")}
          </button>
        </div>
      )}
      {go && (
        <div className="dk-row sm-warning" ref={guard}>
          <span>
            {t("离开会丢失未保存的修改。", "Leaving discards unsaved changes.")}
          </span>
          <button className="sm-btn" onClick={() => follow(undefined)}>
            {t("取消", "Cancel")}
          </button>
          <button className="sm-btn" onClick={() => open?.(go.path, go.line)}>
            {t("打开原文", "Open source")}
          </button>
        </div>
      )}
      {!v ? (
        <>
          <div className="wk-intro">
            <h4>
              {t(
                "比较预算，找出异议，安排下一步",
                "Compare budgets, find objections and plan the next step",
              )}
            </h4>
            <p>
              {unused}{" "}
              {t(
                "选择 1–12 篇，按勾选顺序比较。",
                "Pick 1–12 notes in comparison order.",
              )}
            </p>
          </div>
          <div className="dk-row">
            <Search size={15} />
            <input
              type="search"
              value={search}
              placeholder={t("搜索文档", "Find a document")}
              aria-label={t("搜索文档", "Find a document")}
              onChange={(e) => {
                query(e.target.value);
                more(8);
              }}
            />
            <button
              className="sm-link"
              disabled={!ids.length || lock}
              onClick={() => pick([])}
            >
              {t("清空", "Clear")}
            </button>
            <button
              data-scan
              className="sm-btn sm-primary"
              disabled={!ids.length || lock}
              onClick={() => void run("read")}
            >
              {t("读取并比较", "Read & compare")} · {ids.length}
              <ArrowRight size={15} />
            </button>
          </div>
          {ids.length > 0 && (
            <div className="wk-chips">
              {ids.map((id, i) => (
                <button
                  className="sm-btn"
                  key={id}
                  disabled={lock}
                  onClick={() => pick(ids.filter((x) => x !== id))}
                >
                  <b>{i + 1}</b>
                  {docs.find((d) => d.id === id)?.title || "?"}
                  <X size={13} />
                </button>
              ))}
            </div>
          )}
          {!filtered.length && (
            <p className="dk-sub">
              {t("没有匹配的文档", "No matching documents")}
            </p>
          )}
          <div className="wk-choose">
            {filtered.slice(0, count).map((d) => (
              <label key={d.id}>
                <input
                  type="checkbox"
                  disabled={lock || (!ids.includes(d.id) && ids.length >= 12)}
                  checked={ids.includes(d.id)}
                  onChange={() =>
                    pick(
                      ids.includes(d.id)
                        ? ids.filter((i) => i !== d.id)
                        : [...ids, d.id],
                    )
                  }
                />
                {d.title}
              </label>
            ))}
          </div>
          {count < filtered.length && (
            <button className="sm-btn" onClick={() => more(count + 20)}>
              {t("显示更多", "Show more")}
            </button>
          )}
          <p className="dk-sub">
            {t("示例格式", "Example format")}　
            <code>{t("预算", "Budget")}: CNY 1200</code> ·{" "}
            <code>{t("反对意见", "Objection")}: …</code> ·{" "}
            <code>{t("待办", "Task")}: …</code>
          </p>
        </>
      ) : done ? (
        <div className="dk-card">
          <h4 role="status">
            {undone
              ? t("已移到回收站", "Moved to Trash")
              : done.created
                ? t("工作笔记已创建", "Work note created")
                : t("笔记已存在，未重复写入。", "This note already exists.")}
          </h4>
          <strong>{done.title}</strong>
          <p>
            {t("原文依据", "Source passages")} {picked.length} ·{" "}
            {t("任务", "Tasks")} {tasks.length} ·{" "}
            {t("外部请求", "External requests")} 0
          </p>
          {!done.indexed && (
            <div role="alert">
              {t("请刷新索引和任务。", "Refresh the index and tasks.")}
            </div>
          )}
          <div className="dk-row">
            {!undone && (
              <>
                <button
                  className="sm-btn sm-primary"
                  onClick={() => open?.(done.path, 1)}
                  disabled={lock}
                >
                  <FolderOpen size={15} />
                  {t("打开笔记", "Open note")}
                </button>
                {done.created && (
                  <button
                    className="sm-btn"
                    disabled={lock}
                    onClick={() => void run("undo")}
                  >
                    <Undo2 size={15} />
                    {t("撤回笔记", "Undo note")}
                  </button>
                )}
              </>
            )}
            <button className="sm-link" disabled={lock} onClick={reset}>
              {t("重新开始", "Start over")}
            </button>
          </div>
          {!undone && (
            <p>
              {t(
                "撤回仅适用于未修改的笔记。决定单独保存。",
                "Undo works for unedited notes. Decisions are saved separately.",
              )}
            </p>
          )}
        </div>
      ) : preview ? (
        <div className="dk-card">
          <div className="dk-row">
            <h4>{title}</h4>
            <CopyTextButton
              text={preview.body}
              label={t("复制", "Copy")}
              showText
            />
          </div>
          <p>
            {t(
              "新建一篇笔记，保留原文。任务随笔记创建。",
              "Creates one note with the listed tasks. Sources stay unchanged.",
            )}
          </p>
          <pre className="wk-preview">{preview.body}</pre>
          <div className="dk-row">
            <small>
              {t("任务", "Tasks")} {tasks.length} ·{" "}
              {t("外部请求", "External requests")} 0
            </small>
            <button
              className="sm-btn sm-primary"
              disabled={lock}
              onClick={() => void run("create")}
            >
              <FilePlus2 size={15} />
              {t("确认创建笔记", "Create note")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="dk-row" data-work-result>
            <div>
              <strong>
                {t("原文依据", "Source passages")} · {v.sources.length}{" "}
                {t("篇", "notes")}
              </strong>
              <p className="dk-sub">
                {t(
                  "按关键词和字段定位，请核对原句。",
                  "Matches use labels and keywords. Check each passage.",
                )}
              </p>
            </div>
            <button
              className="sm-btn sm-primary"
              disabled={!canPreview || lock}
              onClick={() => void run("preview")}
            >
              {next}
              <ArrowRight size={14} />
            </button>
          </div>
          {v.sources.some((s) => s.partial) && (
            <div className="sm-warning">{partial}</div>
          )}
          {!v.rows.length ? (
            <div className="dk-card">
              <p>
                {t(
                  "没有定位到原句。可在资料中标注预算、反对意见或待办。",
                  "No passages found. Label a budget, objection or task in a note.",
                )}
              </p>
            </div>
          ) : (
            <>
              {delta !== null ? (
                <div className="wk-balance">
                  {pair.map((idx, slot) => {
                    const r = v.rows[idx];
                    return (
                      <div key={slot}>
                        <span>
                          {slot ? "B" : "A"} · {source(r).title}
                        </span>
                        <strong>¥{money(BigInt(r.fen!), region)}</strong>
                        {excerpt(r, true)}
                      </div>
                    );
                  })}
                  <div>
                    <span>{t("预算差额", "Difference")} · B − A</span>
                    <strong>
                      {delta < 0 ? "−" : delta > 0 ? "+" : ""}¥
                      {money(delta < 0 ? -delta : delta, region)}
                    </strong>
                    <small>CNY</small>
                  </div>
                </div>
              ) : (
                <small>
                  {t(
                    "请选择两条明确的人民币预算。",
                    "Select two explicit CNY budgets to compare.",
                  )}
                </small>
              )}
              {amounts.length >= 2 && (
                <div className="dk-row wk-pair">
                  {[0, 1].map((slot) => (
                    <select
                      key={slot}
                      aria-label={slot ? "B" : "A"}
                      disabled={lock}
                      value={pair[slot] ?? ""}
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        const copy = pair.length
                          ? [...pair]
                          : amounts.slice(0, 2);
                        if (copy[1 - slot] === idx) copy.reverse();
                        else copy[slot] = idx;
                        compare(copy);
                        mark(true);
                      }}
                    >
                      <option disabled value="">
                        {slot ? "B" : "A"}
                      </option>
                      {amounts.map((i) => (
                        <option key={i} value={i}>
                          {slot ? "B" : "A"} · {source(v.rows[i]).title} · L
                          {v.rows[i].line} · {v.rows[i].quote}
                        </option>
                      ))}
                    </select>
                  ))}
                  <button
                    className="sm-link"
                    onClick={() => {
                      compare(pair.length ? [] : amounts.slice(0, 2));
                      mark(true);
                    }}
                  >
                    {pair.length
                      ? t("不比较", "Skip comparison")
                      : t("比较", "Compare")}
                  </button>
                </div>
              )}
              <div className="wk-evidence">
                {(
                  ["against", "support", "decision", "task", "budget"] as const
                ).map((kind) => {
                  const list = v.rows
                    .map((r, i) => ({ r, i }))
                    .filter((row) => row.r.kind === kind);
                  if (!list.length) return null;
                  return (
                    <div key={kind} className="dk-card" data-kind={kind}>
                      <h4>
                        {headings[kind]} · {list.length}
                      </h4>
                      {list.map(({ r, i }) => (
                        <div key={i} className="wk-line">
                          <label>
                            <input
                              type="checkbox"
                              checked={picked.includes(i)}
                              disabled={
                                pair.includes(i) ||
                                tasks.some((task) => task.source === i) ||
                                lock
                              }
                              onChange={() => select(i)}
                            />
                            <span>{r.quote}</span>
                          </label>
                          {excerpt(r)}
                          {kind === "task" &&
                            !tasks.some((a) => a.source === i) && (
                              <button
                                className="sm-link"
                                disabled={lock || tasks.length >= 12}
                                onClick={() => {
                                  update([
                                    ...tasks,
                                    {
                                      title: taskName(r.quote),
                                      due: "",
                                      source: i,
                                    },
                                  ]);
                                  choose(unique([...chosen, i]));
                                  mark(true);
                                }}
                              >
                                <Plus size={13} />
                                {t("加入任务", "Add task")}
                              </button>
                            )}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
              <div className="dk-card">
                <div className="dk-row">
                  <h4>{labels[1]}</h4>
                  <CopyTextButton
                    label={t("复制", "Copy")}
                    text={summary}
                    showText
                  />
                </div>
                <input
                  aria-label={t("笔记标题", "Note title")}
                  value={title}
                  maxLength={90}
                  disabled={lock}
                  onChange={(e) => {
                    rename(e.target.value);
                    mark(true);
                  }}
                />
                <textarea
                  rows={3}
                  aria-label={labels[1]}
                  value={summary}
                  maxLength={3000}
                  disabled={lock}
                  onChange={(e) => {
                    edit(e.target.value);
                    mark(true);
                  }}
                />
                <div className="dk-row">
                  <h4>
                    {t("任务", "Tasks")} · {tasks.length}
                  </h4>
                  <button
                    className="sm-btn"
                    disabled={lock || tasks.length >= 12}
                    onClick={() => {
                      update([...tasks, { title: "", due: "", source: null }]);
                      mark(true);
                    }}
                  >
                    <Plus size={14} />
                    {t("新建任务", "New task")}
                  </button>
                </div>
                {tasks.map((a, i) => (
                  <div className="dk-row wk-task" key={i}>
                    <input
                      value={a.title}
                      placeholder={t("任务名称", "Task title")}
                      aria-label={t("任务名称", "Task title") + " " + (i + 1)}
                      maxLength={180}
                      disabled={lock}
                      onChange={(e) => editTask(i, { title: e.target.value })}
                    />
                    <input
                      type="date"
                      aria-label={t("截止日期", "Due date") + " " + (i + 1)}
                      value={a.due}
                      disabled={lock}
                      onChange={(e) => editTask(i, { due: e.target.value })}
                    />
                    <button
                      className="sm-icon"
                      aria-label={remove + " " + (i + 1)}
                      disabled={lock}
                      onClick={() => {
                        update(tasks.filter((_, n) => n !== i));
                        mark(true);
                      }}
                    >
                      <X size={15} />
                    </button>
                  </div>
                ))}
                <div className="dk-row">
                  <small>
                    {t("已选", "Selected")} {picked.length}/48 ·{" "}
                    {t("任务", "Tasks")} {tasks.length}/12
                  </small>
                  <button
                    className="sm-btn"
                    disabled={!canPreview || lock || recorded}
                    onClick={newDecision}
                  >
                    {recorded
                      ? t("决定已保存", "Decision saved")
                      : t("记录决定", "Record decision")}
                  </button>
                  <button
                    className="sm-btn sm-primary"
                    disabled={lock || !canPreview}
                    onClick={() => void run("preview")}
                  >
                    {next}
                    <ArrowRight size={14} />
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
      {seed && (
        <DecisionDialog
          seed={seed}
          close={() => decide(undefined)}
          done={() => {
            decide(undefined);
            record(true);
          }}
        />
      )}
    </section>
  );
}

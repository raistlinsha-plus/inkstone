import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowDown,
  ArrowUpRight,
  Check,
  ClipboardCheck,
  FilePlus2,
  FolderOpen,
  LockKeyhole,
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
  const [sameSourceAccepted, setSameSourceAccepted] = useState(false);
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
  const [decisionRows, setDecisionRows] = useState<number[]>();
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
  const sameSource = !!v && pair.length === 2 && v.rows[pair[0]].doc === v.rows[pair[1]].doc;
  const setPair = (next: number[]) => {
    if (unique([...next, ...chosen]).length > 48) {
      fail(t("最多带入 48 条原句，请先取消其它引用。","Remove another quote before adding more than 48."));
      return;
    }
    fail("");
    compare(next);
    setSameSourceAccepted(false);
    mark(true);
  };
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
    setDecisionRows(undefined);
    rename(t("方案评审", "Proposal review"));
    mark(false);
    ask(false);
    setSameSourceAccepted(false);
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
  const decisionSelection = decisionRows
    ? picked.filter((i) => decisionRows.includes(i))
    : picked.length <= 12 ? picked : [];
  function newDecision() {
    if (!decisionSelection.length || decisionSelection.length > 12) return;
    const passages = decisionSelection.map((i) => v!.rows[i]);
    decide({
      project,
      question: title.trim(),
      answer: "",
      workingDraft: summary,
      hints: passages.map((r) => ({
        documentId: r.doc,
        hash: source(r).hash,
        startLine: r.line,
        endLine: r.line,
      })),
      evidenceRoles: passages.map((r) =>
        r.kind === "against" || r.kind === "support" ? r.kind : "context"),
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
  const incomplete = tasks.findIndex((a) => !a.title.trim());
  const blocker = !picked.length ? t("请至少选择一条原句。", "Select at least one passage.")
    : sameSource && !sameSourceAccepted ? t("请先确认同一来源的两笔预算可以比较。","Confirm the two amounts from this source are comparable.")
    : !title.trim() || /[/:\\]/.test(title) ? t("请输入有效标题，不能包含 /、反斜线或半角冒号。","Enter a title without slashes or a colon.")
    : incomplete >= 0 ? t("请填写任务名称", "Enter a task title") + " · #" + (incomplete + 1)
    : "";
  const canPreview = !blocker;
  const feedback = blocker ? <small role="status">{blocker}</small> : null;
  const move = (i: number, delta: number) => {
    const next = ids.slice();
    const destination = i + delta;
    [next[i],next[destination]] = [next[destination],next[i]];
    pick(next);
  };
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
                "临时评审可选 1–12 篇。按所选顺序取前两笔人民币预算作为 A、B，结果可改选。",
                "For a one-time review choose 1–12 notes. The first two CNY amounts in selection order become A and B. You can change them later.",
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
              {ids.map((id, i) => {
                const name = docs.find((d) => d.id === id)?.title || "?";
                return <div key={id} className="wk-order" role="group" aria-label={name}>
                  <b>{i+1}</b><span>{name}</span>
                  <button type="button" className="sm-icon" disabled={lock || !i} aria-label={t("上移","Move up")+" "+name} onClick={() => move(i,-1)}><ArrowUp size={14}/></button>
                  <button type="button" className="sm-icon" disabled={lock || i+1===ids.length} aria-label={t("下移","Move down")+" "+name} onClick={() => move(i,1)}><ArrowDown size={14}/></button>
                  <button type="button" className="sm-icon" disabled={lock} aria-label={remove+" "+name} onClick={() => pick(ids.filter((x) => x !== id))}><X size={14}/></button>
                </div>
              })}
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
              {t("复用资料", "Reuse sources")}
            </button>
            <button className="sm-btn" disabled={lock} onClick={() => {reset();pick([]);query("");more(8);}}>
              {t("新建评审", "New review")}
            </button>
          </div>
          {!undone && (
            <p>
              {t(
                "仅在此页可撤回未修改的新笔记。离开前请核对，已保存的决定仍保留。",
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
          {feedback}
          {v.sources.some((s) => s.partial) && (
            <div className="sm-warning">
              {partial} {t("可能包含长行、同类超过 6 条或已跟踪的任务。", "Long lines, more than six matches per category or previously tracked tasks may be omitted.")}
              {v.sources.filter((s) => s.partial).map((s) =>
                <div key={s.id}>{s.title} · {open ? <button className="sm-link" disabled={lock} onClick={() => {
                  if (dirty) follow({path:s.path,line:1}); else open(s.path,1);
                }}>{t("核对全文","Check full source")}</button> : t("部分","Partial")}</div>)}
            </div>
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
                  {amounts.length >= 2 ? t("已关闭预算比较。可随时重新开启。","Budget comparison is off. You can enable it again.")
                    : v.rows.some((r) => r.kind === "budget" && r.fen == null)
                    ? t("部分预算无法识别为人民币。仅保留原句，不换算。","Some amounts could not be read as CNY. Quotes are kept without currency conversion.")
                    : t("不足两笔明确的人民币预算，可继续核对原句。","Fewer than two CNY amounts. You can still review the sources.")}
                </small>
              )}
              {sameSource && <label className="sm-warning">
                <input type="checkbox" checked={sameSourceAccepted} disabled={lock} onChange={(e) => setSameSourceAccepted(e.target.checked)} />
                {t("A、B 来自同一篇。已确认口径一致","Both amounts are from the same note. I checked that they are comparable")} · L{v.rows[pair[0]].line} / L{v.rows[pair[1]].line}
              </label>}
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
                        setPair(copy);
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
                    disabled={lock}
                    onClick={() => setPair(pair.length ? [] : amounts.slice(0, 2))}
                  >
                    {pair.length
                      ? t("不比较", "Skip comparison")
                      : t("比较", "Compare")}
                  </button>
                </div>
              )}
              {picked.length >= 48 && <small role="status">{t("已选满 48 条。请先取消一条原句再添加。","48 quotes selected. Deselect one to add another.")}</small>}
              <div className="wk-evidence" role="group" aria-label={labels[0]}>
                {([["against", "support"], ["decision"], ["task", "budget"]] as const).map((kinds) => {
                  const columns = kinds.flatMap((kind) => {
                    const entries = v.rows.flatMap((r, i) => r.kind === kind ? [{ r, i }] : []);
                    return entries.length ? [{ kind, entries }] : [];
                  });
                  if (!columns.length) return null;
                  return (
                    <div className="wk-evidence-row" key={kinds[0]}>
                      {columns.map(({ kind, entries }) => (
                        <div key={kind} data-kind={kind} className="wk-evidence-group">
                          <h4>{headings[kind]} <span>{entries.length}</span></h4>
                          <ul aria-label={headings[kind]}>
                            {entries.map(({ r, i }) => {
                              const selected = picked.includes(i);
                              const budgetSlot = pair.indexOf(i);
                              const taskIndex = tasks.findIndex((task) => task.source === i);
                              const locked = budgetSlot >= 0 || taskIndex >= 0;
                              const capped = !selected && picked.length >= 48;
                              const target = budgetSlot >= 0
                                ? t("定位预算", "Go to amount") + (budgetSlot ? " B" : " A")
                                : t("定位任务", "Go to task") + " " + (taskIndex + 1);
                              const hint = budgetSlot >= 0
                                ? t("改选预算或关闭比较可解锁。", "Change the amount or stop comparing to unlock.")
                                : t("移除关联任务可解锁。", "Remove the linked task to unlock.");
                              return (
                                <li key={i} className="wk-line">
                                  <label>
                                    <input
                                      type="checkbox"
                                      checked={selected}
                                      disabled={lock || locked || capped}
                                      onChange={() => select(i)}
                                    />
                                    <span>{r.quote}</span>
                                  </label>
                                  <div className="wk-evidence-meta">
                                    {excerpt(r)}
                                    {locked ? (
                                      <button
                                        type="button"
                                        className="sm-link wk-lock"
                                        title={hint}
                                        aria-description={hint}
                                        disabled={lock}
                                        onClick={(e) => {
                                          const root = e.currentTarget.closest(".work");
                                          if (budgetSlot >= 0) {
                                            root?.querySelectorAll<HTMLSelectElement>(".wk-pair select")[budgetSlot]?.focus();
                                          } else {
                                            root?.querySelectorAll<HTMLInputElement>(".wk-task input:first-child")[taskIndex]?.focus();
                                          }
                                        }}
                                      >
                                        <LockKeyhole size={12} aria-hidden />
                                        {target}
                                      </button>
                                    ) : kind === "task" ? (
                                      <button
                                        type="button"
                                        className="sm-link"
                                        disabled={lock || tasks.length >= 12 || capped}
                                        onClick={() => {
                                          update([...tasks, { title: taskName(r.quote), due: "", source: i }]);
                                          choose(unique([...chosen, i]));
                                          mark(true);
                                        }}
                                      >
                                        <Plus size={13} aria-hidden />
                                        {t("加入任务", "Add task")}
                                      </button>
                                    ) : null}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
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
                {feedback}
                {!recorded && picked.length > 0 && (
                  <details className="wk-decision-scope" key={picked.length > 12 ? "over" : "within"} open={picked.length > 12 || undefined}>
                    <summary>
                      {t("决定引用", "Decision citations")} · {t("已选", "Selected")} {picked.length} · {t("带入", "Included")} {decisionSelection.length} · {t("未带入", "Excluded")} {picked.length - decisionSelection.length}
                    </summary>
                    <p>{t("决定可带入 1–12 条。此处调整不改变工作笔记。", "Choose 1–12 quotes for this decision. The work note stays unchanged.")}</p>
                    {picked.map((i) => {
                      const r = v.rows[i];
                      const take = decisionSelection.includes(i);
                      return <label key={i}>
                        <input type="checkbox"
                          aria-label={t("决定引用", "Decision citation") + " " + source(r).title + " L" + r.line}
                          checked={take}
                          disabled={lock || (!take && decisionSelection.length >= 12)}
                          onChange={() => setDecisionRows(take ? decisionSelection.filter((row) => row !== i) : [...decisionSelection, i])}
                        />
                        <span><b>{source(r).title}</b> · L{r.line} · {headings[r.kind]} · {r.quote}</span>
                      </label>;
                    })}
                  </details>
                )}
                <div className="dk-row">
                  <small>
                    {t("已选", "Selected")} {picked.length}/48 ·{" "}
                    {t("任务", "Tasks")} {tasks.length}/12
                  </small>
                  <button
                    className="sm-btn"
                    disabled={!title.trim() || (sameSource && !sameSourceAccepted) || !decisionSelection.length || lock || recorded}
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

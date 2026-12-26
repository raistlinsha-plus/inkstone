import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, RotateCw } from "lucide-react";
import { systemMessage, translate as t } from "../i18n";
import type { TopicRequest } from "./TopicCreator";
import "./topic-reading.css";

type Span = {
  startLine: number;
  endLine: number;
  startChar?: number;
  endChar?: number;
};
export type TopicRange = Span & { documentId: string; revision: string };
interface Source {
  documentId: string;
  revision: string;
  title: string;
  lineCount: number;
  selected: Span;
  text: string;
  sections: { heading: string; range: Span }[];
  sent: Span[];
  cited: Span[];
  unread: Span[];
  unknown: Span[];
  stale: boolean;
  next?: Span;
  outside?: Span[];
  trimmed?: boolean;
}
interface Preview {
  remaining: number;
  documents: Source[];
}

function describe(r: Span) {
  const lines =
    r.startLine === r.endLine
      ? t(`第 ${r.startLine} 行`, `Line ${r.startLine}`)
      : t(
          `第 ${r.startLine}–${r.endLine} 行`,
          `Lines ${r.startLine}–${r.endLine}`,
        );
  return r.startChar
    ? lines +
        t(
          ` · 第 ${r.startChar}–${r.endChar} 字`,
          ` · chars ${r.startChar}–${r.endChar}`,
        )
    : lines;
}
function summary(ranges: Span[]) {
  return ranges.length
    ? ranges.map(describe).join(t("、", ", "))
    : t("无", "None");
}
function toRange(d: Source): TopicRange {
  return { documentId: d.documentId, revision: d.revision, ...d.selected };
}
const equal = (a: Span, b: Span) =>
  a.startLine === b.startLine &&
  a.endLine === b.endLine &&
  a.startChar === b.startChar &&
  a.endChar === b.endChar;

// Textarea offsets count UTF-16 code units. The local reader counts Unicode
// scalar values, one-based and inclusive, with character spans on one line.
export function excerptSelection(text:string, base:Span, start:number,end:number): Span | undefined {
  if(end<=start || !text.slice(start,end).trim()) return;
  while(text[start]==="\n") start++;
  while(text[end-1]==="\n") end--;
  const prefix = text.slice(0,start).split("\n");
  const startLine = base.startLine + prefix.length-1;
  const value = text.slice(start,end);
  const endLine = startLine + value.split("\n").length-1;
  if(startLine!==endLine) return {startLine,endLine};
  const startChar = (base.startChar || 1) + Array.from(prefix.at(-1) || "").length;
  return {startLine,endLine,startChar,endChar:startChar+Array.from(value).length-1};
}
function SourceExcerpt({
  doc,
  busy,
  editing,
  onEdit,
  select,
}: {
  doc: Source;
  busy: boolean;
  editing: boolean;
  onEdit: (editing: boolean) => void;
  select: (r: Span) => void;
}) {
  const { sections, selected } = doc;
  const [input, setInput] = useState<Span>(selected);
  const current = sections.findIndex((s) => equal(s.range, selected));
  const first = sections[0].range;
  const head =
    sections.length > 1 &&
    first.startLine === 1 &&
    first.endLine === doc.lineCount &&
    !first.startChar
      ? sections[1].range
      : first;
  const tail = sections.at(-1)!.range;
  const customInvalid =
    !Number.isSafeInteger(input.startLine) ||
    !Number.isSafeInteger(input.endLine) ||
    input.startLine < 1 ||
    input.endLine < input.startLine ||
    input.endLine > doc.lineCount ||
    (input.startLine === input.endLine &&
      (input.startChar != null || input.endChar != null) &&
      (!Number.isSafeInteger(input.startChar) ||
        !Number.isSafeInteger(input.endChar) ||
        !input.startChar ||
        !input.endChar ||
        input.startChar < 1 ||
        input.endChar < input.startChar ||
        input.endChar - input.startChar >= 1200));
  const choice =
    input.startLine === input.endLine
      ? input
      : { startLine: input.startLine, endLine: input.endLine };
  function field(key: keyof Span, label: string, max?: number) {
    return (
      <label>
        {label}
        <input
          type="number"
          min={1}
          max={max}
          step={1}
          value={input[key] ?? ""}
          onChange={(e) => {
            const value = e.target.value ? Number(e.target.value) : undefined;
            setInput({
              ...(key === "startLine" || key === "endLine"
                ? { startLine: input.startLine, endLine: input.endLine }
                : input),
              [key]: value,
            });
          }}
        />
      </label>
    );
  }
  const partial =
    selected.startLine !== 1 ||
    selected.endLine !== doc.lineCount ||
    selected.startChar != null;
  const previous = doc.sent.length > 0 || doc.unknown.length > 0;
  return (
    <section className="topic-excerpt" aria-label={doc.title}>
      <header>
        <strong>{doc.title}</strong>
        <small>
          {t(
            `共 ${doc.lineCount} 行`,
            doc.lineCount === 1 ? "1 line" : `${doc.lineCount} lines`,
          )}
        </small>
      </header>
      {doc.stale && (
        <p role="status" className="topic-reading-notice">
          {t(
            "来源已更新，旧进度已失效。请重新核对本次范围。",
            "The source changed. Check the new range before sending.",
          )}
        </p>
      )}
      {previous && (
        <details
          className="topic-range-history"
          open={!!doc.unknown.length || undefined}
        >
          <summary>
            {t(
              `此版本的补读记录 · 已发送 ${doc.sent.length} 段，已引用 ${doc.cited.length} 处`,
              `This version · ${doc.sent.length} ${doc.sent.length === 1 ? "excerpt" : "excerpts"} sent, ${doc.cited.length} cited`,
            )}
          </summary>
          <dl>
            <dt>{t("已发送", "Sent")}</dt>
            <dd>{summary(doc.sent)}</dd>
            <dt>{t("已引用", "Cited")}</dt>
            <dd>{summary(doc.cited)}</dd>
            <dt>{t("未发送", "Not sent")}</dt>
            <dd>{summary(doc.unread)}</dd>
            {!!doc.unknown.length && (
              <>
                <dt>{t("结果未知", "Unconfirmed")}</dt>
                <dd>
                  {summary(doc.unknown)} ·{" "}
                  {t(
                    "可能已计费，请谨慎重试。",
                    "A retry may incur another charge.",
                  )}
                </dd>
              </>
            )}
          </dl>
          <small>
            {t(
              "仅统计此专题自 v1.8.3 起的手动整理。已发送不代表模型已完整理解。",
              "Tracks manual runs for this topic since v1.8.3. Delivery does not guarantee understanding.",
            )}
          </small>
        </details>
      )}
      <div className="topic-excerpt-tools">
        {sections.length > 1 && (
          <>
            <button
              disabled={busy || editing || equal(selected, head)}
              onClick={() => select(head)}
            >
              {t("开头", "Start")}
            </button>
            <button
              disabled={busy || editing || equal(selected, tail)}
              onClick={() => select(tail)}
            >
              {t("末尾", "End")}
            </button>
            <select
              aria-label={t("选择章节", "Choose section") + " · " + doc.title}
              disabled={busy || editing}
              value={current}
              onChange={(e) => select(sections[Number(e.target.value)].range)}
            >
              {current < 0 && (
                <option disabled value={-1}>
                  {t("自定节选", "Custom excerpt")}
                </option>
              )}
              {sections.map(({ heading, range }, i) => (
                <option key={i} value={i}>
                  {heading
                    ? heading + " · "
                    : range.startLine === 1 &&
                        range.endLine === doc.lineCount &&
                        !range.startChar
                      ? t("全文 · ", "Full text · ")
                      : ""}
                  {describe(range)}
                </option>
              ))}
            </select>
          </>
        )}
        {!editing && (
          <button
            disabled={busy}
            onClick={() => {
              setInput(selected);
              onEdit(true);
            }}
          >
            {t("指定行段", "Set range")}
          </button>
        )}
        {previous && doc.next && !equal(doc.next, selected) && (
          <button
            className="topic-next-reading"
            disabled={busy || editing}
            onClick={() => select(doc.next!)}
          >
            {t("补选未发送部分", "Select unsent text")}
          </button>
        )}
      </div>
      {doc.trimmed && (
        <small>
          {t(
            "章节过多，仅列出前 511 段及末段。其他内容可按行选择。",
            "Only the first 511 ranges and the last range are listed. Use Set range for other lines.",
          )}
        </small>
      )}
      {editing && (
        <fieldset disabled={busy} className="topic-custom-range">
          <legend>{t("自定节选", "Custom excerpt")}</legend>
          <small>{t("在下方拖选，或按住 Shift 用方向键选字。跨行选择按整行纳入，预览后生效。","Drag or use Shift + arrows. Multi-line selections include whole lines. Preview to apply.")}</small>
          <textarea readOnly aria-label={t("选取原文范围","Select source text")} value={doc.text}
            rows={5} style={{width:"100%",resize:"vertical",whiteSpace:"pre-wrap"}}
            onSelect={e=>{
              const el=e.currentTarget;
              const span=excerptSelection(el.value,selected,el.selectionStart,el.selectionEnd);
              if(span) setInput(span);
            }}/>
          <small aria-live="polite">
            {[...new Set([input.startLine,input.endLine])].filter(n=>n>=selected.startLine && n<=selected.endLine).map(n=>{
              const text=Array.from(doc.text.split("\n")[n-selected.startLine] ?? "");
              const first = n===input.startLine ? Math.max(0,(input.startChar||1)-(selected.startChar||1)) : 0;
              const last = n===input.endLine && input.endChar ? input.endChar-(selected.startChar||1)+1 : text.length;
              return <span key={n} style={{display:"block",overflowWrap:"anywhere"}}>L{n} · {text.slice(Math.max(0,first-16),first).join("")}
                <mark>{text.slice(first,Math.min(first+40,last)).join("")}{last-first>40 && <> … {text.slice(Math.max(first+40,last-24),last).join("")}</>}</mark>
                {text.slice(last,last+16).join("")}</span>
            })}
          </small>
          <div>
            {field("startLine", t("起始行", "First line"), doc.lineCount)}
            {field("endLine", t("结束行", "Last line"), doc.lineCount)}
            {input.startLine === input.endLine && (
              <>
                {field(
                  "startChar",
                  t("起始字（可选）", "First char (optional)"),
                )}
                {field("endChar", t("结束字（可选）", "Last char (optional)"))}
              </>
            )}
          </div>
          <small>
            {t(
              "行号和字序均从 1 开始，含末位。超长单行每次最多选择 1,200 字，留意日期和限定词是否完整。",
              "Inclusive ranges start at 1. Select up to 1,200 characters per line. Check dates and qualifiers.",
            )}
          </small>
          <div>
            <button onClick={() => onEdit(false)}>
              {t("放弃调整", "Discard range")}
            </button>
            <button disabled={customInvalid} onClick={() => select(choice)}>
              {t("预览这段", "Preview range")}
            </button>
          </div>
        </fieldset>
      )}
      <p className="topic-range-label">
        {partial
          ? t("本次只发节选", "Selected excerpt only")
          : t("本次发送全文", "Full text selected")}{" "}
        · {describe(selected)}
      </p>
      {!!doc.outside?.length && (
        <small>
          {t("本次不发送", "Excluded this time")} · {summary(doc.outside)}
        </small>
      )}
      <pre
        tabIndex={0}
        aria-label={t("将发送的原文", "Text to send") + " · " + doc.title}
      >
        {doc.text}
      </pre>
    </section>
  );
}

export default function TopicReading({
  projectId,
  request,
  initial,
  hints,
  provider,
  busy,
  automatic,
  progress,
  back,
  submit,
  save,
}: {
  projectId: string;
  request: Omit<TopicRequest, "ranges">;
  initial?: TopicRange[];
  hints?: import("./answerTopic").TopicHint[];
  provider: { baseUrl: string; model: string };
  busy: boolean;
  automatic: boolean;
  progress?: React.ReactNode;
  back: () => void;
  submit: (r: TopicRange[]) => void;
  save: (r: TopicRange[]) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState("");
  const run = useRef(0);
  const title = useRef<HTMLHeadingElement>(null);
  const pending = useRef(false);
  const submitted = useRef(false);
  const last = useRef(initial);
  async function refresh(ranges?: TopicRange[], suggested?: typeof hints) {
    const requestId = ++run.current;
    setLoading(true);
    setError("");
    try {
      const info = await invoke<Preview>("wiki_topic_reading", {
        projectId,
        ...request,
        ...(suggested?.length ? { hints: suggested } : {}),
        ranges,
      });
      if (requestId !== run.current) return;
      if (
        !info?.documents?.length ||
        info.documents.length !== request.documentIds.length ||
        info.documents.some(
          (d, i) =>
            d.documentId !== request.documentIds[i] ||
            !d.sections.length ||
            !d.text.trim(),
        )
      ) {
        throw Error(
          t(
            "未能取得原文节选，请重新核对。",
            "Review the sources again. No valid preview was returned.",
          ),
        );
      }
      setPreview(info);
      setEditing("");
      const next = info.documents.map(toRange);
      last.current = next;
      save(next);
    } catch (e) {
      if (requestId === run.current) setError(systemMessage(String(e)));
    } finally {
      if (requestId === run.current) setLoading(false);
    }
  }
  useEffect(() => {
    title.current?.focus();
    void refresh(initial, initial?.length ? undefined : hints);
    return () => {
      run.current++;
    };
  }, []);
  useEffect(() => {
    if (busy) {
      pending.current = true;
      return;
    }
    if (pending.current) {
      pending.current = false;
      submitted.current = false;
      void refresh(last.current);
    }
  }, [busy]);
  const disabled = busy || loading;
  return (
    <section className="topic-review" aria-busy={disabled}>
      <div className="topic-review-heading">
        <button disabled={busy} onClick={back}>
          <ChevronLeft size={15} aria-hidden="true" />
          {t("调整资料", "Edit sources")}
        </button>
        <h3 ref={title} tabIndex={-1}>
          {request.title} · {t("核对节选", "Review excerpts")}
        </h3>
        <button disabled={disabled} onClick={() => void refresh(last.current)}>
          <RotateCw size={14} aria-hidden="true" />
          {t("刷新", "Refresh")}
        </button>
      </div>
      <small>
        {t(
          "预览和换段都在本机完成。确认后仅发送下列标题、行号与节选。",
          "Preview stays on this device. Confirm to send these titles, line numbers and excerpts.",
        )}
      </small>
      {loading && (
        <p role="status">{t("正在读取本机资料…", "Loading local excerpts…")}</p>
      )}
      {preview?.documents.map((d) => (
        <SourceExcerpt
          key={d.documentId + ":" + d.revision}
          doc={d}
          busy={disabled || (!!editing && editing !== d.documentId)}
          editing={editing === d.documentId}
          onEdit={(on) => {
            setEditing(on ? d.documentId : "");
            setError("");
          }}
          select={(range) => {
            const changes = preview.documents.map((item) =>
              item === d
                ? { documentId: d.documentId, revision: d.revision, ...range }
                : toRange(item),
            );
            void refresh(changes);
          }}
        />
      ))}
      {error && (
        <div className="topic-reading-notice" role="alert">
          {error}{" "}
          <button disabled={disabled} onClick={() => void refresh()}>
            {t("重新选择节选", "Reset excerpts")}
          </button>
        </div>
      )}
      {preview && (
        <div className="topic-excerpt-receipt">
          <span>
            {provider.baseUrl} · {provider.model}
          </span>
          <span>
            {t(
              `本次最多 1 次请求 · 本空间今日还可整理 ${preview.remaining}/6 次`,
              `Up to 1 request · ${preview.remaining}/6 topic requests left in this space today`,
            )}
          </span>
          {!preview.remaining && (
            <span className="topic-reading-notice">
              {t(
                "已达上限，仍可在本机查看资料。",
                "Daily limit reached. Local previews are still available.",
              )}
            </span>
          )}
          <span>
            {t(
              "本次只发送上方节选、标题与行号。保留本机核验出处，不新增全文授权。",
              "Only the excerpts above, titles and line numbers are shared. Local citations are retained without granting full-text access.",
            )}
          </span>
          {automatic && (
            <span>
              {t(
                "已允许全文取材的资料不受影响。可在空间设置中调整。",
                "Existing full-text access is unchanged. Manage it in Space settings.",
              )}
            </span>
          )}
          {request.target && (
            <span>
              {t(
                "发布后将以新稿替换当前专题。补读记录会保留，上版引文不会自动并入新稿。",
                "Publishing replaces this topic. Reading history stays, but earlier citations are not merged automatically.",
              )}
            </span>
          )}
        </div>
      )}
      {progress}
      <div className="modal-actions">
        <button disabled={busy} onClick={back}>
          {t("返回选材", "Back to sources")}
        </button>
        <button
          className="primary"
          disabled={
            !preview || !preview.remaining || disabled || !!error || !!editing
          }
          onClick={() => {
            if (preview && !submitted.current) {
              submitted.current = true;
              submit(preview.documents.map(toRange));
            }
          }}
        >
          {t("确认资料并生成待审稿", "Confirm sources and prepare draft")}
        </button>
      </div>
    </section>
  );
}

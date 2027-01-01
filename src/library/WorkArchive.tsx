import { useRef, useState } from "react";
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  LockKeyhole,
} from "lucide-react";
import { translate as t } from "../i18n";
import { invoke } from "../platform/ipc";

type TextFields = { title: string; body: string; start: string; end: string };
type Turn = {
  created: number;
  goal: string;
  answer: string;
  status: string;
  items: (TextFields & { kind: string; state: string; references: number[] })[];
  receipts: { tool: string; state: string }[];
  edits: {
    before: TextFields;
    after: TextFields;
    reversal: boolean;
    basis?: { label: string; version: string; quote: string };
  }[];
  evidence: {
    id: number;
    label: string;
    quotes: { line: number; text: string }[];
  }[];
};
export interface WorkArchivePage {
  runs: number;
  templates: number;
  turn: Turn | null;
  template: { name: string; steps: string; format: string } | null;
  origins: ("match" | "missing" | "changed" | "excerpt")[];
}
type Location = { path: string; manifestHash: string };
function snapshotState(key: string) {
  switch (key) {
    case "done":
      return t("已完成", "Completed");
    case "partial":
      return t("部分完成", "Partially done");
    case "answered":
      return t("已回答", "Answered");
    case "executed":
      return t("已执行", "Applied");
    case "unverified":
      return t("未核实", "Unverified");
    case "failed":
      return t("未完成", "Failed");
    case "stopped":
      return t("已停止", "Stopped");
    case "verified":
      return t("已核对", "Verified");
    case "rejected":
      return t("已拒绝", "Rejected");
    case "undone":
      return t("已撤销", "Undone");
    case "skipped":
      return t("已跳过", "Skipped");
    default:
      return t("待核对", "Unconfirmed");
  }
}
function originText(key: WorkArchivePage["origins"][number]) {
  switch (key) {
    case "match":
      return t("版本一致", "Matching version");
    case "changed":
      return t("原文已变", "Newer or different version");
    case "missing":
      return t("找不到原文", "Source unavailable");
    default:
      return t("仅存摘录", "Snapshot only");
  }
}
function fields(values: TextFields) {
  return (
    [values.title, values.body, values.start, values.end]
      .filter(Boolean)
      .join(" · ") || "—"
  );
}
function ReadTurn({
  turn,
  origins,
}: {
  turn: Turn;
  origins: WorkArchivePage["origins"];
}) {
  return (
    <>
      <small>
        {new Date(turn.created).toLocaleString()} · {t("备份时", "At backup")}{" "}
        {snapshotState(turn.status)}
      </small>
      <strong>{turn.goal}</strong>
      <p>{turn.answer || t("这条记录尚无回复。", "No reply recorded.")}</p>
      {turn.evidence.map((s, i) => (
        <details key={i}>
          <summary>
            [{s.id}] {s.label} · {originText(origins[i])}
          </summary>
          {s.quotes.map((q, k) => (
            <p key={k}>
              {q.line > 0 && <small>L{q.line} · </small>}
              {q.text}
            </p>
          ))}
          {!s.quotes.length && (
            <small>{t("未保留引文", "No preserved quotes")}</small>
          )}
        </details>
      ))}
      {!!(turn.items.length + turn.receipts.length + turn.edits.length) && (
        <details>
          <summary>{t("事项与操作记录", "Actions and receipts")}</summary>
          {turn.items.map((v, i) => (
            <p key={i}>
              {v.title || v.kind} · {snapshotState(v.state)}{" "}
              {v.references.map((id) => "[" + id + "]").join(" ")}
              {v.start && (
                <small> · {[v.start, v.end].filter(Boolean).join(" – ")}</small>
              )}
              {v.body && (
                <>
                  <br />
                  {v.body}
                </>
              )}
            </p>
          ))}
          {turn.receipts.map((v, i) => (
            <p key={i}>
              {v.tool} · {snapshotState(v.state)}
            </p>
          ))}
          {turn.edits.map((v, i) => (
            <p key={i}>
              {v.reversal ? t("撤销记录", "Reversal") : t("变更记录", "Change")}{" "}
              · {fields(v.before)} → {fields(v.after)}
              {v.basis && (
                <>
                  <br />
                  <small title={v.basis.version}>
                    {t("当时依据", "Source at edit")} · {v.basis.label} ·{" "}
                    {v.basis.version.slice(0, 12)}
                  </small>
                  {v.basis.quote && <> · {v.basis.quote}</>}
                </>
              )}
            </p>
          ))}
        </details>
      )}
    </>
  );
}

// Never render model output as HTML or let a snapshot dispatch Work actions.
export default function WorkArchive({
  archive,
  busy,
}: {
  archive?: Location;
  busy: boolean;
}) {
  const [page, setPage] = useState<WorkArchivePage>();
  const [index, setIndex] = useState(0);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [copies, setCopies] = useState<number[]>([]);
  const flight = useRef(false);
  const disabled = busy || pending;
  async function run(fn: () => Promise<void>) {
    if (disabled || flight.current) return;
    flight.current = true;
    setPending(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(String(e));
    } finally {
      flight.current = false;
      setPending(false);
    }
  }
  function open(templates: boolean, at = 0) {
    void run(async () => {
      setPage(undefined);
      const value = await invoke("library_backup_work", {
        archive,
        templates,
        index: at,
      });
      setIndex(at);
      setPage(value);
    });
  }
  function copy() {
    const r = page?.template;
    if (!r || copies.includes(index)) return;
    void run(async () => {
      await invoke("work_recipes", {
        save: {
          id: crypto.randomUUID(),
          name: r.name,
          steps: r.steps,
          format: r.format,
          remindAt: null,
          share: [],
        },
      });
      setCopies((old) => [...old, index]);
      window.dispatchEvent(new Event("inkstone-recipes-changed"));
    });
  }
  const template = page?.template;
  const total = (template ? page?.templates : page?.runs) ?? 0;
  return (
    <div className="work-archive">
      <div className="data-actions">
        {page ? (
          <button
            className="button"
            disabled={disabled}
            onClick={() => {
              setPage(undefined);
              setError("");
            }}
          >
            {t("收起工作存档", "Close archive")}
          </button>
        ) : (
          <button
            className="button"
            disabled={disabled}
            onClick={() => open(false)}
          >
            <BookOpen size={14} />
            {archive
              ? t("查看包内工作存档", "Read archived work")
              : t(
                  "查看本机已恢复的工作存档",
                  "Read restored work on this device",
                )}
          </button>
        )}
        {pending && <small role="status">{t("处理中…", "Working…")}</small>}
      </div>
      {error && <small role="alert">{error}</small>}
      {page && (
        <div className="archive-paper">
          <small>
            <LockKeyhole size={12} />{" "}
            {t(
              "只读快照 · 不会继续执行，也不恢复授权",
              "Read-only snapshot · No resumed actions or permissions",
            )}
          </small>
          <div className="data-actions">
            <button
              className="button"
              aria-pressed={!!page.turn}
              disabled={disabled || !page.runs}
              onClick={() => open(false)}
            >
              {t("工作记录", "History")} {page.runs}
            </button>
            <button
              className="button"
              aria-pressed={!!template}
              disabled={disabled || !page.templates}
              onClick={() => open(true)}
            >
              {t("个人模板", "Templates")} {page.templates}
            </button>
            {total > 1 && (
              <span className="archive-pager">
                <button
                  className="icon-button"
                  aria-label={t("上一条存档", "Previous record")}
                  disabled={disabled || index === 0}
                  onClick={() => open(!!template, index - 1)}
                >
                  <ChevronLeft size={14} />
                </button>
                <span aria-live="polite">
                  {index + 1} / {total}
                </span>
                <button
                  className="icon-button"
                  aria-label={t("下一条存档", "Next record")}
                  disabled={disabled || index + 1 >= total}
                  onClick={() => open(!!template, index + 1)}
                >
                  <ChevronRight size={14} />
                </button>
              </span>
            )}
          </div>
          {page.turn && (
            <ReadTurn key={index} turn={page.turn} origins={page.origins} />
          )}
          {template && (
            <>
              <strong>{template.name}</strong>
              <p>{template.steps}</p>
              <small>{t("输出格式", "Format")}</small>
              <p>{template.format}</p>
              <div className="data-actions">
                <button
                  className="button"
                  disabled={disabled || copies.includes(index)}
                  onClick={copy}
                >
                  <Copy size={14} />
                  {copies.includes(index)
                    ? t("已另存为个人模板", "Saved to your templates")
                    : t("另存为个人模板", "Save as a new template")}
                </button>
                <small>
                  {t(
                    "新副本不带提醒和共享设置。",
                    "No reminders or sharing are copied.",
                  )}
                </small>
              </div>
            </>
          )}
          {!page.turn && !template && (
            <small>{t("工作存档为空。", "No work records.")}</small>
          )}
        </div>
      )}
    </div>
  );
}

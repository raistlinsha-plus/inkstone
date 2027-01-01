import { useState } from "react";
import { taskAssessment } from "./taskEvidence";
import { currentTimeZone } from "../content/calendar";
import { translate as t } from "../i18n";
import { contains, type Evidence, type Proposal } from "./studyPlan";
import { charCount, type Passage } from "./scopedWriting";

export function Item({
  value: i,
  sources,
  onUpdate,
}: {
  value: Proposal;
  sources: Passage[];
  onUpdate: (change: Partial<Proposal>) => void;
}) {
  const source = sources[i.source - 1];
  const original = source.text.split("\n")[i.line - 1]?.trim() ?? "";
  const check =
    i.kind === "task"
      ? taskAssessment(i.text, i.quote, i.source, i.line, sources, i.origin)
      : undefined;
  const blocked = !!check && check.status !== "ready";
  const zone = currentTimeZone();
  const date = (
    field: "due" | "follow" | "start" | "end" | "from" | "to",
    label: string,
  ) => {
    const time = field === "from" || field === "to";
    return (
      <label className="sw-field">
        {label}
        <input
          type={time ? "datetime-local" : "date"}
          value={i[field] ?? ""}
          onChange={(e) =>
            onUpdate({ [field]: e.target.value, ...(time ? { zone } : {}) })
          }
        />
      </label>
    );
  };
  return (
    <article data-verdict={check?.status}>
      <div className="study-row">
        <input
          type="checkbox"
          aria-label={t("采纳", "Include") + " " + i.text}
          checked={i.checked && !blocked}
          disabled={blocked}
          onChange={(e) => onUpdate({ checked: e.target.checked })}
        />
        <select
          aria-label={t("内容类型", "Item type")}
          value={i.kind}
          onChange={(e) =>
            onUpdate({ kind: e.target.value as Proposal["kind"] })
          }
        >
          <option value="note">{t("笔记", "Note")}</option>
          <option value="open">{t("待确认", "Open question")}</option>
          <option value="task">{t("文档任务", "Task")}</option>
        </select>
        <textarea
          rows={Math.min(6, Math.max(1, Math.ceil(i.text.length / 30)))}
          aria-label={t("内容", "Text")}
          maxLength={i.kind === "task" ? 120 : 500}
          value={i.text}
          onChange={(e) => onUpdate({ text: e.target.value, origin: "manual" })}
        />
      </div>
      <div className="study-proof">
        <small>
          {source.title} · L{i.line} ·{" "}
          {i.origin === "model"
            ? t("模型建议", "Model suggestion")
            : t("手动整理", "Manual")}
        </small>
        <p>{original}</p>
        {i.origin==="model" && i.quote.trim()!==original && <small>
          {t("模型只引用了","Quoted excerpt")} · <q>{i.quote}</q>
        </small>}
        {blocked && (
          <>
            <strong>
              {check?.status === "blocked"
                ? t("已排除", "Excluded")
                : t("待核对", "Review needed")}{" "}
              · {check?.reason}
            </strong>
            {check?.context && <p>{check.context}</p>}
            <button
              type="button"
              className="button small"
              onClick={() =>
                onUpdate({ kind: "open", text: original.slice(0, 500) })
              }
            >
              {t("保留原句为待确认问题", "Keep as open question")}
            </button>
          </>
        )}
      </div>
      {i.kind === "task" && !blocked && (
        <details>
          <summary>
            {t("安排时间", "Schedule")} ·{" "}
            {[i.due, i.follow, i.start, i.end, i.from, i.to]
              .filter(Boolean)
              .join(" / ") || t("可选", "Optional")}
          </summary>
          <div className="study-times">
            {date("due", t("截止", "Due"))}
            {date("follow", t("等回复 · 跟进", "Waiting · follow up"))}
            {date("start", t("计划开始", "Plan start"))}
            {date("end", t("计划结束", "Plan end"))}
            {date("from", t("执行开始", "Start time"))}
            {date("to", t("执行结束", "End time"))}
          </div>
          <small>
            {t("手动安排", "Manual schedule")} · {zone} ·{" "}
            {t(
              "只在填写完整执行时段时创建日历时间块。",
              "Only an explicit time range creates a calendar block.",
            )}
          </small>
        </details>
      )}
    </article>
  );
}

export function StudySource({
  s,
  d,
  lines,
  setLines,
  extend,
  matches,
}: {
  s: Passage;
  d: number;
  lines: Evidence[];
  setLines: (next: Evidence[]) => void;
  extend: (source: Passage) => void;
  matches: (line: string) => boolean;
}) {
  const [limit, setLimit] = useState(250);
  const visible = s.text
    .split("\n")
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim() && matches(line));
  const source = d + 1,
    excerpt = charCount(s.text);
  return (
    <section key={s.id} className="sw-field">
      <h3>
        {source}. {s.title}{" "}
        <small>
          {excerpt}/{s.total}{" "}
          {excerpt < s.total
            ? t("字 · 仅开头", "chars · first part")
            : t("字", "chars")}
        </small>
      </h3>
      {excerpt < Math.min(s.total, 100000) && (
        <button className="button small study-more" onClick={() => extend(s)}>
          {t("继续补读", "Load more")}
        </button>
      )}
      <div className="study-lines">
        {visible.slice(0, limit).map(({ line, index }) => {
          const n = index + 1,
            picked = contains(lines, source, n);
          return (
            <label key={n} data-picked={picked}>
              <input
                type="checkbox"
                checked={picked}
                disabled={!picked && lines.length >= 16}
                onChange={() =>
                  setLines(
                    picked
                      ? lines.filter(([a, b]) => a !== source || b !== n)
                      : [...lines, [source, n]],
                  )
                }
              />
              <small>L{n}</small>
              <span>{line}</span>
            </label>
          );
        })}
        {!visible.length && (
          <small>{t("本篇没有匹配行。", "No matching lines.")}</small>
        )}
        {visible.length > limit && (
          <button
            className="button small"
            onClick={() => setLimit(limit + 250)}
          >
            {t("查看更多原文", "Show more lines")} · {limit}/{visible.length}
          </button>
        )}
      </div>
    </section>
  );
}

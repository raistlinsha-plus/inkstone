import { words } from "./organizeWords";
import { useState, useId } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  MessageCircleQuestion,
  Network,
  ShieldAlert,
  TableProperties,
  RotateCcw,
} from "lucide-react";
import { useLocale } from "../i18n";
import {
  blocked,
  column,
  validColumn,
  conflicting,
  type Aliases,
  goalNames,
  type Goal,
  type Job,
} from "./organizeApi";

type Props = {
  job: Job;
  selected: string[];
  aliases: Aliases;
  rename: (field: string, name: string) => void;
  busy: boolean;
  onToggle: (key: string) => void;
  open: (goal: Goal) => void;
  ask?: (text: string) => void;
};
const icons = { graph: Network, fields: TableProperties, wiki: BookOpen };
export default function ReviewBatch({
  job,
  selected,
  aliases,
  rename,
  busy,
  onToggle,
  open,
  ask,
}: Props) {
  const { t, language } = useLocale();
  const { facts, topics } = job.result!;
  const names = goalNames();
  const [view, setView] = useState<Goal>(
    () =>
      job.goals.find((k) =>
        k === "wiki" ? !!topics.length : !!facts.length,
      ) ?? job.goals[0],
  );
  const [exceptions, setExceptions] = useState(false);
  const datalist = useId();
  const fields = Array.from(new Set(facts.map((f) => f.field)));
  const duplicates = conflicting(
    facts.filter((f) => !blocked(f)),
    aliases,
  );
  const review = facts.filter((f) => !!f.risk || duplicates.has(f.id));
  const previous = (id: string) =>
    job.applied
      ? null
      : job.carry?.includes(id)
        ? t("上次已选", "Previously selected")
        : job.prior?.includes(id)
          ? t("上次已核对", "Previously reviewed")
          : null;
  const changed = job.applied;
  const risk: Record<string, string> = {
    money: t("核对金额", "Check amount"),
    conflict: t("多个值，只选一项", "Conflicting values. Choose one"),
    separate: words(language)("separate"),
    ambiguous: t("同名待区分", "Ambiguous name"),
    uncertain: t("原文未确认", "Unconfirmed in source"),
    model: t("核对模型建议", "Review suggestion"),
    partial: job.goals.includes("graph")
      ? t("仅节选，不加入图谱", "Excerpt only. Excluded from graph")
      : t("仅节选", "Excerpt only"),
  };
  const title = (id: string) => job.docs.find((d) => d.id === id)?.title;
  const rows = exceptions ? review : facts;
  const head =
    facts.find((f) => selected.includes(f.id)) ??
    facts.find((f) => !blocked(f));
  const question = head
    ? language === "zh-CN" || language === "zh-TW"
      ? head.subject +
        "的" +
        head.field +
        "是什" +
        (language === "zh-TW" ? "麼" : "么") +
        "？"
      : head.subject + " · " + head.field + "?"
    : topics[0]?.title;
  const sample = question && question.length <= 256 ? question : null;
  return (
    <>
      {!!job.changed?.length && (
        <details className="org-source">
          <summary>
            {t("变动的笔记", "Changed notes")} · {job.changed.length}
          </summary>
          <ul>
            {job.changed.map((id) => (
              <li key={id}>{title(id) ?? t("已移除", "Removed")}</li>
            ))}
          </ul>
        </details>
      )}
      {ask && sample && (
        <div className="org-ask">
          <span>
            <MessageCircleQuestion size={16} />
            {sample}
          </span>
          <button
            type="button"
            className="sm-btn"
            disabled={busy}
            onClick={() => ask(sample)}
          >
            {t("试问这个空间", "Ask this space")} <ArrowRight size={15} />
          </button>
        </div>
      )}
      <div
        className="org-tabs"
        role="group"
        aria-label={t("整理结果", "Results")}
      >
        {job.goals.map((key) => {
          const Icon = icons[key];
          return (
            <button
              type="button"
              key={key}
              className="sm-btn"
              aria-pressed={view === key}
              onClick={() => setView(key)}
            >
              <Icon size={15} />
              {names[key]} · {key === "wiki" ? topics.length : facts.length}
            </button>
          );
        })}
      </div>
      {changed && (
        <div className="sm-between">
          <span className="org-ok">
            <CheckCircle2 size={15} />
            {t("已选", "Selected")} · {selected.length}
          </span>
          <button
            type="button"
            className="sm-link"
            disabled={busy}
            onClick={() => open(view)}
          >
            {names[view]}
            <ArrowUpRight size={15} />
          </button>
        </div>
      )}
      {job.goals.includes("graph") &&
        facts.some((f) => f.risk === "separate" || f.risk === "ambiguous") && (
          <div className="sm-between">
            <button
              type="button"
              className="sm-link"
              disabled={busy}
              onClick={() => open("graph")}
            >
              {words(language)("compare")}
              <ArrowUpRight size={14} />
            </button>
          </div>
        )}
      {view === "fields" && !changed && !!fields.length && (
        <details className="org-columns">
          <summary>
            {t("调整属性表列名", "Edit property columns")} · {fields.length}
          </summary>
          <small>
            {t(
              "同名列合并，图谱保留原字段名。",
              "Matching columns merge. Graph fields keep their original names.",
            )}
          </small>
          {job.columns?.length ? (
            <datalist id={datalist}>
              {job.columns.map((c) => (
                <option value={c} key={c} />
              ))}
            </datalist>
          ) : null}
          {fields.map((field) => {
            const name = Object.hasOwn(aliases, field) ? aliases[field] : field;
            return (
              <div className="org-column" key={field}>
                <label>
                  <span>
                    {field}
                    <ArrowRight size={13} />
                  </span>
                  <input
                    type="text"
                    aria-label={field}
                    list={job.columns?.length ? datalist : undefined}
                    value={name}
                    disabled={busy}
                    aria-invalid={!validColumn(name)}
                    onChange={(e) => rename(field, e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="sm-btn"
                  disabled={busy || name === field}
                  title={t("恢复原名", "Reset name")}
                  aria-label={t("恢复原名", "Reset name") + " " + field}
                  onClick={() => rename(field, field)}
                >
                  <RotateCcw size={14} />
                </button>
              </div>
            );
          })}
          {Object.values(aliases).some((v) => !validColumn(v)) && (
            <div role="alert" className="org-warn">
              {t(
                "列名须为 1 至 48 个字符，不含控制字符或以下符号。",
                "Use 1–48 characters. Avoid control characters and these symbols.",
              )}{" "}
              <code>{"< > | `"}</code>
            </div>
          )}
        </details>
      )}
      {view !== "wiki" ? (
        <>
          <div className="sm-between">
            <small>
              {job.goals.includes("fields") && job.goals.includes("graph")
                ? t("两处共用勾选结果。", "Selection applies to both views.")
                : t("按原文核对", "Check against sources")}
            </small>
            {!!review.length && (
              <label className="org-inline">
                <input
                  type="checkbox"
                  checked={exceptions}
                  onChange={(e) => setExceptions(e.target.checked)}
                />
                {t("只看待核对", "Needs review")} · {review.length}
              </label>
            )}
          </div>
          {!!rows.length ? (
            <ul className="org-review">
              {rows.map((f) => {
                const checked = selected.includes(f.id);
                return (
                  <li
                    key={f.id}
                    className={blocked(f) ? "org-unavailable" : ""}
                  >
                    <input
                      type="checkbox"
                      aria-label={[f.subject, f.field, f.value].join(" ")}
                      checked={checked}
                      disabled={
                        busy ||
                        changed ||
                        blocked(f) ||
                        (f.risk === "partial" && !job.goals.includes("fields"))
                      }
                      onChange={() => onToggle(f.id)}
                    />
                    <div>
                      <div
                        className={view === "graph" ? "org-edge" : "org-value"}
                      >
                        <strong>{f.subject}</strong>
                        <span>
                          {view === "fields"
                            ? column(aliases, f.field) || f.field
                            : f.field}
                          {view === "graph" && <ArrowRight size={14} />}
                        </span>
                        <b>{f.value}</b>
                      </div>
                      <div className="sm-between">
                        <small>
                          {job.changed?.includes(f.doc) && (
                            <strong>{t("已更新", "Updated")} · </strong>
                          )}
                          {previous(f.id) && previous(f.id) + " · "}
                          {title(f.doc)} · {t("行", "Line")} {f.line}
                        </small>
                        {duplicates.has(f.id) && f.risk !== "conflict" && (
                          <span className="org-flag">{risk.conflict}</span>
                        )}
                        {f.risk && (
                          <span className="org-flag">
                            <ShieldAlert size={14} />
                            {risk[f.risk] ?? f.risk}
                          </span>
                        )}
                      </div>
                      <blockquote>{f.quote}</blockquote>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>
              {t(
                "没有可核对的字段。试试包含标题和明确字段的笔记。",
                "No fields found. Try notes with headings and named fields.",
              )}
            </p>
          )}
        </>
      ) : topics.length ? (
        topics.map((w) => (
          <article key={w.id} className="org-box">
            <label className="org-inline">
              <input
                type="checkbox"
                checked={selected.includes(w.id)}
                disabled={busy || changed}
                onChange={() => onToggle(w.id)}
              />
              <strong>{w.title}</strong>
              {previous(w.id) && <small>{previous(w.id)}</small>}
            </label>
            <p>{w.summary}</p>
            {w.sections.map((s, i) => (
              <div className="org-section" key={i}>
                <div className="sm-between">
                  <strong>{s.heading}</strong>
                  <small>
                    {title(s.doc)} · {t("行", "Line")} {s.line}
                  </small>
                </div>
                <blockquote>{s.text}</blockquote>
                {s.text !== s.quote && <small>{s.quote}</small>}
              </div>
            ))}
          </article>
        ))
      ) : (
        <p>{t("暂无专题草稿", "No draft topics")}</p>
      )}
    </>
  );
}

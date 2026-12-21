import { useState } from "react";
import { Conflict, IdentityQueue, SourceLink } from "./Decisions";
import { translate as t } from "../../i18n";
import { type Fact, fieldName, factGroup, labels, review } from "./model";
import { useGraph } from "./context";

export function Evidence({
  f,
  actions = false,
  number,
}: {
  f: Fact;
  actions?: boolean;
  number?: number;
}) {
  const { entities, fields, g, change, conflicts, jump, go } = useGraph();
  const subject = entities.get(f.subject),
    field = fields.get(f.predicate);
  const mark = (status: Fact["status"]) =>
    change(review(g, new Set([f.id]), status));
  return (
    <article className="kg-evidence">
      <div className="kg-line">
        {number !== undefined && <small>[{number}]</small>}
        <button
          type="button"
          className="kg-link"
          onClick={() => jump(f.subject)}
        >
          {subject?.name}
        </button>
        <span>{fieldName(field)}</span>
        {f.object ? (
          <button
            type="button"
            className="kg-link"
            onClick={() => jump(f.object)}
          >
            {entities.get(f.object)?.name}
          </button>
        ) : (
          <strong>
            {f.value}
            {field?.unit && !f.value.endsWith(field.unit) && " " + field.unit}
          </strong>
        )}
        {f.date && <small>{f.date}</small>}
        <small className="kg-right">
          {labels()[f.method]} · {labels()[f.status]}
        </small>
        {conflicts.has(f.id) && (
          <strong className="kg-caution">{t("值有冲突", "Conflict")}</strong>
        )}
      </div>
      <blockquote>{f.quote}</blockquote>
      <div className="kg-line">
        <SourceLink f={f} />
        {f.status === "note" && (
          <small>
            {t(
              "人工判断不用于本机直答或统计。请核对主体、字段与原句。",
              "Personal judgments are excluded from local answers and totals. Verify the entity and field in context.",
            )}
          </small>
        )}
        {actions && conflicts.has(f.id) && (
          <button
            type="button"
            className="kg-right"
            onClick={() => go("review")}
          >
            {t("比对冲突原句", "Compare conflicting sources")}
          </button>
        )}
        {actions && !conflicts.has(f.id) && (
          <>
            <div className="kg-grow" />
            {f.status === "pending" && (
              <button
                type="button"
                className="kg-primary"
                onClick={() => mark("accepted")}
              >
                {t("确认", "Confirm")}
              </button>
            )}
            {f.status === "accepted" && (
              <button type="button" onClick={() => mark("history")}>
                {t("转为历史", "Move to history")}
              </button>
            )}
            {f.status !== "pending" && (
              <button type="button" onClick={() => mark("pending")}>
                {t("重新核对", "Reopen")}
              </button>
            )}
            {f.status === "pending" && (
              <button type="button" onClick={() => mark("rejected")}>
                {t("拒绝", "Reject")}
              </button>
            )}
          </>
        )}
      </div>
    </article>
  );
}
export function Review() {
  const { g, entities, fields, docs, change, conflicts, go } = useGraph();
  const [filter, setFilter] = useState<Fact["status"] | "all" | "conflicts">(
    g.facts.some((f) => f.status === "pending") ? "pending" : "all",
  );
  const [text, search] = useState(""),
    [limit, more] = useState(36);
  const groups = new Map<string, Fact[]>();
  for (const f of g.facts) {
    if (!conflicts.has(f.id)) continue;
    const id = factGroup(f);
    const list = groups.get(id) ?? [];
    list.push(f);
    groups.set(id, list);
  }
  const relevant = new Set<string>();
  const rows = g.facts.filter(
    (f) =>
      (filter === "all" ||
        (filter === "conflicts" && conflicts.has(f.id)) ||
        filter === f.status) &&
      [
        entities.get(f.subject)?.name,
        entities.get(f.object)?.name,
        fieldName(fields.get(f.predicate)),
        f.value,
        f.quote,
        docs.get(f.doc)?.title,
      ]
        .join(" ")
        .toLowerCase()
        .includes(text.trim().toLowerCase()),
  );
  for (const f of rows) if (conflicts.has(f.id)) relevant.add(factGroup(f));
  if (filter === "pending" && !text.trim())
    for (const id of groups.keys()) relevant.add(id);
  const showGroups = Array.from(relevant);
  const ordinary = rows.filter((f) => !conflicts.has(f.id));
  const page = ordinary.slice(0, limit);
  // Keep the bulk operation restricted to visible, unambiguous local scalar extractions.
  const eligible = page.filter(
    (f) =>
      f.status === "pending" &&
      f.method === "local" &&
      !f.object &&
      !conflicts.has(f.id),
  );
  return (
    <div className="kg-wrap kg-stack">
      <div className="kg-line">
        <h3>
          {t("逐条核对原文", "Check evidence")} · {rows.length}
        </h3>
        <select
          aria-label={t("按状态筛选", "Review status")}
          value={filter}
          onChange={(e) => {
            setFilter(e.target.value as typeof filter);
            more(36);
          }}
        >
          {(
            [
              "pending",
              "conflicts",
              "accepted",
              "history",
              "rejected",
              "note",
              "all",
            ] as const
          ).map((k) => (
            <option key={k} value={k}>
              {k === "conflicts"
                ? t("有冲突", "Conflicts")
                : k === "all"
                  ? t("全部", "All")
                  : labels()[k]}
            </option>
          ))}
        </select>
        <input
          className="kg-grow"
          aria-label={t("查找事实", "Find facts")}
          placeholder={t("主体、字段、原句", "Entity, field, quote")}
          type="search"
          value={text}
          onChange={(e) => {
            search(e.target.value);
            more(36);
          }}
        />
      </div>
      {(filter === "all" || filter === "pending") && !text.trim() && (
        <IdentityQueue />
      )}
      {showGroups.slice(0, limit).map((id) => (
        <Conflict key={id} rows={groups.get(id)!} />
      ))}
      {eligible.length > 0 && (
        <div className="kg-line kg-paper">
          <small className="kg-grow">
            {t(
              "批量确认仅含已显示且无冲突的本地属性。请先核对下方原句，关系和模型候选需逐条确认。",
              "Bulk review applies to listed, conflict-free local properties only. Check the quotes first. Review all relations and model candidates individually.",
            )}
          </small>
          <button
            type="button"
            onClick={() =>
              change(review(g, new Set(eligible.map((f) => f.id)), "accepted"))
            }
          >
            {t("确认这些本地属性", "Confirm listed properties")} ·{" "}
            {eligible.length}
          </button>
        </div>
      )}
      {page.map((f) => (
        <Evidence key={f.id} f={f} actions />
      ))}
      {(ordinary.length > limit || showGroups.length > limit) && (
        <button type="button" onClick={() => more(limit + 36)}>
          {t("显示更多", "Show more")}
        </button>
      )}
      {!rows.length && !showGroups.length && (
        <div className="kg-paper">
          <p>{t("此筛选下没有记录。", "No records in this view.")}</p>
          <button
            type="button"
            onClick={() => go(g.facts.length ? "explore" : "sources")}
          >
            {g.facts.length
              ? t("查看主体", "Explore entities")
              : t("选择笔记", "Choose notes")}
          </button>
        </div>
      )}
    </div>
  );
}

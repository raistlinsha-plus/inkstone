import { KnowledgeSelect } from "../KnowledgeSelect";
import { useState, useRef, useEffect } from "react";
import { ReviewProgress } from "./ReviewProgress";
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
  const canSync = g.refresh?.linkable?.ids.includes(f.id);
  const mark = (status: Fact["status"], sync = false) => {
    const next = review(g, new Set([f.id]), status);
    if (canSync && next.refresh) {
      const ids = new Set(next.refresh.sync);
      if (sync) ids.add(f.id);
      else ids.delete(f.id);
      next.refresh = { ...next.refresh, sync: [...ids] };
    }
    const trigger=document.activeElement;
    const root=trigger?.closest(".kg-wrap");
    const card=trigger?.closest<HTMLElement>(".kg-evidence");
    const row=card && root ? Array.from(root.querySelectorAll(".kg-evidence")).indexOf(card) : -1;
    change(next);
    if(!g.refresh && root && row>=0) requestAnimationFrame(()=>{
      if(!root.isConnected || (document.activeElement!==trigger && document.activeElement!==document.body)) return;
      const list=root.querySelectorAll<HTMLElement>(".kg-evidence");
      const target=card?.isConnected ? card : list[Math.min(row,list.length-1)] ?? root.querySelector<HTMLElement>(".kg-review-tools select");
      target?.focus({preventScroll:true});
      target?.scrollIntoView?.({block:"nearest"});
    });
  };
  return (
    <article className="kg-evidence" tabIndex={-1} aria-label={subject?.name+" · "+fieldName(field)}>
      <div className="kg-line">
        {number !== undefined && <small>[{number}]</small>}
        {g.refresh ? (
          <strong>{subject?.name}</strong>
        ) : (
          <button
            type="button"
            className="kg-link"
            onClick={() => jump(f.subject)}
          >
            {subject?.name}
          </button>
        )}
        <span>{fieldName(field)}</span>
        {f.object ? (
          g.refresh ? (
            <strong>{entities.get(f.object)?.name}</strong>
          ) : (
            <button
              type="button"
              className="kg-link"
              onClick={() => jump(f.object)}
            >
              {entities.get(f.object)?.name}
            </button>
          )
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
            {canSync && f.status === "pending" && (
              <button
                type="button"
                className="kg-primary"
                onClick={() => mark("accepted", true)}
              >
                {t("确认并更新两处", "Confirm for both")}
              </button>
            )}
            {f.status === "pending" && (
              <button
                type="button"
                className={canSync ? "" : "kg-primary"}
                onClick={() => mark("accepted")}
              >
                {canSync ? t("仅图谱", "Graph only") : t("确认", "Confirm")}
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
export function Review({ cancelBatch }: { cancelBatch?: () => void }) {
  const [confirmReset, reset] = useState(false);
  const scope = useRef<HTMLElement>(null);
  const entered = useRef(false);
  const prevRemaining = useRef(0);
  const { g, busy, entities, fields, docs, change, conflicts, go, stale } = useGraph();
  const [onlyBatch, focusBatch] = useState(Boolean(g.refresh));
  const active = onlyBatch && g.refresh ? new Set(g.refresh.focus) : null;
  const remaining = g.facts.filter(
    (f) => f.status === "pending" && active?.has(f.id),
  ).length;
  useEffect(() => {
    if (!g.refresh || busy || !scope.current) return;
    const root = scope.current.closest(".ink-graph");
    const complete = active && remaining === 0;
    if (
      !entered.current ||
      (prevRemaining.current > 0 &&
        complete &&
        document.activeElement === document.body)
    ) {
      const target = complete
        ? root?.querySelector<HTMLButtonElement>(
            ".kg-ready .kg-primary, .kg-foot .kg-primary",
          )
        : root?.querySelector<HTMLSelectElement>(".kg-review-tools select");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView?.({ block: "nearest" });
      entered.current = true;
    }
    prevRemaining.current = remaining;
  }, [busy, remaining, g.refresh, onlyBatch]);
  const [filter, setFilter] = useState<Fact["status"] | "all" | "conflicts">(
    g.refresh || g.facts.some((f) => f.status === "pending")
      ? "pending"
      : "all",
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
      (!active || active.has(f.id)) &&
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
  if (!active && filter === "pending" && !text.trim())
    for (const id of groups.keys()) relevant.add(id);
  const showGroups = Array.from(relevant);
  const confirmed = g.facts.filter(f=>f.status==="accepted");
  const ordinary = rows.filter((f) => !conflicts.has(f.id));
  const page = ordinary.slice(0, limit);
  const linkable = new Set(g.refresh?.linkable?.ids);
  const linkedChoices = linkable.size
    ? g.facts.filter((f) => f.status === "accepted" && linkable.has(f.id))
    : [];
  // Keep the bulk operation restricted to visible, unambiguous local scalar extractions.
  const mappedLocal = new Set(g.mappedLocal);
  const eligible = page.filter(
    (f) =>
      f.status === "pending" &&
      (f.method === "local" ||
        (f.method === "sheet" && mappedLocal.has(f.id))) &&
      !f.object &&
      !conflicts.has(f.id),
  );
  return (
    <div className="kg-wrap kg-stack">
      <small>
        {t("图谱已确认 ","Graph confirmed ")}{confirmed.length}
        {" · "}{t("可用于回答 ","Eligible for answers ")}{confirmed.filter(f=>!stale.has(f.doc)&&!conflicts.has(f.id)).length}
        {" · "}{t("仅人工判断 ","Judgment only ")}{g.facts.filter(f=>f.status==="note").length}
      </small>
      {g.refresh ? (
        <section ref={scope} className="kg-update-summary kg-review-scope">
          <div>
            <strong>
              {t(
                "本批更新 · " + g.refresh.ids.length + " 篇",
                "Current batch · " +
                  g.refresh.ids.length +
                  (g.refresh.ids.length === 1 ? " note" : " notes"),
              )}
            </strong>
            <p>
              {active
                ? t(
                    "只显示本批涉及的内容。其余待核对项已保留。",
                    "Showing affected items. Other pending items are preserved.",
                  )
                : t(
                    "正在查看整个图谱。保存后可继续提取或修改定义。",
                    "Showing the full graph. Save before extracting or editing the schema.",
                  )}
            </p>
            {!!g.refresh.retired && (
              <p className="kg-caution">
                {t("保存后将移除失效记录", "Removed on save")} ·{" "}
                {g.refresh.retired}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              focusBatch(!onlyBatch);
              setFilter("pending");
              search("");
              more(36);
            }}
          >
            {active
              ? t("查看全部待核对", "Show all pending")
              : t("只看本批", "This batch only")}
          </button>
          {cancelBatch && (
            <button
              className="kg-link"
              type="button"
              onClick={() => reset(!confirmReset)}
            >
              {confirmReset
                ? t("保留更改", "Keep changes")
                : t("撤销本批", "Discard batch")}
            </button>
          )}
          {confirmReset && (
            <div className="kg-line kg-reset" role="alert">
              <strong>
                {t(
                  "本批开始后所有未保存的更改都将撤销。",
                  "All unsaved changes since this batch began will be lost.",
                )}
              </strong>
              <button type="button" onClick={cancelBatch}>
                {t("确认撤销本批", "Confirm discard")}
              </button>
            </div>
          )}
        </section>
      ) : (
        <ReviewProgress />
      )}
      {linkable.size > 0 && (
        <div className="kg-linked-tip">
          <strong>
            {t("同步到属性表", "Sync to Properties")} · {linkable.size}
          </strong>
          <small>
            {linkedChoices.length
              ? t(
                  "只更新选中的锁定值。保存前可以取消。",
                  "Only selected locked values will change. Uncheck before saving to skip.",
                )
              : t(
                  "选择「确认并更新两处」，保存时一起更新属性表中的锁定值。",
                  "Choose “Confirm for both” to update the locked value when you save.",
                )}
          </small>
          {linkedChoices.map((f) => (
            <label key={f.id} className="kg-check">
              <input
                type="checkbox"
                checked={!!g.refresh!.sync?.includes(f.id)}
                onChange={(e) => {
                  const ids = new Set(g.refresh!.sync);
                  if (e.target.checked) ids.add(f.id);
                  else ids.delete(f.id);
                  change({
                    ...g,
                    refresh: { ...g.refresh!, sync: [...ids] },
                  });
                }}
              />
              {docs.get(f.doc)?.title} · {f.quote}
            </label>
          ))}
        </div>
      )}
      {active &&
        remaining === 0 &&
        g.facts.some((f) => active.has(f.id) && f.status === "accepted") && (
          <ReviewProgress />
        )}
      <div className="kg-line kg-review-tools">
        <h3>
          {t("逐条核对原文", "Check evidence")} · {rows.length}
        </h3>
        <KnowledgeSelect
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
        </KnowledgeSelect>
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
      {!active &&
        (filter === "all" || filter === "pending") &&
        <IdentityQueue search={text} />}
      {showGroups.slice(0, limit).map((id) => (
        <Conflict key={id} rows={groups.get(id)!} />
      ))}
      {eligible.length > (g.refresh ? 1 : 0) && (
        <div className="kg-line kg-paper">
          <small className="kg-grow">
            {t(
              "批量确认仅含已显示且无冲突的本地属性。请先核对下方原句，关系和模型候选需逐条确认。",
              "Bulk review applies to listed, conflict-free local properties only. Check the quotes first. Review all relations and model candidates individually.",
            )}
            {" "}{t("本页另核关系 ","Other relations ")}{page.filter(f=>f.status==="pending"&&f.object).length}
            {" · "}{t("模型属性 ","Model properties ")}{page.filter(f=>f.status==="pending"&&f.method==="ai"&&!f.object).length}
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
      {active && filter === "pending" && !remaining && !text.trim() && (
        <div className="kg-paper" role="status">
          {t(
            "本批已无待核对项。保存图谱后即可继续。",
            "No pending items in this batch. Save the graph to continue.",
          )}
        </div>
      )}
      {!rows.length &&
        !showGroups.length &&
        !(
          filter === "pending" &&
          !text &&
          (active || g.facts.some((f) => f.status === "accepted"))
        ) && (
          <div className="kg-paper">
            <p>{t("此筛选下没有记录。", "No records in this view.")}</p>
            {!g.refresh && (
              <button
                type="button"
                onClick={() => go(g.facts.length ? "explore" : "sources")}
              >
                {g.facts.length
                  ? t("查看主体", "Explore entities")
                  : t("选择笔记", "Choose notes")}
              </button>
            )}
          </div>
        )}
    </div>
  );
}

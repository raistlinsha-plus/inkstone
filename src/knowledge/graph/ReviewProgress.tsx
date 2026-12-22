import { ArrowRight } from "lucide-react";
import { useMemo } from "react";
import { translate as t } from "../../i18n";
import { useGraph } from "./context";
import { fieldName } from "./model";
import "./quick-start.css";

// Suggest only a question, never synthesize an answer. The native query must
// re-check the newly saved revision, visibility and evidence even on this path.
export function ReviewProgress() {
  const { g, fields, entities, dirty, conflicts, stale, askNow } = useGraph();
  const { pending, accepted, prompt } = useMemo(() => {
    let pending = 0,
      accepted = 0,
      prompt = "";
    const owners = new Map<string, number>();
    for (const e of g.entities)
      owners.set(e.name, (owners.get(e.name) ?? 0) + 1);
    const batch = g.refresh && new Set(g.refresh.focus);
    for (const f of g.facts) {
      if (batch && !batch.has(f.id)) continue;
      if (f.status === "pending") pending++;
      if (f.status !== "accepted" || conflicts.has(f.id) || stale.has(f.doc))
        continue;
      accepted++;
      if (prompt || f.date) continue;
      const p = fields.get(f.predicate),
        e = entities.get(f.subject);
      if (!p || p.temporal || p.identity || !e || owners.get(e.name) !== 1)
        continue;
      const ending =
        p.kind === "number"
          ? "是多少？"
          : p.to === "人物"
            ? "是谁？"
            : "是什么？";
      prompt = t(
        e.name + "的" + p.name + ending,
        "What is the " + fieldName(p) + " of " + e.name + "?",
      );
    }
    return { pending, accepted, prompt };
  }, [g, conflicts, stale, fields, entities]);
  if ((!pending && !accepted) || (g.refresh && !prompt)) return null;
  return (
    <section className="kg-ready" aria-label={t("核对进度", "Review progress")}>
      <div className="kg-progress">
        <strong>
          {t("已核对可用", "Reviewed")} {accepted}
        </strong>
        <progress
          value={accepted}
          max={pending + accepted}
          aria-label={t(
            "可用与待核对记录中的已核对数",
            "Reviewed out of usable and pending items",
          )}
        />
        <span>
          {t("待核对", "Pending")} {pending}
        </span>
        {conflicts.size > 0 && (
          <span>
            {t("有冲突", "Conflicting")} {conflicts.size}
          </span>
        )}
      </div>
      {prompt ? (
        <div className="kg-line">
          <div>
            <strong>{prompt}</strong>
            <small>
              {t(
                "只查已确认的原文。待核对的内容会保留。",
                "Use confirmed sources only. Pending items stay available for review.",
              )}
            </small>
          </div>
          <button
            className="kg-primary"
            type="button"
            onClick={() => askNow(prompt)}
          >
            {dirty
              ? t("保存并试问", "Save and ask")
              : t("试问这一题", "Ask this question")}{" "}
            <ArrowRight />
          </button>
        </div>
      ) : (
        <small>
          {accepted
            ? t(
                "保存后可到「问图谱」按名称或编号查询。",
                "Save and use Ask graph to search by name or ID.",
              )
            : t(
                "先确认一条有依据的记录，就可以尝试本机问答。",
                "Confirm a supported item to try a local question.",
              )}
        </small>
      )}
    </section>
  );
}

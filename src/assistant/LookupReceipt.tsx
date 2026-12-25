import { ChevronRight, Route } from "lucide-react";
import { translate as t } from "../i18n";
import type { RetrievalTrace } from "./types";
import "./lookup-receipt.css";

type Lookup = NonNullable<RetrievalTrace["lookup"]>;

export default function LookupReceipt({ lookup }: { lookup: Lookup }) {
  const reason = {
    identity: t(
      "按编号核对身份和任职关系",
      "Match identities and employers by ID",
    ),
    comparison: t(
      "按相同字段比较各项目",
      "Compare matching fields across projects",
    ),
    decision: t(
      "按评审编号查找理由和异议",
      "Look for reasons and objections by review ID",
    ),
  }[lookup.kind];
  const result = {
    complete: t("已找到对应原文", "Sources found"),
    partial: t("部分依据缺失", "Some evidence is missing"),
    missing: t("未找到对应原文", "No matching source"),
    ambiguous: t("需要区分同名记录", "Clarification needed"),
    limit: t("达到查找上限", "Lookup limit reached"),
  }[lookup.outcome];
  if (!reason || !result) return null;
  return (
    <details
      className="lookup-receipt"
      data-gap={lookup.outcome !== "complete" || undefined}
    >
      <summary>
        <Route size={15} aria-hidden />
        {t("查找过程", "Lookup details")}
        <span>{result}</span>
        <ChevronRight size={14} aria-hidden />
      </summary>
      <div>
        <span>{reason}</span>
        {lookup.viaWiki && (
          <span>
            {t("已参考专题中的原文", "Used original sources from topics")}
          </span>
        )}
        <span>
          {t("补查次数", "Follow-up searches")} <b>{lookup.searches}</b> ·{" "}
          {t("原文来源", "Sources")} <b>{lookup.sources}</b>
        </span>
      </div>
    </details>
  );
}

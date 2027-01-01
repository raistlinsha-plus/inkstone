import { msg, translate as t } from "../i18n";
import type { SearchResult } from "../types";
const basename = (path: string) => path.split("/").at(-1) ?? path;
export default function Sources({
  items,
  onOpen,
}: {
  items: SearchResult[];
  onOpen: (source: SearchResult) => void;
}) {
  return (
    <div className="sources">
      {items.map((s, i) => (
        <button
          className="source-card"
          key={`${s.path}-${s.id}`}
          onClick={() => onOpen(s)}
        >
          <div>
            <span className="source-number">{i + 1}</span>
            <strong>{s.title ?? basename(s.path)}</strong>
            <span className="source-line">
              L{s.startLine}–{s.endLine}
            </span>
          </div>
          <small
            className={
              s.evidence === false ? "candidate-label" : "evidence-label"
            }
          >
            {s.matchKind?.startsWith("bridge:")
              ? <>{s.evidence === false ? t("关联线索", "Lead") : t("关联原文", "Related source")} · {s.matchKind.split(":").at(-1)}</>
              : s.evidence === false
              ? msg("待核实候选")
              : s.matchKind === "local-lookup-wiki"
                ? t("专题线索 · 原文","Topic hint · Original")
              : s.matchKind === "local-lookup"
                ? t("本机查找 · 原文","Local lookup · Original")
              : s.matchKind === "graph"
                ? t("知识图谱 · 原文","Graph · Original")
              : s.matchKind === "reranked"
                ? msg("关键词 + 重排")
                : msg("关键词命中")}
          </small>
          <p>{s.heading || msg("正文")}</p>
          <span className="source-excerpt">
            {s.text.slice(0, 135)}
            {s.text.length > 135 ? "…" : ""}
          </span>
        </button>
      ))}
    </div>
  );
}

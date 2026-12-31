import { Sparkles, ArrowRight, Database, FileText, ShieldCheck } from "lucide-react";
import { translate as t } from "../i18n";
import type { SpaceSnapshot } from "./chunkApi";
import { filters, filterOptions, type Filter } from "./state";
import "./overview.css";
export default function Overview({
  snapshot,
  onFilter,
  onDoc,
  onIndex,
  onWorkbench,
  onOrganize,
  onRules,
  onTest,
  readOnly,
}: {
  snapshot: SpaceSnapshot;
  onFilter: (filter: Filter) => void;
  onDoc: (path: string) => void;
  onIndex: () => void;
  onWorkbench?: () => void;
  onOrganize?: () => void;
  onRules: () => void;
  onTest: () => void;
  readOnly: boolean;
}) {
  const docs = snapshot.documents;
  const included = docs.filter(filters.included);
  const skipped = docs.length - included.length;
  const empty = included.filter(filters.empty).length;
  const ready = included.filter(filters.searchable);
  const semantic = ready.filter(filters.semantic).length;
  const uncovered = docs.length - ready.length;
  const unchecked = included.length - empty - ready.length;
  const fragments = included.reduce((n, d) => n + d.chunkCount, 0);
  const vectors = included.reduce((n, d) => n + d.vectorCount, 0);
  const excluded = included.reduce((n, d) => n + d.excludedCount, 0);
  const hasCounts = [fragments, vectors, excluded].every(Number.isFinite);
  const checkedAt = snapshot.checkedAt < 1e12 ? snapshot.checkedAt * 1000 : snapshot.checkedAt;
  const keywords = docs.filter(filters.keyword);
  const needs = docs.filter(filters.pending);
  const sample = Array.from(
    new Set([...needs, ...keywords, ...ready, ...docs]),
  ).slice(0, 4);
  const labels = filterOptions();
  const gaps = [
    skipped && t(skipped + " 篇默认跳过", skipped + " skipped"),
    empty && t(empty + " 篇暂无切片", empty + " without chunks"),
    unchecked &&
      t(
        unchecked + " 篇索引未就绪",
        unchecked + " with an index that needs review",
      ),
  ]
    .filter(Boolean)
    .join(" · ");
  const metrics = [
    [
      "all",
      t("空间文档", "Documents"),
      docs.length,
      t(skipped + " 篇默认跳过", skipped + " skipped"),
    ],
    [
      "included",
      t("纳入索引", "Included"),
      included.length,
      !Number.isFinite(fragments) ? t("切片数暂不可用", "Chunk counts unavailable") : t(
        included.length - empty + " 篇有切片",
        included.length - empty + " with chunks",
      ),
    ],
    [
      "searchable",
      labels.searchable,
      ready.length,
      t(uncovered + " 篇未覆盖", uncovered + " not searchable"),
    ],
    [
      "semantic",
      t("向量可用", "Vector ready"),
      semantic,
      t("按当前模型", "Current model"),
    ],
  ] as const;
  return (
    <div className="sm-stack sm-overview">
      <div className="sm-between">
        <div>
          <h3>{t("资料概览", "Index overview")}</h3>
          <small>
            {t("最近核对", "Last checked")} ·{" "}
            {checkedAt ? new Date(checkedAt).toLocaleString() : "—"}
          </small>
        </div>
        {!readOnly && (
          <div className="sm-row">
            {onWorkbench && <button type="button" className="sm-btn" onClick={onWorkbench}>
              <ShieldCheck size={15} />{t("比较方案","Compare options")}
            </button>}
            {onOrganize && <button type="button" className="sm-btn" onClick={onOrganize}>
              <Sparkles size={15} />
              {t("帮我整理", "Organize notes")}
            </button>}
            <button className="sm-btn" onClick={onIndex}>
              <Database size={15} />
              {t("资料与搜索", "Sources and search")}
            </button>
          </div>
        )}
      </div>
      <div className="sm-metrics">
        {metrics.map(([filter, label, count, detail]) => (
          <button
            key={filter}
            type="button"
            aria-label={label + " " + count + t("，", ", ") + detail}
            onClick={() => onFilter(filter)}
          >
            <span className="sm-stat-label">
              <small>{label}</small>
              <ArrowRight size={13} />
            </span>
            <strong>
              {count.toLocaleString()}
              <small> {t("篇", count === 1 ? "note" : "notes")}</small>
            </strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>
      {!docs.length ? (
        <p className="sm-note">
          {t(
            "空间里还没有文档。新建或导入文档后，可在这里检查是否纳入索引。",
            "This space is empty. Add documents to check their indexing status.",
          )}
        </p>
      ) : (
        <>
          <div className="sm-between sm-search-summary">
            <div className="sm-search-detail">
              {uncovered ? (
                <>
                  <button
                    type="button"
                    className="sm-link"
                    onClick={() => onFilter("uncovered")}
                  >
                    {t(
                      uncovered + " 篇未被关键词检索覆盖",
                      uncovered === 1
                        ? "1 document not searchable"
                        : uncovered + " documents not searchable",
                    )}
                    <ArrowRight size={14} />
                  </button>
                  <small>{gaps}</small>
                </>
              ) : (
                <strong>
                  {t(
                    "全部文档均可用关键词查找",
                    "All documents are searchable by keyword",
                  )}
                </strong>
              )}
              {ready.length > 0 && !semantic && (
                <small>
                  {t(
                    "无需配置向量服务也能使用关键词检索。",
                    "Keyword search works without an embedding service.",
                  )}
                </small>
              )}
            </div>
            {!readOnly && (
              <button className="sm-btn" onClick={onTest}>
                {t("试问这个空间", "Test a question")}
                <ArrowRight size={14} />
              </button>
            )}
          </div>
          <section className="sm-stack sm-box sm-chunk-coverage">
            <div className="sm-between">
              <h4>{t("切片向量存储", "Vector storage by chunk")}</h4>
              <button className="sm-link" onClick={onRules}>
                {t("试切与预览", "Preview splitting")}
                <ArrowRight size={14} />
              </button>
            </div>
            {!hasCounts ? <small>{t("切片统计暂不可用，请重新核对索引。","Chunk counts unavailable. Refresh the index status.")}</small> : <>
            <div className="sm-between">
              <button
                className="sm-link"
                aria-label={t(
                  "索引切片 " + fragments + "，" + excluded + " 片另行排除",
                  "Indexed chunks " +
                    fragments +
                    ", " +
                    excluded +
                    " additionally excluded",
                )}
                onClick={() => onFilter("included")}
              >
                {t("索引切片", "Indexed chunks")}{" "}
                <b>{fragments.toLocaleString()}</b>
                <ArrowRight size={14} />
              </button>
              <small>
                {t(
                  "另行排除 " + excluded + " 片",
                  excluded + " additionally excluded",
                )}
              </small>
            </div>
            <div className="sm-meter" aria-hidden="true">
              <div
                style={{
                  width:
                    (fragments ? 100 * Math.min(1, vectors / fragments) : 0) +
                    "%",
                }}
              />
            </div>
            <div className="sm-between">
              <button className="sm-link" onClick={() => onFilter("vectors")}>
                {t("已存向量", "With stored vectors")}{" "}
                <b>
                  {vectors.toLocaleString()} {t("片", "chunks")}
                </b>
                <ArrowRight size={14} />
              </button>
              <span>
                {t("未存向量", "Without vectors")}{" "}
                <b>
                  {Math.max(0, fragments - vectors).toLocaleString()}{" "}
                  {t("片", "chunks")}
                </b>
              </span>
            </div>
            <small>
              {t(
                "这里按切片统计，含旧模型向量。当前模型可用的文档数见上方「向量可用」。",
                "These counts include chunks with older vectors. Vector ready counts documents usable with the current model.",
              )}
            </small>
            </>}
          </section>
          <div className="sm-shortcuts">
            <button onClick={() => onFilter("pending")}>
              {t("待处理", "Needs attention")} · {needs.length}
              <ArrowRight size={14} />
            </button>
            <button onClick={() => onFilter("keyword")}>
              {t("仅关键词文档", "Keyword-only documents")} · {keywords.length}
              <ArrowRight size={14} />
            </button>
            <button onClick={() => onFilter("excluded")}>
              {t("默认跳过", "Skipped")} · {skipped}
              <ArrowRight size={14} />
            </button>
            <button onClick={() => onFilter("empty")}>
              {t("纳入但无切片", "Included without chunks")} · {empty}
              <ArrowRight size={14} />
            </button>
          </div>
          <div className="sm-between">
            <h4>{t("检查文档", "Inspect documents")}</h4>
            <button className="sm-link" onClick={() => onFilter("all")}>
              {t("查看全部", "View all")}
              <ArrowRight size={14} />
            </button>
          </div>
          <div className="sm-list">
            {sample.map((d) => (
              <button
                key={d.path}
                className="sm-sample"
                title={d.path}
                onClick={() => onDoc(d.path)}
              >
                <FileText size={15} />
                <span>{d.title}</span>
                <small>
                  {d.chunkCount ?? "—"} {t("片", "chunks")}
                </small>
                <ArrowRight size={14} />
              </button>
            ))}
          </div>
        </>
      )}
      <small className="sm-row">
        <ShieldCheck size={14} />
        {t(
          "查看、试切和调整切片均在本机完成。",
          "Inspection, previews and chunk edits stay on this device.",
        )}
      </small>
    </div>
  );
}

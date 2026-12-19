import { ArrowRight, Database, FileText, ShieldCheck } from "lucide-react";
import { translate as t } from "../i18n";
import type { SpaceSnapshot } from "./chunkApi";
import { isKeywordOnly, pending, type Filter } from "./state";
export default function Overview({
  snapshot,
  onFilter,
  onDoc,
  onIndex,
  onRules,
  onTest,
  readOnly,
}: {
  snapshot: SpaceSnapshot;
  onFilter: (filter: Filter) => void;
  onDoc: (path: string) => void;
  onIndex: () => void;
  onRules: () => void;
  onTest: () => void;
  readOnly: boolean;
}) {
  const docs = snapshot.documents,
    included = docs.filter((d) => d.included);
  const skipped = docs.length - included.length,
    searchable = included.filter((d) => d.chunkCount > 0);
  const ready = searchable.filter(
    (d) => d.keywordState === "ready" && d.strategy !== "conflict",
  );
  const semantic = ready.filter(
    (d) => d.vectorState === "ready" && d.vectorCount > 0,
  ).length;
  const fragments = searchable.reduce((n, d) => n + d.chunkCount, 0);
  const vectors = searchable.reduce((n, d) => n + d.vectorCount, 0);
  const excluded = included.reduce((n, d) => n + d.excludedCount, 0);
  const keywords = searchable.filter(isKeywordOnly);
  const needs = included.filter(pending);
  const sample = Array.from(
    new Set([...needs, ...keywords, ...searchable, ...docs]),
  ).slice(0, 4);
  return (
    <div className="sm-stack sm-overview">
      <div className="sm-between">
        <div>
          <h3>{t("资料概览", "Index overview")}</h3>
          <small>
            {t("最近核对", "Last checked")} ·{" "}
            {new Date(snapshot.checkedAt * 1000).toLocaleString()}
          </small>
        </div>
        {!readOnly && (
          <button className="sm-btn" onClick={onIndex}>
            <Database size={15} />
            {t("资料与搜索", "Sources and search")}
          </button>
        )}
      </div>
      {docs.length > 0 && (
        <div className="sm-box sm-between">
          <div>
            <strong>
              {t(
                `${ready.length} / ${docs.length} 篇可用关键词查找`,
                `${ready.length} of ${docs.length} notes ready for keyword search`,
              )}
            </strong>
            <small>
              {semantic
                ? t(
                    `其中 ${semantic} 篇已有当前模型的向量。`,
                    `${semantic} have current embeddings.`,
                  )
                : t(
                    "不配置向量服务也能使用关键词检索。",
                    "Keyword search works without an embedding service.",
                  )}
              {docs.length > ready.length &&
                t(
                  ` 另有 ${docs.length - ready.length} 篇暂未覆盖，见下方逐篇状态。`,
                  ` ${docs.length - ready.length} not covered. Check their status below.`,
                )}
            </small>
          </div>
          <button className="sm-btn" onClick={onTest}>
            {t("试问这个空间", "Test a question")}
            <ArrowRight size={14} />
          </button>
        </div>
      )}
      <div className="sm-metrics">
        <button
          aria-label={t(
            "空间文档 " + docs.length + "，" + skipped + " 篇默认跳过",
            "Documents " + docs.length + ", " + skipped + " skipped",
          )}
          onClick={() => onFilter("all")}
        >
          <small>{t("空间文档", "Documents")}</small>
          <strong>{docs.length.toLocaleString()}</strong>
          <small>
            {skipped} {t("篇默认跳过", "skipped")}
          </small>
        </button>
        <button
          aria-label={t(
            "纳入索引 " +
              included.length +
              "，" +
              searchable.length +
              " 篇有切片",
            "Included " +
              included.length +
              ", " +
              searchable.length +
              " with chunks",
          )}
          onClick={() => onFilter("included")}
        >
          <small>{t("纳入索引", "Included")}</small>
          <strong>{included.length.toLocaleString()}</strong>
          <small>
            {searchable.length} {t("篇有切片", "with chunks")}
          </small>
        </button>
        <button
          aria-label={t(
            "索引切片 " + fragments + "，" + excluded + " 片另行排除",
            "Indexed chunks " +
              fragments +
              ", " +
              excluded +
              " additionally excluded",
          )}
          onClick={() => onFilter("all")}
        >
          <small>{t("索引切片", "Indexed chunks")}</small>
          <strong>{fragments.toLocaleString()}</strong>
          <small>
            {excluded} {t("片另行排除", "also excluded")}
          </small>
        </button>
        <button
          aria-label={t(
            "已存向量 " +
              vectors +
              "，" +
              (searchable.length - keywords.length) +
              " 篇有向量",
            "Stored vectors " +
              vectors +
              ", " +
              (searchable.length - keywords.length) +
              " documents with vectors",
          )}
          onClick={() => onFilter("vectors")}
        >
          <small>{t("已存向量", "Stored vectors")}</small>
          <strong>{vectors.toLocaleString()}</strong>
          <small>
            {searchable.length - keywords.length}{" "}
            {t("篇有向量", "with vectors")}
          </small>
        </button>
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
          <div className="sm-stack sm-box">
            <div className="sm-between">
              <h4>{t("切片覆盖", "Chunk coverage")}</h4>
              <button className="sm-link" onClick={onRules}>
                {t("试切与预览", "Preview splitting")}
                <ArrowRight size={14} />
              </button>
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
              <span>
                {t("已存向量", "Stored vectors")}{" "}
                <b>{vectors.toLocaleString()}</b>
              </span>
              <span>
                {t("仅关键词", "Keyword only")}{" "}
                <b>{Math.max(0, fragments - vectors).toLocaleString()}</b>
              </span>
            </div>
            <small>
              {t(
                "已存数量包含旧模型向量。当前模型能否使用，见逐篇向量状态。",
                "Stored counts may include old models. Check the vector status of each document for current availability.",
              )}
            </small>
          </div>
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
              {t("纳入但无切片", "Included without chunks")} ·{" "}
              {included.length - searchable.length}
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
                  {d.chunkCount} {t("片", "chunks")}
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

import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowUpRight, RefreshCw, Route } from "lucide-react";
import { translate as t } from "../i18n";
import type { LibraryDocument as Doc } from "../library";
import "./source-impacts.css";

type Impact = {
  graph: boolean;
  properties: number;
  topics: string[];
  notes: string[];
  tasks: string[];
};
type Report = {
  checked: number;
  skipped: number;
  changes: Record<string, Impact>;
};
type Props = {
  projectId: string;
  documents: Doc[];
  selected?: string[];
  paused?: boolean;
  onOpen?: (doc: Doc) => void;
  onReview?: (id: string, kind: "graph" | "properties" | "wiki") => void;
};

export default function SourceImpacts({
  projectId,
  documents,
  selected,
  paused,
  onOpen,
  onReview,
}: Props) {
  const [request, setRequest] = useState(0);
  const [result, setResult] = useState<{ key: string; report?: Report }>();
  const [limit, setLimit] = useState(6);
  const [expanded, expand] = useState<Set<string>>(new Set());
  const selection = JSON.stringify(selected ?? null);
  const key = JSON.stringify([projectId, request, selection]);
  const [folded, fold] = useState(false);
  useEffect(() => {
    if (!request || paused || folded) {
      setResult(undefined);
      if (paused) setRequest(0);
      return;
    }
    let current = true;
    setResult(undefined);
    setLimit(6);
    expand(new Set());
    invoke<Report>("source_impacts", {
      projectId,
      ...(selected ? { selected } : {}),
    })
      .then((report) => {
        if (current) setResult({ key, report });
      })
      .catch(() => {
        if (current) setResult({ key });
      });
    return () => {
      current = false;
    };
  }, [projectId, request, paused, folded, key]);
  const active = request > 0 && !paused && !folded;
  const done = active && result?.key === key;
  const report = done ? result.report : undefined;
  const docs = new Map(
    documents
      .filter((d) => d.projectId === projectId && d.status === "ready")
      .map((d) => [d.id, d]),
  );
  const names = new Map<string, number>();
  for (const d of docs.values())
    names.set(d.title, (names.get(d.title) ?? 0) + 1);
  const display = (d: Doc) =>
    names.get(d.title)! > 1 ? d.title + " · " + d.path : d.title;
  const rows = Object.entries(report?.changes ?? {}).filter(
    ([id]) => docs.has(id) && (!selected || selected.includes(id)),
  );
  const inspect = () => {
    fold(false);
    setRequest((n) => n + 1);
  };
  return (
    <section className="si-panel" aria-label={t("来源影响", "Source impact")}>
      <div className="si-head">
        <div>
          <strong>
            <Route size={16} aria-hidden />
            {t("原文变化影响了什么？", "Which references need review?")}
          </strong>
          <small>
            {selected
              ? t(
                  "在本机查找所选来源关联的内容",
                  "Find work referencing the selected sources locally",
                )
              : t(
                  "在本机检查已保存的资料和版本引用",
                  "Check saved documents and versioned references locally",
                )}
          </small>
        </div>
        <div className="si-actions">
          {active && (
            <button type="button" onClick={() => fold(true)}>
              {t("收起", "Hide")}
            </button>
          )}
          <button
            type="button"
            disabled={!!paused || (active && !done) || selected?.length === 0}
            onClick={inspect}
          >
            <RefreshCw size={14} aria-hidden />
            {active && !done
              ? t("正在检查…", "Checking…")
              : report
                ? t("重新检查", "Check again")
                : t("检查影响", "Check impact")}
          </button>
        </div>
      </div>
      {done && !report && (
        <div role="alert">
          {t("未能完成检查，请重试。", "Could not check changes. Try again.")}
        </div>
      )}
      {report && (
        <>
          <small role="status">
            {t(
              "已检查 " + report.checked + " 篇",
              "Checked " + report.checked + " documents",
            )}
            {report.skipped > 0 &&
              t(
                " · 跳过 " + report.skipped + " 篇不可用资料",
                " · Skipped " + report.skipped + " unavailable",
              )}{" "}
            ·{" "}
            {rows.length
              ? t(
                  rows.length + " 篇来源有变化",
                  rows.length === 1
                    ? "1 changed source"
                    : rows.length + " changed sources",
                )
              : t("未发现受影响的明确引用", "No affected references found")}
          </small>
          {rows.slice(0, limit).map(([id, row]) => {
            const doc = docs.get(id)!;
            const groups: [string, string[]][] = [
              [t("笔记", "Notes"), row.notes],
              [t("含任务的笔记", "Task notes"), row.tasks],
            ];
            return (
              <div key={id} className="si-changed">
                <div className="si-head">
                  <b>{display(doc)}</b>
                  {onOpen && (
                    <button type="button" onClick={() => onOpen(doc)}>
                      {t("查看原文", "Open source")} <ArrowUpRight size={14} />
                    </button>
                  )}
                </div>
                <div className="si-actions">
                  {row.graph &&
                    (onReview ? (
                      <button
                        type="button"
                        onClick={() => onReview(id, "graph")}
                      >
                        {t("核对图谱更新", "Review graph changes")}
                      </button>
                    ) : (
                      <span>{t("图谱依据需核对", "Check graph evidence")}</span>
                    ))}
                  {row.properties > 0 &&
                    (onReview ? (
                      <button
                        type="button"
                        onClick={() => onReview(id, "properties")}
                      >
                        {t("检查属性 · ", "Check properties · ")}
                        {row.properties}
                      </button>
                    ) : (
                      <span>
                        {t("受影响属性 · ", "Affected properties · ")}
                        {row.properties}
                      </span>
                    ))}
                  {row.topics.length > 0 &&
                    (onReview ? (
                      <button
                        type="button"
                        onClick={() => onReview(id, "wiki")}
                      >
                        {t("查看专题 · ", "Open topics · ")}
                        {row.topics.length}
                      </button>
                    ) : (
                      <span>{t("受影响专题", "Affected topics")}</span>
                    ))}
                </div>
                {row.topics.length > 0 && <div>{row.topics.join(" · ")}</div>}
                {groups.map(([name, ids]) => {
                  const targets = ids.flatMap(
                    (target) => docs.get(target) ?? [],
                  );
                  const group = id + "-" + name;
                  const showAll = expanded.has(group);
                  return (
                    targets.length > 0 && (
                      <div key={name} className="si-actions">
                        <small>{name}</small>
                        {(showAll ? targets : targets.slice(0, 6)).map((d) =>
                          onOpen ? (
                            <button
                              type="button"
                              key={d.id}
                              onClick={() => onOpen(d)}
                            >
                              {display(d)}
                              <ArrowUpRight size={14} />
                            </button>
                          ) : (
                            <span key={d.id}>{display(d)}</span>
                          ),
                        )}
                        {targets.length > 6 && (
                          <button
                            type="button"
                            aria-expanded={showAll}
                            onClick={() =>
                              expand((prev) => {
                                const next = new Set(prev);
                                if (showAll) next.delete(group);
                                else next.add(group);
                                return next;
                              })
                            }
                          >
                            {showAll
                              ? t("收起列表", "Show fewer")
                              : t("查看全部", "View all") +
                                " · " +
                                targets.length}
                          </button>
                        )}
                      </div>
                    )
                  );
                })}
              </div>
            );
          })}
          {rows.length > limit && (
            <button type="button" onClick={() => setLimit(limit + 10)}>
              {t("显示更多", "Show more")}
            </button>
          )}
          <small>
            {t(
              "按文档版本提示。请对照原文判断，检查不会改写笔记、专题或任务。",
              "Based on document revisions. Check the original. This review never edits notes, topics or tasks.",
            )}
          </small>
        </>
      )}
    </section>
  );
}

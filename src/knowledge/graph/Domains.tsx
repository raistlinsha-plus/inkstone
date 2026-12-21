import { useState } from "react";
import {
  BookMarked,
  BriefcaseBusiness,
  ClipboardCopy,
  ChevronDown,
  Check,
  Plus,
} from "lucide-react";
import { translate as t } from "../../i18n";
import { useGraph } from "./context";
import { additions } from "./Template";
import type { Schema } from "./model";
import "./domains.css";

import definitions from "./domains.json";
export const packs = definitions as Schema[];
export default function Domains({
  select,
}: {
  select: (type: string) => void;
}) {
  const { g, change } = useGraph();
  const [copied, report] = useState("");
  const [selected, choose] = useState<number>();
  const [added, done] = useState<number>();
  const descriptions = [
    [
      t("项目与决策", "Projects & decisions"),
      t(
        "编号、预算、进度、决策与里程碑",
        "IDs, budgets, progress and milestones",
      ),
      "# 项目：远航计划\n项目编号：PX-17\n预算：1,200元\n2026-05-01，进度：试用",
      t("PX-17 的预算是多少？", "What is the budget of PX-17?"),
    ],
    [
      t("研究与观点", "Research & claims"),
      t(
        "文献、作者、引用与观点之间的关系",
        "Papers, authors, citations and claims",
      ),
      "# 文献：阅读观察\n文献编号：REF-08\n作者：许青\n提出观点：分段复习更易记忆",
      t("REF-08 的作者是谁？", "Who is the author of REF-08?"),
    ],
  ];
  const pack = selected == null ? null : packs[selected];
  let diff: Schema | undefined;
  if (pack)
    try {
      diff = additions(g.schema, JSON.stringify(pack));
    } catch {
      diff = undefined;
    }
  return (
    <section
      className="kg-domains"
      aria-label={t("领域模板", "Domain templates")}
    >
      <h3>{t("领域模板", "Domain templates")}</h3>
      <div className="kg-domain-options">
        {descriptions.map(([name, info], i) => {
          const Icon = i === 0 ? BriefcaseBusiness : BookMarked;
          return (
            <button
              type="button"
              aria-expanded={selected === i}
              key={i}
              onClick={() => {
                report("");
                done(undefined);
                choose(selected === i ? undefined : i);
              }}
            >
              <Icon />
              <span>
                <strong>{name}</strong>
                <small>{info}</small>
              </span>
              <ChevronDown />
            </button>
          );
        })}
      </div>
      {selected != null && pack && (
        <div className="kg-pack-preview">
          <div className="kg-stack">
            <strong>{descriptions[selected][0]}</strong>
            <p>
              {t(
                "只添加缺少的定义，已有字段和笔记保持原样。示例仅供复制。",
                "Only missing definitions will be added. Notes and existing fields stay unchanged. Examples are for copying.",
              )}
            </p>
            <div className="kg-line">
              {pack.types.map((k) => (
                <span key={k} className="kg-chip">
                  {k}
                </span>
              ))}
            </div>
            {diff ? (
              <>
                <span>
                  {t("新增类型", "New types")} {diff.types.length} ·{" "}
                  {t("新增字段", "New fields")} {diff.fields.length}
                </span>
                <button
                  type="button"
                  disabled={!diff.fields.length && !diff.types.length}
                  className="kg-primary"
                  onClick={() => {
                    if (!diff) return;
                    change(
                      {
                        ...g,
                        schema: {
                          ...g.schema,
                          types: [...g.schema.types, ...diff.types],
                          fields: [...g.schema.fields, ...diff.fields],
                        },
                      },
                      t(
                        "模板已加入草稿，请保存图谱。",
                        "Template added to draft. Save your graph.",
                      ),
                    );
                    select(pack.types[0]);
                    done(selected);
                  }}
                >
                  {added === selected ||
                  (!diff.fields.length && !diff.types.length) ? (
                    <>
                      <Check />
                      {t("已在本体中", "Already included")}
                    </>
                  ) : (
                    <>
                      <Plus />
                      {t("添加到本体", "Add to schema")}
                    </>
                  )}
                </button>
              </>
            ) : (
              <p role="alert">
                {t(
                  "定义重名或超过空间限制，请检查字段。",
                  "Check for duplicate names and space limits.",
                )}
              </p>
            )}
          </div>
          <div className="kg-stack">
            <div className="kg-line">
              <small>{t("笔记示例", "Sample note")}</small>
              <button
                className="kg-right kg-link"
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      descriptions[selected][2],
                    );
                    report(t("已复制示例", "Example copied"));
                  } catch {
                    report(
                      t(
                        "请选择下方文字手动复制",
                        "Select the text below to copy it",
                      ),
                    );
                  }
                }}
              >
                <ClipboardCopy />
                {t("复制示例", "Copy example")}
              </button>
            </div>
            {copied && <small role="status">{copied}</small>}
            <pre>{descriptions[selected][2]}</pre>
            <small>{t("试着提问", "Try asking")}</small>
            <strong>{descriptions[selected][3]}</strong>
          </div>
        </div>
      )}
    </section>
  );
}

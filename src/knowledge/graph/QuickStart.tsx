import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowRight, Check, Plus, BookOpenText } from "lucide-react";
import { translate as t } from "../../i18n";
import { useGraph } from "./context";
import { packs } from "./Domains";
import { additions } from "./Template";
import "./quick-start.css";

type Demo = {
  answer: string;
  evidence: { title: string; line: number; quote: string }[];
};

export function AddTemplates() {
  const { g, change, go } = useGraph();
  const options = useMemo(
    () =>
      packs.map((p) => {
        try {
          return additions(g.schema, JSON.stringify(p));
        } catch {
          return null;
        }
      }),
    [g.schema],
  );
  const labels = [
    t("项目与决策", "Projects & decisions"),
    t("研究与观点", "Research & claims"),
  ];
  return (
    <div className="kg-line kg-shortcuts">
      {options.map((option, i) => {
        const added = option && !option.fields.length && !option.types.length;
        return (
          <button
            key={i}
            type="button"
            disabled={!!added}
            onClick={() => {
              if (!option) {
                go("schema");
                return;
              }
              change(
                {
                  ...g,
                  schema: {
                    ...g.schema,
                    types: [...g.schema.types, ...option.types],
                    fields: [...g.schema.fields, ...option.fields],
                  },
                },
                t(
                  "已补充缺少的字段，可直接提取。保存前可以撤销。",
                  "Added missing fields. Extract now or undo before saving.",
                ),
              );
            }}
          >
            {added ? <Check /> : <Plus />}
            {labels[i]}
            {!option && t(" · 检查定义", " · Check schema")}
          </button>
        );
      })}
    </div>
  );
}

export default function QuickStart() {
  const { run, alive, g, docs, go } = useGraph();
  const [example, show] = useState<{ demo: Demo; employer: boolean }>();
  function tryExample(employer: boolean) {
    run(async () => {
      const demo = await invoke<Demo>("graph_practice", { employer });
      if (alive()) show({ demo, employer });
    });
  }
  return (
    <>
      {!g.facts.length && (
        <section
          className="kg-try"
          aria-label={t("离线示例", "Offline example")}
        >
          <div className="kg-line">
            <BookOpenText />
            <strong>
              {t("先看一条有出处的答案", "See an answer with sources")}
            </strong>
            <small>
              {t("虚构笔记 · 不写入空间", "Sample notes · No changes")}
            </small>
          </div>
          <div className="kg-line">
            {[false, true].map((employer) => (
              <button
                type="button"
                key={String(employer)}
                aria-pressed={example?.employer === employer}
                onClick={() => tryExample(employer)}
              >
                {employer
                  ? t("负责人在哪工作？", "Where does the lead work?")
                  : t(
                      "北岸阅读计划的预算是多少？",
                      "What is the project's budget?",
                    )}
                <ArrowRight />
              </button>
            ))}
          </div>
          {example && (
            <div className="kg-sample" role="status">
              <strong>{example.demo.answer}</strong>
              {example.demo.evidence.map((e) => (
                <div key={e.title + e.line}>
                  <small>
                    {e.title} · {t("第 " + e.line + " 行", "Line " + e.line)}
                  </small>
                  <span>{e.quote}</span>
                </div>
              ))}
              {example.employer && (
                <small>
                  {t(
                    "示例已核实两处许青是同一人。用自己的资料时，先比对出处再关联。",
                    "Both notes in this exercise refer to the same Xu Qing. Check identities before linking your notes.",
                  )}
                </small>
              )}
              <button
                type="button"
                className="kg-link"
                onClick={() => show(undefined)}
              >
                {t("收起示例", "Hide example")}
              </button>
            </div>
          )}
        </section>
      )}
      <h3>{t("从自己的笔记开始", "Use your own notes")}</h3>
      <p>
        {!docs.size
          ? t(
              "先在此空间保存一篇 Markdown 或 TXT 笔记。",
              "Save a Markdown or TXT note in this space first.",
            )
          : t(
              "勾选笔记，点「本地提取」，再对照原句确认。全程可离线，原文有变会先预览。",
              "Select notes, extract locally and check the highlighted lines. Preview changes before updating. No model needed.",
            )}
      </p>
      <div className="kg-stack kg-helper">
        <small>
          {t(
            "活动和负责人可直接提取。要查预算或研究观点？可先添加对应字段。",
            "Events and owners are ready. For budgets or research claims, add the matching fields first.",
          )}
        </small>
        <AddTemplates />
        <details>
          <summary>
            {t("怎样写更容易识别？", "What can local rules read?")}
          </summary>
          <small>
            {t(
              "用标题写明类型和名称，每项另起一行。预算需要添加「项目与决策」。",
              "Use a type and name as a heading, then one field per line. For budgets add Projects & decisions.",
            )}
          </small>
          <pre>
            {t(
              "# 项目：北岸阅读计划\n负责人：许青\n预算：1200元\n\n# 活动：春季导览\n活动编号：YH-0505\n登记人数：33人",
              "# Project: North Shore\nOwner: Anna\nBudget: 1200元\n\n# Event: Spring tour\nEvent ID: YH-0505\nRegistrations: 33",
            )}
          </pre>
          <button
            type="button"
            className="kg-link"
            onClick={() => go("schema")}
          >
            {t("查看本体定义", "See schema")}
          </button>
        </details>
      </div>
    </>
  );
}

import { KnowledgeSelect } from "../KnowledgeSelect";
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  ArrowRight,
  Check,
  CircleAlert,
  RefreshCw,
  TableProperties,
} from "lucide-react";
import { translate as t } from "../../i18n";
import type { Field as Property, Sheet } from "../attributeModel";
import {
  fieldName,
  typeName,
  type Binding,
  type Graph,
  type Field,
} from "./model";
import { useGraph } from "./context";
import {
  classify,
  authorized,
  named,
  remember,
  restored,
  stage,
  suggest,
  withAliases,
  type Mapping,
  type Preview,
} from "./batchModel";
import { additions } from "./Template";
import packs from "./domains.json";
import "./batchMapping.css";

type Config = {
  fields: Property[];
  ids: string[];
  rev: string;
  rules: Mapping;
};
const reasonText = (): Record<string, [string, string]> => ({
  duplicate: [
    t("已存在", "Already added"),
    t(
      "原有核对决定保持不变。请到「核对」查看。",
      "Review shows the existing decision. It will stay unchanged.",
    ),
  ],
  conflict: [
    t("有冲突", "Conflict"),
    t(
      "同一主体的单值字段有不同取值。请先核实原文与已有记录。",
      "A single-value field has competing values. Compare the original lines in Review.",
    ),
  ],
  partial: [
    t("读取不全", "Partial"),
    t(
      "只读取了部分原文。请先拆分较长笔记再提取。",
      "Only part of this note was read. Split long notes before extracting.",
    ),
  ],
  stale: [
    t("已过期", "Outdated"),
    t(
      "请在属性表解锁旧值，重新提取再确认。",
      "Unlock, extract and confirm the value again in Properties.",
    ),
  ],
  source: [
    t("来源变更", "Source changed"),
    t(
      "请先到提取资料页比对变更。",
      "Compare the changes in Sources before mapping.",
    ),
  ],
  unavailable: [
    t("不可用", "Unavailable"),
    t(
      "笔记已移除或部分内容不可读取。请检查资料范围。",
      "The note or part of its contents is unavailable. Check source access.",
    ),
  ],
  unconfirmed: [
    t("待确认", "Unconfirmed"),
    t(
      "先在属性表核实原句，选择「确认并锁定」。",
      "Verify the original line in Properties and choose Confirm and lock.",
    ),
  ],
  edited: [
    t("已改写", "Edited"),
    t(
      "只复用和原文一致的提取结果。请在属性表重新确认。",
      "Only unchanged extracted values can be reused. Recheck the cell in Properties.",
    ),
  ],
  mismatch: [
    t("原句不符", "Mismatch"),
    t(
      "原值与行号无法同时核实。请重新提取。",
      "The value and line do not match. Extract the property again.",
    ),
  ],
  unit: [
    t("核对单位", "Check unit"),
    t(
      "请核对数字和定义的单位。不会自动换算。",
      "Check the number and unit. Units are never converted automatically.",
    ),
  ],
  date: [
    t("核对日期", "Check date"),
    t(
      "请检查完整日期。时态字段需要同一行的生效日期。",
      "Check the full date. Time-specific fields need an effective date on the same line.",
    ),
  ],
  anchor: [
    t("核对主体", "Check subject"),
    t(
      "请核对主体、字段和原值。建议在原文上方写明主体，如「# 项目：北岸阅读计划」。",
      "Check the entity, field and source. Use a heading such as “# Project: North Shore” above the line.",
    ),
  ],
});
const label = (f: Field) =>
  typeName(f.from) +
  " · " +
  fieldName(f) +
  (f.to ? " → " + typeName(f.to) : f.unit ? " (" + f.unit + ")" : "");
const pageSize = 50;
function scan(
  projectId: string,
  expected: string,
  g: Graph,
  c: Config,
  ids: string[],
) {
  const rules = Array.from(c.rules, ([field, target]) => ({ field, target }));
  if (!ids.length || !rules.length) return Promise.resolve<Preview[]>([]);
  const schema = withAliases(g.schema, c.fields, c.rules);
  return invoke<Preview[]>("graph_mapping", {
    projectId,
    expected,
    mappedRevision: c.rev,
    schema,
    docs: ids,
    rules,
  });
}
export default function BatchMapping({
  selection,
}: {
  selection?: ReadonlySet<string>;
}) {
  const { projectId, g, docs, go, change } = useGraph();
  const [config, set] = useState<Config>();
  const [error, fail] = useState("");
  const [round, reload] = useState(0);
  const [page, turn] = useState(0);
  const [feedback, report] = useState("");
  const [expanded, expand] = useState(false);
  useEffect(() => {
    let live = true;
    set(undefined);
    fail("");
    report("");
    turn(0);
    void invoke<{ value: Sheet; revision: string }>("attribute_sheet", {
      projectId,
    })
      .then(async ({ value, revision }) => {
        const fields = value.fields;
        const ids = Array.from(docs.keys()).filter(
          (id) =>
            (!selection?.size || selection.has(id)) &&
            fields.some((f) => {
              const cell = value.rows[id]?.cells[f.id];
              return (
                cell && !cell.rejected && (cell.accepted || cell.hits?.length)
              );
            }),
        );
        const rules = await restored(projectId, fields, g.schema);
        for (const b of g.schema.bindings ?? []) {
          if (
            fields.some((p) => p.id === b.field) &&
            g.schema.fields.some((f) => f.id === b.target)
          )
            rules.set(b.field, b.target);
        }
        if (live) {
          expand(!rules.size);
          set({ fields, ids, rev: revision, rules });
        }
      })
      .catch(() => {
        if (live)
          fail(
            t(
              "无法载入属性表，请重试。",
              "Could not load Properties. Try again.",
            ),
          );
      });
    return () => {
      live = false;
    };
  }, [projectId, g.schema, round, selection, docs]);
  function refresh() {
    reload((x) => x + 1);
  }
  const conf = config;
  const fields = conf?.fields ?? [];
  const targets = g.schema.fields;
  const matching = packs
    .map((pack) => additionsFor(g, pack))
    .map((diff) =>
      diff &&
      diff.fields.some((f) =>
        fields.some((p) => named(f, p.name) && !conf?.rules.has(p.id)),
      )
        ? diff
        : null,
    );
  return (
    <section className="kg-wrap kg-stack kg-batch">
      <div className="kg-line">
        <TableProperties />
        <h3>{t("将属性映射到图谱", "Map properties to the graph")}</h3>
        <button type="button" className="kg-right" onClick={refresh}>
          <RefreshCw />
          {t("刷新", "Refresh")}
        </button>
      </div>
      {conf && !!g.schema.bindings?.length && (
        <div className="kg-link-list">
          {g.schema.bindings.map((b) => (
            <div className="kg-line" key={b.field}>
              <strong className="kg-grow">
                {t("允许复用", "Reuse allowed")} ·{" "}
                {fields.find((p) => p.id === b.field)?.name ||
                  t("已移除的列", "Removed column")}{" "}
                →{" "}
                {targets.find((f) => f.id === b.target)
                  ? label(targets.find((f) => f.id === b.target)!)
                  : t("已移除的字段", "Removed field")}
              </strong>
              <button
                type="button"
                onClick={() => {
                  const restored = new Set(
                    g.reused?.filter((id) =>
                      g.facts.some(
                        (f) => f.id === id && f.predicate === b.target,
                      ),
                    ),
                  );
                  change(
                    {
                      ...g,
                      schema: {
                        ...g.schema,
                        bindings: g.schema.bindings?.filter((v) => v !== b),
                      },
                      facts: g.facts.map((f) =>
                        restored.has(f.id) && f.status === "accepted"
                          ? { ...f, status: "pending" }
                          : f,
                      ),
                      reused: g.reused?.filter((id) => !restored.has(id)),
                    },
                    t(
                      "保存后停止复用。以前已保存的核对记录会保留。",
                      "Save to stop reuse. Saved reviews will be kept.",
                    ),
                  );
                }}
              >
                {t("停止复用", "Stop reuse")}
              </button>
            </div>
          ))}
        </div>
      )}
      {error ? (
        <p role="alert">{error}</p>
      ) : !conf ? (
        <p role="status">{t("正在读取本空间的属性…", "Loading properties…")}</p>
      ) : !fields.length || !conf.ids.length ? (
        <div className="kg-paper kg-stack">
          <strong>
            {t("先从笔记里提取属性", "Start with properties from your notes")}
          </strong>
          <p>
            {t(
              "在空间的文档列表勾选笔记，点「提取属性」。核对原句并锁定值，再回到这里。",
              "Select notes in the space and choose Extract properties. Check each source and lock the values before mapping.",
            )}
          </p>
          <button type="button" onClick={() => go("sources")}>
            {t("也可以直接从笔记提取", "Or extract directly from notes")}
            <ArrowRight />
          </button>
        </div>
      ) : (
        <>
          <small>
            {t(
              "只复用已锁定且与原文相符的值。按笔记标题或正文中的主体定位，不自动合并同名对象。",
              "Only verified, locked values are reused. Source headings identify entities. Namesakes stay separate.",
            )}
          </small>
          {matching.map(
            (diff, i) =>
              diff && (
                <div key={i} className="kg-line kg-paper">
                  <span className="kg-grow">
                    {diff.fields
                      .filter((f) => fields.some((p) => named(f, p.name)))
                      .map(fieldName)
                      .join(" · ")}{" "}
                    {t("可从模板补充。", "can be added from a template.")}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      // Apply only additive schema changes and preserve every existing definition.
                      change({
                        ...g,
                        schema: {
                          ...g.schema,
                          types: [...g.schema.types, ...diff.types],
                          fields: [...targets, ...diff.fields],
                        },
                      });
                    }}
                  >
                    {i === 0
                      ? t("添加项目与决策模板", "Add Projects & decisions")
                      : t("添加研究与观点模板", "Add Research & claims")}
                  </button>
                </div>
              ),
          )}
          <details
            className="kg-map-rules"
            open={expanded}
            onToggle={(e) => expand(e.currentTarget.open)}
          >
            <summary>
              {t("字段对应", "Field mapping")} · {conf.rules.size} /{" "}
              {fields.length}
            </summary>
            <div className="kg-stack">
              {fields.map((p) => {
                const field = targets.find(
                  (f) => f.id === conf.rules.get(p.id),
                );
                return (
                  <div className="kg-map-rule" key={p.id}>
                    <strong>{p.name}</strong>
                    <KnowledgeSelect
                      aria-label={
                        p.name + " · " + t("目标字段", "Target field")
                      }
                      value={field?.id ?? ""}
                      onChange={(e) => {
                        const rules = new Map(conf.rules);
                        if (e.target.value) rules.set(p.id, e.target.value);
                        else rules.delete(p.id);
                        set({ ...conf, rules });
                        report("");
                      }}
                    >
                      <option value="">
                        {t("跳过这一列", "Skip this column")}
                      </option>
                      {targets.map((f) => (
                        <option key={f.id} value={f.id}>
                          {label(f)}
                        </option>
                      ))}
                    </KnowledgeSelect>
                    {field && !named(field, p.name) && (
                      <small className="kg-caution">
                        {t(
                          "加入时将此列名添加为图谱字段别称，今后提取也会识别。",
                          "Adding a value also adds this column name as a field alias for future extraction.",
                        )}
                      </small>
                    )}
                  </div>
                );
              })}
              <div className="kg-line">
                <button
                  type="button"
                  onClick={() => {
                    set({ ...conf, rules: suggest(fields, g.schema) });
                    report("");
                  }}
                >
                  {t("按名称匹配", "Match by name")}
                </button>
                <button type="button" onClick={() => go("schema")}>
                  {t("编辑本体定义", "Edit schema")}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await remember(
                        projectId,
                        fields,
                        withAliases(g.schema, fields, conf.rules),
                        conf.rules,
                      );
                      report(
                        t(
                          "已在本机记住此空间的字段对应。",
                          "Field choices saved locally for this space.",
                        ),
                      );
                    } catch {
                      report(
                        t(
                          "无法记住设置，仍可本次使用。",
                          "Could not remember these settings. You can still use them now.",
                        ),
                      );
                    }
                  }}
                >
                  {t("记住此空间的对应", "Remember for this space")}
                </button>
                {feedback && <small role="status">{feedback}</small>}
              </div>
            </div>
          </details>
          {conf.rules.size > 0 && (
            <>
              {conf.ids.length > pageSize && (
                <div className="kg-line">
                  <button
                    type="button"
                    disabled={!page}
                    onClick={() => turn(page - 1)}
                  >
                    {t("上一批", "Previous")}
                  </button>
                  <small>
                    {page * pageSize + 1}–
                    {Math.min(conf.ids.length, (page + 1) * pageSize)} /{" "}
                    {conf.ids.length} {t("篇笔记", "notes")}
                  </small>
                  <button
                    type="button"
                    disabled={(page + 1) * pageSize >= conf.ids.length}
                    onClick={() => turn(page + 1)}
                  >
                    {t("下一批", "Next")}
                  </button>
                </div>
              )}
              <Rows
                key={round + "-" + page}
                config={conf}
                page={page}
                refresh={refresh}
              />
            </>
          )}
        </>
      )}
    </section>
  );
}
function additionsFor(g: Graph, pack: unknown) {
  try {
    return additions(g.schema, JSON.stringify(pack));
  } catch {
    return undefined;
  }
}
function Rows({
  config: c,
  page,
  refresh,
}: {
  config: Config;
  page: number;
  refresh: () => void;
}) {
  const {
    g,
    stale,
    projectId,
    revision,
    docs,
    go,
    run,
    change,
    alive,
    fields,
    open,
  } = useGraph();
  const ids = useMemo(
    () => c.ids.slice(page * pageSize, (page + 1) * pageSize),
    [c, page],
  );
  const [data, publish] = useState<{ g: Graph; c: Config; rows: Preview[] }>();
  const [error, fail] = useState("");
  const [selected, choose] = useState(new Set<string>());
  const [filter, show] = useState("all");
  const [index, focus] = useState(0);
  const [limit, more] = useState(50);
  const epoch = useRef(0);
  useEffect(() => {
    let live = true;
    publish(undefined);
    fail("");
    show("all");
    more(50);
    void Promise.resolve()
      .then(() => scan(projectId, revision, g, c, ids))
      .then((items) => {
        if (!live) return;
        const rows = classify(g, stale, items);
        const ok = rows.filter((r) => !r.reason && r.fact);
        choose(new Set(ok.map((r) => r.fact!.id)));
        focus(Math.max(0, rows.indexOf(ok[0])));
        publish({ g, c, rows });
      })
      .catch((e) => {
        if (live) fail(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
      ++epoch.current;
    };
  }, [c, ids, projectId, revision, g, stale]);
  if (error)
    return (
      <div className="kg-alert" role="alert">
        {error}
      </div>
    );
  if (!data || data.g !== g || data.c !== c)
    return (
      <small role="status">
        {t("正在本机比对原句…", "Checking source lines locally…")}
      </small>
    );
  const rows = data.rows;
  if (!rows.length)
    return (
      <p>
        {t(
          "这些列还没有提取值，请调整字段对应或先提取属性。",
          "No extracted values in these columns. Adjust the mapping or extract properties first.",
        )}
      </p>
    );
  const reasons = reasonText();
  const ok = rows.filter((r) => !r.reason && r.fact);
  const onPage = rows
    .map((row, i) => ({ row, i }))
    .filter(
      ({ row }) =>
        filter === "all" || Boolean(row.reason) === (filter === "excluded"),
    );
  const visible = onPage.slice(0, limit);
  const current = visible.find((v) => v.i === index) ?? visible[0];
  const toggle = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    choose(next);
  };
  function queue() {
    const at = epoch.current;
    const picks = ok.filter((r) => selected.has(r.fact!.id));
    const keep = new Set(picks.map((r) => r.doc));
    run(async () => {
      try {
        const current = classify(
          g,
          stale,
          await scan(projectId, revision, g, c, Array.from(keep)),
        );
        if (!alive() || epoch.current !== at) return;
        const pending = current.filter(
          (r) => !r.reason && r.fact && selected.has(r.fact.id),
        );
        if (pending.length !== picks.length) {
          throw Error(
            t(
              "原文或访问权限已变化，请刷新后核对。",
              "Source or access changed. Refresh to check again.",
            ),
          );
        }
        const used = new Map(pending.map((r) => [r.field, r.fact!.predicate]));
        const draft = stage(
          g,
          pending,
          withAliases(g.schema, c.fields, used),
          c.rev,
        );
        if (draft === g) {
          refresh();
          return;
        }
        go("review");
        change(
          draft,
          reusable
            ? t(
                "沿用 " +
                  reusable +
                  " 条，另有 " +
                  (pending.length - reusable) +
                  " 条待核对。请保存图谱。",
                "Reused " +
                  reusable +
                  " · " +
                  (pending.length - reusable) +
                  " to review. Save the graph.",
              )
            : t(
                "已加入待核对 · " + pending.length + " 条。确认后请保存图谱。",
                pending.length +
                  " added to Review. Confirm, then save the graph.",
              ),
        );
      } catch (e) {
        if (!alive() || epoch.current !== at) return;
        publish(undefined);
        fail(e instanceof Error ? e.message : String(e));
      }
    });
  }
  function detail(row: Preview) {
    const target = fields.get(c.rules.get(row.field) ?? "");
    const source = docs.get(row.doc);
    return (
      <aside
        className="kg-map-proof kg-stack"
        aria-label={t("核对原句", "Source details")}
      >
        <h3>{t("核对原句", "Check the source")}</h3>
        {row.quote && (
          <div className="kg-stack">
            <small>
              {docs.get(row.doc)?.title} ·{" "}
              {t("第 " + row.line + " 行", "Line " + row.line)}
            </small>
            <blockquote>{row.quote}</blockquote>
            {source && row.fact && (
              <button
                type="button"
                className="kg-link"
                onClick={() => open(source, row.fact!)}
              >
                {t("打开原文", "Open note")}
                <ArrowRight />
              </button>
            )}
          </div>
        )}
        {target && (
          <div>
            <small>{label(target)}</small>
            <strong>
              {row.subject?.name} {row.value && " → " + row.value}
            </strong>
          </div>
        )}
        {row.reason ? (
          <>
            <p>{reasons[row.reason]?.[1]}</p>
            {["conflict", "duplicate"].includes(row.reason) ? (
              <button type="button" onClick={() => go("review")}>
                {t("查看核对记录", "See reviews")}
              </button>
            ) : row.reason === "source" ? (
              <button type="button" onClick={() => go("sources")}>
                {t("比对来源", "Compare sources")}
              </button>
            ) : (
              ["unit", "date", "anchor"].includes(row.reason) && (
                <button type="button" onClick={() => go("schema")}>
                  {t("查看字段定义", "Check schema")}
                </button>
              )
            )}
          </>
        ) : (
          <small>
            {authorized(g.schema, row)
              ? t(
                  "编号和原句已核实。加入后保存即可，无需重复确认。",
                  "ID and source verified. Add and save without reviewing twice.",
                )
              : row.binding &&
                  g.schema.bindings?.some(
                    (b) => b.digest === row.binding?.digest,
                  )
                ? t(
                    "未找到唯一编号或明确的本地单值，仍需核对。",
                    "A unique ID or single local value is missing. Review required.",
                  )
                : t(
                    "属性值已锁定，原句核对通过。加入后还需确认并保存图谱。",
                    "Locked value matches the source. Review and save after adding it.",
                  )}
          </small>
        )}
      </aside>
    );
  }
  const hidden = rows.length - ok.length;
  const reusable = ok.filter(
    (r) => authorized(g.schema, r) && selected.has(r.fact!.id),
  ).length;
  const offers = new Map<string, Binding>();
  for (const r of rows) {
    if (
      r.binding &&
      r.local &&
      (!r.reason || r.reason === "duplicate") &&
      !g.schema.bindings?.some((b) => b.digest === r.binding!.digest)
    )
      offers.set(r.field, r.binding);
  }
  function approve(b: Binding) {
    if (g.mappedRevision && c.rev !== g.mappedRevision) {
      fail(
        t(
          "属性表已变化，请撤销旧映射再重试。",
          "Properties changed. Undo the earlier mapping first.",
        ),
      );
      return;
    }
    const schema = withAliases(
      g.schema,
      c.fields,
      new Map([[b.field, b.target]]),
    );
    change(
      {
        ...g,
        mappedRevision: c.rev,
        schema: { ...schema, bindings: [...(schema.bindings ?? []), b] },
      },
      t(
        "已允许复用，保存图谱后对本空间生效。",
        "Reuse approved. Save the graph to apply in this space.",
      ),
    );
  }
  return (
    <>
      {!!offers.size && (
        <details className="kg-link-list" open={offers.size <= 2}>
          <summary>
            {t("减少重复核对", "Avoid repeat reviews")} · {offers.size}
          </summary>
          <small>
            {t(
              "仅复用本机提取、已锁定且有唯一编号与原句的单值。原文改值时仍由你确认。",
              "Only locked local values with unique IDs and matching quotes qualify. Changed values still need review.",
            )}
          </small>
          {Array.from(offers.values()).map((b) => {
            const blocked = g.schema.bindings?.some(
              (other) => other.field === b.field || other.target === b.target,
            );
            const field = fields.get(b.target);
            return (
              <div key={b.field} className="kg-line">
                <strong className="kg-grow">
                  {c.fields.find((p) => p.id === b.field)?.name} →{" "}
                  {field && label(field)}
                </strong>
                {blocked ? (
                  <small>
                    {t(
                      "定义已变或已有对应，先停止旧复用。",
                      "Definition changed or already linked. Stop the previous link first.",
                    )}
                  </small>
                ) : (
                  <button type="button" onClick={() => approve(b)}>
                    {t("允许复用此列", "Allow column reuse")}
                  </button>
                )}
              </div>
            );
          })}
        </details>
      )}
      <div className="kg-line kg-map-actions">
        {(
          [
            ["all", t("全部", "All"), rows.length],
            ["ready", t("可加入", "Ready"), ok.length],
            ["excluded", t("已排除", "Excluded"), hidden],
          ] as const
        ).map(([key, title, n]) => (
          <button
            key={key}
            type="button"
            disabled={!n}
            aria-pressed={filter === key}
            className="kg-link"
            onClick={() => {
              show(key);
              focus(-1);
              more(50);
            }}
          >
            {title} · {n}
          </button>
        ))}
        {filter === "excluded" ? (
          !!ok.length && (
            <button
              type="button"
              className="kg-right"
              onClick={() => {
                show("ready");
                focus(-1);
                more(50);
              }}
            >
              {t("查看可加入项", "Show eligible values")}
              <ArrowRight />
            </button>
          )
        ) : (
          <button
            type="button"
            className="kg-primary kg-right"
            disabled={!selected.size}
            onClick={queue}
          >
            {reusable === selected.size && reusable > 0
              ? t("沿用已核对值", "Reuse confirmed values")
              : reusable
                ? t("加入并复用", "Add and reuse")
                : t("加入待核对", "Add to review")}{" "}
            · {selected.size}
            <ArrowRight />
          </button>
        )}
      </div>
      <div className="kg-map-layout">
        <div className="kg-map-list">
          <div className="kg-map-row kg-map-head">
            <input
              type="checkbox"
              aria-label={t(
                "全选本批可加入项",
                "Select all eligible values in this batch",
              )}
              disabled={!ok.length || filter === "excluded"}
              checked={
                filter !== "excluded" &&
                ok.length > 0 &&
                selected.size === ok.length
              }
              ref={(el) => {
                if (el)
                  el.indeterminate =
                    filter !== "excluded" &&
                    selected.size > 0 &&
                    selected.size < ok.length;
              }}
              onChange={(e) =>
                choose(
                  new Set(e.target.checked ? ok.map((r) => r.fact!.id) : []),
                )
              }
            />
            <div>
              <span>{t("主体与来源", "Entity & note")}</span>
              <span>{t("目标字段", "Target")}</span>
              <span>{t("属性值", "Value")}</span>
              <span>{t("状态", "State")}</span>
            </div>
          </div>
          {visible.map(({ row: r, i }) => {
            const name =
              r.reason === "unavailable"
                ? t("来源不可读", "Source unavailable")
                : docs.get(r.doc)?.title;
            const target = fields.get(c.rules.get(r.field) ?? "");
            const active = i === current?.i;
            return (
              <div className="kg-map-item" key={i}>
                <div className={"kg-map-row" + (active ? " selected" : "")}>
                  <input
                    type="checkbox"
                    aria-label={[name, fieldName(target), r.value].join(" · ")}
                    disabled={!!r.reason || !r.fact}
                    checked={!r.reason && !!r.fact && selected.has(r.fact.id)}
                    onChange={() => {
                      focus(i);
                      if (r.fact) toggle(r.fact.id);
                    }}
                  />
                  <button
                    type="button"
                    className="kg-map-cell"
                    aria-pressed={active}
                    onClick={() => focus(i)}
                  >
                    <span>
                      <strong>{r.subject?.name}</strong>
                      <small>{name}</small>
                    </span>
                    <span>{target ? fieldName(target) : "—"}</span>
                    <span>{r.value || "—"}</span>
                    <span
                      className={
                        !r.reason
                          ? "ready"
                          : r.reason === "duplicate"
                            ? ""
                            : "kg-caution"
                      }
                    >
                      {!r.reason ? <Check /> : <CircleAlert />}
                      {r.reason
                        ? reasons[r.reason]?.[0]
                        : authorized(g.schema, r)
                          ? t("可复用", "Reusable")
                          : t("可加入", "Ready")}
                    </span>
                  </button>
                </div>
                {active && <div className="kg-map-inline">{detail(r)}</div>}
              </div>
            );
          })}
          {onPage.length > visible.length && (
            <button
              type="button"
              className="kg-link"
              onClick={() => more(limit + 50)}
            >
              {t("再看 50 条", "Show 50 more")}
            </button>
          )}
        </div>
        {current && detail(current.row)}
      </div>
    </>
  );
}

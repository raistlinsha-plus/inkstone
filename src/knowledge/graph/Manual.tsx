import { KnowledgeSelect } from "../KnowledgeSelect";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { translate as t } from "../../i18n";
import type { Sheet } from "../attributeModel";
import { countable } from "../attributeModel";
import {
  type Entity,
  type Input,
  type Fact,
  newId,
  display,
  fieldName,
  typeName,
  combine,
} from "./model";
import { useGraph } from "./context";

// Keep number boundaries and units consistent with graph/validate.rs.
function numberIn(quote: string, raw: string, count: boolean) {
  let at = quote.indexOf(raw);
  while (at >= 0) {
    const before = quote.slice(0, at);
    const after = quote.slice(at + raw.length).trimStart();
    if (
      !/(?:[a-zA-Z0-9_−.+-]|\d[,，])$/.test(before) &&
      !/^[.,，]\d/.test(after) &&
      ((count && after.startsWith("人")) ||
        /^(?:$|[。，、；：！？）)\]】|.,;:!?*”"])/.test(after))
    )
      return true;
    at = quote.indexOf(raw, at + 1);
  }
  return false;
}
// Convert the literal, not an IEEE-754 approximation. Mirror graph/notation.rs.
function yuan(raw: string) {
  if (raw.length > 256) return "";
  const tenThousand = raw.endsWith("万元");
  const digits = tenThousand
    ? raw.slice(0, -2).trim()
    : raw.endsWith("元")
      ? raw.slice(0, -1).trim()
      : raw.startsWith("CNY ")
        ? raw.slice(4).trim()
        : "";
  if (!/^-?(?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(digits))
    return "";
  const compact = digits.replaceAll(",", "");
  const [whole, fraction = ""] = compact.replace(/^-/, "").split(".");
  const places = tenThousand ? 6 : 2;
  if (/[1-9]/.test(fraction.slice(places))) return "";
  const fen = BigInt(whole + fraction.slice(0, places).padEnd(places, "0"));
  if (fen * 10_000n > (1n << 127n) - 1n) return "";
  // Preserve the original formatting for historical yuan entries.
  if (!tenThousand && raw.endsWith("元")) return compact;
  const rest = (fen % 100n).toString().padStart(2, "0").replace(/0+$/, "");
  return (
    (compact.startsWith("-") && fen ? "-" : "") +
    (fen / 100n).toString() +
    (rest ? "." + rest : "")
  );
}

export function normalizeValue(
  raw: string,
  field: { id: string; kind: string; unit: string },
  quote?: string,
) {
  const v = raw.trim();
  if (field.kind === "number") {
    if (field.unit === "元") {
      const value = yuan(v);
      return value && (quote === undefined || numberIn(quote, v, false))
        ? value
        : "";
    }
    const count =
      ["registered", "capacity"].includes(field.id) && field.unit === "人";
    if (!count && field.unit && !v.endsWith(field.unit)) return "";
    const digits = count
      ? v.replace(/\s*人次?$/, "")
      : field.unit
        ? v.slice(0, -field.unit.length).trim()
        : v;
    const compact = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(digits)
      ? digits.replaceAll(",", "")
      : digits;
    const numeric = count ? /^\d+$/ : /^-?\d+(?:\.\d+)?$/;
    if (!numeric.test(compact) || !Number.isFinite(Number(compact))) return "";
    if (quote !== undefined && !numberIn(quote, count ? digits : v, count))
      return "";
    return compact;
  }
  if (field.kind === "date") {
    const parts =
      v.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日$/) ??
      v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) ??
      v.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
    if (!parts || Number(parts[1]) === 0) return "";
    const iso =
      parts[1] +
      "-" +
      parts[2].padStart(2, "0") +
      "-" +
      parts[3].padStart(2, "0");
    const dt = new Date(iso + "T00:00:00Z");
    return !isNaN(dt.getTime()) && dt.toISOString().startsWith(iso) ? iso : "";
  }
  return v;
}
export default function Manual({
  subject,
  done,
}: {
  subject: Entity;
  done: () => void;
}) {
  const { g, docs, projectId, change, run, alive, stale, notify } = useGraph();
  const fields = g.schema.fields.filter((f) => f.from === subject.kind);
  const [key, setKey] = useState(fields[0]?.id || ""),
    [doc, setDoc] = useState("");
  const [lines, read] = useState<Input>(),
    [n, line] = useState(0),
    [query, find] = useState("");
  const [date, scope] = useState(""),
    [value, fill] = useState(""),
    [object, link] = useState("");
  const [hits, present] =
    useState<{ label: string; line: number; value: string }[]>();
  const [sheetRevision, setSheetRevision] = useState<string>();
  const [method, setMethod] = useState<Fact["method"]>("manual");
  const field = fields.find((f) => f.id === key),
    relation = field?.kind === "relation";
  const entities = g.entities.filter(
    (e) => e.id !== subject.id && e.kind === field?.to,
  );
  const body = lines?.text.split(/\r?\n/) ?? [],
    quote = body[n - 1] || "";
  const old = g.sources.find((s) => s.doc === doc);
  const other = entities.find((e) => e.id === object);
  const normalized = field ? normalizeValue(value, field, quote) : "";
  const dateOk = date
    ? normalizeValue(date, { id: "date", kind: "date", unit: "" }) === date
    : field?.id !== "duty" && !field?.temporal;
  const match = other
    ? [other.name, ...other.aliases].some((a) => quote.includes(a))
    : !!normalized && quote.includes(value.trim());
  function preview(id: string) {
    setDoc(id);
    read(undefined);
    line(0);
    fill("");
    present(undefined);
    find("");
    link("");
    scope("");
    setMethod("manual");
    if (!id) return;
    run(async () => {
      const input = await invoke<Input>("graph_source", {
        projectId,
        id,
        local: true,
      });
      if (alive()) read(input);
    });
  }
  function properties(input: Input) {
    run(async () => {
      const { value: sheet, revision } = await invoke<{
        value: Sheet;
        revision: string;
      }>("attribute_sheet", { projectId });
      if (!alive()) return;
      if (g.mappedRevision && g.mappedRevision !== revision)
        throw Error(
          t(
            "属性表已变化，请先撤销旧的映射。",
            "Properties changed. Undo the previous mapping first.",
          ),
        );
      setSheetRevision(revision);
      if (method === "sheet") {
        fill("");
        line(0);
        setMethod("manual");
      }
      const row = sheet.rows[input.doc];
      present(
        sheet.fields.flatMap((f) => {
          const c = row?.cells[f.id];
          if (
            !c?.locked ||
            (c.origin !== "local" && c.origin !== "ai") ||
            row.hash !== input.hash ||
            input.partial ||
            c.hits.some(
              (h) =>
                h.field !== f.id ||
                !h.value.trim() ||
                !body[h.line - 1]?.includes(h.value),
            ) ||
            !countable(c, input.hash) ||
            row.partial !== false ||
            c.accepted !== c.hits.map((h) => h.value).join("、")
          )
            return [];
          return c.hits
            .filter((h) => body[h.line - 1]?.includes(h.value))
            .map((h) => ({ label: f.name, value: h.value, line: h.line }));
        }),
      );
    });
  }
  function add(input: Input) {
    if (!field || !match || !dateOk) return;
    const target = relation
      ? (other ?? {
          id: newId(),
          name: value.trim(),
          kind: field.to,
          aliases: [],
        })
      : undefined;
    const fact: Fact = {
      id: newId(),
      subject: subject.id,
      predicate: field.id,
      value: relation ? "" : normalized,
      object: target?.id ?? "",
      doc: input.doc,
      hash: input.hash,
      quote,
      line: n,
      date,
      status: "pending",
      method,
    };
    const next = combine(
      g,
      { doc: input.doc, hash: input.hash, partial: old ? old.partial : true },
      {
        entities: !other && target ? [target] : [],
        facts: [fact],
        partial: false,
      },
    );
    if (next.facts.length === g.facts.length) {
      notify(
        t(
          "此来源中已有完全相同的记录，请查看核对列表。",
          "This fact already exists. Check the review list.",
        ),
      );
      return;
    }
    change(
      method === "sheet" ? { ...next, mappedRevision: sheetRevision } : next,
      t("已添加候选，请核对来源。", "Candidate added. Check the source."),
    );
    done();
  }
  return (
    <section className="kg-stack kg-paper">
      <h3>{t("从原文添加属性或关系", "Add a sourced property or relation")}</h3>
      {!fields.length && (
        <p>
          {t(
            "请在本体定义中为此类型添加字段。",
            "Define a field for this type first.",
          )}
        </p>
      )}
      <label>
        {t("字段", "Field")}
        <KnowledgeSelect
          value={key}
          onChange={(e) => {
            setKey(e.target.value);
            link("");
            fill("");
            setMethod("manual");
          }}
        >
          {fields.map((f) => (
            <option key={f.id} value={f.id}>
              {fieldName(f)} {f.to ? "→ " + typeName(f.to) : f.unit}
            </option>
          ))}
        </KnowledgeSelect>
      </label>
      <label>
        {t("选择已保存的来源", "Saved source")}
        <KnowledgeSelect value={doc} onChange={(e) => preview(e.target.value)}>
          <option value="">{t("选择笔记", "Select note")}</option>
          {Array.from(docs.values()).map((d) => (
            <option key={d.id} value={d.id}>
              {d.title}
            </option>
          ))}
        </KnowledgeSelect>
      </label>
      {lines &&
        field &&
        (stale.has(doc) || (old && old.hash !== lines.hash) ? (
          <div className="kg-alert">
            {t(
              "此来源已变更，请在提取资料中重新核对。",
              "Source changed. Re-extract it in Sources.",
            )}
          </div>
        ) : (
          <>
            <button type="button" onClick={() => properties(lines)}>
              {t("从属性表中映射已核对的值", "Map a verified property")}
            </button>
            {hits && !hits.length && (
              <small>
                {t(
                  "没有与当前原文逐字相符的已确认值。",
                  "No confirmed values matching this revision.",
                )}
              </small>
            )}
            {!!hits?.length && (
              <small>
                {t(
                  "点击一行，将属性表字段映射到当前字段。请比对原句中的主体和字段含义。",
                  "Choose a row to map a property to the selected field. Check the subject and meaning in the source.",
                )}
              </small>
            )}
            {hits?.map((h, i) => (
              <button
                type="button"
                className="kg-entry"
                key={i}
                onClick={() => {
                  line(h.line);
                  fill(h.value);
                  link("");
                  setMethod("sheet");
                }}
              >
                {h.label} · {h.value} → {fieldName(field)}
              </button>
            ))}
            <input
              type="search"
              placeholder={t("筛选原文行", "Find source lines")}
              aria-label={t("筛选原文行", "Find source lines")}
              value={query}
              onChange={(e) => find(e.target.value)}
            />
            <div className="kg-scroll">
              {body.map((s, i) =>
                s.trim() && s.includes(query) && s.length <= 1024 ? (
                  <button
                    key={i}
                    type="button"
                    className="kg-entry"
                    aria-pressed={i + 1 === n}
                    onClick={() => {
                      line(i + 1);
                      setMethod("manual");
                    }}
                  >
                    <small>{i + 1}</small>
                    {s}
                  </button>
                ) : null,
              )}
            </div>
            {lines.partial && (
              <small>{t("仅显示预览范围", "Preview is partial")}</small>
            )}
            {n > 0 && (
              <blockquote>
                {n} · {quote}
              </blockquote>
            )}
            {relation && (
              <label>
                {t("关系指向", "Target")}
                <KnowledgeSelect
                  value={object}
                  onChange={(e) => {
                    link(e.target.value);
                    setMethod("manual");
                  }}
                >
                  <option value="">
                    {t("以原文称呼新建主体", "Create entity from source name")}
                  </option>
                  {entities.map((e) => (
                    <option value={e.id} key={e.id}>
                      {display(e)}
                    </option>
                  ))}
                </KnowledgeSelect>
              </label>
            )}
            {!other && (
              <label>
                {relation
                  ? t("目标的原文称呼", "Target name in source")
                  : t("逐字原值", "Exact source value")}
                <input
                  maxLength={128}
                  value={value}
                  onChange={(e) => {
                    fill(e.target.value);
                    setMethod("manual");
                  }}
                />
              </label>
            )}
            <label>
              {field.id === "duty"
                ? t("值班日期", "Duty date")
                : field.temporal
                  ? t("适用日（必填）", "Effective day (required)")
                  : t("适用日（可选）", "Effective day (optional)")}
              <input
                type="date"
                value={date}
                onChange={(e) => scope(e.target.value)}
              />
            </label>
            {field.kind === "number" && field.unit === "元" ? (
              <small aria-live="polite">
                {match
                  ? value.trim() + " → " + normalized + " 元"
                  : t(
                      "照原文填写，如 750 元、0.075 万元或 CNY 750。换算到分，不四舍五入。",
                      "Use the exact source text, e.g. 750 元, 0.075 万元 or CNY 750. No rounding to cents.",
                    )}
              </small>
            ) : (
              field.kind === "number" && (
                <small>
                  {t(
                    "按原文填写数字和定义的单位。登记人数、报名名额可填 30、30人或 30人次。",
                    "Enter the exact number with its defined unit. For registrations and capacity use 30, 30人 or 30人次.",
                  )}
                </small>
              )
            )}
            {field.kind === "date" && (
              <small>
                {t(
                  "填写原文中的完整日期，如 2026年4月8日。",
                  "Use the full date from the source, e.g. 2026-04-08.",
                )}
              </small>
            )}
            {!match && (
              <small>
                {t(
                  "请选择原文行，并核对值或目标名称是否在该行。",
                  "Select a line containing the exact value or target name.",
                )}
              </small>
            )}
            {match && (
              <div className="kg-decision">
                <strong>
                  {subject.name} → {fieldName(field)} → {other?.name || value}
                </strong>
                <small>
                  {t(
                    "保存时会核对主体、字段与原值。缺少原文支持时仅保留为人工判断，不计入图谱回答。",
                    "Saving checks the entity, field and value. Unsupported entries are retained as personal judgments and excluded from graph answers.",
                  )}
                </small>
              </div>
            )}
            <small>
              {t(
                "手动选行只覆盖部分资料。保存前请核对主体、日期及关系方向。",
                "Manual selection covers only part of the source. Check the subject, date and direction before saving.",
              )}
            </small>
            <button
              type="button"
              disabled={!match || !dateOk}
              className="kg-primary"
              onClick={() => add(lines)}
            >
              {t("添加候选", "Add candidate")}
            </button>
          </>
        ))}
      <button type="button" onClick={done}>
        {t("返回", "Back")}
      </button>
    </section>
  );
}

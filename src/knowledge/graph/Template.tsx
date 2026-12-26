import { useState } from "react";
import { translate as t } from "../../i18n";
import type { Field, Schema } from "./model";
import { useGraph } from "./context";

function validText(s: unknown, max = 256, optional = false): s is string {
  return (
    typeof s === "string" &&
    s.length <= max &&
    (optional || !!s.trim()) &&
    s === s.trim() &&
    !/[\x00-\x1f]/.test(s)
  );
}
// A template is additive. Ignore existing IDs and names, and never import data rows.
type Skipped={name:string; reason:string; target?:Field};
export function additions(schema: Schema, raw: string, skipped?:Skipped[]): Schema {
  const invalid = () =>
    Error(
      t(
        "模板格式无效，请核对类型、字段和取值范围。",
        "Invalid template. Check types, fields and limits.",
      ),
    );
  if (raw.length > 200000) throw invalid();
  const data = JSON.parse(raw);
  if (
    !data ||
    !Array.isArray(data.types) ||
    !Array.isArray(data.fields) ||
    data.types.length > 128 ||
    data.fields.length > 512
  )
    throw invalid();
  const extra: Schema = { types: [], fields: [] };
  const all = new Set(schema.types),
    folded = new Set(schema.types.map((k) => k.toLowerCase()));
  for (const type of data.types) {
    if (!validText(type)) throw invalid();
    if (all.has(type)) {
      skipped?.push({name:type,reason:t("已有同名类型","Type already exists")});
      continue;
    }
    if (folded.has(type.toLowerCase())) throw invalid();
    all.add(type);
    folded.add(type.toLowerCase());
    extra.types.push(type);
  }
  for (const f of data.fields) {
    if (
      !f ||
      !validText(f.id) ||
      !validText(f.name) ||
      !all.has(f.from) ||
      !["text", "number", "date", "relation"].includes(f.kind) ||
      !validText(f.unit, 64, true) ||
      !validText(f.inverse, 256, true) ||
      !validText(f.to, 256, true) ||
      (f.aliases !== undefined &&
        (!Array.isArray(f.aliases) ||
          f.aliases.length > 32 ||
          f.aliases.some((a: unknown) => !validText(a)))) ||
      (f.identity !== undefined && typeof f.identity !== "boolean") ||
      (f.temporal !== undefined && typeof f.temporal !== "boolean") ||
      (f.identity && (f.kind !== "text" || f.many || f.temporal)) ||
      typeof f.hint !== "string" ||
      f.hint.length > 1024 ||
      typeof f.many !== "boolean" ||
      (f.kind === "relation"
        ? !all.has(f.to)
        : f.to !== "" || f.inverse !== "") ||
      (f.kind !== "number" && f.unit !== "")
    )
      throw invalid();
    const duplicate = [...schema.fields, ...extra.fields].find(
      x => x.id.toLowerCase() === f.id.toLowerCase() ||
        (x.from === f.from && x.name.toLowerCase() === f.name.toLowerCase()));
    if (duplicate) {
      skipped?.push({name:f.from+" · "+f.name+" ("+f.id+")",
        reason: duplicate.id.toLowerCase()===f.id.toLowerCase()?t("字段 ID 重复","Duplicate field ID"):t("同类型字段重名","Duplicate field name for this type"),
        target:schema.fields.includes(duplicate)?duplicate:undefined});
      continue;
    }
    const { id, name, from, kind, to, inverse, unit, hint, many } = f as Field;
    const names = new Set(
      [...schema.fields, ...extra.fields]
        .filter((row) => row.from === from)
        .flatMap((row) => [row.name, ...(row.aliases ?? [])])
        .map((n) => n.toLowerCase()),
    );
    for (const text of [name, ...(f.aliases ?? [])]) {
      if (names.has(text.toLowerCase())) throw invalid();
      names.add(text.toLowerCase());
    }
    extra.fields.push({
      id,
      name,
      from,
      kind,
      to,
      inverse,
      unit,
      hint,
      many,
      ...(f.aliases?.length ? { aliases: f.aliases } : {}),
      ...(f.identity ? { identity: true } : {}),
      ...(f.temporal ? { temporal: true } : {}),
    });
  }
  if (all.size > 128 || schema.fields.length + extra.fields.length > 512)
    throw invalid();
  return extra;
}

export default function Template({locate}:{locate?:(field:Field)=>void}={}) {
  const [skipped,setSkipped]=useState<Skipped[]>([]);
  const { g, change } = useGraph();
  const [text, fill] = useState(""),
    [message, say] = useState("");
  const [preview, setPreview] = useState<{ base: Schema; added: Schema }>();
  const proposed = preview?.base === g.schema ? preview.added : undefined;
  function check() {
    try {
      const issues:Skipped[]=[];
      const added = additions(g.schema, text,issues);
      setSkipped(issues);
      if (!added.types.length && !added.fields.length) {
        say(t("没有新的定义。", "No new definitions."));
        return;
      }
      setPreview({ base: g.schema, added });
    } catch (e) {
      say(String(e));
    }
  }
  return (
    <details className="kg-paper">
      <summary>{t("复用本体模板", "Reuse schema")}</summary>
      <div className="kg-stack">
        <p>
          {t(
            "只含类型与字段定义，不含主体、事实或原文。复制前检查定义里的提示是否包含私密信息。",
            "Only types and field definitions are included. Check hints for private information before copying.",
          )}
        </p>
        <label>
          {t("当前定义（选中后复制）", "Current definitions (select and copy)")}
          <textarea
            readOnly
            rows={4}
            onFocus={(e) => e.target.select()}
            value={JSON.stringify(
              { types: g.schema.types, fields: g.schema.fields },
              null,
              2,
            )}
          />
        </label>
        <label>
          {t("粘贴模板", "Paste schema")}
          <textarea
            rows={4}
            maxLength={200000}
            value={text}
            onChange={(e) => {
              fill(e.target.value);
              setSkipped([]);
              say("");
              setPreview(undefined);
            }}
          />
        </label>
        <small>
          {t(
            "仅添加新类型和字段。同 ID 或同类同名字段将跳过。核对提取提示后再应用。",
            "Only new definitions are added. Matching IDs or field names on a type are skipped. Check extraction hints before applying.",
          )}
        </small>
        {!proposed && (
          <button type="button" disabled={!text.trim()} onClick={check}>
            {t("预览新增定义", "Preview additions")}
          </button>
        )}
        {message && <small role="status">{message}</small>}
        {!!skipped.length && <details open>
          <summary>{t("跳过的定义","Skipped definitions")} · {skipped.length}</summary>
          {skipped.map((item,i)=><div className="kg-line" key={i}>
            <span>{item.name} · {item.reason}</span>
            {item.target && locate && <button type="button" onClick={()=>locate(item.target!)}>{t("定位字段","Find field")} · {item.target.name}</button>}
          </div>)}
        </details>}
        {proposed && (
          <>
            <pre>{JSON.stringify(proposed, null, 2)}</pre>
            <button
              type="button"
              className="kg-primary"
              onClick={() => {
                change({
                  ...g,
                  schema: {
                    ...g.schema,
                    types: [...g.schema.types, ...proposed.types],
                    fields: [...g.schema.fields, ...proposed.fields],
                  },
                });
                fill("");
                setSkipped([]);
                setPreview(undefined);
                say(t("已添加，请核对后保存。", "Added. Check before saving."));
              }}
            >
              {t("添加到当前本体", "Add to current schema")}
            </button>
          </>
        )}
      </div>
    </details>
  );
}

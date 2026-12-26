import { KnowledgeSelect } from "../KnowledgeSelect";
import { useState } from "react";
import Domains from "./Domains";
import Template from "./Template";
import { Plus } from "lucide-react";
import { translate as t } from "../../i18n";
import { type Field, fieldName, newId, typeName } from "./model";
import { useGraph } from "./context";

const reserved = new Set([
  "活动",
  "人物",
  "组织",
  "场地",
  "项目",
  "作品",
  "概念",
]);
const builtinFields = new Set([
  "code",
  "year",
  "branch",
  "season",
  "state",
  "registered",
  "capacity",
  "day",
  "venue",
  "host",
  "leader",
  "duty",
  "owner",
  "employer",
  "author",
  "about",
]);
function fresh(from: string): Field {
  return {
    id: newId(),
    from,
    name: "",
    to: "",
    unit: "",
    kind: "text",
    inverse: "",
    many: false,
    hint: "",
  };
}
export default function SchemaEditor() {
  const { g, change } = useGraph();
  const { types, fields } = g.schema;
  const [focus, select] = useState(types[0]),
    [name, setName] = useState(""),
    [renaming, rename] = useState(false);
  const [draft, edit] = useState<Field>();
  const type = types.includes(focus) ? focus : types[0];
  const current = fields.filter((f) => f.from === type);
  const kinds = {
    text: t("文本", "Text"),
    number: t("数字", "Number"),
    date: t("日期", "Date"),
    relation: t("关系", "Relation"),
  };
  const protectedType =
    reserved.has(type) ||
    g.entities.some((e) => e.kind === type) ||
    fields.some((f) => f.from === type || f.to === type);
  const canName =
    name.trim() &&
    !types.some((k) => k.toLowerCase() === name.trim().toLowerCase()) &&
    (renaming ? !protectedType : types.length < 128);
  function add() {
    if (!canName) return;
    const updated = renaming
      ? types.map((k) => (k === type ? name.trim() : k))
      : [...types, name.trim()];
    change({ ...g, schema: { ...g.schema, types: updated, fields } });
    select(name.trim());
    setName("");
    rename(false);
    edit(undefined);
  }
  const existing = draft && fields.find((f) => f.id === draft.id);
  const locked =
    draft &&
    (builtinFields.has(draft.id) ||
      g.facts.some((f) => f.predicate === draft.id));
  const aliases = (draft?.aliases ?? []).map((a) => a.trim()).filter(Boolean);
  const others = new Set(
    current
      .filter((f) => f.id !== draft?.id)
      .flatMap((f) => [f.name, ...(f.aliases ?? [])])
      .map((a) => a.toLowerCase()),
  );
  const taken = (draft ? [draft.name.trim(), ...aliases] : []).map((a) =>
    a.toLowerCase(),
  );
  const collision =
    new Set(taken).size !== taken.length ||
    taken.some((a) => others.has(a)) ||
    aliases.length > 32 ||
    aliases.some((a) => a.length > 256);
  const valid =
    draft &&
    draft.name.trim() &&
    !collision &&
    draft.from === type &&
    (existing || fields.length < 512) &&
    !current.some(
      (f) =>
        f.id !== draft.id &&
        f.name.toLowerCase() === draft.name.trim().toLowerCase(),
    ) &&
    (draft.kind !== "relation" || types.includes(draft.to));
  function apply() {
    if (!draft || !valid) return;
    const field = {
      ...draft,
      name: draft.name.trim(),
      unit: draft.kind === "number" ? draft.unit.trim() : "",
      to: draft.kind === "relation" ? draft.to : "",
      inverse: draft.kind === "relation" ? draft.inverse.trim() : "",
      hint: draft.hint.trim(),
      aliases,
      identity:
        !!draft.identity &&
        draft.kind === "text" &&
        !draft.many &&
        !draft.temporal,
      temporal: !!draft.temporal,
    };
    change({
      ...g,
      schema: {
        ...g.schema,
        types,
        fields: existing
          ? fields.map((f) => (f.id === draft.id ? field : f))
          : [...fields, field],
      },
    });
    edit(undefined);
  }
  return (
    <div className="kg-wrap kg-stack">
      <Domains
        select={(k) => {
          select(k);
          edit(undefined);
          rename(false);
          setName("");
        }}
      />
      <h3>{t("定义你的知识类型", "Define your schema")}</h3>
      <p>
        {t(
          "活动与项目、研究资料模板已内置。可扩展人物、作品等类型，或新建自己的类型。提取时使用属性名和关系名。",
          "Event, project and research fields are included. Extend them or create a type. Field and relation names guide extraction.",
        )}
      </p>
      <div className="kg-split">
        <div className="kg-stack">
          <strong>{t("主体类型", "Entity types")}</strong>
          <div className="kg-line">
            <input
              className="kg-grow"
              maxLength={40}
              aria-label={t("类型名称", "Type name")}
              placeholder={t("例如 企业", "e.g. Company")}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <button type="button" disabled={!canName} onClick={add}>
              {renaming ? t("更新名称", "Rename") : t("新建类型", "Add type")}
            </button>
            {renaming && (
              <button
                type="button"
                onClick={() => {
                  rename(false);
                  setName("");
                }}
              >
                {t("取消", "Cancel")}
              </button>
            )}
          </div>
          {types.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={type === k}
              className="kg-entry"
              onClick={() => {
                select(k);
                edit(undefined);
                rename(false);
                setName("");
              }}
            >
              {typeName(k)}{" "}
              <span className="kg-right">
                {fields.filter((f) => f.from === k).length}
              </span>
            </button>
          ))}
        </div>
        <section className="kg-stack">
          <div className="kg-line">
            <strong>{typeName(type)}</strong>
            {!protectedType && (
              <button
                type="button"
                onClick={() => {
                  rename(true);
                  setName(type);
                }}
              >
                {t("改名", "Rename")}
              </button>
            )}
            <button
              type="button"
              className="kg-primary kg-right"
              onClick={() => edit(fresh(type))}
            >
              <Plus />
              {t("添加字段", "Add field")}
            </button>
          </div>
          {draft && (
            <div className="kg-paper kg-stack">
              <h3>
                {existing
                  ? t("编辑定义", "Edit definition")
                  : t("定义属性或关系", "Define a property or relation")}
              </h3>
              {locked && (
                <small>
                  {t(
                    "内置字段或已有事实引用的字段可修改提取提示。语义变化请新增字段。",
                    "Built-in or referenced fields allow hint edits. Use a new field for a different meaning.",
                  )}
                </small>
              )}
              <label>
                {t("字段名称", "Field name")}
                <input
                  disabled={locked}
                  maxLength={48}
                  value={draft.name}
                  onChange={(e) => edit({ ...draft, name: e.target.value })}
                />
              </label>
              <label>
                {t("值类型", "Value type")}
                <KnowledgeSelect
                  disabled={locked}
                  value={draft.kind}
                  onChange={(e) =>
                    edit({
                      ...draft,
                      identity: false,
                      kind: e.target.value as Field["kind"],
                    })
                  }
                >
                  {Object.entries(kinds).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </KnowledgeSelect>
              </label>
              {draft.kind === "number" && (
                <label>
                  {t("单位", "Unit")}
                  <input
                    maxLength={16}
                    disabled={locked}
                    value={draft.unit}
                    onChange={(e) => edit({ ...draft, unit: e.target.value })}
                  />
                </label>
              )}
              {draft.kind === "relation" && (
                <>
                  <label>
                    {t("指向类型", "Target type")}
                    <KnowledgeSelect
                      disabled={locked}
                      value={draft.to}
                      onChange={(e) => edit({ ...draft, to: e.target.value })}
                    >
                      <option value="">{t("选择类型", "Select type")}</option>
                      {types.map((k) => (
                        <option key={k} value={k}>
                          {typeName(k)}
                        </option>
                      ))}
                    </KnowledgeSelect>
                  </label>
                  <label>
                    {t("反向名称", "Inverse name")}
                    <input
                      disabled={locked}
                      maxLength={48}
                      value={draft.inverse}
                      onChange={(e) =>
                        edit({ ...draft, inverse: e.target.value })
                      }
                    />
                  </label>
                </>
              )}
              <label className="kg-check">
                <input
                  type="checkbox"
                  disabled={locked || draft.identity}
                  checked={draft.many}
                  onChange={(e) => edit({ ...draft, many: e.target.checked })}
                />
                {t("允许多值", "Allow multiple values")}
              </label>
              <label>
                {t("字段别称", "Field aliases")}
                <input
                  placeholder={t(
                    "多个名称用逗号分隔",
                    "Separate names with commas",
                  )}
                  value={(draft.aliases ?? []).join("，")}
                  onChange={(e) =>
                    edit({ ...draft, aliases: e.target.value.split(/[,，、]/) })
                  }
                />
              </label>
              {collision && (
                <small role="alert">
                  {t(
                    "字段名与别称须在同类型中唯一，最多 32 个别称。",
                    "Field names and aliases must be unique on this type. Limit 32 aliases.",
                  )}
                </small>
              )}
              {draft.kind === "text" && (
                <label className="kg-check">
                  <input
                    type="checkbox"
                    checked={!!draft.identity}
                    disabled={locked || draft.many || draft.temporal}
                    onChange={(e) =>
                      edit({ ...draft, identity: e.target.checked })
                    }
                  />
                  {t("用作识别键", "Use as identity key")}
                </label>
              )}
              {draft.identity && (
                <small>
                  {t(
                    "同类型的所有识别键均须明确。适合项目编号、文献编号等单值文本。",
                    "All keys for a type must be known. Use a single text value such as a project ID.",
                  )}
                </small>
              )}
              <label className="kg-check">
                <input
                  type="checkbox"
                  checked={!!draft.temporal}
                  disabled={locked || draft.identity}
                  onChange={(e) =>
                    edit({ ...draft, temporal: e.target.checked })
                  }
                />
                {t("按生效日期记录", "Track by effective date")}
              </label>
              {draft.temporal && (
                <small>
                  {t(
                    "表格增加「生效日期」列，或在行首写日期，如 2026-05-01，进度：试用。",
                    "Include an Effective date column or prefix a field with a date such as 2026-05-01.",
                  )}
                </small>
              )}
              {draft.name.trim() && <div className="kg-paper" role="status">
                <strong>{t("示例原句","Example text")}</strong>
                <div>{typeName(draft.from)} A · {draft.temporal && "2026-05-01 · "}{draft.name} · {
                  draft.kind==="relation" ? typeName(draft.to || t("目标","Target"))+" B"
                    : draft.kind==="date" ? "2026-05-01" : draft.kind==="number" ? "12 "+draft.unit : draft.identity ? "A-012" : t("示例值","Sample")
                }</div>
                <small>{draft.kind==="relation" ? typeName(draft.from)+" A → "+typeName(draft.to || t("目标","Target"))+" B"
                  : draft.identity ? t("用作识别键 · 同类主体按全部识别键核对","Identity · Match all keys within the type")
                    : draft.temporal ? t("此值从 2026-05-01 生效","Effective from 2026-05-01") : t("记录在主体 A","Stored on A")}</small>
              </div>}
              <label>
                {t("模型提取提示", "Model extraction hint")}
                <textarea
                  rows={3}
                  maxLength={240}
                  value={draft.hint}
                  onChange={(e) => edit({ ...draft, hint: e.target.value })}
                />
              </label>
              <div className="kg-line">
                <button
                  type="button"
                  className="kg-primary"
                  disabled={!valid}
                  onClick={apply}
                >
                  {t("应用定义", "Apply definition")}
                </button>
                <button type="button" onClick={() => edit(undefined)}>
                  {t("取消", "Cancel")}
                </button>
                {existing && !locked && (
                  <button
                    type="button"
                    onClick={() => {
                      change({
                        ...g,
                        schema: {
                          ...g.schema,
                          types,
                          fields: fields.filter((f) => f.id !== draft.id),
                        },
                      });
                      edit(undefined);
                    }}
                  >
                    {t("移除字段", "Remove field")}
                  </button>
                )}
              </div>
            </div>
          )}
          {!current.length && (
            <p>
              {t(
                "先为这个类型添加属性或关系。",
                "Start by adding a field to this type.",
              )}
            </p>
          )}
          {current.map((f) => (
            <button
              type="button"
              key={f.id}
              data-schema-id={f.id}
              className="kg-entry"
              onClick={() => edit(f)}
            >
              <strong>{fieldName(f)}</strong>
              {f.kind === "relation" ? (
                <span>→ {typeName(f.to)}</span>
              ) : (
                <span>
                  {kinds[f.kind]} {f.unit}
                </span>
              )}
              {f.identity && (
                <span className="kg-chip">{t("识别键", "Key")}</span>
              )}
              {f.temporal && (
                <span className="kg-chip">{t("按日期", "Dated")}</span>
              )}
              {!!f.aliases?.length && (
                <small>{f.aliases.slice(0, 2).join(" · ")}</small>
              )}
              <small className="kg-right">
                {f.many ? t("多值", "Multiple") : t("单值", "Single")}
              </small>
            </button>
          ))}
        </section>
      </div>
      <Template locate={field=>{
        select(field.from);
        requestAnimationFrame(()=>Array.from(document.querySelectorAll<HTMLButtonElement>(".ink-graph [data-schema-id]"))
          .find(b=>b.dataset.schemaId===field.id)?.focus());
      }}/>
    </div>
  );
}

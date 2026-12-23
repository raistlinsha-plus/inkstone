import { translate as t } from "../../i18n";

export type Field = {
  id: string;
  name: string;
  from: string;
  kind: "text" | "number" | "date" | "relation";
  to: string;
  inverse: string;
  unit: string;
  hint: string;
  many: boolean;
  aliases?: string[];
  identity?: boolean;
  temporal?: boolean;
};
export type Binding = { field: string; target: string; digest: string };
export type LinkedUpdate = { revision: string; ids: string[] };
export type Schema = {
  bindings?: Binding[];
  types: string[];
  fields: Field[];
  separate?: string[][];
};
export type Entity = {
  id: string;
  name: string;
  kind: string;
  aliases: string[];
};
export type Fact = {
  id: string;
  subject: string;
  predicate: string;
  value: string;
  object: string;
  date: string;
  doc: string;
  hash: string;
  line: number;
  quote: string;
  status: "pending" | "accepted" | "rejected" | "history" | "note";
  method: "local" | "manual" | "ai" | "sheet";
};
export type Source = {
  doc: string;
  hash: string;
  partial: boolean;
  issues?: string[];
};
export type Graph = {
  // Draft-only guard, stripped before serializing graph data.
  mappedRevision?: string;
  mappedLocal?: string[];
  reused?: string[];
  refresh?: {
    ids: string[];
    focus: string[];
    retired: number;
    linkable?: LinkedUpdate;
    sync?: string[];
  };
  schema: Schema;
  entities: Entity[];
  facts: Fact[];
  sources: Source[];
  enabled: boolean;
};
export type Input = Source & {
  text: string;
  title: string;
  target: string;
  model: string;
  host: string;
};
export type Snapshot = {
  resumable?: boolean;
  revision: string;
  value: Graph;
  stale: string[];
};
export type Proposal = {
  entities: Entity[];
  facts: Fact[];
  partial: boolean;
  issues?: string[];
};
export type Reply = {
  text: string;
  ids: string[];
  status?: string;
  candidates?: string[];
  choices?: {
    entityId: string;
    factId: string;
    key: string;
    relevant: boolean;
  }[];
  subject?: string;
  anchor?: string;
  aggregate?: boolean;
};
export const newId = () => crypto.randomUUID();
export function typeName(name: string) {
  const en = new Map([
    ["活动", "Event"],
    ["人物", "Person"],
    ["组织", "Organization"],
    ["场地", "Place"],
    ["项目", "Project"],
    ["决策", "Decision"],
    ["里程碑", "Milestone"],
    ["文献", "Paper"],
    ["观点", "Claim"],
    ["作品", "Work"],
    ["概念", "Concept"],
  ]);
  return t(name, en.get(name) ?? name);
}
const names: Record<string, string> = {
  活动编号: "Event ID",
  年份: "Year",
  分馆: "Branch",
  季节: "Season",
  状态: "Status",
  登记人数: "Registrations",
  报名名额: "Capacity",
  活动日期: "Event date",
  举办于: "Held at",
  主持人代号: "Host code",
  领读人: "Reader",
  值班人: "On duty",
  负责人: "Owner",
  任职于: "Employed by",
  作者: "Author",
  讨论: "Discusses",
};
export const fieldName = (f: Field | undefined) =>
  f
    ? t(
        f.name,
        Object.hasOwn(names, f.name)
          ? names[f.name]
          : (f.aliases?.find((a) => /^[A-Za-z][A-Za-z -]*$/.test(a)) ?? f.name),
      )
    : t("未知字段", "Unknown field");
export const display = (e: Entity | undefined) =>
  e
    ? e.name + " · " + typeName(e.kind) + " · " + e.id.slice(-6)
    : t("主体不可用", "Unavailable entity");
export const labels = () => ({
  pending: t("待核对", "Pending"),
  accepted: t("已确认", "Confirmed"),
  rejected: t("已拒绝", "Rejected"),
  note: t("人工判断", "Personal judgment"),
  history: t("历史", "History"),
  local: t("本地规则", "Local rules"),
  manual: t("手动", "Manual"),
  ai: t("模型", "Model"),
  sheet: t("属性表", "Properties"),
});
export const isLive = (f: Fact) =>
  f.status === "accepted" || f.status === "pending";
export function factGroup(f: Fact) {
  return JSON.stringify([f.subject, f.predicate, f.date]);
}
export function conflicts(g: Graph) {
  const single = new Set(
    g.schema.fields.filter((f) => !f.many).map((f) => f.id),
  );
  const buckets = new Map<string, Set<string>>();
  for (const f of g.facts)
    if (isLive(f) && single.has(f.predicate)) {
      const id = factGroup(f),
        values = buckets.get(id) ?? new Set<string>();
      values.add(f.object || f.value);
      buckets.set(id, values);
    }
  return new Set(
    g.facts
      .filter((f) => isLive(f) && (buckets.get(factGroup(f))?.size ?? 0) > 1)
      .map((f) => f.id),
  );
}
export function aliasList(aliases: string[], name: string) {
  const seen = new Set([name.trim().toLowerCase()]);
  return aliases.filter((a) => {
    const k = a.trim().toLowerCase();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
export function recheck(f: Fact): Fact {
  return f.status === "accepted" || f.status === "history"
    ? { ...f, status: "pending" }
    : f;
}
export function pairKey(a: string, b: string) {
  return JSON.stringify([a, b].sort());
}
export function separate(g: Graph, a: string, b: string, yes = true): Graph {
  const pairs = (g.schema.separate ?? []).filter(
    ([x, y]) => pairKey(a, b) !== pairKey(x, y),
  );
  if (yes && a !== b) pairs.push([a, b].sort());
  return { ...g, schema: { ...g.schema, separate: pairs } };
}
export function merge(
  g: Graph,
  from: string,
  into: string,
  verifiedIdentity = false,
) {
  const src = g.entities.find((e) => e.id === from),
    dst = g.entities.find((e) => e.id === into);
  if (!src || !dst || src.kind !== dst.kind || src === dst)
    throw Error(t("只能合并同类主体", "Only entities of one type can merge"));
  const link = (id: string) => (id === from ? into : id);
  if (
    g.facts.some(
      (f) =>
        f.object &&
        f.subject !== f.object &&
        link(f.subject) === link(f.object),
    )
  )
    throw Error(
      t(
        "合并会使关系指向自身，请先处理关系",
        "This merge creates a self relation. Review it first.",
      ),
    );
  const aliases = aliasList(
    [...dst.aliases, src.name, ...src.aliases],
    dst.name,
  );
  if (aliases.length > 100)
    throw Error(
      t("合并后别名超过 100 个。", "Merge would exceed 100 aliases."),
    );
  return {
    ...g,
    schema: g.schema.separate
      ? {
          ...g.schema,
          separate: Array.from(
            new Map(
              g.schema.separate
                .map(([a, b]) => [link(a), link(b)])
                .filter(([a, b]) => a !== b)
                .map(([a, b]) => [pairKey(a, b), [a, b]]),
            ).values(),
          ),
        }
      : g.schema,
    entities: g.entities
      .filter((e) => e !== src)
      .map((e) => (e === dst ? { ...e, aliases } : e)),
    facts: g.facts.map((f) =>
      f.subject === from ||
      f.object === from ||
      f.subject === into ||
      f.object === into
        ? {
            ...(verifiedIdentity ? f : recheck(f)),
            subject: link(f.subject),
            object: link(f.object),
          }
        : f,
    ),
  };
}
export function review(
  g: Graph,
  ids: Set<string>,
  status: Fact["status"],
  supersede = false,
) {
  const single = new Set(
    g.schema.fields.filter((field) => !field.many).map((field) => field.id),
  );
  const blocked =
    status === "accepted" && !supersede ? conflicts(g) : new Set<string>();
  const winners =
    supersede && status === "accepted"
      ? g.facts.filter(
          (f) => ids.has(f.id) && single.has(f.predicate) && isLive(f),
        )
      : [];
  return {
    ...g,
    facts: g.facts.map((f): Fact => {
      if (ids.has(f.id)) {
        if (blocked.has(f.id)) return f;
        if (status === "history" && f.status !== "accepted") return f;
        return { ...f, status };
      }
      if (
        isLive(f) &&
        winners.some(
          (w) =>
            factGroup(w) === factGroup(f) &&
            (w.value !== f.value || w.object !== f.object),
        )
      )
        return {
          ...f,
          status: f.status === "accepted" ? "history" : "rejected",
        };
      return f;
    }),
  };
}
export function removeSource(g: Graph, doc: string): Graph {
  // Mirror detach on the saved graph so even an unsaved preview is safe.
  const touched = new Set(
    g.facts
      .filter((f) => f.doc === doc)
      .flatMap((f) => [f.subject, f.object])
      .filter(Boolean),
  );
  const remaining = new Map<string, string[]>();
  const facts = g.facts
    .filter((f) => f.doc !== doc)
    .map((f) => {
      if (!touched.has(f.subject) && !touched.has(f.object)) return f;
      for (const id of [f.subject, f.object]) {
        if (!touched.has(id)) continue;
        const lines = remaining.get(id) ?? [];
        lines.push(f.quote);
        remaining.set(id, lines);
      }
      return recheck(f);
    });
  return {
    ...g,
    sources: g.sources.filter((s) => s.doc !== doc),
    facts,
    entities: g.entities.flatMap((e, i): Entity[] => {
      if (!touched.has(e.id)) return [e];
      const lines = remaining.get(e.id);
      if (!lines) return [];
      const name =
        [e.name, ...e.aliases].find((name) =>
          lines.some((line) => line.includes(name)),
        ) ?? t("待核对主体-", "Review entity-") + (i + 1);
      return [{ ...e, name, aliases: [] }];
    }),
  };
}
// A repeated extraction must never replace a user's decision on unchanged input.
export function combine(
  g: Graph,
  input: Source,
  p: Proposal,
  localScan = false,
): Graph {
  const old = g.sources.find((s) => s.doc === input.doc);
  const base = old && old.hash !== input.hash ? removeSource(g, input.doc) : g;
  const entities = new Map(base.entities.map((e) => [e.id, e]));
  for (const e of p.entities) if (!entities.has(e.id)) entities.set(e.id, e);
  const facts = [...base.facts],
    ids = new Set(facts.map((f) => f.id));
  const identity = (f: Fact) =>
    JSON.stringify([
      f.doc,
      f.hash,
      f.line,
      f.subject,
      f.predicate,
      f.object,
      f.value,
      f.date,
    ]);
  const existing = new Set(facts.map(identity));
  const used = new Set(base.entities.map((e) => e.id));
  for (const f of p.facts) {
    if (
      f.doc !== input.doc ||
      f.hash !== input.hash ||
      !entities.has(f.subject) ||
      (f.object && !entities.has(f.object))
    )
      throw Error(
        t(
          "来源或主体已变更，请重新提取。",
          "Source or entity changed. Extract again.",
        ),
      );
    // Stable evidence ids survive manual merges or splits.
    if (ids.has(f.id)) continue;
    const i = identity(f);
    if (existing.has(i)) continue;
    const id = f.id;
    used.add(f.subject);
    if (f.object) used.add(f.object);
    ids.add(id);
    existing.add(i);
    facts.push({ ...f, id, status: "pending" });
  }
  // A complete local pass supersedes a model-only coverage warning.
  // Manual additions and partial passes cannot certify an entire note.
  const refresh =
    localScan && !input.partial && !p.partial && p.facts.length > 0;
  const prior = old?.hash === input.hash && !refresh ? old : undefined;
  const issues = [
    ...new Set([
      ...(prior?.issues ?? []),
      ...(p.issues ?? []),
      ...(input.issues ?? []),
    ]),
  ];
  const source = {
    doc: input.doc,
    ...(issues.length ? { issues } : {}),
    hash: input.hash,
    partial:
      !!prior?.partial || input.partial || p.partial || issues.length > 0,
  };
  return {
    ...base,
    sources: [...base.sources.filter((s) => s.doc !== input.doc), source],
    entities: Array.from(entities.values()).filter((e) => used.has(e.id)),
    facts,
  };
}

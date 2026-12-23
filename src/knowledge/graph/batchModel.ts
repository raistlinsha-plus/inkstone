import { translate as t } from "../../i18n";
import type { Field as Property } from "../attributeModel";
import {
  factGroup,
  isLive,
  type Binding,
  type Entity,
  type Field,
  type Graph,
  type Fact,
  type Schema,
} from "./model";
export type Rule = { field: string; target: string };
export type Preview = {
  doc: string;
  field: string;
  reason: string;
  line: number;
  value: string;
  quote: string;
  local: boolean;
  reusable?: boolean;
  binding?: Binding;
  fact: Fact | null;
  subject: Entity | null;
  object: Entity | null;
};
export type Mapping = Map<string, string>;
const fold = (v: string) => v.trim().toLowerCase();
// Extra labels already recognized by graph/extract/rules.rs, in either locale.
const builtIn: Record<string, string[]> = {
  code: ["Event ID", "Event code"],
  branch: ["Branch"],
  year: ["Year"],
  season: ["Season"],
  state: ["Status"],
  registered: ["Registrations", "Registered"],
  capacity: ["Capacity"],
  day: ["日期", "Event date", "Date"],
  venue: ["地点", "场地", "举办地点", "Venue", "Location", "Held at"],
  leader: ["Reading leader", "Reader"],
  host: ["Host code"],
  owner: ["Owner"],
  employer: ["Employer", "Works for", "Employed by"],
  author: ["Author"],
  duty: ["On duty"],
  about: ["Discusses"],
};
export const named = (f: Field, name: string) =>
  [
    f.name,
    ...(f.aliases ?? []),
    ...(Object.hasOwn(builtIn, f.id) ? builtIn[f.id] : []),
  ].some((v) => fold(v) === fold(name));
export function suggest(properties: Property[], schema: Schema): Mapping {
  const rules: Mapping = new Map();
  for (const p of properties) {
    const matches = schema.fields.filter((f) => named(f, p.name));
    if (matches.length === 1) rules.set(p.id, matches[0].id);
  }
  return rules;
}
// Store only opaque field IDs and a digest of the definitions. No source
// material, labels, identity selections or prior review decisions are cached.
const key = (project: string) => "inkstone:graph:map:v1:" + project;
async function signature(p: Property, f: Field | undefined) {
  const bytes = new TextEncoder().encode(
    JSON.stringify([
      [p.id, p.name, p.kind, p.hint, p.options],
      f && [
        f.id,
        f.name,
        f.from,
        f.to,
        f.kind,
        f.unit,
        !!f.temporal,
        !!f.identity,
        f.many,
        (f.aliases ?? []).filter((alias) => fold(alias) !== fold(p.name)),
      ],
    ]),
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (x) => x.toString(16).padStart(2, "0")).join("");
}
export async function remember(
  project: string,
  properties: Property[],
  schema: Schema,
  rules: Mapping,
) {
  const prefs = await Promise.all(
    properties.map(async (p) => {
      const target = rules.get(p.id) ?? "";
      return [
        p.id,
        target,
        await signature(
          p,
          schema.fields.find((f) => f.id === target),
        ),
      ];
    }),
  );
  localStorage.setItem(key(project), JSON.stringify(prefs));
}
export async function restored(
  project: string,
  properties: Property[],
  schema: Schema,
) {
  const rules = suggest(properties, schema);
  try {
    const prefs: unknown = JSON.parse(
      localStorage.getItem(key(project)) ?? "[]",
    );
    if (Array.isArray(prefs))
      for (const p of properties) {
        const item = prefs.find((i) => Array.isArray(i) && i[0] === p.id);
        if (!item) continue;
        const target = schema.fields.find((f) => f.id === item[1]);
        if (
          (target || item[1] === "") &&
          item[2] === (await signature(p, target))
        ) {
          if (target) rules.set(p.id, target.id);
          else rules.delete(p.id);
        } else rules.delete(p.id);
      }
  } catch {
    /* Optional local convenience. No values are recovered from storage. */
  }
  return rules;
}
export function withAliases(
  schema: Schema,
  properties: Property[],
  rules: Mapping,
): Schema {
  return {
    ...schema,
    fields: schema.fields.map((f) => {
      const extra = properties
        .filter((p) => rules.get(p.id) === f.id && !named(f, p.name))
        .map((p) => p.name.trim());
      if (!extra.length) return f;
      if (
        extra.some((label) =>
          schema.fields.some(
            (q) => q.from === f.from && q.id !== f.id && named(q, label),
          ),
        )
      )
        throw Error(
          t(
            "该名称已用于同一类型的其他字段，请调整映射。",
            "This name already belongs to another field of the same type.",
          ),
        );
      return { ...f, aliases: [...(f.aliases ?? []), ...extra] };
    }),
  };
}
const lineKey = (f: Fact) =>
  JSON.stringify([f.doc, f.hash, f.line, f.predicate, f.date]);
// Compare the preview with *unsaved* changes too. Never bind different
// notes by a shared name. Stable native IDs survive a manual merge.
export function classify(
  g: Graph,
  stale: Set<string>,
  input: Preview[],
): Preview[] {
  const sources = new Map(g.sources.map((s) => [s.doc, s.hash]));
  const entities = new Map(g.entities.map((e) => [e.id, e]));
  const prior = new Set(g.facts.map((f) => f.id));
  const single = new Set(
    g.schema.fields.filter((f) => !f.many).map((f) => f.id),
  );
  const evidence = new Set(
    g.facts.map((f) =>
      JSON.stringify([lineKey(f), f.value, entities.get(f.object)?.name]),
    ),
  );
  const groups = new Map<string, Set<string>>();
  const collect = (f: Fact) => {
    if (!isLive(f) || !single.has(f.predicate)) return;
    const slot = factGroup(f);
    const values = groups.get(slot) ?? new Set<string>();
    values.add(f.object || f.value);
    groups.set(slot, values);
  };
  g.facts.forEach(collect);
  const seen = new Set<string>();
  const checked = input.map((r) => {
    const f = r.fact;
    if (r.reason || !f || !r.subject) return r;
    if (
      stale.has(r.doc) ||
      (sources.has(r.doc) && sources.get(r.doc) !== f.hash)
    )
      return { ...r, reason: "source" };
    if (
      prior.has(f.id) ||
      seen.has(f.id) ||
      evidence.has(JSON.stringify([lineKey(f), f.value, r.object?.name]))
    )
      return { ...r, reason: "duplicate" };
    if (
      [r.subject, r.object].some((e) => {
        if (!e) return false;
        const known = entities.get(e.id);
        return (
          known &&
          (e.kind !== known.kind ||
            ![known.name, ...known.aliases].includes(e.name))
        );
      })
    )
      return { ...r, reason: "anchor" };
    seen.add(f.id);
    collect(f);
    return r;
  });
  return checked.map((r) =>
    !r.reason && r.fact && (groups.get(factGroup(r.fact))?.size ?? 0) > 1
      ? { ...r, reason: "conflict" }
      : r,
  );
}
export function authorized(schema: Schema, row: Preview) {
  return (
    !!row.reusable &&
    !!row.local &&
    !!row.binding &&
    !!row.fact &&
    !row.reason &&
    !row.object &&
    schema.bindings?.some(
      (b) =>
        b.field === row.field &&
        b.target === row.fact!.predicate &&
        b.digest === row.binding!.digest,
    )
  );
}

export function stage(
  g: Graph,
  selected: Preview[],
  schema: Schema,
  mappedRevision: string,
) {
  if (g.mappedRevision && mappedRevision !== g.mappedRevision)
    throw Error(
      t(
        "属性表已变化，请先撤销旧的映射。",
        "Properties changed. Undo the previous batch first.",
      ),
    );
  const entities = new Map(g.entities.map((e) => [e.id, e]));
  const sources = new Map(g.sources.map((s) => [s.doc, s]));
  const facts = [...g.facts];
  const mappedLocal = [...(g.mappedLocal ?? [])];
  const reused = [...(g.reused ?? [])];
  for (const r of classify(g, new Set(), selected)) {
    if (r.reason || !r.fact || !r.subject) continue;
    for (const e of [r.subject, r.object])
      if (e && !entities.has(e.id)) entities.set(e.id, e);
    // Selecting some columns never certifies full note coverage.
    if (!sources.has(r.doc))
      sources.set(r.doc, { doc: r.doc, hash: r.fact.hash, partial: true });
    if (r.local) mappedLocal.push(r.fact.id);
    const apply = authorized(schema, r);
    if (apply) reused.push(r.fact.id);
    facts.push({
      ...r.fact,
      status: apply ? "accepted" : "pending",
      method: "sheet",
    });
  }
  if (facts.length === g.facts.length) return g;
  if (sources.size > 1000 || entities.size > 20000 || facts.length > 100000)
    throw Error(
      t(
        "已超出图谱容量，请缩小范围。",
        "Graph capacity exceeded. Narrow the selection.",
      ),
    );
  return {
    ...g,
    schema,
    mappedRevision,
    mappedLocal,
    ...(reused.length ? { reused } : {}),
    sources: [...sources.values()],
    entities: [...entities.values()],
    facts,
  };
}

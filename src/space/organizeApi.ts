import { invoke } from "@tauri-apps/api/core";
import { invoke as invokeTyped } from "../platform/ipc";
import { translate as t } from "../i18n";

export const goals = ["fields", "graph", "wiki"] as const;
export type Goal = (typeof goals)[number];
export const goalNames = () => ({
  fields: t("属性表", "Properties"),
  graph: t("知识图谱", "Knowledge graph"),
  wiki: t("专题草稿", "Topic drafts"),
});

type Anchor = { doc: string; line: number; quote: string };
export type Fact = Anchor & {
  id: string;
  hash: string;
  subject: string;
  subjectType: string;
  field: string;
  value: string;
  kind: string;
  unit: string;
  targetType: string;
  risk: string;
  method: string;
};
export type Topic = {
  id: string;
  title: string;
  summary: string;
  sections: (Anchor & { heading: string; text: string })[];
};
export type Aliases = Record<string, string>;
export type Estimate = {
  token: string;
  size: number;
  sample: number;
  facts: number;
  relations: number;
  topics: number;
  review: number;
  skipped: number;
};
export type Queue = {
  work?: boolean;
  size: number;
  scanning: boolean;
  watch: boolean;
  imports: boolean;
  paused: boolean;
  scanned: number;
  total: number;
  pending: number;
  reviewed: number;
  skipped: number;
  failed: string[];
  active: boolean;
  budget: number;
  used: number;
  price: number;
};
export type Job = {
  batchLimit?: number;
  scopeLimit?: number;
  queue?: Queue | null;
  columns?: string[];
  changed?: string[];
  carry?: string[];
  prior?: string[];
  aliases?: Aliases;
  token: string;
  watching: boolean;
  includeImports?: boolean;
  paused: boolean;
  busy: boolean;
  done: number;
  total: number;
  calls: number;
  requestState?: Record<
    string,
    "validated" | "unknown" | "contextLimit" | "invalidModel" | "modelFailed"
  >;
  limit: number;
  canUndo: boolean;
  model: string;
  host: string;
  docs: {
    id: string;
    title: string;
    hash: string;
    text: string;
    partial: boolean;
  }[];
  skipped: number;
  goals: Goal[];
  remote: boolean;
  result?: { facts: Fact[]; topics: Topic[]; warnings: string[] } | null;
  applied: boolean;
  saved?: Goal[];
  stale: boolean;
  notes: string[];
  selected: string[];
};
export type Settings = {
  price?: number;
  fromQueue?: boolean;
  ids: string[];
  goals: Goal[];
  remote: boolean;
  watch: boolean;
  includeImports?: boolean;
  limit: number;
};
export type QueueControl =
  | "queueNext"
  | "queuePause"
  | "queueResume"
  | "queueRetry"
  | "queueScan"
  | "queueSkip"
  | "queueLocal";
export type Action =
  | QueueControl
  | "queueEstimate"
  | "queueStart"
  | "status"
  | "preview"
  | "run"
  | "apply"
  | "undo"
  | "pause"
  | "resume"
  | "cancel"
  | "refresh";

export function organize(
  project: string,
  action: Action,
  options: Partial<Settings> & {
    token?: string;
    previousToken?: string;
    selected?: string[];
    aliases?: Aliases;
  } = {},
) {
  return invoke<Job>("organize", { request: { project, action, ...options } });
}
export function blocked(f: Fact) {
  return f.risk === "uncertain" || f.risk === "ambiguous";
}
export function column(aliases: Aliases, field: string) {
  return Object.hasOwn(aliases, field) ? aliases[field].trim() : field;
}
export function validColumn(name: string) {
  return (
    !!name.trim() &&
    Array.from(name.trim()).length <= 48 &&
    !/[\p{Cc}<>|`]/u.test(name)
  );
}
export function mappings(aliases: Aliases) {
  return Object.fromEntries(
    Object.entries(aliases)
      .filter(([from, to]) => from !== to.trim())
      .map(([from, to]) => [from, to.trim()]),
  );
}
// A note has one value per field in both the source schema and the mapped table.
export function conflicting(facts: Fact[], aliases: Aliases) {
  const used = new Map<string, string>(),
    overlaps = new Set<string>();
  for (const f of facts) {
    for (const key of [f.field, column(aliases, f.field)].entries()) {
      const k = JSON.stringify([f.doc, key[0], key[1].toLowerCase()]);
      const prior = used.get(k);
      if (prior !== undefined) {
        overlaps.add(prior);
        overlaps.add(f.id);
      }
      used.set(k, f.id);
    }
  }
  return overlaps;
}
export function defaults(job: Job) {
  if (job.stale || !job.result) return [];
  if (job.applied) return job.selected ?? [];
  const reviewed = new Set([...(job.prior ?? []), ...(job.carry ?? [])]);
  const local = job.result.facts.filter((f) => !f.risk && f.method === "local");
  const doubles = conflicting(local, job.aliases ?? {});
  return [
    ...local.filter((f) => !doubles.has(f.id)).map((f) => f.id),
    ...job.result.topics.map((w) => w.id),
  ].filter((id) => !reviewed.has(id));
}
export function toggle(
  job: Job,
  selected: string[],
  id: string,
  aliases: Aliases = job.aliases ?? {},
) {
  if (selected.includes(id)) return selected.filter((key) => key !== id);
  const facts = job.result?.facts ?? [];
  const fact = facts.find((f) => f.id === id);
  if (fact && blocked(fact)) return selected;
  const remove = new Set(
    fact
      ? facts
          .filter(
            (f) =>
              f.doc === fact.doc &&
              (f.field.toLowerCase() === fact.field.toLowerCase() ||
                column(aliases, f.field).toLowerCase() ===
                  column(aliases, fact.field).toLowerCase()),
          )
          .map((f) => f.id)
      : [],
  );
  return [...selected.filter((key) => !remove.has(key)), id];
}

// A watched edit can arrive mid-review. Keep choices for unchanged evidence,
// but never transfer an approval to a replacement value or a new risk.
export function refreshedSelection(
  previous: Job,
  next: Job,
  selected: string[],
  aliases: Aliases,
) {
  if (
    !previous.result ||
    !next.result ||
    previous.applied ||
    next.applied ||
    next.stale
  )
    return defaults(next);
  const before = new Map(previous.result.facts.map((f) => [f.id, f]));
  const topics = new Set(previous.result.topics.map((t) => t.id));
  const picked = new Set(selected);
  const fresh = new Set(defaults({ ...next, aliases }));
  for (const f of next.result.facts) {
    const old = before.get(f.id);
    if (!old) continue;
    if (
      picked.has(f.id) &&
      old.risk === f.risk &&
      old.method === f.method &&
      !blocked(f)
    )
      fresh.add(f.id);
    else fresh.delete(f.id);
  }
  for (const t of next.result.topics) {
    if (!topics.has(t.id)) continue;
    if (picked.has(t.id)) fresh.add(t.id);
    else fresh.delete(t.id);
  }
  const clashes = conflicting(
    next.result.facts.filter((f) => fresh.has(f.id)),
    aliases,
  );
  return [...fresh].filter((id) => !clashes.has(id));
}

// No job token: a sketch of checked excerpts can never enter the apply path.
export function previewExcerpts(project: string, excerpts: string[]) {
  return invokeTyped("organize", {
    request: { project, action: "excerptPreview", excerpts },
  });
}

import { isLive, pairKey, type Graph, type Entity, type Fact } from "./model";

export type Match = {
  id: string;
  left: Entity;
  right: Entity;
  reason: "correction" | "name" | "key";
  a: Fact[];
  b: Fact[];
};
const compact = (v: string) => v.trim().toLowerCase().replace(/\s/g, "");
const strength = { correction: 3, key: 2, name: 1 };
export function matches(g: Graph) {
  const apart = new Set(g.schema.separate?.map(([a, b]) => pairKey(a, b)));
  const nodes = new Map(g.entities.map((e) => [e.id, e]));
  const rows = new Map<string, Fact[]>();
  const index = new Map<string, string[]>();
  const pairs = new Map<string, Match>();
  // The review queue may compare pending values, but a compound identity
  // still needs every component. Never match on the region alone.
  const definitions = new Map<string, string[]>();
  const keys = new Set<string>(["code"]);
  for (const p of g.schema.fields) {
    if (!p.identity) continue;
    const parts = definitions.get(p.from) ?? [];
    parts.push(p.id);
    definitions.set(p.from, parts);
    keys.add(p.id);
  }
  const values = new Map<string, Map<string, string | null>>();
  function identityKeys(kind: string) {
    return definitions.get(kind) ?? (kind === "活动" ? ["code"] : []);
  }
  function scoped(rows: Fact[], id: string, p: string) {
    const r = rows.find(
      (f) => f.subject === id && f.predicate === p && f.value,
    );
    return r ? compact(r.value) : undefined;
  }
  function offer(a: string, b: string, reason: Match["reason"]) {
    if (a === b || pairs.size >= 1000) return;
    const id = pairKey(a, b),
      existing = pairs.get(id);
    if (
      apart.has(id) ||
      (existing && strength[existing.reason] >= strength[reason])
    )
      return;
    const x = nodes.get(a),
      y = nodes.get(b),
      one = rows.get(a),
      two = rows.get(b);
    if (!x || !y || x.kind !== y.kind || !one || !two) return;
    for (const key of identityKeys(x.kind)) {
      const left = values.get(a)?.get(key);
      const right = values.get(b)?.get(key);
      if (left === null || right === null || (left && right && left !== right))
        return;
    }
    if (x.kind === "活动" && reason !== "correction") {
      for (const p of ["year", "branch", "season", "day", "code"]) {
        const aVal = scoped(one, a, p),
          bVal = scoped(two, b, p);
        if (aVal && bVal && aVal !== bVal) return;
      }
    }
    const preferX =
      reason === "correction" ||
      one.some((f) => f.status === "accepted") ||
      !two.some((f) => f.status === "accepted");
    pairs.set(id, {
      id,
      reason,
      left: preferX ? x : y,
      right: preferX ? y : x,
      a: preferX ? one : two,
      b: preferX ? two : one,
    });
  }
  function add(token: string, e: Entity, reason: "name" | "key") {
    const list = index.get(token) ?? [];
    for (const i of list) offer(i, e.id, reason);
    if (list.length < 24 && !list.includes(e.id)) list.push(e.id);
    index.set(token, list);
  }
  for (const f of g.facts)
    if (isLive(f)) {
      if (keys.has(f.predicate)) {
        const parts = values.get(f.subject) ?? new Map<string, string | null>();
        const old = parts.get(f.predicate);
        const value = compact(f.value);
        parts.set(
          f.predicate,
          value && !f.date && (old === undefined || old === value)
            ? value
            : null,
        );
        values.set(f.subject, parts);
      }
      for (const id of new Set([f.subject, f.object]))
        if (id) {
          const list = rows.get(id) ?? [];
          list.push(f);
          rows.set(id, list);
        }
    }
  const changes: Fact[] = [];
  const lookup = new Map<string, Set<string>>();
  function indexRecord(key: string, id: string) {
    const bucket = lookup.get(key) ?? new Set<string>();
    bucket.add(id);
    lookup.set(key, bucket);
  }
  for (const e of g.entities) {
    const links = rows.get(e.id);
    if (!links) continue;
    const names = new Set([e.name, ...e.aliases].map(compact));
    if (e.kind === "活动") {
      let simple = compact(e.name);
      for (const id of ["year", "branch", "season", "code"]) {
        const attr = scoped(links, e.id, id);
        if (attr) simple = simple.replace(attr, "");
      }
      if (simple.length >= 2) names.add(simple);
    }
    for (const name of names)
      if (name) add(JSON.stringify(["name", e.kind, name]), e, "name");
    const parts = identityKeys(e.kind).map((p) => values.get(e.id)?.get(p));
    if (parts.length && parts.every(Boolean))
      add(JSON.stringify(["key", e.kind, parts]), e, "key");
    for (const f of links) {
      if (f.subject !== e.id) continue;
      if (e.kind !== "活动") continue;
      if (f.predicate === "venue") {
        const room = nodes.get(f.object);
        if (room) indexRecord("room:" + compact(room.name), e.id);
      } else if (f.predicate === "code")
        indexRecord("code:" + compact(f.value), e.id);
      else if (
        f.predicate === "registered" &&
        /更正为|改为/.test(compact(f.quote))
      )
        changes.push(f);
    }
  }
  for (const f of changes) {
    const text = compact(f.quote);
    for (const token of text.split(/[^a-z0-9_-]+/)) {
      if (token)
        for (const prior of lookup.get("code:" + token) ?? [])
          offer(prior, f.subject, "correction");
    }
    const room = text.match(/([^，,。、；;]+室)/)?.[1];
    if (!room) continue;
    const date = text.match(/(\d{1,2})月(\d{1,2})日/);
    const old = text.match(/登记人数(?:由|从)?(\d+)人(?:更正为|改为)/)?.[1];
    for (const prior of lookup.get("room:" + room) ?? []) {
      if (pairs.size >= 1000) break;
      const links = rows.get(prior) ?? [],
        day = scoped(links, prior, "day");
      if (
        date &&
        day &&
        !day.endsWith(
          "-" + date[1].padStart(2, "0") + "-" + date[2].padStart(2, "0"),
        )
      )
        continue;
      if ((old && scoped(links, prior, "registered") === old) || (day && date))
        offer(prior, f.subject, "correction");
    }
  }
  return [...pairs.values()].sort(
    (x, y) => strength[y.reason] - strength[x.reason],
  );
}

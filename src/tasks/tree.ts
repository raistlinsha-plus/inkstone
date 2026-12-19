import type { ProjectTask, taskViewState } from "./project";
import type { TaskPlan } from "../content/tasksPlan";
import { translate as t } from "../i18n";
import { rowId } from "./timelineOrder";
export type ListSpec = {
  id: string;
  name: string;
  icon: number;
  color: number;
  pinned: boolean;
  archived: boolean;
};
export type TaskNode = {
  id: string;
  parentId: string | null;
  lists: string[];
  source?: string | null;
};
export type Filter = {
  id: string;
  name: string;
  lists: string[];
  all: boolean;
};
export type Tree = {
  revision: number;
  nodes: TaskNode[];
  lists: ListSpec[];
  filters: Filter[];
};
export type Item = {
  row: ProjectTask;
  state: ReturnType<typeof taskViewState>;
};
export type Branch = {
  id: string;
  item: Item;
  depth: number;
  parent?: Branch;
  children: Branch[];
  missing: boolean;
  leaves: number;
  completed: number;
  size: number;
  range?: TaskPlan;
  partial: boolean;
  matched: number;
  lists: string[];
};
export const emptyTree = (): Tree => ({
  revision: 0,
  nodes: [],
  lists: [],
  filters: [],
});
export const node = (id: string): TaskNode => ({
  id,
  parentId: null,
  lists: [],
});
export const personalKey = (id: string) =>
  JSON.stringify(["personal:" + id, id]);
export function removeList(tree: Tree, id: string) {
  return {
    ...tree,
    lists: tree.lists.filter((l) => l.id !== id),
    nodes: tree.nodes.map((n) => ({
      ...n,
      lists: n.lists.filter((k) => k !== id),
    })),
    filters: tree.filters.filter((f) => !f.lists.includes(id)),
  };
}
export function changeLists(
  tree: Tree,
  ids: string[],
  list: string,
  value: boolean,
) {
  const keys = new Set(ids);
  const update = (n: TaskNode) => ({
    ...n,
    lists: value
      ? [...new Set([...n.lists, list])]
      : n.lists.filter((id) => id !== list),
  });
  const nodes = tree.nodes.map((n) => (keys.delete(n.id) ? update(n) : n));
  for (const id of keys) nodes.push(update(node(id)));
  return { ...tree, nodes };
}
export function removeNodes(tree: Tree, ids: Set<string>) {
  const parents = new Map(tree.nodes.map((n) => [n.id, n.parentId]));
  return {
    ...tree,
    nodes: tree.nodes
      .filter((n) => !ids.has(n.id))
      .map((n) => {
        let p = n.parentId;
        while (p && ids.has(p)) p = parents.get(p) ?? null;
        return { ...n, parentId: p };
      }),
  };
}
export function moveNode(
  tree: Tree,
  visible: string[],
  from: string,
  to: string | null,
  drop: "before" | "after" | "child",
) {
  const map = new Map(tree.nodes.map((n) => [n.id, n]));
  const moved = map.get(from) ?? node(from);
  const parentId =
    drop === "child" ? to : to ? (map.get(to)?.parentId ?? null) : null;
  const seen = new Set([from]);
  for (let p = parentId; p; p = map.get(p)?.parentId ?? null) {
    if (seen.has(p))
      throw Error(
        t(
          "不能将任务移入自己或子任务。",
          "A task cannot become its own descendant.",
        ),
      );
    seen.add(p);
  }
  if (from === to) return tree;
  const ids = [...new Set([...visible, ...map.keys()])].filter(
    (k) => k !== from,
  );
  const pos = to ? ids.indexOf(to) : -1;
  ids.splice(
    pos < 0 || drop === "child" ? ids.length : pos + Number(drop === "after"),
    0,
    from,
  );
  map.set(from, { ...moved, parentId });
  return { ...tree, nodes: ids.map((id) => map.get(id) ?? node(id)) };
}
export function listMatches(
  tags: string[],
  selected: string[],
  all: boolean,
  unfiled: boolean,
) {
  return unfiled
    ? !tags.length
    : !selected.length ||
        (all
          ? selected.every((k) => tags.includes(k))
          : selected.some((k) => tags.includes(k)));
}
// Build an iterative, source-safe forest. An inactive document never supplies
// a title. A missing or ambiguous parent leaves its children accessible.
export function forest(
  items: Item[],
  tree: Tree,
  manual: boolean,
  legacy: string[] = [],
) {
  const meta = new Map(tree.nodes.map((n) => [n.id, n]));
  const index = new Map<string, Branch>();
  const roots: Branch[] = [];
  const ranked = new Map(
    [...new Set([...meta.keys(), ...legacy])].map((id, i) => [id, i]),
  );
  for (const item of items) {
    const id = rowId(item.row);
    index.set(id, {
      id,
      item,
      depth: 0,
      children: [],
      missing: false,
      leaves: 0,
      completed: 0,
      size: 1,
      partial: false,
      matched: 0,
      lists: meta.get(id)?.lists ?? [],
    });
  }
  const ordered = Array.from(index.values());
  if (manual)
    ordered.sort(
      (a, b) => (ranked.get(a.id) ?? Infinity) - (ranked.get(b.id) ?? Infinity),
    );
  for (const b of ordered) {
    const parentId = meta.get(b.id)?.parentId;
    b.parent = parentId ? index.get(parentId) : undefined;
    b.missing = !!parentId && !b.parent;
    if (b.parent) b.parent.children.push(b);
    else roots.push(b);
  }
  const sequence: Branch[] = [],
    stack = roots.slice().reverse();
  while (stack.length) {
    const b = stack.pop()!;
    b.depth = b.parent ? b.parent.depth + 1 : 0;
    sequence.push(b);
    if (!b.children.length) {
      b.leaves = 1;
      b.completed = Number(b.item.row.task.done);
    }
    for (let i = b.children.length - 1; i >= 0; i--) stack.push(b.children[i]);
  }
  for (let i = sequence.length - 1; i >= 0; i--) {
    const b = sequence[i],
      p = b.parent;
    if (p) {
      p.leaves += b.leaves;
      p.completed += b.completed;
      p.size += b.size;
    }
  }
  return { index, sequence, roots, meta };
}
export function descendants(b: Branch) {
  const queue = [b];
  for (let i = 0; i < queue.length; i++)
    for (const c of queue[i].children) queue.push(c);
  return queue;
}
export function pathLabel(b: Branch, include = false) {
  const names: string[] = [];
  let item = include ? b : b.parent;
  while (item && names.length < 3) {
    names.unshift(item.item.row.task.title);
    item = item.parent;
  }
  if (item) names.unshift("…");
  return names.join(" › ");
}
export function displayTree(
  sequence: Branch[],
  keep: (b: Branch) => boolean,
  folded: Set<string>,
) {
  const found = sequence.filter(keep);
  const shown = new Set(found.map((b) => b.id));
  for (const b of sequence) {
    b.matched = Number(shown.has(b.id));
    b.range = undefined;
  }
  for (let i = sequence.length - 1; i >= 0; i--) {
    const b = sequence[i];
    b.partial = b.size > b.matched;
    if (!b.parent || !b.matched) continue;
    const p = b.parent;
    p.matched += b.matched;
    for (const plan of [
      b.range,
      shown.has(b.id) ? b.item.row.task.plan : undefined,
    ]) {
      if (plan)
        p.range = p.range
          ? {
              start: plan.start < p.range.start ? plan.start : p.range.start,
              end: plan.end > p.range.end ? plan.end : p.range.end,
            }
          : plan;
    }
  }
  const hidden = new Set<string>();
  const visible = sequence.filter((b) => {
    if (
      b.parent &&
      (hidden.has(b.parent.id) ||
        (shown.has(b.parent.id) && folded.has(b.parent.id)))
    ) {
      hidden.add(b.id);
      return false;
    }
    return shown.has(b.id);
  });
  return { visible, found, shown };
}

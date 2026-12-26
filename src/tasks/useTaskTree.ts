import type { ProjectTask } from "./project";
import { useState, useRef, useEffect, useMemo } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { rowId } from "./timelineOrder";
import {
  changeLists,
  emptyTree,
  forest,
  moveNode,
  removeNodes,
  displayTree,
  listMatches,
  descendants,
  node,
  personalKey,
  type Branch,
  type Item,
  type Tree,
  type ListSpec,
} from "./tree";
import { addDays } from "../content/calendar";
import {
  taskLine,
  setTaskPlan,
  changeTrackedTask,
  withStatus,
  type TaskDraft,
} from "../content/tasks";
import type { PersonalRecord } from "./personal";
import { translate as t } from "../i18n";

type Change = { id: string; expectedHash: string; content: string };
type Undo = { tree: Tree; changes: Change[]; label:string };
type Panel =
  | { mode: "manage"; draft: ListSpec; remove?: boolean }
  | { mode: "pick"; ids: string[] }
  | { mode: "child"; id: string; after?: string }
  | { mode: "branch" | "delete" | "complete" | "shift" | "copy"; id: string }
  | { mode: "save" };
const storage = "inkstone:task-tree:preview:v1";
function local(): Tree {
  return JSON.parse(localStorage.getItem(storage) ?? "null") ?? emptyTree();
}
function foldedAt(key: string): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(key) || "[]"));
  } catch {
    return new Set();
  }
}
export function useTaskTree(
  items: Item[],
  options: {
    visible: (item: Item) => boolean;
    space: string;
    view: string;
    layout: string;
    manual: boolean;
    legacy: string[];
    onPersonalChanges?: (changes: PersonalRecord[]) => void;
    onRefresh: () => void;
    showAll: () => void;
    manualSort: () => void;
    quickAdd: (draft: TaskDraft) => Promise<void>;
    locked: boolean;
    complete: (row: ProjectTask) => Promise<void>;
    open: (item: Item) => void;
  },
) {
  const { space, view, layout, manual, legacy } = options;
  const [tree, setTree] = useState<Tree>(() => {
    try {
      return isTauri() ? emptyTree() : local();
    } catch {
      return emptyTree();
    }
  });
  const [ready, setReady] = useState(!isTauri()),
    [saving, setSaving] = useState(false);
  const [undo, setUndo] = useState<Undo>();
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState(""),
    [filters, setFilters] = useState<string[]>([]);
  const [every, setEvery] = useState(false),
    [unfiled, setUnfiled] = useState(false),
    [rootsOnly, setRootsOnly] = useState(false);
  const [focus, setFocus] = useState("");
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [panel, setPanel] = useState<Panel>();
  const [nextParent, setNextParent] = useState<string>();
  const latest = useRef(0),
    pending = useRef(false);
  const foldKey = "inkstone:folds:" + space + ":" + view + ":" + layout;
  const [folds, setFolds] = useState(() => ({
    key: foldKey,
    ids: foldedAt(foldKey),
  }));
  const folded = folds.key === foldKey ? folds.ids : foldedAt(foldKey);
  const active = tree.lists
    .filter((l) => !l.archived)
    .sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const selected = filters.filter((id) => active.some((l) => l.id === id));
  const data = useMemo(
    () => forest(items, tree, manual, legacy),
    [items, tree, manual, legacy],
  );
  const branch = data.index.get(focus);
  const subset = branch ? new Set(descendants(branch).map((b) => b.id)) : null;
  const term = query.trim().toLocaleLowerCase();
  const { visible, found, shown } = displayTree(
    data.sequence,
    (b) =>
      options.visible(b.item) &&
      (!subset || subset.has(b.id)) &&
      (!rootsOnly || layout !== "board" || !b.parent || b === branch) &&
      listMatches(b.lists, selected, every, unfiled) &&
      (!term || b.item.row.task.title.toLocaleLowerCase().includes(term)),
    term || layout === "board" ? new Set() : folded,
  );
  const selectedIds = found
    .filter((b) => selection?.has(b.id) && !b.item.row.task.duplicate)
    .map((b) => b.id);
  const locked = options.locked || !ready || saving;
  function toggle(id: string) {
    const ids = new Set(folded);
    if (!ids.delete(id)) ids.add(id);
    setFolds({ key: foldKey, ids });
    try {
      localStorage.setItem(foldKey, JSON.stringify([...ids]));
    } catch {}
  }
  async function reload() {
    const req = ++latest.current;
    try {
      const state = isTauri() ? await invoke<Tree>("task_tree_read") : local();
      if (req !== latest.current || pending.current) return;
      setTree(state ?? emptyTree());
      setReady(true);
      if (state?.revision !== tree.revision) setUndo(undefined);
    } catch (e) {
      if (req === latest.current) {
        setReady(false);
        setMessage(String(e));
      }
    }
  }
  useEffect(() => {
    if (isTauri()) void reload();
    return () => {
      latest.current++;
    };
  }, []);
  function reset() {
    setFocus("");
    setQuery("");
    setFilters([]);
    setUnfiled(false);
    setRootsOnly(false);
    setSelection(null);
  }
  function scope(ids: string[], mode = every, unsorted = false) {
    options.showAll();
    setFilters(ids);
    setEvery(mode);
    setUnfiled(unsorted);
    setSelection(null);
    setFocus("");
    setRootsOnly(false);
  }
  function focusOn(id: string) {
    reset();
    options.showAll();
    setFocus(id);
    if (folded.has(id)) toggle(id);
    setPanel(undefined);
  }
  async function commit(next: Tree, changes: Change[] = [], undoing = false) {
    if (locked || pending.current)
      throw Error(
        t(
          "任务正在更新，请稍后再试。",
          "Tasks are being updated. Try again shortly.",
        ),
      );
    pending.current = true;
    setSaving(true);
    setMessage("");
    const revision = tree.revision;
    try {
      const before = new Map(
        items
          .filter((i) => i.row.document.personal)
          .map((i) => [i.row.task.id, i.row.document.content]),
      );
      let hashes: string[] = [];
      if (isTauri())
        hashes = await invoke<string[]>("task_tree_commit", {
          tree: { ...next, revision },
          changes,
        });
      else {
        if (local().revision !== revision)
          throw Error(
            t("任务结构已变化，请刷新。", "Task structure changed. Refresh."),
          );
        if (changes.length && !options.onPersonalChanges)
          throw Error(
            t(
              "请在桌面应用中批量修改任务。",
              "Open the desktop app for batch edits.",
            ),
          );
        hashes = changes.map(() => crypto.randomUUID());
        localStorage.setItem(
          storage,
          JSON.stringify({ ...next, revision: revision + 1 }),
        );
      }
      setTree({ ...next, revision: revision + 1 });
      const affectedIds=new Set(changes.map(c=>c.id));
      const affectedRows=items.filter(i=>affectedIds.has(i.row.task.id));
      const changedLists=next.lists.length!==tree.lists.length || next.lists.some((l,i)=>JSON.stringify(l)!==JSON.stringify(tree.lists[i]));
      const undoLabel=changes.length?t("批量修改","Batch edit")+" · "+changes.length+" · "+(affectedRows[0]?.row.task.title??""):
        changedLists?t("清单变更","List change"):
        JSON.stringify(next.filters)!==JSON.stringify(tree.filters)?t("筛选变更","Filter change"):t("任务层级、顺序或所属清单","Task hierarchy, order or lists");
      setUndo(
        undoing
          ? undefined
          : {
              tree,
              label:undoLabel,
              changes: changes.map((c, i) => ({
                id: c.id,
                content: before.get(c.id) ?? "",
                expectedHash: hashes[i],
              })),
            },
      );
      if (changes.length) {
        if (options.onPersonalChanges)
          options.onPersonalChanges(
            changes.map((c, i) => ({ ...c, hash: hashes[i] })),
          );
        else options.onRefresh();
        window.dispatchEvent(new Event("inkstone:personal-tasks-changed"));
      }
      setPanel(undefined);
      setSelection(null);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  async function attempt(action: () => Promise<void> | void) {
    setMessage("");
    try {
      await action();
    } catch (e) {
      setMessage(e instanceof Error ? e.message : String(e));
    }
  }
  function move(
    from: string,
    to: string | null,
    drop: "before" | "after" | "child",
  ) {
    void attempt(async () => {
      if (locked) return;
      if (
        !data.index.has(from) ||
        data.index.get(from)?.item.row.task.duplicate ||
        (to && data.index.get(to)?.item.row.task.duplicate)
      )
        throw Error(t("请先修复重复编号。", "Resolve duplicate IDs first."));
      const next = moveNode(
        tree,
        data.sequence
          .filter((b) => !b.item.row.task.duplicate)
          .map((b) => b.id),
        from,
        to,
        drop,
      );
      if (next === tree) return;
      await commit(next);
      options.manualSort();
      const parentId=next.nodes.find(n=>n.id===from)?.parentId;
      const parent=parentId ? data.index.get(parentId) : undefined;
      setMessage((data.index.get(from)?.item.row.task.title ?? "")+" · "+t("层级 ","Level ")+(parent ? parent.depth+2 : 1)+" · "+(parent?.item.row.task.title ?? t("顶层","Root")));
      if (to && drop === "child" && folded.has(to)) toggle(to);
    });
  }
  function indent(b: Branch, out: boolean) {
    if (out) {
      if (b.parent) move(b.id, b.parent.id, "after");
      return;
    }
    const siblings = b.parent?.children ?? data.roots;
    const before = siblings
      .slice(0, siblings.indexOf(b))
      .reverse()
      .find((x) => shown.has(x.id));
    if (before) move(b.id, before.id, "child");
  }
  function assign(ids: string[], list: string, value = true) {
    void attempt(() => commit(changeLists(tree, ids, list, value)));
  }
  async function createTask(
    draft: TaskDraft,
    parentId: string | null,
    lists: string[],
    after?: string,
  ) {
    const id = personalKey(draft.id);
    let next = {
      ...tree,
      nodes: [
        ...tree.nodes,
        { ...node(id), parentId, lists: [...new Set(lists)] },
      ],
    };
    if (after)
      next = moveNode(
        next,
        data.sequence.map((b) => b.id),
        id,
        after,
        "after",
      );
    if (isTauri() || options.onPersonalChanges)
      await commit(next, [
        { id: draft.id, content: taskLine(draft), expectedHash: "" },
      ]);
    else {
      await options.quickAdd(draft);
      await commit(next);
    }
    if (parentId && folded.has(parentId)) toggle(parentId);
    if (after) options.manualSort();
    if (view !== "today" && view !== "upcoming" && view !== "personal")
      options.showAll();
  }
  function child(b: Branch, sibling = false) {
    setPanel({ mode: "child", id: b.id, after: sibling ? b.id : undefined });
  }
  function action(
    b: Branch,
    mode: "branch" | "delete" | "complete" | "shift" | "copy",
  ) {
    setPanel({ mode, id: b.id });
  }
  function affected(b: Branch) {
    const all = descendants(b),
      ids = new Set(all.map((item) => item.id));
    const missing = tree.nodes.some(
      (n) => n.parentId && ids.has(n.parentId) && !ids.has(n.id),
    );
    return { all, missing, hidden: all.filter((x) => !shown.has(x.id)).length };
  }
  async function operate(
    b: Branch,
    mode: "delete" | "shift" | "complete" | "copy",
    step: number,
    whole = true,
  ) {
    const { all, missing } = affected(b);
    if (missing && whole)
      throw Error(
        t(
          "部分子项当前不可访问，未做任何修改。",
          "Some descendants are unavailable. Nothing was changed.",
        ),
      );
    const targets = (whole ? all : [b]).filter(
      (x) => mode !== "shift" || x.item.row.task.plan,
    );
    if (mode === "complete" && !whole && !b.item.row.document.personal) {
      await options.complete(b.item.row);
      setPanel(undefined);
      return;
    }
    if (
      targets.some(
        (x) => x.item.row.task.duplicate || x.item.row.task.planConflict,
      )
    )
      throw Error(
        t(
          "请先修复重复编号或日期冲突。",
          "Resolve duplicate IDs or plan conflicts first.",
        ),
      );
    let next = tree;
    const changes: Change[] = [];
    if (mode === "copy") {
      const copies = new Map<string, string>(),
        nodes = tree.nodes.slice();
      for (const x of targets) {
        const id = crypto.randomUUID(),
          key = personalKey(id),
          task = x.item.row.task;
        copies.set(x.id, key);
        let content = taskLine({ id, title: task.title, due: task.due });
        if (task.plan) content = setTaskPlan(content, id, task.plan);
        changes.push({ id, expectedHash: "", content });
        nodes.push({
          id: key,
          parentId: x.parent ? (copies.get(x.parent.id) ?? null) : null,
          lists: x.lists,
          source: x.id,
        });
      }
      next = { ...tree, nodes };
    } else {
      if (targets.some((x) => !x.item.row.document.personal))
        throw Error(
          t(
            "分支含文档行动项。请先创建个人副本，原文与任务均未更改。",
            "This branch contains note tasks. Make a personal copy first. Nothing was changed.",
          ),
        );
      for (const x of targets) {
        const { task, document: doc } = x.item.row;
        if (
          (mode === "shift" && !task.plan) ||
          (mode === "complete" && task.done)
        )
          continue;
        const content =
          mode === "delete"
            ? ""
            : mode === "complete"
              ? changeTrackedTask(doc.content, task, withStatus(task, "done"))
              : setTaskPlan(doc.content, task.id, {
                  start: addDays(task.plan!.start, step),
                  end: addDays(task.plan!.end, step),
                });
        changes.push({ id: task.id, expectedHash: doc.hash, content });
      }
      if (mode === "delete")
        next = removeNodes(tree, new Set(targets.map((x) => x.id)));
    }
    if (!changes.length)
      throw Error(t("没有需要修改的任务。", "No tasks to change."));
    await commit(next, changes);
    if (mode === "complete")
      window.dispatchEvent(new Event("inkstone:active-day"));
    if (mode === "copy") {
      reset();
      options.showAll();
    }
  }
  function check(b: Branch, done: boolean, ordinary: () => Promise<void>) {
    if (done && b.children.length && b.completed < b.leaves) {
      action(b, "complete");
      return;
    }
    return ordinary().then(() => {
      const p = b.parent;
      if (
        done &&
        p &&
        !p.item.row.task.done &&
        p.children.every((c) => c === b || c.item.row.task.done)
      )
        setNextParent(p.id);
    });
  }
  return {
    tree,
    ready,
    locked,
    saving,
    reload,
    undo,
    undoLast: () =>
      undo && attempt(() => commit(undo.tree, undo.changes, true)),
    commit,
    attempt,
    active,
    selected,
    unfiled,
    every,
    setEvery,
    query,
    setQuery,
    focus: branch,
    focusOn,
    rootsOnly,
    setRootsOnly,
    scope,
    reset,
    data,
    found,
    shown,
    visible,
    folded,
    toggle,
    move,
    indent,
    assign,
    createTask,
    child,
    action,
    affected,
    operate,
    check,
    selection,
    setSelection,
    selectedIds,
    panel,
    setPanel,
    message,
    setMessage,
    nextParent,
    setNextParent,
    get: (row: ProjectTask) => data.index.get(rowId(row)),
    layout,
    open: options.open,
  };
}
export type TaskTree = ReturnType<typeof useTaskTree>;

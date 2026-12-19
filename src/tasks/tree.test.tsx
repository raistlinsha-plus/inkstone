// @vitest-environment jsdom
import { useState } from "react";
import { test, expect, vi, afterEach } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  forest,
  node,
  emptyTree,
  personalKey,
  displayTree,
  changeLists,
  listMatches,
  moveNode,
  removeList,
  removeNodes,
  type Item,
} from "./tree";
import { taskCalendarRows, taskViewState, projectTasks } from "./project";
import { taskLine, setTaskPlan } from "../content/tasks";
import { personalRow, applyPersonalChanges } from "./personal";
import TaskList from "./TaskList";
vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: vi.fn(),
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
});
const asId = (i: number) =>
  "5c093164-f764-4d24-b59f-" + String(i).padStart(12, "0");
const key = (i: number) => personalKey(asId(i));
const mock = (i: number) =>
  ({
    row: {
      task: { id: asId(i), title: "item " + i, done: i % 2 === 0 },
      document: { documentId: "personal:" + asId(i), personal: true },
    },
  }) as Item;
test("arbitrary depth uses an iterative forest, rejects descendant moves and promotes surviving children", () => {
  const items = Array.from({ length: 1000 }, (_, i) => mock(i));
  const tree = {
    ...emptyTree(),
    nodes: items.map((_, i) => ({
      ...node(key(i)),
      parentId: i ? key(i - 1) : null,
    })),
  };
  const { sequence, roots } = forest(items, tree, true);
  expect(sequence[999].depth).toBe(999);
  expect(roots[0].leaves).toBe(1);
  expect(() => moveNode(tree, [], key(0), key(981), "child")).toThrow();
  expect(
    displayTree(sequence, () => true, new Set([key(800)])).visible.length,
  ).toBe(801);
  expect(
    displayTree(sequence, (b) => b.id === key(999), new Set()).visible.map(
      (b) => b.id,
    ),
  ).toEqual([key(999)]);
  // A collapsed ancestor hides matched grandchildren through excluded parents.
  expect(
    displayTree(
      sequence,
      (b) => b.id === key(0) || b.id === key(999),
      new Set([key(0)]),
    ).visible.map((b) => b.id),
  ).toEqual([key(0)]);
  const updated = removeNodes(tree, new Set([key(2)]));
  expect(updated.nodes.find((n) => n.id === key(3))?.parentId).toBe(key(1));
});
test("wide trees count only leaves, with rollups restricted to matching children", () => {
  const items = Array.from({ length: 10000 }, (_, i) => mock(i));
  items[3].row.task.plan = { start: "2026-02-01", end: "2026-02-16" };
  items[4].row.task.plan = { start: "2026-01-08", end: "2026-02-19" };
  const tree = {
    ...emptyTree(),
    nodes: items.map((_, i) => ({
      ...node(key(i)),
      parentId: i ? key(0) : null,
    })),
  };
  const { roots, sequence } = forest(items, tree, false);
  expect(roots[0].leaves).toBe(9999);
  expect(roots[0].completed).toBe(4999);
  displayTree(sequence, (b) => b.id !== key(4), new Set());
  expect(roots[0].range).toEqual(items[3].row.task.plan);
  expect(roots[0].partial).toBe(true);
});
test("three lists create one calendar due item and deletion never removes tasks", () => {
  const doc = personalRow({
    id: asId(0),
    hash: "a",
    content: taskLine({ title: "Tea", id: asId(0), due: "2026-04-04" }),
  });
  const items = projectTasks([doc]).map((row) => ({
    row,
    state: taskViewState(row, "2026-04-04", "UTC"),
  }));
  let tree = emptyTree();
  for (const list of ["a", "b", "c", "c"])
    tree = changeLists(tree, [key(0)], list, true);
  const { sequence } = forest(items, tree, true);
  expect(sequence[0].lists).toEqual(["a", "b", "c"]);
  const view = displayTree(
    sequence,
    (b) => listMatches(b.lists, ["a", "b", "c"], true, false),
    new Set(),
  );
  expect(
    taskCalendarRows(
      view.found.map((b) => b.item.row),
      "UTC",
      { due: "Due", follow: "Follow", slot: "Time" },
    ),
  ).toHaveLength(1);
  expect(removeList(tree, "b").nodes[0].lists).toEqual(["a", "c"]);
});
test("create a child under a personal task, enter two lists, inspect board and gantt and restore the tree", async () => {
  const doc = personalRow({
    id: asId(0),
    hash: "a",
    content: taskLine({ title: "读书会", id: asId(0) }),
  });
  let persisted = [doc];
  function Demo() {
    const [docs, set] = useState(persisted);
    return (
      <TaskList
        spaceId="demo"
        documents={docs}
        busy={false}
        onPersonalChanges={(changes) =>
          set((old) => (persisted = applyPersonalChanges(old, changes)))
        }
        onRefresh={vi.fn()}
        onCalendar={vi.fn()}
        onQuickAdd={vi.fn()}
        onOpen={vi.fn()}
        onAskForHelp={vi.fn()}
        onUndo={vi.fn()}
        canUndo={false}
        onPatch={vi.fn()}
      />
    );
  }
  const click = (name: string | RegExp, scope: HTMLElement = document.body) =>
    fireEvent.click(within(scope).getByRole("button", { name }));
  const closed = () =>
    waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const submitDialog = (name: string, value: string, action: string) => {
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByRole("textbox", { name }), {
      target: { value },
    });
    click(action, dialog);
    return closed();
  };
  render(<Demo />);
  const nav = screen.getByRole("navigation", { name: "任务视图" });
  click(/^全部任务/, nav);
  for (const list of ["我的活动", "重要"]) {
    click("新建清单", nav);
    await submitDialog("清单名称", list, "保存");
  }
  click("添加子任务 · 读书会");
  await submitDialog("新任务标题", "请小李来", "添加");
  expect(screen.getByText("请小李来")).toBeTruthy();
  click("请小李来");
  const detail = within(screen.getByRole("dialog"));
  for (const list of ["我的活动", "重要"]) {
    fireEvent.click(detail.getByRole("checkbox", { name: list }));
    await waitFor(() =>
      expect(
        (detail.getByRole("checkbox", { name: list }) as HTMLInputElement)
          .checked,
      ).toBe(true),
    );
  }
  fireEvent.click(detail.getByRole("button", { name: "取消" }));
  await closed();
  click(/^我的活动/, nav);
  click(/^重要/, nav);
  click("属于任一");
  expect(document.querySelectorAll(".tr-row")).toHaveLength(1);
  const layout = screen.getByRole("group", { name: "任务布局" });
  click("看板", layout);
  expect(document.querySelectorAll(".task-card")).toHaveLength(1);
  click("甘特", layout);
  expect(document.querySelectorAll(".tl-row[data-row-id]")).toHaveLength(1);
  cleanup();
  render(<Demo />);
  expect(screen.getByRole("button", { name: "折叠 · 读书会" })).toBeTruthy();
}, 12000);

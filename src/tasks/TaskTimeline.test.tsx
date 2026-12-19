// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  act,
} from "@testing-library/react";
import { scanTrackedTasks, setTaskPlan, taskLine } from "../content/tasks";
import { addDays, dateInZone } from "../content/calendar";
import TaskList from "./TaskList";
import { adjustPlan, timeAxis } from "./TaskTimeline";
import { taskViewState } from "./project";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: async () => null,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});
const task = {
  id: "26e33380-f22f-4def-8c9f-2579e32faa84",
  title: "采购茶点",
  waiting: true,
  followOn: "2027-03-05",
  due: "2027-03-29",
  slot: {
    zone: "America/New_York",
    start: "2027-03-28T11:10:11-04:00",
    end: "2027-03-28T12:15:14-04:00",
  },
};
const doc = {
  documentId: "d",
  title: "读书会",
  path: "读书会.md",
  hash: "a",
  content: "# 读书会\r\n\r\n" + taskLine(task),
};
const plan = { start: "2027-03-12", end: "2027-03-15" };

function setup(content = doc.content) {
  const onPatch = vi.fn().mockResolvedValue(undefined);
  const onOpen = vi.fn(),
    onUndo = vi.fn(),
    onCalendar = vi.fn();
  function renderApp(hash: string) {
    return (
      <TaskList
        documents={[{ ...doc, hash, content }]}
        spaceId="s"
        busy={false}
        onPatch={onPatch}
        onOpen={onOpen}
        onCalendar={onCalendar}
        onUndo={onUndo}
        canUndo
        onQuickAdd={vi.fn()}
        onAskForHelp={vi.fn()}
        onRefresh={vi.fn()}
      />
    );
  }
  const view = render(renderApp("a"));
  fireEvent.click(screen.getByRole("button", { name: /^全部任务/ }));
  fireEvent.click(button("甘特"));
  return {
    onPatch,
    onOpen,
    onUndo,
    onCalendar,
    refresh: () => view.rerender(renderApp("b")),
  };
}
function button(name: string) {
  return screen.getByRole("button", { name });
}
function input(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label, { exact: false }), {
    target: { value },
  });
}
it("covers a Monday week, a four-week interval or three calendar months without DST drift", () => {
  expect(timeAxis("2028-01-31", "month")).toMatchObject({
    start: "2028-01-01",
    end: "2028-04-01",
    length: 91,
    prev: "2027-10-01",
    next: "2028-04-01",
  });
  expect(timeAxis("2027-03-14", "week")).toMatchObject({
    start: "2027-03-08",
    end: "2027-04-05",
    length: 28,
  });
  expect(timeAxis("2027-03-14", "day")).toMatchObject({
    start: "2027-03-08",
    end: "2027-03-15",
    length: 7,
  });
  const row = {
    document: doc,
    task: { ...scanTrackedTasks(doc.content)[0], plan },
  };
  expect(taskViewState(row, "2027-03-15", "UTC")).toMatchObject({
    today: true,
    upcoming: true,
  });
  expect(
    taskViewState(
      { ...row, task: { ...row.task, waiting: false } },
      "2027-03-16",
      "UTC",
    ).today,
  ).toBe(false);
});
it("draws either direction, slides or resizes one end without inverting the interval", () => {
  expect(adjustPlan(undefined, plan.end, -3, "new")).toEqual(plan);
  expect(adjustPlan(undefined, plan.start, 3, "new")).toEqual(plan);
  expect(adjustPlan(plan, plan.start, 1, "move")).toEqual({
    start: "2027-03-13",
    end: "2027-03-16",
  });
  expect(adjustPlan(plan, plan.start, 11, "start")).toEqual({
    ...plan,
    start: plan.end,
  });
  expect(adjustPlan(plan, plan.end, -8, "end")).toEqual({
    ...plan,
    end: plan.start,
  });
});
it("opens from keyboard, validates both dates and changes only the plan, with source and undo", async () => {
  const { onPatch, onOpen, onUndo } = setup();
  fireEvent.click(button("打开原文 · 采购茶点"));
  expect(onOpen).toHaveBeenCalledWith({
    documentId: "d",
    path: doc.path,
    line: 3,
    taskId: task.id,
  });
  fireEvent.click(button("添加计划 · 采购茶点"));
  input("计划开始日", plan.start);
  input("计划结束日", "2027-03-11");
  fireEvent.click(button("保存任务"));
  expect(screen.getByRole("alert").textContent).toContain(
    "结束日不能早于开始日",
  );
  expect(onPatch).not.toHaveBeenCalled();
  input("计划结束日", plan.end);
  await act(async () => {
    fireEvent.click(button("保存任务"));
  });
  expect(onPatch).toHaveBeenCalledExactlyOnceWith({
    documentId: "d",
    expectedHash: "a",
    content: setTaskPlan(doc.content, task.id, plan),
  });
  expect(scanTrackedTasks(onPatch.mock.calls[0][0].content)[0]).toMatchObject({
    ...task,
    plan,
  });
  fireEvent.click(button("撤销上次修改"));
  expect(onUndo).toHaveBeenCalledOnce();
});
it("can remove a plan with exact restoration of original document", async () => {
  const { onPatch } = setup(setTaskPlan(doc.content, task.id, plan));
  fireEvent.click(button("采购茶点"));
  fireEvent.click(button("清除计划"));
  await act(async () => {
    fireEvent.click(button("保存任务"));
  });
  expect(onPatch).toHaveBeenCalledExactlyOnceWith({
    documentId: "d",
    expectedHash: "a",
    content: doc.content,
  });
});
it("rejects date edits when the document has changed", () => {
  const { onPatch, refresh } = setup();
  fireEvent.click(button("采购茶点"));
  input("计划开始日", plan.start);
  refresh();
  expect(screen.getByRole("alert").textContent).toContain("原文已更改");
  expect((button("保存任务") as HTMLButtonElement).disabled).toBe(true);
  expect(onPatch).not.toHaveBeenCalled();
});
it.each([0, 6])("blocks a stale move from day %i of the displayed week", (offset) => {
  // A Sunday dragged forward leaves the viewport and becomes a locator.
  const start = addDays(timeAxis(dateInZone(), "day").start, offset);
  const { onPatch, refresh } = setup(
    setTaskPlan(doc.content, task.id, { start, end: addDays(start, 1) }),
  );
  const bar = document.querySelector(".tl-bar") as HTMLButtonElement;
  const track = bar.parentElement!;
  track.getBoundingClientRect = () => new DOMRect(0, 0, 700, 50);
  track.setPointerCapture = vi.fn();
  const clientX = 50 + offset * 100;
  fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX });
  fireEvent.pointerMove(track, { pointerId: 1, clientX: clientX + 100 });
  if (offset === 6) expect(track.querySelector(".tl-locate")).toBeTruthy();
  else expect(bar.dataset.drag).toBe("true");
  expect(screen.getByText(/Esc 取消/).textContent).toContain(addDays(start, 1));
  refresh();
  fireEvent.pointerUp(track, { pointerId: 1, clientX: clientX + 100 });
  expect(onPatch).not.toHaveBeenCalled();
  expect(screen.getByRole("alert").textContent).toContain("原文已变化");
});
it("shows malformed or duplicate date records as a conflict without offering a drag target", () => {
  const source = setTaskPlan(doc.content, task.id, plan);
  const { onPatch } = setup(source + "\n" + source.split("\n").at(-1));
  expect(document.querySelector("[data-adjust]")).toBeNull();
  fireEvent.click(button("计划需核对"));
  expect(screen.getByRole("alert").textContent).toContain("计划记录重复");
  expect(onPatch).not.toHaveBeenCalled();
});

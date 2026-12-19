// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  act,
} from "@testing-library/react";
import { scanTrackedTasks, taskLine } from "../content/tasks";
import TaskList from "./TaskList";

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: () => false,
  invoke: async () => null,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const scheduled = {
  id: "cedbe9a9-176b-46b7-9215-eeb77d4ac347",
  title: "备课",
  due: "2027-07-30",
  slot: {
    start: "2027-07-20T12:00:00+08:00",
    end: "2027-07-20T13:00:00+08:00",
    zone: "Asia/Shanghai",
  },
};
const waiting = {
  ...scheduled,
  id: "a9d64c66-fafe-44f2-95d5-ebc5d14cfa7c",
  title: "收集材料",
  waiting: true,
  followOn: "2027-07-16",
};
const done = {
  ...waiting,
  id: "980dc36f-26ec-4dc2-8773-a47fe383f7cd",
  title: "初稿",
  done: true,
};
const corpus = [
  "# 课程",
  taskLine(scheduled),
  taskLine(waiting),
  taskLine(done),
  "尾注",
].join("\r\n");

function setup(content = corpus, personal = false) {
  const onPatch = vi.fn().mockResolvedValue(undefined);
  const onOpen = vi.fn();
  function component(hash: string) {
    return (
      <TaskList
        spaceId="s"
        documents={[
          { documentId: "a", hash, content, title: "课程", path: "课程.md" },
          ...(personal
            ? [
                {
                  personal: true,
                  documentId: "personal:" + scheduled.id,
                  hash,
                  content: taskLine({
                    ...scheduled,
                    title: "带钥匙",
                    inProgress: true,
                  }),
                  title: "个人任务",
                  path: "",
                },
              ]
            : []),
        ]}
        busy={false}
        onPatch={onPatch}
        onQuickAdd={vi.fn()}
        onCalendar={vi.fn()}
        onOpen={onOpen}
        onRefresh={vi.fn()}
        onAskForHelp={vi.fn()}
        canUndo={false}
        onUndo={vi.fn()}
      />
    );
  }
  const view = render(component("1"));
  fireEvent.click(screen.getByRole("button", { name: /^全部任务/ }));
  fireEvent.click(screen.getByRole("button", { name: "看板" }));
  return { onPatch, onOpen, refresh: () => view.rerender(component("2")) };
}

function menu(title: string) {
  return screen.getByRole<HTMLSelectElement>("combobox", {
    name: "移动任务 · " + title,
  });
}

it("separates explicit progress from follow-up, scheduled dates, and completion", () => {
  const { onOpen } = setup();
  const todo = within(screen.getByRole("region", { name: "待开始" }));
  expect(todo.getAllByRole("article")).toHaveLength(2);
  expect(todo.getByRole("button", { name: waiting.title })).toBeTruthy();
  expect(todo.getByText(/跟进 2027-07-16/)).toBeTruthy();
  expect(
    within(screen.getByRole("region", { name: "进行中" })).queryAllByRole(
      "article",
    ),
  ).toHaveLength(0);
  const complete = within(screen.getByRole("region", { name: "已完成" }));
  expect(complete.getByRole("button", { name: done.title })).toBeTruthy();
  const scheduledCard = todo
    .getByRole("button", { name: scheduled.title })
    .closest("article")!;
  fireEvent.click(within(scheduledCard).getByRole("button", { name: "课程" }));
  expect(onOpen).toHaveBeenCalledWith({
    path: "课程.md",
    line: scanTrackedTasks(corpus)[0].line,
    taskId: scheduled.id,
  });
  fireEvent.click(screen.getByRole("button", { name: "列表" }));
  expect(screen.getByRole("heading", { name: "全部任务" })).toBeTruthy();
});

it("retains a follow-up on completion and on explicit moves to in progress", async () => {
  const { onPatch } = setup();
  for (const value of ["active", "done"]) {
    await act(async () => {
      fireEvent.change(menu(waiting.title), { target: { value } });
    });
    expect(onPatch).toHaveBeenLastCalledWith({
      documentId: "a",
      expectedHash: "1",
      content:
        value === "done"
          ? corpus.replace(
              taskLine(waiting),
              taskLine({ ...waiting, done: true }),
            )
          : corpus + "\r\n<!--inkstone-progress:v1 " + waiting.id + "-->",
    });
  }
});

it("moves via drag without copying the task or changing its time slot", async () => {
  const { onPatch } = setup();
  const lane = screen.getByRole("region", { name: "进行中" });
  document.elementFromPoint = () => lane;
  const card = screen.getByRole("button", { name: scheduled.title });
  fireEvent.pointerDown(card, { pointerId: 1, button: 0, clientX: 10 });
  fireEvent.pointerMove(card, { pointerId: 1, clientX: 260 });
  expect(lane.dataset.target).toBe("true");
  await act(async () => {
    fireEvent.pointerUp(card, { pointerId: 1, clientX: 260 });
  });
  expect(onPatch).toHaveBeenCalledWith({
    documentId: "a",
    expectedHash: "1",
    content: corpus + "\r\n<!--inkstone-progress:v1 " + scheduled.id + "-->",
  });
  expect(scanTrackedTasks(onPatch.mock.calls[0][0].content)[0]).toMatchObject({
    ...scheduled,
    inProgress: true,
  });
});

it("blocks writes after refresh during drag and on duplicated task identities", () => {
  const { onPatch, refresh } = setup(corpus + "\r\n" + taskLine(scheduled));
  expect(
    screen
      .getAllByRole<HTMLSelectElement>("combobox", { name: "移动任务 · 备课" })
      .every((el) => el.disabled),
  ).toBe(true);
  const card = menu(waiting.title).closest("article")!;
  document.elementFromPoint = () =>
    screen.getByRole("region", { name: "进行中" });
  fireEvent.pointerDown(card, { pointerId: 2, button: 0, clientX: 4 });
  fireEvent.pointerMove(card, { pointerId: 2, clientX: 100 });
  refresh();
  fireEvent.pointerUp(card, { pointerId: 2, clientX: 100 });
  expect(screen.getByRole("alert").textContent).toContain("任务已变化");
  expect(onPatch).not.toHaveBeenCalled();
});

it("reflects progress in the list, task details, board, filters and Gantt", async () => {
  const source = corpus + "\r\n<!--inkstone-progress:v1 " + waiting.id + "-->";
  const { onPatch } = setup(source);
  expect(
    within(screen.getByRole("region", { name: "进行中" })).getByRole("button", {
      name: waiting.title,
    }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "甘特" }));
  const taskButton = screen.getByRole("button", { name: waiting.title });
  expect(taskButton.closest(".tl-row")?.getAttribute("data-state")).toBe(
    "active",
  );
  fireEvent.click(screen.getByRole("button", { name: "列表" }));
  fireEvent.click(screen.getByRole("button", { name: /进行中\s*1/ }));
  expect(screen.queryByRole("button", { name: scheduled.title })).toBeNull();
  const selector = screen.getByRole<HTMLSelectElement>("combobox", {
    name: "任务状态 · 收集材料",
  });
  expect(selector.value).toBe("active");
  await act(async () => {
    fireEvent.change(selector, { target: { value: "open" } });
  });
  expect(onPatch).toHaveBeenLastCalledWith({
    documentId: "a",
    expectedHash: "1",
    content: corpus,
  });
  fireEvent.click(screen.getByRole("button", { name: waiting.title }));
  expect(
    screen.getByRole<HTMLInputElement>("radio", { name: "进行中" }).checked,
  ).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "已完成" }));
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "保存任务" }));
  });
  expect(onPatch.mock.calls[1][0].content).toEqual(
    corpus.replace(taskLine(waiting), taskLine({ ...waiting, done: true })),
  );
});

it("narrows the board to personal rows without changing independent task status", async () => {
  const { onPatch } = setup(corpus, true);
  fireEvent.click(screen.getByRole("button", { name: /个人任务\s*1/ }));
  const active = within(screen.getByRole("region", { name: "进行中" }));
  expect(active.getByRole("button", { name: "带钥匙" })).toBeTruthy();
  expect(screen.queryAllByRole("article")).toHaveLength(1);
  for (const layout of ["列表", "甘特", "看板"]) {
    fireEvent.click(screen.getByRole("button", { name: layout }));
    expect(screen.getByRole("button", { name: "带钥匙" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: scheduled.title })).toBeNull();
  }
  await act(async () => {
    fireEvent.change(menu("带钥匙"), { target: { value: "open" } });
  });
  expect(onPatch).toHaveBeenLastCalledWith({
    documentId: "personal:" + scheduled.id,
    expectedHash: "1",
    content: taskLine({ ...scheduled, title: "带钥匙" }),
  });
});

it("cancels in-app card moves on escape, blur, or losing capture", () => {
  const { onPatch } = setup();
  const card = menu(waiting.title).closest("article")!;
  document.elementFromPoint = () =>
    screen.getByRole("region", { name: "已完成" });
  for (const cancel of [
    () => fireEvent.keyDown(window, { key: "Escape" }),
    () => fireEvent.blur(window),
    () => fireEvent.pointerCancel(card),
  ]) {
    fireEvent.pointerDown(card, { pointerId: 2, button: 0, clientX: 4 });
    fireEvent.pointerMove(card, { pointerId: 2, clientX: 100 });
    expect(document.querySelector(".task-drag-ghost")).toBeTruthy();
    cancel();
    fireEvent.pointerUp(card, { pointerId: 2, clientX: 100 });
    expect(document.querySelector(".task-drag-ghost")).toBeNull();
  }
  expect(onPatch).not.toHaveBeenCalled();
});

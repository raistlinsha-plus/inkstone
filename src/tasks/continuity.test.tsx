// @vitest-environment jsdom
import {
  render,
  fireEvent,
  screen,
  cleanup,
  act,
  waitFor,
} from "@testing-library/react";
import { test, expect, vi, afterEach } from "vitest";
import { taskLine, setTaskPlan } from "../content/tasks";
import TaskList from "./TaskList";
import TaskForm from "./TaskForm";
import { personalRow, planningDocuments } from "./personal";
import { taskViewState, projectTasks, taskCalendarRows } from "./project";
import { taskSource, chatOrigin, detachTaskLinks } from "./TaskChat";
import { dateInZone, addDays } from "../content/calendar";
import { withReminder, seriesInfo, reminder } from "./recurrence";
import ReminderBar from "./ReminderBar";
import { calendarTaskClasses } from "../calendar/CalendarBoard";
import type { TaskEditing } from "../calendar/planningSession";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("../platform/ipc", () => ({ invoke }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async () => null,
  isTauri: () => false,
}));
afterEach(() => {
  cleanup();
  localStorage.clear();
  invoke.mockReset();
  vi.useRealTimers();
});
const id = "2f1d9f20-99c1-4a3c-ad2d-33223c0b01c2";
const second = "31377735-df78-4368-a16e-d45db1fb4257";
const row = (title: string, due: string, i = id) =>
  personalRow({ id: i, hash: "a", content: taskLine({ id: i, title, due }) });
const owed = row("准备发言", dateInZone());
const later = row("下周练琴", addDays(dateInZone(), 7), second);
const props = {
  spaceId: "S",
  busy: false,
  onOpen: vi.fn(),
  onPatch: vi.fn(),
  onRefresh: vi.fn(),
  onUndo: vi.fn(),
  canUndo: false,
  onCalendar: vi.fn(),
  onQuickAdd: vi.fn(),
  onAskForHelp: vi.fn(),
  documents: [owed, later],
};
const click = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
test("personal clips retain attribution independently of the local link", () => {
  localStorage.setItem(
    "inkstone:task-chat:" + id,
    JSON.stringify({
      conversation: "conv",
      turn: "turn",
      candidate: "answer",
      general: true,
    }),
  );
  const legacy = row("准备发言", dateInZone());
  const task = projectTasks([legacy])[0];
  expect(taskSource(task.task.id)?.conversation).toBe("conv");
  expect(taskViewState(task, dateInZone(), "Asia/Shanghai").chat).toBe(true);
  detachTaskLinks("conv");
  expect(taskSource(id)).toBeUndefined();
  expect(row("准备发言", dateInZone()).chatTaskIds).toEqual([id]);
  localStorage.clear();
  const restored = personalRow({
    id,
    hash: "v",
    content: owed.content + "\n\n" + chatOrigin,
  });
  render(<TaskList {...props} documents={[restored, later]} />);
  click(/^来自问答/);
  for (const name of ["看板", "甘特", "列表"]) {
    click(name);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "来自问答",
    );
    expect(screen.queryByText("下周练琴")).toBeNull();
    expect(screen.queryByText("准备发言")).not.toBeNull();
  }
  fireEvent.click(screen.getByText("准备发言"));
  expect(screen.getByText(/本机无对话链接/)).toBeTruthy();
});
test("deleting a source conversation retains only the action label on the originating document", () => {
  const doc = {
    ...owed,
    personal: false,
    path: "a.md",
    documentId: "note",
    chatTaskIds: [id],
  };
  planningDocuments({ documents: [doc] });
  const rows = planningDocuments({
    documents: [
      { ...doc, chatTaskIds: [] },
      { ...doc, documentId: "other", chatTaskIds: [] },
    ],
  });
  expect(rows.map((row) => row.chatTaskIds)).toEqual([[id], []]);
});
test("repeat, count and reminder changes survive remount, save and reopen", async () => {
  const form: TaskEditing["form"] = {};
  const onPatch = vi.fn();
  const edit = (doc = owed, draft: TaskEditing["form"] = form) =>
    render(
      <TaskForm
        form={draft}
        busy={false}
        current={doc}
        document={doc}
        origin={projectTasks([doc])[0]}
        onPatch={onPatch}
        onClose={vi.fn()}
      />,
    );
  const v = edit();
  fireEvent.click(screen.getByLabelText("应用内提醒"));
  expect(form.changed).toBe(true);
  fireEvent.click(screen.getByLabelText("应用内提醒"));
  expect(form.changed).toBe(false);
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "7" } });
  expect(form.changed).toBe(true);
  fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "6" } });
  fireEvent.click(screen.getByLabelText("应用内提醒"));
  expect(form.values).toMatchObject({ count: 6, repeat: 7, alert: true });
  v.unmount();
  const view = edit();
  expect((screen.getByRole("combobox") as HTMLSelectElement).value).toBe("7");
  expect((screen.getByRole("spinbutton") as HTMLInputElement).value).toBe("6");
  expect(
    (screen.getByLabelText("应用内提醒") as HTMLInputElement).checked,
  ).toBe(true);
  click("保存任务");
  await waitFor(() => expect(onPatch).toHaveBeenCalledOnce());
  const saved = onPatch.mock.calls[0][0];
  expect(saved.occurrences).toHaveLength(5);
  expect(saved.content).toContain(reminder);
  expect(seriesInfo(saved.content)?.slice(2)).toEqual(["7", "1", "6"]);
  view.unmount();
  edit({ ...owed, content: saved.content }, {});
  expect(screen.getByText(/每周 · 1 \/ 6/)).toBeTruthy();
  expect(
    (screen.getByLabelText("应用内提醒") as HTMLInputElement).checked,
  ).toBe(true);
});
test("escape asks before discarding dirty fields", () => {
  render(<TaskList {...props} />);
  fireEvent.click(screen.getByText("准备发言"));
  const toggle = screen.getByLabelText("应用内提醒");
  fireEvent.click(toggle);
  fireEvent.keyDown(toggle, { key: "Escape" });
  click("继续编辑");
  expect((toggle as HTMLInputElement).checked).toBe(true);
  fireEvent.keyDown(toggle, { key: "Escape" });
  click("放弃修改");
  expect(screen.queryByRole("dialog")).toBeNull();
});
test("today remains today through each layout", () => {
  render(<TaskList {...props} />);
  for (const name of ["看板", "甘特", "列表"]) {
    click(name);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("今天");
    expect(screen.queryByText("下周练琴")).toBeNull();
    expect(screen.queryByText("准备发言")).not.toBeNull();
  }
});
test("a reminder opens the exact task even when filtered out, without changing scope", () => {
  localStorage.setItem("inkstone:task-view:S", "done");
  render(<TaskList {...props} focusTask={{ path: "", id: second }} />);
  expect(screen.getByDisplayValue("下周练琴")).toBeTruthy();
  click("取消");
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("已完成");
});
test("pending reminders survive additional hits, failed navigation and snooze across midnight", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 17, 23, 54));
  const items = [owed, later].map((d) => ({
    content: withReminder(
      d.content.replace(/\d{4}-\d\d-\d\d/g, "2026-12-17"),
      true,
    ),
  }));
  invoke.mockResolvedValueOnce(items.slice(0, 1)).mockResolvedValue(items);
  const open = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const v = render(<ReminderBar enabled open={open} />);
  await act(() => vi.advanceTimersByTimeAsync(3010));
  expect(screen.queryByText("准备发言")).not.toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(60000));
  expect(screen.getByRole("status").textContent).toContain("2 项");
  expect(
    JSON.parse(localStorage.getItem("inkstone:reminders-seen-v1")!),
  ).toHaveLength(0);
  click(/^10 分钟后提醒 准备/);
  await act(async () => {
    click("下周练琴");
  });
  expect(open).toHaveBeenCalledWith(second);
  expect(screen.queryByText("下周练琴")).not.toBeNull();
  await act(async () => {
    click("下周练琴");
  });
  expect(screen.queryByRole("status")).toBeNull();
  v.unmount();
  render(<ReminderBar enabled open={open} />);
  await act(() => vi.advanceTimersByTimeAsync(540000));
  expect(screen.queryByRole("status")).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(60000));
  expect(screen.getByText("准备发言")).toBeTruthy();
  expect(screen.queryByText("下周练琴")).toBeNull();
  click(/^关闭提醒 准备/);
  await act(() => vi.advanceTimersByTimeAsync(60000));
  expect(screen.queryByRole("status")).toBeNull();
});
test("only due is overdue, and a plan outside the visible period is discoverable", () => {
  const today = dateInZone(),
    due = addDays(today, -1);
  const plan = { start: addDays(today, 28), end: addDays(today, 30) };
  const doc = personalRow({
    id,
    hash: "z",
    content: setTaskPlan(taskLine({ id, title: "准备发言", due }), id, plan),
  });
  const dates = taskCalendarRows(projectTasks([doc]), "UTC", {
    plan: "计划",
    due: "截止",
    slot: "执行",
    follow: "跟进",
  });
  expect(dates.map((d) => calendarTaskClasses(d, today))).toEqual([
    "calendar-task-marker calendar-task-plan",
    "calendar-task-marker calendar-task-due calendar-task-overdue",
  ]);
  render(<TaskList {...props} documents={[doc]} />);
  expect(
    document.querySelector("[data-date-kind=plan]")?.hasAttribute("data-late"),
  ).toBe(false);
  expect(
    document.querySelector("[data-date-kind=due]")?.hasAttribute("data-late"),
  ).toBe(true);
  click("甘特");
  click(/1 项计划在区间外/);
  expect(document.querySelector(".tl-bar")).not.toBeNull();
  fireEvent.click(screen.getByText("准备发言"));
  expect(screen.getByText(/计划晚于截止日/)).toBeTruthy();
});

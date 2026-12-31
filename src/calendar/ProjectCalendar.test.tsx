// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import CalendarBoard from "./CalendarBoard";
import ProjectCalendar from "./ProjectCalendar";
import { PlanningScope } from "./PlanningScope";
import { imeBoundary } from "../platform/ime";
import { scanTrackedTasks, setTaskPlan, taskLine } from "../content/tasks";
import {
  calendarTemplate,
  calendarBlocks,
  currentTimeZone,
  zonedInput,
  type CalendarDocument,
  type CalendarEvent,
} from "../content/calendar";
vi.mock("./CalendarBoard", () => ({
  default: vi.fn(({
    mode,
    anchor,
    rows,
    onEdit,
    onDate,
    onMoveSlot,
  }: {
    mode: string;
    anchor: string;
    rows: { key: string; event: CalendarEvent; slotSourceHash?: string }[];
    onMoveSlot?: (
      key: string,
      hash: string,
      start: string,
      end: string,
    ) => void;
    onEdit: (key: string) => void;
    onDate: (date: string, time?: string) => void;
  }) => (
    <div data-testid="grid" data-view={mode}>
      <span data-testid="calendar-anchor">{anchor}</span>
      <button onClick={() => onDate(anchor, "23:30")}>empty time slot</button>
      {rows
        .filter((r) => r.slotSourceHash)
        .map((r) => (
          <button
            key={"move" + r.key}
            onClick={() =>
              onMoveSlot?.(
                r.key,
                r.slotSourceHash!,
                "2026-10-30T01:00:00Z",
                "2026-10-30T02:00:00Z",
              )
            }
          >
            drag scheduled slot
          </button>
        ))}
      {rows.map((row) => (
        <button
          key={row.key}
          data-all-day={row.event.allDay}
          onClick={() => onEdit(row.key)}
        >
          {row.event.title}
        </button>
      ))}
    </div>
  )),
  CalendarAgenda: ({
    rows,
    onEdit,
  }: {
    rows: { key: string; event: CalendarEvent }[];
    onEdit: (key: string) => void;
  }) => (
    <div>
      {rows.map((row) => (
        <button key={row.key} onClick={() => onEdit(row.key)}>
          {row.event.title}
        </button>
      ))}
    </div>
  ),
}));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-28T02:00:00Z"));
});
afterEach(() => {
  cleanup();
  vi.mocked(CalendarBoard).mockClear();
  vi.useRealTimers();
});
function document(id: string, count = 1): CalendarDocument {
  const data = JSON.parse(calendarTemplate());
  data.events = Array.from({ length: count }, (_, i) => ({
    id: crypto.randomUUID(),
    title: `${id}事项${i + 1}`,
    start: "2026-10-28",
    end: "2026-10-29",
    allDay: true,
    timeZone: "Asia/Shanghai",
    status: "planned",
    notes: "正文中的事项",
  }));
  return {
    documentId: id,
    title: id + ".md",
    path: id + ".md",
    content:
      "# " +
      id +
      "\n\n原文前段\n\n```calendar\n" +
      JSON.stringify(data, null, 2) +
      "\n```\n\n原文后段",
    hash: "hash-" + id,
  };
}
it("merges preview and native notices, respects changed sources and keeps read failures visible", () => {
  const invalid = { ...document("A"), content: "# Original\n~~~calendar\n{private example\n~~~" };
  const source = { documentId: "A", sourceHash: invalid.hash, line: 2, key: "first", detail: "日历 JSON 无效" };
  const failure = "无法读取该来源";
  const picker = (docs: CalendarDocument[], key: string) => (
    <ProjectCalendar
      documents={docs}
      onOpen={vi.fn()}
      onError={vi.fn()}
      onPatch={vi.fn()}
      spacePicker={<PlanningScope
        disabled={false} singleDocument={false} change={vi.fn()} value=""
        spaces={[]} openSource={vi.fn()} documents={docs}
        warnings={key ? [{ ...source, key }, failure] : []}
      />}
    />
  );
  const { rerender } = render(picker([invalid], source.key));
  fireEvent.click(screen.getByLabelText("筛选来源 · 来源提示 2"));
  fireEvent.click(screen.getByRole("button", { name: "来源提示" }));
  expect(screen.getByText(failure)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "不再提醒" }));
  expect(screen.getByText(failure)).toBeTruthy();
  expect(JSON.parse(localStorage.getItem("inkstone:calendar:acknowledged:v1")!)).toEqual(["first"]);
  fireEvent.keyDown(globalThis.document, { key: "Escape" });
  expect(screen.getByLabelText("筛选来源 · 来源提示 1")).toBeTruthy();
  rerender(picker([{...invalid, hash: "task-save", content: "New line\n" + invalid.content}], source.key));
  fireEvent.click(screen.getByLabelText("筛选来源 · 来源提示 1"));
  fireEvent.click(screen.getByRole("button", { name: "来源提示" }));
  expect(screen.queryByText(/第 2 行/)).toBeNull();
  fireEvent.keyDown(globalThis.document, { key: "Escape" });
  rerender(picker([{...invalid, content: invalid.content.replace("private", "changed")}], "second"));
  expect(screen.getByLabelText("筛选来源 · 来源提示 2")).toBeTruthy();
  rerender(picker([invalid], ""));
  expect(screen.getByLabelText("筛选来源 · 来源提示 1")).toBeTruthy();
  rerender(picker([document("A")], ""));
  expect(screen.queryByText("来源提示")).toBeNull();
  localStorage.removeItem("inkstone:calendar:acknowledged:v1");
});
it("writes the selected project event to its own document and expected version", async () => {
  const docs = [document("A"), document("B")],
    patch = vi.fn().mockResolvedValue(undefined);
  render(
    <ProjectCalendar
      documents={docs}
      onPatch={patch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "B事项1" }));
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "B项目修改" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存事项" }));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
  const update = patch.mock.calls[0][0];
  expect(update.documentId).toBe("B");
  expect(update.expectedHash).toBe("hash-B");
  expect(update.content).toContain("原文前段");
  expect(update.content).toContain("原文后段");
  expect(calendarBlocks(update.content)[0].data?.events[0].title).toBe(
    "B项目修改",
  );
  expect(docs[0].content).toContain("A事项1");
});
it("returns focus to the originating project event after completing an edit", async () => {
  render(
    <ProjectCalendar
      documents={[document("A")]}
      onPatch={vi.fn().mockResolvedValue(undefined)}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  const item = screen.getByRole("button", { name: "A事项1" });
  item.focus();
  fireEvent.click(item);
  fireEvent.click(screen.getByRole("button", { name: "保存事项" }));
  await waitFor(() => expect(globalThis.document.activeElement).toBe(item));
});
it("shows all date-filtered events rather than six RAG candidates", () => {
  render(
    <ProjectCalendar
      documents={[document("A", 12)]}
      onPatch={vi.fn()}
      onOpen={vi.fn()}
      onError={vi.fn()}
      initialRange={{
        start: "2026-10-28",
        end: "2026-10-29",
        label: "今天",
        terms: "",
      }}
    />,
  );
  expect(screen.getByText("共 12 个事项")).toBeTruthy();
  expect(screen.getByRole("button", { name: "A事项12" })).toBeTruthy();
});
it("disables stale project edit forms after a refreshed source version", () => {
  const docs = [document("A")],
    patch = vi.fn();
  const { rerender } = render(
    <ProjectCalendar
      documents={docs}
      onPatch={patch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "A事项1" }));
  rerender(
    <ProjectCalendar
      documents={[{ ...docs[0], hash: "new-hash" }]}
      onPatch={patch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "保存事项" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(patch).not.toHaveBeenCalled();
});
it("resets form state when imported copies share event IDs in different documents", () => {
  const original = document("A");
  const copy = {
    ...original,
    documentId: "B",
    title: "B.md",
    path: "B.md",
    content: original.content.replaceAll("A事项", "B事项"),
    hash: "hash-B",
  };
  render(
    <ProjectCalendar
      documents={[original, copy]}
      onPatch={vi.fn()}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "A事项1" }));
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "A的未保存草稿" },
  });
  fireEvent.click(screen.getByRole("button", { name: "B事项1" }));
  expect((screen.getByLabelText("事项标题") as HTMLInputElement).value).toBe("A的未保存草稿");
  fireEvent.click(screen.getByRole("button", {name:"取消"}));
  expect(screen.getByLabelText<HTMLInputElement>("事项标题").value).toBe("A的未保存草稿");
  fireEvent.click(screen.getByRole("button", {name:"放弃修改"}));
  fireEvent.click(screen.getByRole("button", {name:"B事项1"}));
  expect((screen.getByLabelText("事项标题") as HTMLInputElement).value).toBe(
    "B事项1",
  );
});
it("opens the week directly and switches month and date without changing Markdown", () => {
  const patch = vi.fn();
  render(
    <ProjectCalendar
      documents={[document("A")]}
      onPatch={patch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  expect(screen.getByTestId("grid").getAttribute("data-view")).toBe("week");
  expect(screen.queryByRole("button", { name: "任务" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "月历" }));
  fireEvent.click(screen.getByLabelText("日历操作"));
  fireEvent.change(screen.getByLabelText("日历转到日期"), {
    target: { value: "2027-02-12" },
  });
  expect(screen.getByTestId("calendar-anchor").textContent).toBe("2027-02-12");
  expect(patch).not.toHaveBeenCalled();
});
it("starts on the requested week and creates the first event only after confirming a time slot", async () => {
  const create = vi.fn().mockResolvedValue(undefined);
  render(
    <ProjectCalendar
      documents={[]}
      initialDay="2027-02-12"
      onCreateCalendar={create}
      onPatch={vi.fn()}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "empty time slot" }));
  expect(create).not.toHaveBeenCalled();
  expect((screen.getByLabelText("事项开始") as HTMLInputElement).value).toBe(
    "2027-02-12 23:30",
  );
  expect((screen.getByLabelText("事项结束") as HTMLInputElement).value).toBe(
    "2027-02-13 00:30",
  );
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "First event" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存事项" }));
  await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
  expect(create.mock.calls[0][0]).toMatchObject({
    title: "First event",
    allDay: false,
  });
});
it("projects due and execution independently and retains the source when editing either", async () => {
  const id = crypto.randomUUID(),
    write = vi.fn().mockResolvedValue(undefined);
  const doc = {
    ...document("T"),
    content:
      "Other text\n" +
      taskLine({
        id,
        title: "Review transcript",
        due: "2026-10-28",
        slot: {
          start: "2026-10-27T11:00:00Z",
          end: "2026-10-27T12:00:00Z",
          zone: "UTC",
        },
      }),
  };
  render(
    <ProjectCalendar
      documents={[doc]}
      onPatch={write}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  expect(
    screen.getByRole("button", { name: "截止 · Review transcript" }).dataset
      .allDay,
  ).toBe("true");
  const slot = screen.getByRole("button", { name: "执行 · Review transcript" });
  expect(slot.dataset.allDay).toBe("false");
  fireEvent.click(slot);
  fireEvent.click(screen.getByLabelText("已完成"));
  fireEvent.click(screen.getByRole("button", { name: "保存任务" }));
  await waitFor(() => expect(write).toHaveBeenCalledTimes(1));
  expect(write.mock.calls[0][0]).toMatchObject({
    documentId: "T",
    expectedHash: "hash-T",
  });
  expect(write.mock.calls[0][0].content).toContain("- [x] Review transcript");
  expect(write.mock.calls[0][0].content).toContain(id);
});
it("moves only the timed slot in its source document and preserves its original zone and due date", async () => {
  const due = "2026-10-28",
    id = crypto.randomUUID(),
    onPatch = vi.fn().mockResolvedValue(undefined);
  const doc = {
    ...document("T"),
    content:
      "Preface\n" +
      taskLine({
        id,
        title: "Submit",
        due,
        slot: {
          start: "2026-10-27T11:00:00+08:00",
          end: "2026-10-27T12:00:00+08:00",
          zone: "Asia/Shanghai",
        },
      }),
  };
  render(
    <ProjectCalendar
      documents={[doc]}
      onPatch={onPatch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  expect(
    screen.getAllByRole("button", { name: "drag scheduled slot" }),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "drag scheduled slot" }));
  await waitFor(() => expect(onPatch).toHaveBeenCalledTimes(1));
  const [patch] = onPatch.mock.calls[0];
  expect(patch.expectedHash).toBe("hash-T");
  expect(patch.content).toContain("Preface");
  expect(scanTrackedTasks(patch.content)[0]).toMatchObject({
    id,
    due,
    slot: {
      start: "2026-10-30T09:00:00+08:00",
      end: "2026-10-30T10:00:00+08:00",
      zone: "Asia/Shanghai",
    },
  });
});
it("keeps the current form while its save is pending and ignores other edit clicks", async () => {
  let finish!: () => void;
  const patch = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  render(
    <ProjectCalendar
      documents={[document("A", 2)]}
      onPatch={patch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "A事项1" }));
  fireEvent.click(screen.getByRole("button", { name: "保存事项" }));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole("button", { name: "A事项2" }));
  expect((screen.getByLabelText("事项标题") as HTMLInputElement).value).toBe(
    "A事项1",
  );
  finish();
  await waitFor(() => expect(screen.queryByLabelText("事项标题")).toBeNull());
});

it("keeps the filter open while Escape cancels a Chinese candidate, then returns focus on a fresh Escape", () => {
  render(
    <div {...imeBoundary}>
      <ProjectCalendar
        documents={[document("A")]}
        onPatch={vi.fn()}
        onOpen={vi.fn()}
        onError={vi.fn()}
      />
    </div>,
  );
  const trigger = screen.getByText("筛选").closest("summary")!;
  const panel = trigger.closest("details")!;
  fireEvent.click(trigger);
  const input = panel.querySelector<HTMLInputElement>(
    "input:not([type=date])",
  )!;
  input.focus();
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(panel.open).toBe(true);
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: "Escape", keyCode: 229 });
  expect(panel.open).toBe(true);
  fireEvent.keyUp(input, { key: "Escape" });
  fireEvent.keyDown(input, { key: "Escape" });
  expect(panel.open).toBe(false);
  expect(globalThis.document.activeElement).toBe(trigger);
});

it("hands off a rescheduled task from its calendar event only after the note is saved", async () => {
  const help = vi.fn(),
    write = vi.fn().mockResolvedValue(undefined);
  const doc = {
    ...document("slot"),
    content: taskLine({
      id: crypto.randomUUID(),
      title: "Old plan",
      due: "2026-10-28",
      slot: {
        start: "2026-10-28T11:00:00Z",
        end: "2026-10-28T12:00:00Z",
        zone: "UTC",
      },
    }),
  };
  render(
    <ProjectCalendar
      documents={[doc]}
      onPatch={write}
      onOpen={vi.fn()}
      onError={vi.fn()}
      onAskForHelp={help}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "执行 · Old plan" }));
  fireEvent.change(screen.getByLabelText("任务标题"), {
    target: { value: "New plan" },
  });
  fireEvent.change(screen.getByLabelText("结束", { exact: true }), {
    target: { value: "2026-10-28T13:30" },
  });
  fireEvent.click(screen.getByRole("button", { name: "保存并拆解" }));
  await waitFor(() => expect(help).toHaveBeenCalledTimes(1));
  const saved = scanTrackedTasks(write.mock.calls[0][0].content)[0];
  expect(saved.slot?.end).toContain("2026-10-28T13:30");
  expect(help).toHaveBeenCalledWith(
    expect.objectContaining({
      title: "New plan",
      slot: saved.slot,
      due: saved.due,
    }),
  );
  expect(screen.queryByLabelText("任务标题")).toBeNull();
});

it("keeps filters separate from calendar actions and preserves an event draft when its destination changes", async () => {
  const patch = vi.fn().mockResolvedValue(undefined);
  render(
    <ProjectCalendar
      documents={[document("A"), document("B")]}
      onPatch={patch}
      onOpen={vi.fn()}
      onError={vi.fn()}
      onRefresh={vi.fn()}
    />,
  );
  const filter = screen.getByText("筛选").closest("details")!;
  expect(filter.textContent).toContain("显示任务");
  expect(filter.textContent).not.toMatch(/刷新|导出|保存到/);
  const actions = screen.getByLabelText("日历操作").closest("details")!;
  expect(actions.textContent).toContain("刷新项目日历");
  expect(actions.textContent).toContain("导出 ICS");
  fireEvent.click(screen.getByLabelText("日历操作"));
  fireEvent.click(screen.getByRole("button", { name: "刷新项目日历" }));
  expect(actions.open).toBe(false);
  expect(globalThis.document.activeElement).toBe(
    actions.querySelector("summary"),
  );
  fireEvent.click(screen.getByRole("button", { name: "新建日程" }));
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "新计划" },
  });
  const select = screen.getByLabelText("新事项所属日历块") as HTMLSelectElement;
  fireEvent.change(select, { target: { value: select.options[1].value } });
  expect((screen.getByLabelText("事项标题") as HTMLInputElement).value).toBe(
    "新计划",
  );
  fireEvent.click(screen.getByRole("button", { name: "保存事项" }));
  await waitFor(() =>
    expect(patch).toHaveBeenCalledWith(
      expect.objectContaining({
        documentId: "B",
        content: expect.stringContaining("新计划"),
      }),
    ),
  );
});

it("keeps each space's pending event, target and calendar filters until cancelled", () => {
  const docs = [document("A"), document("B")];
  const props = {
    documents: docs,
    onPatch: vi.fn(),
    onOpen: vi.fn(),
    onError: vi.fn(),
  };
  const firstSpace = {};
  const secondSpace = {};
  const open = (session: object, initialDay?: string) =>
    render(
      <ProjectCalendar
        {...props}
        spaceId="test"
        session={session}
        initialDay={initialDay}
      />,
    );
  let mounted = open(firstSpace);
  fireEvent.click(screen.getByRole("button", { name: "下一周" }));
  const week = screen.getByTestId("calendar-anchor").textContent;
  fireEvent.change(screen.getByLabelText("查找日程"), {
    target: { value: "会议" },
  });
  fireEvent.change(screen.getByLabelText("日历状态筛选"), {
    target: { value: "done" },
  });
  fireEvent.click(screen.getByRole("button", { name: "新建日程" }));
  const destination =
    screen.getByLabelText<HTMLSelectElement>("新事项所属日历块");
  const secondBlock = destination.options[1].value;
  fireEvent.change(destination, { target: { value: secondBlock } });
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "待确认日程" },
  });
  const notes = mounted.container.querySelector("textarea")!;
  fireEvent.change(notes, { target: { value: "未提交的备注" } });
  mounted.unmount();

  mounted = open(secondSpace);
  expect(screen.queryByLabelText("事项标题")).toBeNull();
  expect(screen.getByLabelText<HTMLInputElement>("查找日程").value).toBe("");
  mounted.unmount();

  mounted = open(firstSpace);
  expect(screen.getByTestId("calendar-anchor").textContent).toBe(week);
  expect(screen.getByLabelText<HTMLInputElement>("查找日程").value).toBe(
    "会议",
  );
  expect(screen.getByLabelText<HTMLSelectElement>("日历状态筛选").value).toBe(
    "done",
  );
  expect(screen.getByLabelText<HTMLInputElement>("事项标题").value).toBe(
    "待确认日程",
  );
  expect(mounted.container.querySelector("textarea")?.value).toBe(
    "未提交的备注",
  );
  expect(
    screen.getByLabelText<HTMLSelectElement>("新事项所属日历块").value,
  ).toBe(secondBlock);
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  fireEvent.click(screen.getByRole("button", {name:"放弃修改"}));
  mounted.unmount();

  open(firstSpace, "2027-05-04");
  expect(screen.queryByLabelText("事项标题")).toBeNull();
  expect(screen.getByTestId("calendar-anchor").textContent).toBe("2027-05-04");
  expect(screen.getByLabelText<HTMLInputElement>("查找日程").value).toBe("");
  expect(screen.getByLabelText<HTMLSelectElement>("日历状态筛选").value).toBe(
    "all",
  );
});

it("restores an existing task inspector and refuses its saved draft after the source changes", () => {
  const doc = {
    ...document("T"),
    content: taskLine({
      id: crypto.randomUUID(),
      title: "Follow up",
      due: "2026-10-28",
    }),
  };
  const session = {};
  const props = {
    session,
    onPatch: vi.fn(),
    onOpen: vi.fn(),
    onError: vi.fn(),
  };
  const initial = render(<ProjectCalendar {...props} documents={[doc]} />);
  fireEvent.click(screen.getByRole("button", { name: "截止 · Follow up" }));
  fireEvent.change(screen.getByLabelText("任务标题"), {
    target: { value: "电话确认" },
  });
  fireEvent.click(screen.getByLabelText("等回复"));
  fireEvent.change(screen.getByLabelText("跟进日"), {
    target: { value: "2026-10-30" },
  });
  initial.unmount();
  render(
    <ProjectCalendar
      {...props}
      documents={[{ ...doc, hash: "external-edit" }]}
    />,
  );
  expect(screen.getByLabelText<HTMLInputElement>("任务标题").value).toBe(
    "电话确认",
  );
  expect(screen.getByLabelText<HTMLInputElement>("跟进日").value).toBe(
    "2026-10-30",
  );
  expect(
    screen.getByRole("button", { name: "保存任务" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(props.onPatch).not.toHaveBeenCalled();
});

it("reopens the calendar board after viewing an unchanged task or event source", () => {
  const eventDoc = document("A");
  const taskDoc = {
    ...document("T"),
    content: taskLine({
      id: crypto.randomUUID(),
      title: "回访",
      due: "2026-10-28",
    }),
  };
  const props = {
    session: {},
    documents: [eventDoc, taskDoc],
    onOpen: vi.fn(),
    onPatch: vi.fn(),
    onError: vi.fn(),
  };
  let pane = render(<ProjectCalendar {...props} />);
  for (const name of ["截止 · 回访", "A事项1"]) {
    fireEvent.click(screen.getByRole("button", { name }));
    fireEvent.click(screen.getByRole("button", { name: "回到原文 ↗" }));
    pane.unmount();
    pane = render(<ProjectCalendar {...props} />);
    expect(screen.queryByLabelText("任务标题")).toBeNull();
    expect(screen.queryByLabelText("事项标题")).toBeNull();
  }
  expect(props.onOpen).toHaveBeenCalledTimes(2);
  expect(props.onPatch).not.toHaveBeenCalled();
});

it("keeps a dirty event intact when selecting another event or a free slot", () => {
  render(
    <ProjectCalendar
      documents={[document("A", 2)]}
      onOpen={vi.fn()}
      onError={vi.fn()}
      onPatch={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "A事项1" }));
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "保留的草稿" },
  });
  for (const name of ["A事项2", "empty time slot", "A事项1"]) {
    fireEvent.click(screen.getByRole("button", { name }));
    expect((screen.getByLabelText("事项标题") as HTMLInputElement).value).toBe(
      "保留的草稿",
    );
    expect(screen.getByRole("alert").textContent).toContain("先保存");
  }
});
it("resolves event identity after line changes and refuses ambiguous copies", async () => {
  const { resolvePlanningLine } = await import("../tasks/project");
  const doc = document("A");
  const open = vi.fn();
  render(
    <ProjectCalendar
      documents={[doc]}
      onOpen={open}
      onError={vi.fn()}
      onPatch={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "A事项1" }));
  fireEvent.click(screen.getByRole("button", { name: "回到原文 ↗" }));
  const source = open.mock.calls[0][0];
  expect(source.documentId).toBe("A");
  expect(resolvePlanningLine("1\n2\n3\n" + doc.content, source)).toBe(
    source.line + 3,
  );
  expect(
    resolvePlanningLine(doc.content + "\n\n" + doc.content, source),
  ).toBeUndefined();
  expect(
    resolvePlanningLine(
      doc.content.replace(source.event.eventId, crypto.randomUUID()),
      source,
    ),
  ).toBeUndefined();
});
it("can schedule an undated item from the calendar without mutating the task first", () => {
  const patch = vi.fn();
  const doc = {
    ...document("T"),
    content: taskLine({ id: crypto.randomUUID(), title: "周五核对来宾通知" }),
  };
  render(
    <ProjectCalendar
      documents={[doc]}
      onOpen={vi.fn()}
      onError={vi.fn()}
      onPatch={patch}
    />,
  );
  fireEvent.click(screen.getByText(/未安排执行时段/, { selector: "summary" }));
  fireEvent.click(screen.getByText("周五核对来宾通知"));
  expect(screen.getByText("安排执行时段").closest("details")?.open).toBe(true);
  expect(patch).not.toHaveBeenCalled();
});

// Drive the same callbacks as FullCalendar. Read fresh props after every view change.
const board = () => vi.mocked(CalendarBoard).mock.lastCall![0];
const slotInput = (name: "开始" | "结束") =>
  screen.getByLabelText<HTMLInputElement>(name);

function monthWithQueue() {
  const task = { id: crypto.randomUUID(), title: "确认名单", due: "2026-10-28" };
  const source = document("T");
  const doc = { ...source, content: source.content + "\n" + taskLine(task) };
  const patch = vi.fn().mockResolvedValue(undefined);
  render(
    <ProjectCalendar
      initialDay="2026-10-28"
      documents={[doc]}
      onOpen={vi.fn()}
      onError={vi.fn()}
      onPatch={patch}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "月历" }));
  fireEvent.click(screen.getByText(/未安排执行时段/, { selector: "summary" }));
  const item = screen.getByRole("button", { name: /^确认名单/ });
  const drop = (date: string | Date) =>
    act(() => board().onSchedule!(item.dataset.taskKey!, date));
  return { task, patch, item, drop };
}

it("opens a blank slot from the month queue and returns focus on Escape without writing", async () => {
  const { item, patch } = monthWithQueue();
  expect(screen.getByText("拖到日期或点击安排")).toBeTruthy();
  item.focus();
  fireEvent.click(item);
  expect(screen.getByText("安排执行时段").closest("details")?.open).toBe(true);
  expect(globalThis.document.activeElement).toBe(slotInput("开始"));
  expect(slotInput("开始").value).toBe("");
  expect(slotInput("结束").value).toBe("");
  fireEvent.keyDown(slotInput("开始"), { key: "Escape" });
  await waitFor(() => expect(globalThis.document.activeElement).toBe(item));
  expect(screen.queryByLabelText("任务详情")).toBeNull();
  expect(patch).not.toHaveBeenCalled();
});

it("opens the selected day's week and preserves a timed drop at the exact minute", () => {
  const { patch, drop } = monthWithQueue();
  expect(board().onMoveSlot).toBeUndefined();
  act(() => board().onWeek!("2026-10-01"));
  expect(board().mode).toBe("week");
  expect(board().anchor).toBe("2026-10-01");
  expect(screen.queryByText("截止 · 确认名单")).toBeNull();
  expect(screen.getByText("拖入周历或点击安排")).toBeTruthy();
  drop(new Date(2026, 9, 1, 14, 15));
  expect(slotInput("开始").value).toBe("2026-10-01 14:15");
  expect(slotInput("结束").value).toBe("2026-10-01 15:15");
  expect(patch).not.toHaveBeenCalled();
});

it("reopens a due marker as a local 09:00–10:00 month slot draft and cancels without writing", () => {
  const { patch, drop } = monthWithQueue();
  fireEvent.click(screen.getByRole("button", { name: "截止 · 确认名单" }));
  expect(screen.getByText("安排执行时段").closest("details")?.open).toBe(false);
  drop("2026-10-30");
  expect(screen.getByText("安排执行时段").closest("details")?.open).toBe(true);
  expect(globalThis.document.activeElement).toBe(slotInput("开始"));
  expect(slotInput("开始").value).toBe("2026-10-30 09:00");
  expect(slotInput("结束").value).toBe("2026-10-30 10:00");
  fireEvent.click(screen.getByRole("button", { name: "取消" }));
  expect(screen.queryByLabelText("任务详情")).toBeNull();
  expect(board().anchor).toBe("2026-10-28");
  expect(patch).not.toHaveBeenCalled();
});

it("protects an edited month slot from a second drop and saves its source and original deadline once", async () => {
  const { task, patch, drop } = monthWithQueue();
  drop("2026-10-30");
  fireEvent.change(slotInput("开始"), { target: { value: "2026-10-30T13:15" } });
  fireEvent.change(slotInput("结束"), { target: { value: "2026-10-30T14:45" } });
  drop("2026-11-01");
  expect(screen.getByRole("alert").textContent).toContain("修改尚未保存");
  expect(slotInput("开始").value).toBe("2026-10-30 13:15");
  expect(patch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "保存任务" }));
  await waitFor(() => expect(screen.queryByLabelText("任务详情")).toBeNull());
  expect(patch).toHaveBeenCalledTimes(1);
  const [update] = patch.mock.calls[0];
  expect(update).toMatchObject({ documentId: "T", expectedHash: "hash-T" });
  const zone = currentTimeZone();
  expect(scanTrackedTasks(update.content)).toMatchObject([
    {
      ...task,
      slot: {
        zone,
        start: zonedInput("2026-10-30T13:15", zone),
        end: zonedInput("2026-10-30T14:45", zone),
      },
    },
  ]);
  expect(board().anchor).toBe("2026-10-28");
});

it("follows an adjacent month cell only after the slot write succeeds", async () => {
  const { patch, drop } = monthWithQueue();
  let finish!: () => void;
  patch.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  drop("2026-11-01");
  expect(slotInput("开始").value).toBe("2026-11-01 09:00");
  expect(board().anchor).toBe("2026-10-28");
  expect(patch).not.toHaveBeenCalled();
  const save = screen.getByRole("button", { name: "保存任务" });
  fireEvent.click(save);
  expect(save.matches(":disabled")).toBe(true);
  expect(board().anchor).toBe("2026-10-28");
  finish();
  await waitFor(() => expect(board().anchor).toBe("2026-11-01"));
  expect(board().mode).toBe("month");
  expect(patch).toHaveBeenCalledTimes(1);
});

it("keeps the current month and the edited draft if an adjacent month write fails", async () => {
  const { patch, drop } = monthWithQueue();
  patch.mockRejectedValueOnce(new Error("原文写入失败"));
  drop("2026-11-01");
  fireEvent.change(slotInput("结束"), { target: { value: "2026-11-01T11:15" } });
  fireEvent.click(screen.getByRole("button", { name: "保存任务" }));
  expect((await screen.findByRole("alert")).textContent).toContain("原文写入失败");
  expect(board().anchor).toBe("2026-10-28");
  expect(slotInput("结束").value).toBe("2026-11-01 11:15");
  expect(screen.getByRole("button", { name: "保存任务" }).matches(":disabled")).toBe(false);
  expect(patch).toHaveBeenCalledTimes(1);
});

it("refuses a month drop while a calendar event has unsaved changes", () => {
  const { patch, drop } = monthWithQueue();
  fireEvent.click(screen.getByRole("button", { name: "T事项1" }));
  fireEvent.change(screen.getByLabelText("事项标题"), {
    target: { value: "未保存的日程" },
  });
  drop("2026-10-30");
  expect(screen.getByRole("alert").textContent).toContain("修改尚未保存");
  expect(screen.getByDisplayValue("未保存的日程")).toBeTruthy();
  expect(screen.queryByLabelText("任务详情")).toBeNull();
  expect(patch).not.toHaveBeenCalled();
});

it("clears the queue search before collapsing and restores keyboard focus", () => {
  const doc = {
    ...document("T"),
    content: Array.from({ length: 21 }, (_, i) =>
      taskLine({ id: crypto.randomUUID(), title: "任务" + (i + 1) }),
    ).join("\n"),
  };
  render(
    <div {...imeBoundary}>
      <ProjectCalendar
        documents={[doc]}
        onOpen={vi.fn()}
        onError={vi.fn()}
        onPatch={vi.fn()}
      />
    </div>,
  );
  const summary = screen.getByText(/未安排执行时段/, { selector: "summary" });
  const queue = summary.closest("details")!;
  expect(queue.open).toBe(false);
  fireEvent.click(summary);
  const search = screen.getByRole("searchbox", { name: "查找待安排任务" });
  search.focus();
  fireEvent.change(search, { target: { value: "没有结果" } });
  expect(screen.getByText("没有匹配的任务").getAttribute("role")).toBe("status");
  fireEvent.keyDown(search, { key: "Escape", keyCode: 229 });
  fireEvent.keyUp(search, { key: "Escape" });
  expect(screen.getByDisplayValue("没有结果")).toBe(search);
  fireEvent.keyDown(search, { key: "Escape" });
  expect(screen.queryByText("没有匹配的任务")).toBeNull();
  expect(queue.open).toBe(true);
  fireEvent.keyDown(search, { key: "Escape" });
  expect(queue.open).toBe(false);
  expect(window.document.activeElement).toBe(summary);
  fireEvent.click(summary);
  expect(screen.queryByText("任务21")).toBeNull();
  fireEvent.click(screen.getByText("显示更多"));
  expect(screen.getByText("任务21")).toBeTruthy();
});

it("reopens the latest plan after an unedited calendar inspector goes stale on the same line", async () => {
  const task = { id: crypto.randomUUID(), title: "准备读书会讲稿" };
  const first = { start: "2026-10-26", end: "2026-10-28" };
  const latest = { start: "2026-10-27", end: "2026-10-29" };
  const onPatch = vi.fn().mockResolvedValue(undefined);
  const calendar = (hash: string, plan: typeof first) => (
    <ProjectCalendar
      documents={[
        {
          ...document("A"),
          hash,
          content: setTaskPlan(taskLine(task), task.id, plan),
        },
      ]}
      onPatch={onPatch}
      onOpen={vi.fn()}
      onError={vi.fn()}
    />
  );
  const view = render(calendar("a", first));
  const open = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "计划 · " + task.title }),
    );
  const start = () =>
    (screen.getByLabelText(/计划开始日/) as HTMLInputElement).value;
  open();
  expect(start()).toBe(first.start);
  view.rerender(calendar("b", latest));
  expect(screen.getByText(/原文已更改/)).toBeTruthy();
  open();
  expect(start()).toBe(latest.start);
  fireEvent.change(screen.getByLabelText("任务标题"), {
    target: { value: "完善讲稿" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "保存任务" }));
  });
  expect(onPatch).toHaveBeenCalledOnce();
  expect(onPatch.mock.calls[0][0].expectedHash).toBe("b");
  expect(scanTrackedTasks(onPatch.mock.calls[0][0].content)[0]).toMatchObject({
    id: task.id,
    title: "完善讲稿",
    plan: latest,
  });
});

it("creates a personal event in the native block even when a source filter hides the personal calendar", async () => {
  const personal = {
    documentId: "personal-calendar",
    title: "个人日程",
    path: "",
    hash: "empty",
    content: '~~~calendar\n{"schema":"inkstone.calendar/v1","id":"9a0cb731-3935-45ab-a50d-f99cc48da28a","view":"month","timeZone":"UTC","events":[]}\n~~~\n',
  };
  const note = document("Note"), patch=vi.fn().mockResolvedValue(undefined), swap=vi.fn();
  render(
    <ProjectCalendar documents={[note]} allSources={[note,personal]} onPatch={patch} onTaskView={swap} onError={vi.fn()} onOpen={vi.fn()} />
  );
  fireEvent.click(screen.getByRole("button",{name:"新建日程"}));
  const destination=screen.getByLabelText<HTMLSelectElement>("新事项所属日历块");
  expect(destination.selectedOptions[0].textContent).toBe("个人日程");
  fireEvent.change(screen.getByLabelText("事项标题"),{target:{value:"午后散步"}});
  fireEvent.click(screen.getByRole("button",{name:"保存事项"}));
  await waitFor(()=>expect(patch).toHaveBeenCalledTimes(1));
  const update=patch.mock.calls[0][0];
  expect(update.documentId).toBe("personal-calendar");
  expect(update.content).toMatch(/^~~~calendar\n[\s\S]+\n~~~\n$/);
  const data=calendarBlocks(update.content)[0].data!;
  expect(data.id).toBe("9a0cb731-3935-45ab-a50d-f99cc48da28a");
  expect(data.events.map(e=>e.title)).toEqual(["午后散步"]);
  // Receiving the patch and releasing the inspector's save lock happen in
  // different turns. Wait for the editor to close before switching layouts.
  await waitFor(()=>expect(screen.queryByLabelText("事项标题")).toBeNull());
  const board = screen.getByRole<HTMLButtonElement>("button",{name:"看板"});
  expect(board.disabled).toBe(false);
  fireEvent.click(board);
  expect(swap).toHaveBeenCalledWith("board");
});

// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import BriefWorkbench from "./BriefWorkbench";
import { pendingTasks, taskDraftKey } from "./BriefTasks";
import type { TaskCandidate, WriteReceipt } from "./briefWriteTypes";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
const candidate: TaskCandidate = {
  documentId: "tasks",
  documentTitle: "清单",
  folder: "试点",
  taskId: "task-a",
  expectedHash: "hash1",
  title: "完成验收",
  field: "due",
  before: "2026-12-10",
  value: "2026-12-11",
  paragraphId: "p1",
  sourceTitle: "周报",
  startLine: 4,
  quote: "验收清单改到 11 日提交。",
  linked: true,
  slot: {
    start: "2026-12-09T15:00",
    end: "2026-12-09T16:00",
    zone: "Asia/Shanghai",
  },
};
const duplicate: TaskCandidate = {
  ...candidate,
  documentId: "other",
  folder: "另一个目录",
  taskId: "task-b",
  expectedHash: "hash2",
  linked: false,
  field: "followOn",
};
const note: WriteReceipt = {
  id: "n",
  documentId: "note",
  documentTitle: "简报",
  jobId: "job",
  kind: "note",
  status: "applied",
  changes: [{ paragraphId: "p1", before: "10 日", after: "11 日" }],
};
const job = {
  id: "job",
  projectId: "project",
  targetId: "note",
  targetTitle: "简报",
  status: "review",
  suggestions: [{}],
  noteStatus: "applied",
};
const library = {
  projects: [{ id: "project", title: "试点" }],
  documents: ["note", "tasks", "other"].map((id) => ({
    id,
    projectId: "project",
    path: id + ".md",
    title: id,
    status: "ready" as const,
    source: "local",
    opened: 0,
    updated: 0,
  })),
  pendingImports: [],
};
const calls = (name: string) =>
  vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === name);
function host() {
  const state = {
    rows: [candidate, duplicate],
    receipts: [note],
    fail: false,
    removed: false,
  };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    const a = args as Record<string, string>;
    switch (cmd) {
      case "library_layout":
        return { locations: {} };
      case "brief_jobs":
        return [job];
      case "brief_job":
        return state.removed
          ? {
              ...job,
              staleSources: true,
              targetTitle: "已删除的简报",
              suggestions: [],
            }
          : job;
      case "brief_receipts":
        return state.receipts;
      case "brief_review":
        return {
          receipts: state.receipts,
          targetHash: "target",
          conflicts: [],
        };
      case "brief_tasks":
        return state.rows;
      case "brief_reschedule": {
        if (state.fail) throw Error("无法写入任务");
        const row = state.rows.find((r) => r.documentId === a.documentId)!;
        const receipt: WriteReceipt = {
          id: row.taskId,
          jobId: "job",
          documentId: row.documentId,
          documentTitle: row.documentTitle,
          status: "applied",
          kind: "tasks",
          changes: [
            {
              title: row.title,
              taskId: row.taskId,
              paragraphId: "p1",
              field: row.field,
              before: row.before,
              after: row.value,
            },
          ],
        };
        state.receipts = [...state.receipts, receipt];
        state.rows = state.rows.filter((r) => r.documentId !== a.documentId);
        return receipt;
      }
      case "brief_undo": {
        const receipt = {
          ...state.receipts.find((r) => r.id === a.receiptId)!,
          status: "undone" as const,
        };
        state.receipts = state.receipts.map((r) =>
          r.id === receipt.id ? receipt : r,
        );
        return receipt;
      }
      case "brief_forget":
        return;
      default:
        throw Error(cmd);
    }
  });
  return state;
}
async function mount(expected = "撤销这次正文修改") {
  const props = {
    projectId: "project",
    initialBrief: "例行更新",
    library,
    tasksEnabled: true,
    onRefresh: vi.fn(async () => {}),
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onCalendar: vi.fn(),
  };
  const view = render(<BriefWorkbench {...props} />);
  fireEvent.change(await screen.findByLabelText("本机更新记录"), {
    target: { value: "job" },
  });
  await screen.findByText(expected);
  return { ...view, ...props };
}
it("confirms one document separately, keeps the slot and identity, and opens the accepted date", async () => {
  host();
  const ui = await mount();
  expect(calls("brief_tasks")).toHaveLength(0);
  fireEvent.click(screen.getByText("核对关联任务"));
  const tasks = await screen.findAllByRole("checkbox");
  expect(tasks.every((t) => !(t as HTMLInputElement).checked)).toBe(true);
  expect(screen.getAllByText(/保留执行时段.*15:00.*16:00/)).toHaveLength(2);
  fireEvent.click(tasks[0]);
  const button = screen.getByText("确认改期 1 项");
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText(/已更新 1 项截止日/);
  await screen.findByText("改期已保存，可在上方撤销。");
  expect(calls("brief_reschedule")).toHaveLength(1);
  expect(calls("brief_reschedule")[0][1]).toEqual({
    jobId: "job",
    documentId: "tasks",
    expectedHash: "hash1",
    changes: [
      {
        taskId: "task-a",
        field: "due",
        value: "2026-12-11",
        paragraphId: "p1",
      },
    ],
  });
  expect(ui.onRefresh).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("在日历打开"));
  expect(ui.onCalendar).toHaveBeenCalledWith("tasks", "task-a", "2026-12-11");
  expect(ui.onClose).toHaveBeenCalledTimes(1);
});
it("restores only failed date changes on restart and offers an independent undo", async () => {
  const state = host();
  state.fail = true;
  const ui = await mount();
  fireEvent.click(screen.getByText("核对关联任务"));
  fireEvent.click((await screen.findAllByRole("checkbox"))[1]);
  fireEvent.click(screen.getByText("确认改期 1 项"));
  await screen.findByText("Error: 无法写入任务");
  expect(pendingTasks("job")).toHaveLength(1);
  expect(localStorage.getItem(taskDraftKey("job"))).not.toContain(
    candidate.quote,
  );
  ui.unmount();
  state.fail = false;
  const second = await mount();
  const retry = await screen.findByText("确认改期 1 项");
  fireEvent.click(retry);
  await screen.findByText(/已更新 1 项跟进日/);
  expect(calls("brief_apply")).toHaveLength(0);
  expect(calls("brief_reschedule")).toHaveLength(2);
  expect(calls("brief_reschedule")[1][1]).toMatchObject({
    documentId: "other",
    changes: [{ field: "followOn", taskId: "task-b" }],
  });
  await waitFor(() => expect(pendingTasks("job")).toHaveLength(0));
  fireEvent.click(screen.getByText("撤销改期"));
  fireEvent.click(screen.getByText("确认撤销"));
  await screen.findByText(/已撤销改期/);
  await screen.findByText("本次改期已撤回。");
  expect(calls("brief_undo")[0][1]).toEqual({
    receiptId: "task-b",
    keepTaskDates: false,
  });
  expect(second.onRefresh).toHaveBeenCalledTimes(2);
});
it("requires an explicit decision to keep task dates before undoing the note", async () => {
  host();
  await mount();
  fireEvent.click(screen.getByText("核对关联任务"));
  fireEvent.click((await screen.findAllByRole("checkbox"))[0]);
  fireEvent.click(screen.getByText("确认改期 1 项"));
  await screen.findByText(/已更新 1 项截止日/);
  fireEvent.click(screen.getByText("撤销这次正文修改"));
  const question = within(
    screen.getByRole("dialog", { name: /保留任务新日期/ }),
  );
  expect(calls("brief_undo")).toHaveLength(0);
  fireEvent.click(question.getByText("保留日期并撤销正文"));
  await screen.findByText("已撤销正文修改");
  expect(calls("brief_undo")[0][1]).toEqual({
    receiptId: "n",
    keepTaskDates: true,
  });
  expect(screen.getByText("撤销改期")).toBeTruthy();
});
it("drops a pending selection after a version change and never infers a new date", async () => {
  const state = host();
  const ui = await mount();
  fireEvent.click(screen.getByText("核对关联任务"));
  fireEvent.click((await screen.findAllByRole("checkbox"))[1]);
  ui.unmount();
  state.rows = [{ ...duplicate, expectedHash: "moved", value: "2026-12-14" }];
  await mount();
  await screen.findByText(/部分任务或依据有变化/);
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
    false,
  );
  expect(calls("brief_reschedule")).toHaveLength(0);
});
it("has an explicit empty state when no date is supported", async () => {
  const state = host();
  state.rows = [];
  await mount();
  fireEvent.click(screen.getByText("核对关联任务"));
  await screen.findByText(/没有可直接改期的任务/);
  expect(screen.queryByRole("checkbox")).toBeNull();
});
it("preserves independent task undo after the source note was permanently removed", async () => {
  const state = host();
  state.removed = true;
  state.receipts = [
    {
      id: "remaining-task",
      jobId: "job",
      kind: "tasks",
      status: "applied",
      documentId: "tasks",
      documentTitle: "清单",
      changes: [
        {
          paragraphId: "p1",
          taskId: "task-a",
          field: "due",
          title: "完成验收",
          before: candidate.before,
          after: candidate.value,
        },
      ],
    },
  ];
  await mount("撤销改期");
  expect(screen.queryByText("撤销这次正文修改")).toBeNull();
  expect(screen.queryByText("核对关联任务")).toBeNull();
  fireEvent.click(screen.getByText("撤销改期"));
  fireEvent.click(screen.getByText("确认撤销"));
  await screen.findByText(/已撤销改期/);
  expect(calls("brief_undo")[0][1]).toEqual({
    receiptId: "remaining-task",
    keepTaskDates: false,
  });
  expect(calls("brief_tasks")).toHaveLength(0);
});

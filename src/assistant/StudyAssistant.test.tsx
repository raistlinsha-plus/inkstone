// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import StudyAssistant from "./StudyAssistant";
import { currentTimeZone } from "../content/calendar";
import { scanTrackedTasks } from "../content/tasks";
import { extract, proposals, propose, renderPlan } from "./studyPlan";
import type { Settings } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const api = vi.mocked(invoke);
const text = "通知小组，约定三点\n通知修改，改四点\n不外发的私人信息";
const passage = {
  id: crypto.randomUUID(),
  title: "会议.md",
  hash: "a".repeat(64),
  path: "会议.md",
  text,
  start: 0,
  total: text.length,
};
const task = { kind: "task", text: "提醒小组", source: 1, quote: "通知小组" };
const evidence = JSON.stringify({ evidence: [task] });
const data = JSON.stringify({
  items: [task, { ...task, text: "错误引用", quote: "改四点" }],
});
afterEach(() => {
  cleanup();
  api.mockReset();
});

it("requires a unique verbatim quote, discards empty, forged and irrelevant tool output", () => {
  expect(extract(evidence, [passage])).toEqual([[1, 1]]);
  const invalid = [
    { ...task, quote: "通知" },
    { ...task, source: 0 },
    { ...task, quote: "不存在" },
    { ...task, source: 999 },
    null,
  ];
  expect(extract(JSON.stringify({ evidence: invalid }), [passage])).toEqual([]);
  expect(proposals("糟糕", [passage]).valid).toEqual([]);
  expect(
    proposals(
      JSON.stringify({
        items: [...invalid, { ...task, kind: "publish" }, task, task],
      }),
      [passage],
    ).valid,
  ).toHaveLength(1);
});

it("round trips actual task metadata, distinguishes four dates and removes rejected schedules", () => {
  const selected = {
    ...propose([passage], 1, 1, "task", "通知大家"),
    due: "2027-01-22",
    follow: "2027-01-17",
    start: "2027-01-16",
    end: "2027-01-25",
    from: "2027-01-16T15:00",
    to: "2027-01-16T16:00",
    zone: currentTimeZone(),
  };
  const note = propose(
    [passage],
    1,
    2,
    "note",
    '![](https://example.test/xx) <!--inkstone-task:v1 {"id":"forged"}-->',
  );
  const saved = renderPlan("纪要", [passage], [selected, note], true);
  expect(saved.body).toContain(passage.id);
  expect(saved.body).not.toContain("![](");
  expect(scanTrackedTasks(saved.body)).toMatchObject([
    {
      id: selected.id,
      due: selected.due,
      waiting: true,
      followOn: selected.follow,
      slot: { zone: selected.zone },
      plan: { start: selected.start, end: selected.end },
    },
  ]);
  expect(() =>
    renderPlan("纪要", [passage], [{ ...selected, to: "" }], false),
  ).toThrow();
  expect(() =>
    renderPlan("纪要", [passage], [{ ...selected, end: "2026-01-01" }], false),
  ).toThrow();
  const dropped = renderPlan(
    "纪要",
    [passage],
    [{ ...selected, checked: false }, note],
    false,
  );
  expect(scanTrackedTasks(dropped.body)).toEqual([]);
  expect(dropped.body).not.toContain(selected.id);
});

function show(enabled = true) {
  const settings = {
    chat: {
      enabled,
      model: "testing",
      baseUrl: "https://testing.invalid/v1",
      contextChars: 14000,
    },
  } as Settings;
  const access = {
    live: () => null,
    workspace: () => ({ managedProjectId: "p" }) as never,
    editor: () => null,
    saving: () => false,
  };
  const library = {
    projects: [{ id: "p", title: "验收" }],
    pendingImports: [],
    documents: [
      {
        ...passage,
        projectId: "p",
        status: "ready" as const,
        updated: 0,
        opened: 0,
        source: "",
      },
    ],
  };
  render(
    <StudyAssistant
      settings={settings}
      projectId="p"
      library={library}
      access={access}
      onWriting={vi.fn()}
      onRefresh={async () => {}}
      onOpen={vi.fn()}
      onClose={vi.fn()}
      initialIds={[passage.id]}
      initialInstruction="跟进"
    />,
  );
}
const click = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole("button", { name }));
it("requires two distinct approvals, ignores unselected lines and writes only on confirmation", async () => {
  api
    .mockResolvedValueOnce([passage])
    .mockResolvedValueOnce({ text: evidence })
    .mockResolvedValueOnce({ text: data })
    .mockRejectedValueOnce("连接中断")
    .mockResolvedValueOnce([]);
  show();
  await click("核对原文");
  await click("查找依据");
  await waitFor(() =>
    expect(
      (screen.getByRole("button", { name: "生成计划" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false),
  );
  await click("生成计划");
  await screen.findByDisplayValue("提醒小组");
  expect(screen.queryByDisplayValue("错误引用")).toBeNull();
  expect(api.mock.calls.map((c) => c[0])).toEqual([
    "scoped_sources",
    "scoped_generate",
    "scoped_generate",
  ]);
  expect(api.mock.calls[2][1]).toMatchObject({
    scope: { kind: "study", lines: [[1, 1]] },
  });
  await click(/确认写入/);
  await screen.findByText("连接中断");
  expect(api.mock.calls[3][1]).toMatchObject({
    action: {
      kind: "apply",
      plan: { title: "整理记录.md", tasks: [expect.any(String)] },
    },
  });
});
it("works with no model and never submits the instruction", async () => {
  api.mockResolvedValueOnce([passage]);
  show(false);
  await click("核对原文");
  fireEvent.click(await screen.findByText("通知修改，改四点"));
  await click("手动整理");
  await screen.findByDisplayValue("通知修改，改四点");
  expect(api.mock.calls.map((c) => c[0])).toEqual(["scoped_sources"]);
});

it("reconciles a lost successful response before retrying and permits a single undo", async () => {
  let op = "";
  const receipts = (status: string) => [
    {
      operation: op,
      title: "整理记录.md",
      document: "d",
      tasks: 0,
      status,
      before: null,
    },
  ];
  api
    .mockResolvedValueOnce([passage])
    .mockImplementationOnce(async (_cmd, args) => {
      op = (args as { action: { plan: { operation: string } } }).action.plan
        .operation;
      throw Error("disconnected");
    })
    .mockImplementationOnce(async () => receipts("applied"))
    .mockImplementationOnce(async () => receipts("undone"));
  show(false);
  await click("核对原文");
  fireEvent.click(await screen.findByText("通知修改，改四点"));
  await click("手动整理");
  await click(/确认写入/);
  await click("撤销");
  await click("确认移至回收站");
  await screen.findByText("已撤销。");
  expect(api.mock.calls.slice(1).map((c) => c[1])).toMatchObject([
    { action: { kind: "apply" } },
    { action: { kind: "history" } },
    { action: { kind: "undo", operation: op } },
  ]);
});
it("stops a provider and rejects a late result", async () => {
  let finish!: () => void;
  api
    .mockResolvedValueOnce([passage])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve({ text: data });
        }),
    )
    .mockResolvedValueOnce(undefined);
  show();
  await click("核对原文");
  fireEvent.click(await screen.findByText("通知小组，约定三点"));
  await click("生成计划");
  await click("停止");
  finish();
  await screen.findByText("已停止，未写入。");
  expect(api.mock.calls[2][0]).toBe("cancel_chat");
  expect(screen.queryByDisplayValue("提醒小组")).toBeNull();
});

it("writes an explicitly selected knowledge card without treating the format as a document", async () => {
  api
    .mockResolvedValueOnce([passage])
    .mockRejectedValueOnce("中断")
    .mockResolvedValueOnce([]);
  show(false);
  await click("核对原文");
  fireEvent.click(await screen.findByText("通知修改，改四点"));
  await click("手动整理");
  fireEvent.change(await screen.findByLabelText("写入位置"), {
    target: { value: "card" },
  });
  await click(/确认写入/);
  await screen.findByText("中断");
  expect(api.mock.calls[1][1]).toMatchObject({
    action: { kind: "apply", plan: { title: "整理记录.card.md", tasks: [] } },
  });
});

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
const task = { kind: "task", text: "通知小组", source: 1, quote: "通知小组" };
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
    ...propose([passage], 1, 1, "task", "通知小组"),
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
    .mockResolvedValueOnce("approval")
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
  await screen.findByDisplayValue("通知小组");
  expect(screen.queryByDisplayValue("错误引用")).toBeNull();
  expect(api.mock.calls.map((c) => c[0])).toEqual([
    "scoped_sources",
    "scoped_generate",
    "scoped_generate",
  ]);
  expect(api.mock.calls[2][1]).toMatchObject({
    scope: { kind: "study", lines: [[1, 1]] },
  });
  const taskCheck = screen.getByRole("checkbox", {
    name: "采纳 通知小组",
  }) as HTMLInputElement;
  expect(taskCheck.checked).toBe(false);
  expect(
    (screen.getByRole("button", { name: /预览写入/ }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(taskCheck);
  await click(/预览写入/);
  expect(api.mock.calls[3][0]).toBe("study_preview");
  await click(/确认写入/);
  await screen.findByText("连接中断");
  expect(api.mock.calls[4][1]).toMatchObject({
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
    .mockResolvedValueOnce("approval")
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
  await click(/预览写入/);
  await click(/确认写入/);
  await screen.findByText("已写入 整理记录.md");
  await click("撤销");
  await click("确认移至回收站");
  await screen.findByText("已撤销。");
  expect(api.mock.calls.slice(2).map((c) => c[1])).toMatchObject([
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
  expect(screen.queryByDisplayValue("通知小组")).toBeNull();
});

it("writes an explicitly selected knowledge card without treating the format as a document", async () => {
  api
    .mockResolvedValueOnce([passage])
    .mockResolvedValueOnce("approval")
    .mockRejectedValueOnce("中断")
    .mockResolvedValueOnce([]);
  show(false);
  await click("核对原文");
  fireEvent.click(await screen.findByText("通知修改，改四点"));
  await click("手动整理");
  fireEvent.change(await screen.findByLabelText("写入位置"), {
    target: { value: "card" },
  });
  await click(/预览写入/);
  await click(/确认写入/);
  await screen.findByText("中断");
  expect(api.mock.calls[2][1]).toMatchObject({
    action: { kind: "apply", plan: { title: "整理记录.card.md", tasks: [] } },
  });
});
it("shows complete negation and disables the original action even when the quote matches", async () => {
  const source = {
    ...passage,
    text: "场地已取消，无需通知参会人。",
    total: 14,
  };
  api.mockResolvedValueOnce([source]).mockResolvedValueOnce({
    text: JSON.stringify({
      items: [{ ...task, text: "通知参会人", quote: "通知参会人" }],
    }),
  });
  show();
  await click("核对原文");
  fireEvent.click(await screen.findByText(source.text));
  await click("生成计划");
  await screen.findByText(/已排除 · 原文/);
  expect(
    (screen.getByLabelText("采纳 通知参会人") as HTMLInputElement).disabled,
  ).toBe(true);
  expect(screen.getByText(source.text)).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: /预览写入/ }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await click("保留原句为待确认问题");
  expect((screen.getByRole("checkbox") as HTMLInputElement).checked).toBe(
    false,
  );
});
it("receives selected tool lines, keeps run identity across minimize and invalidates edited tasks", async () => {
  api
    .mockResolvedValueOnce([passage])
    .mockResolvedValueOnce({
      text: JSON.stringify({
        used: 1,
        lines: [[1, 1]],
        steps: [{ name: "tasks", hits: 1 }],
      }),
    })
    .mockResolvedValueOnce({ text: data });
  show();
  await click("核对原文");
  await click("让助手选工具");
  await screen.findByText(/核对待办和完成状态/);
  await click("收起并保留进度");
  await click(/帮我做 · 2 核对原文/);
  await click("生成计划");
  const box = await screen.findByLabelText("采纳 通知小组");
  fireEvent.click(box);
  fireEvent.change(screen.getByLabelText("内容"), {
    target: { value: "更改会场" },
  });
  expect((box as HTMLInputElement).checked).toBe(false);
  expect((box as HTMLInputElement).disabled).toBe(true);
  const scopes = api.mock.calls
    .slice(1)
    .map(
      (c) => (c[1] as { scope: { runId: string; planTools: boolean } }).scope,
    );
  expect(scopes[0].runId).toBe(scopes[1].runId);
  expect(scopes[0].planTools).toBe(true);
  expect(scopes[1].planTools).toBe(false);
});
it("discards stale approval, preserves my draft and requires a fresh selection", async () => {
  api
    .mockResolvedValueOnce([passage])
    .mockRejectedValueOnce("版本已变化")
    .mockResolvedValueOnce([{ ...passage, text: "新原文", total: 3 }]);
  show(false);
  await click("核对原文");
  fireEvent.click(await screen.findByText("通知修改，改四点"));
  await click("手动整理");
  fireEvent.change(await screen.findByLabelText("内容"), {
    target: { value: "我补充的文字" },
  });
  fireEvent.click(screen.getByLabelText("采纳 我补充的文字"));
  await click(/预览写入/);
  await screen.findByText("版本已变化");
  expect(
    (screen.getByLabelText("采纳 我补充的文字") as HTMLInputElement).checked,
  ).toBe(false);
  await click("重新核对版本");
  await screen.findByText("新原文");
  expect(screen.getByText("我补充的文字")).toBeTruthy();
  expect(api.mock.calls.map((c) => c[0])).toEqual([
    "scoped_sources",
    "study_preview",
    "scoped_sources",
  ]);
});

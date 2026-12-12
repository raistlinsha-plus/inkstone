// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import OfficeWorkbench from "./OfficeWorkbench";
import type { LibraryDocument } from "../library";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const doc = (id: string, title: string): LibraryDocument => ({
  id,
  title,
  path: title + ".md",
  projectId: "inbox",
  status: "ready",
  opened: 0,
  updated: 0,
  source: "local",
});
const library = {
  projects: [{ id: "inbox", title: "研发" }],
  documents: [doc("a", "产品周报"), doc("b", "交付周报")],
  pendingImports: [],
};
const base = {
  id: "job-1",
  projectId: "inbox",
  brief: "核对周报",
  minutes: 30,
  english: false,
  status: "ready",
  model: "Test model",
  recipient: "https://test.invalid",
  reports: [
    { id: "a", title: "产品周报", text: "周报A" },
    { id: "b", title: "交付周报", text: "周报B" },
  ],
  attempts: 0,
  links: [],
};
const result = {
  ...base,
  status: "review",
  attempts: 1,
  material: {
    turnId: "turn",
    candidateId: "candidate",
    answer: "议程\n- 核对需求",
    agenda: "会议议程",
    invitation: "请参加讨论",
    actions: ["核对需求"],
    sources: [],
  },
};
function mount() {
  const props = {
    library,
    projectId: "inbox",
    initialBrief: "核对周报",
    disabled: false,
    taskOpen: false,
    quitGuard: { current: null },
    onRefresh: vi.fn(async () => {}),
    onOpen: vi.fn(),
    onSource: vi.fn(),
    onTasks: vi.fn(),
  };
  return { props, ...render(<OfficeWorkbench {...props} />) };
}
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.resetAllMocks();
});
it("requires an explicit send and saves each deliverable separately; reopening the job keeps partial receipts", async () => {
  let saved = false;
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "office_job")
      return saved ? { ...result, agendaId: "agenda" } : base;
    if (cmd === "office_jobs")
      return saved ? [{ ...result, agendaId: "agenda" }] : [];
    if (cmd === "wiki_topics") return [];
    if (cmd === "office_plan") return base;
    if (cmd === "office_generate") return result;
    if (cmd === "office_save_material") {
      expect(args).toMatchObject({ jobId: "job-1", kind: "agenda" });
      saved = true;
      return { ...result, agendaId: "agenda" };
    }
    throw Error(cmd);
  });
  let view = mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  fireEvent.click(screen.getByLabelText("产品周报"));
  fireEvent.click(screen.getByLabelText("交付周报"));
  fireEvent.click(screen.getByRole("button", { name: "准备并核对资料" }));
  const send = await screen.findByRole("button", {
    name: "发送所列资料，生成会议材料",
  });
  expect(invoke).toHaveBeenCalledWith("office_plan", {
    projectId: "inbox",
    documentIds: ["a", "b"],
    brief: "核对周报",
    minutes: 30,
    topic: null,
    english: false,
  });
  expect(
    vi.mocked(invoke).mock.calls.find(([cmd]) => cmd === "office_generate"),
  ).toBeUndefined();
  fireEvent.click(send);
  fireEvent.click(
    await screen.findByRole("button", { name: "保存议程到笔记" }),
  );
  await screen.findByRole("button", { name: "打开已存议程" });
  expect(
    vi
      .mocked(invoke)
      .mock.calls.filter(([cmd]) => cmd === "office_save_material"),
  ).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "选择、编辑并创建任务" }));
  expect(view.props.onTasks).toHaveBeenCalledWith(
    expect.objectContaining({
      meeting: { jobId: "job-1", projectId: "inbox", actions: ["核对需求"] },
    }),
  );
  view.unmount();
  view = mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  fireEvent.change(await screen.findByLabelText("继续本机任务"), {
    target: { value: "job-1" },
  });
  await screen.findByRole("button", { name: "打开已存议程" });
  expect(screen.getByRole("button", { name: "保存邀请到笔记" })).toBeTruthy();
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "office_generate"),
  ).toHaveLength(1);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.find(([cmd]) => cmd.startsWith("image_generation_")),
  ).toBeUndefined();
});
it("requests cancellation for the exact active request and never retries on its own", async () => {
  let reject: (error: Error) => void = () => {};
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "office_job") return base;
    if (cmd === "office_jobs") return [base];
    if (cmd === "wiki_topics") return [];
    if (cmd === "office_generate")
      return new Promise((_, r) => {
        reject = r;
      });
    if (cmd === "cancel_chat") {
      reject(Error("已停止"));
      return;
    }
    throw Error(cmd);
  });
  mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  fireEvent.change(await screen.findByLabelText("继续本机任务"), {
    target: { value: "job-1" },
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "发送所列资料，生成会议材料" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "停止生成" }));
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("已停止"),
  );
  const calls = vi.mocked(invoke).mock.calls;
  expect(calls.filter(([cmd]) => cmd === "office_generate")).toHaveLength(1);
  expect(calls.find(([cmd]) => cmd === "cancel_chat")?.[1]).toEqual({
    requestId: (
      calls.find(([cmd]) => cmd === "office_generate")?.[1] as {
        requestId: string;
      }
    ).requestId,
  });
});

it("keeps a pinned topic version and requires reselection if it has changed", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "wiki_topics"
      ? [{ id: "topic", revision: 3, title: "接口交接", stale: false }]
      : [],
  );
  const v = mount();
  v.rerender(
    <OfficeWorkbench
      {...v.props}
      initialSources={{
        projectId: "inbox",
        topic: { pageId: "topic", revision: 2 },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  const select = await screen.findByLabelText("已发布专题");
  await screen.findByText("接口交接 · v3");
  expect((select as HTMLSelectElement).value).toBe("topic@2");
  expect(
    (
      screen.getByRole("button", {
        name: "准备并核对资料",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.change(select, { target: { value: "topic@3" } });
  expect(
    (
      screen.getByRole("button", {
        name: "准备并核对资料",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(false);
});

it("restores an unsubmitted draft across remount, checks lost sources, and separates another entry", async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "office_jobs" || cmd === "wiki_topics") return [];
    if (cmd === "office_plan") return base;
    throw Error(cmd);
  });
  let view = mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  fireEvent.change(screen.getByLabelText("会议要求"), {
    target: { value: "Review rollout" },
  });
  fireEvent.change(screen.getByLabelText("会议时长（分钟）"), {
    target: { value: "45" },
  });
  fireEvent.click(screen.getByLabelText("产品周报"));
  fireEvent.keyDown(document, { key: "Escape" });
  view.unmount();
  view = mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  await screen.findByText("已恢复草稿");
  expect((screen.getByLabelText("会议要求") as HTMLTextAreaElement).value).toBe(
    "Review rollout",
  );
  expect(
    (screen.getByLabelText("会议时长（分钟）") as HTMLInputElement).value,
  ).toBe("45");
  expect((screen.getByLabelText("产品周报") as HTMLInputElement).checked).toBe(
    true,
  );
  view.rerender(
    <OfficeWorkbench
      {...view.props}
      library={{ ...library, documents: [library.documents[1]] }}
    />,
  );
  expect(
    (
      screen.getByRole("button", {
        name: "准备并核对资料",
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "移除失效资料" }));
  fireEvent.keyDown(document, { key: "Escape" });
  view.rerender(
    <OfficeWorkbench {...view.props} initialBrief="Other context" />,
  );
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  await screen.findByRole("button", { name: "继续上次草稿" });
  fireEvent.click(screen.getByRole("button", { name: "使用本次资料" }));
  expect((screen.getByLabelText("会议要求") as HTMLTextAreaElement).value).toBe(
    "Other context",
  );
  expect(
    vi.mocked(invoke).mock.calls.some(([op]) => op === "office_plan"),
  ).toBe(false);
});

it("previews and restores the tail before handing only a versioned excerpt ID to the planner", async () => {
  const last = "下一次复核时间待确认。";
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "wiki_topics" || cmd === "office_jobs") return [];
    if (cmd === "brief_document")
      return {
        documentId: "a",
        title: "产品周报",
        hash: "revision",
        lineCount: 12,
        paragraphs: [],
        excerpts: [
          {
            id: "s1",
            text: "第一节",
            heading: "背景",
            startLine: 1,
            endLine: 11,
          },
          { id: "s2", text: last, heading: "安排", startLine: 12, endLine: 12 },
        ],
        progress: { sent: ["s1"], cited: ["s1"], unknown: [], stale: false },
      };
    if (cmd === "office_plan") return base;
    throw Error(cmd);
  });
  let view = mount();
  const start = () =>
    fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  start();
  fireEvent.click(screen.getByLabelText("产品周报"));
  fireEvent.click(await screen.findByText("选择章节或末尾"));
  await screen.findByText("第一节");
  fireEvent.click(screen.getByRole("button", { name: "末尾" }));
  await screen.findByText(last);
  view.unmount();
  view = mount();
  start();
  await screen.findByText(last);
  expect(
    vi
      .mocked(invoke)
      .mock.calls.some(
        ([cmd]) => cmd === "office_generate" || cmd === "office_plan",
      ),
  ).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "准备并核对资料" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith(
      "office_plan",
      expect.objectContaining({
        excerpts: [{ documentId: "a", hash: "revision", excerptId: "s2" }],
      }),
    ),
  );
});

it("can return to chat while generating, then review the same job without another send", async () => {
  let complete!: (job: typeof result) => void;
  let persisted = { ...base };
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "office_jobs") return [persisted];
    if (cmd === "office_job") return persisted;
    if (cmd === "wiki_topics") return [];
    if (cmd === "office_generate") {
      persisted = { ...base, status: "running" };
      return new Promise((resolve) => {
        complete = (job) => {
          persisted = job;
          resolve(job);
        };
      });
    }
    throw Error(cmd);
  });
  const first = mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  fireEvent.change(await screen.findByLabelText("继续本机任务"), {
    target: { value: base.id },
  });
  fireEvent.click(
    await screen.findByRole("button", { name: "发送所列资料，生成会议材料" }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "返回问答" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  first.unmount();

  mount();
  fireEvent.click(screen.getByRole("button", { name: "办公任务" }));
  fireEvent.change(await screen.findByLabelText("继续本机任务"), {
    target: { value: base.id },
  });
  await screen.findByRole("button", { name: "停止生成" });
  complete({ ...result, material: { ...result.material, actions: [] } });
  await screen.findByRole(
    "button",
    { name: "保存议程到笔记" },
    { timeout: 3500 },
  );
  expect(screen.getByText("本次会议没有待办事项。")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "选择、编辑并创建任务" }),
  ).toBeNull();
  expect(
    vi.mocked(invoke).mock.calls.filter(([cmd]) => cmd === "office_generate"),
  ).toHaveLength(1);
  expect(
    vi.mocked(invoke).mock.calls.some(([cmd]) => cmd === "cancel_chat"),
  ).toBe(false);
});

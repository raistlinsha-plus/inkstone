// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "../../i18n";
import { type Run, type WorkItem } from "./api";
import { useWork } from "./useWork";
import { ModeSwitch, WorkSidebar } from "./WorkNavigation";
import WorkPanel from "./WorkPanel";

const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("../../Answer", () => ({
  default: ({ text }: { text: string }) => <p>{text}</p>,
}));

const item = (data: Partial<WorkItem>): WorkItem => ({
  title: "核对时间",
  kind: "task",
  body: "",
  receipt: "",
  state: "pending",
  start: "",
  end: "",
  ...data,
});
const run = (data: Partial<Run>): Run => ({
  id: "r",
  revision: 1,
  goal: "核对读书会材料",
  created: 1000,
  updated: 1000,
  status: "review",
  log: [],
  full: false,
  readOnly: false,
  web: false,
  answer: "",
  sources: [],
  items: [],
  error: "",
  desktopReady: false,
  ...data,
});
let data: Run[];
const calls = (name: string) => ipc.mock.calls.filter(([cmd]) => cmd === name);
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const planning = vi.fn();
const sameSpace = vi.fn(() => true);
function Harness() {
  const work = useWork(true);
  return (
    <>
      <ModeSwitch work={work.shown} onSwitch={work.open} />
      {work.shown && (
        <>
          <aside>
            <WorkSidebar work={work} />
          </aside>
          <WorkPanel
            work={work}
            collapsed={false}
            planning={planning}
            configure={() => {}}
            model={{
              model: "test",
              address: "https://example.invalid",
              name: "demo",
            }}
            sources={{
              root: "root",
              name: "阅读",
              documents: () => ["方案.md"],
              sameSpace,
            }}
          />
        </>
      )}
    </>
  );
}
beforeEach(() => {
  setLanguagePreference("zh-CN");
  data = [];
  sameSpace.mockReturnValue(true);
  ipc.mockImplementation(async (name: string, args: any) => {
    if (name === "work_list") return [...data];
    if (name === "work_pick_files")
      return [{ id: "token", name: "阅读.md", size: 44 }];
    if (name === "read_file") return { content: "周末阅读计划" };
    if (name === "work_probe") return true;
    if (name === "desktop_stop") return;
    if (name === "desktop_status")
      return { trusted: true, supported: true, shortcut: "Ctrl+Option+Cmd+." };
    if (name === "desktop_windows") return [{ id: "bound", title: "空白 1" }];
    let next: Run;
    const now = data[0];
    if (name === "work_create")
      next = run({ ...args.input, status: "running" });
    else if (name === "work_control")
      next = {
        ...now,
        revision: now.revision + 1,
        full: false,
        status:
          args.action === "pause"
            ? "paused"
            : args.action === "stop"
              ? "stopped"
              : "running",
      };
    else if (name === "work_edit")
      next = {
        ...now,
        revision: now.revision + 1,
        items: now.items.map((it, i) =>
          args.index === i ? { ...it, title: args.title } : it,
        ),
      };
    else if (name === "work_apply")
      next = {
        ...now,
        revision: now.revision + 1,
        status: "done",
        items: now.items.map((it, i) => ({
          ...it,
          state: args.indices.includes(i) ? "done" : "skipped",
        })),
      };
    else if (name === "desktop_fill")
      next = {
        ...now,
        revision: now.revision + 1,
        status: "done",
        desktopReady: false,
        items: now.items.map((it) => ({ ...it, state: "done" })),
      };
    else throw Error(name);
    data = [next];
    return next;
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
async function open(run: Run) {
  data = [run];
  render(<Harness />);
  click("工作");
  fireEvent.click(
    await within(screen.getByRole("complementary")).findByText(run.goal),
  );
}

test("new work shares only deliberately chosen file tokens and editable text, preserving draft across mode switches", async () => {
  render(<Harness />);
  expect(calls("work_list")).toHaveLength(0);
  click("工作");
  expect(button("确认后执行").getAttribute("aria-pressed")).toBe("true");
  fireEvent.change(screen.getByLabelText("工作目标"), {
    target: { value: "阅读建议" },
  });
  click("本机文件");
  await screen.findByText("阅读.md");
  click("空间文档");
  click("方案.md");
  await screen.findByDisplayValue(/周末阅读计划/);
  expect(ipc).toHaveBeenCalledWith("read_file", {
    workspaceRoot: "root",
    path: "方案.md",
  });
  fireEvent.change(screen.getByLabelText("参考资料"), {
    target: { value: "只发送这一段" },
  });
  click("授权自动执行");
  click("问答");
  click("工作");
  expect(screen.getByDisplayValue("阅读建议")).toBeTruthy();
  expect(button("确认后执行").getAttribute("aria-pressed")).toBe("true");
  expect(calls("work_create")).toHaveLength(0);
  expect(calls("work_probe")).toHaveLength(0);
  click("开始工作");
  await screen.findByText("暂停");
  expect(calls("work_create")[0][1].input).toEqual({
    goal: "阅读建议",
    destination: { model: "test", address: "https://example.invalid" },
    files: ["token"],
    context: "只发送这一段",
    readOnly: false,
    full: false,
    auto: [],
    web: false,
    zone: expect.any(String),
  });
});

test("space changes cannot silently attach content from another root", async () => {
  sameSpace.mockReturnValue(false);
  render(<Harness />);
  click("工作");
  click("空间文档");
  click("方案.md");
  await screen.findByText(/已切换空间/);
  expect(screen.queryByDisplayValue(/周末阅读计划/)).toBeNull();
});

test("one-run authorization lists automatic actions and supports immediate withdrawal, pause and stop", async () => {
  render(<Harness />);
  click("工作");
  click("整理会议纪要");
  click("授权自动执行");
  fireEvent.click(screen.getByLabelText("填入文本编辑"));
  click("开始工作");
  await screen.findByText("撤回自动执行");
  expect(calls("work_create")[0][1].input).toMatchObject({
    full: true,
    auto: ["task", "event", "report"],
  });
  click("撤回自动执行");
  await waitFor(() => expect(screen.queryByText("撤回自动执行")).toBeNull());
  click("暂停");
  await screen.findByText("继续工作");
  click("继续工作");
  await screen.findByText("暂停");
  click("停止工作");
  await screen.findByText("复用目标");
  expect(calls("work_control").map(([, a]) => a.action)).toEqual([
    "revoke",
    "pause",
    "resume",
    "stop",
  ]);
});

test("review applies only checked items at the edited revision, preserving a clear receipt", async () => {
  await open(
    run({
      items: [
        item({}),
        item({ kind: "report", title: "会议摘要", body: "总结" }),
      ],
    }),
  );
  fireEvent.click(screen.getByLabelText("会议摘要"));
  fireEvent.click(screen.getAllByText("预览")[0]);
  fireEvent.change(screen.getByLabelText("标题"), {
    target: { value: "核对地点" },
  });
  click("保存修改");
  await screen.findByText("核对地点");
  expect(calls("work_apply")).toHaveLength(0);
  click("确认写入 · 1");
  await screen.findByText("已跳过");
  click("查看任务");
  expect(planning).toHaveBeenCalledWith("tasks");
  expect(ipc).toHaveBeenCalledWith("work_apply", {
    id: "r",
    revision: 2,
    indices: [0],
  });
});

test("desktop text and window are bound to this run, no system prompt or fill on preview", async () => {
  const text = "明天下午三点见。";
  await open(
    run({ items: [item({ kind: "desktop", body: text })], desktopReady: true }),
  );
  click("指定窗口");
  await screen.findByText("查找空白窗口");
  expect(screen.getByText(text)).toBeTruthy();
  expect(calls("desktop_request")).toHaveLength(0);
  click("查找空白窗口");
  await screen.findByText("空白 1");
  click("空白 1");
  expect(ipc).toHaveBeenCalledWith("desktop_windows", { runId: "r", text });
  expect(calls("desktop_fill")).toHaveLength(0);
  click("确认填入 · 空白 1");
  await screen.findByText("复用目标");
  expect(ipc).toHaveBeenCalledWith("desktop_fill", {
    runId: "r",
    text,
    id: "bound",
  });
});

test("external work stays paused until explicit approval and warns of readback", async () => {
  await open(run({ external: "QA", readOnly: true, status: "paused" }));
  expect(screen.getByText(/结果可由该连接读取/)).toBeTruthy();
  expect(calls("work_control")).toHaveLength(0);
  click("同意并继续");
  await screen.findByText("暂停");
  expect(ipc).toHaveBeenCalledWith("work_control", {
    id: "r",
    action: "resume",
    destination: { model: "test", address: "https://example.invalid" },
  });
});

test("uncertain writes cannot be applied again", async () => {
  await open(
    run({ items: [item({ state: "uncertain" }), item({ kind: "event" })] }),
  );
  expect(button("重新核对")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /确认写入/ })).toBeNull();
  expect(calls("work_apply")).toHaveLength(0);
});

test("template selection can be canceled without overwriting existing work", async () => {
  render(<Harness />);
  click("工作");
  fireEvent.change(screen.getByLabelText("工作目标"), {
    target: { value: "原目标" },
  });
  click("整理会议纪要");
  click("保留草稿");
  expect(screen.getByDisplayValue("原目标")).toBeTruthy();
  click("只读核对");
  click("替换草稿");
  expect(button("仅分析").getAttribute("aria-pressed")).toBe("true");
  expect(calls("work_create")).toHaveLength(0);
});

test("full access requires choosing a window but skips the second prompt only for that grant", async () => {
  const text = "已授权的内容";
  await open(
    run({
      items: [item({ kind: "desktop", body: text })],
      desktopReady: true,
      full: true,
      auto: ["desktop"],
    }),
  );
  click("指定窗口");
  await screen.findByText("查找空白窗口");
  click("查找空白窗口");
  await screen.findByText("空白 1");
  expect(calls("desktop_fill")).toHaveLength(0);
  fireEvent.click(screen.getByText("空白 1"));
  await screen.findByText("复用目标");
  expect(ipc).toHaveBeenCalledWith("desktop_fill", {
    runId: "r",
    text,
    id: "bound",
  });
});

test("resuming never silently changes services, even for matching model IDs", async () => {
  await open(
    run({
      status: "paused",
      destination: {
        name: "本地",
        model: "test",
        address: "http://localhost:11434/v1",
      },
    }),
  );
  expect(screen.getByText(/http:\/\/localhost:11434/)).toBeTruthy();
  expect(screen.getByText(/https:\/\/example.invalid/)).toBeTruthy();
  expect(button("继续工作").hasAttribute("disabled")).toBe(true);
  click("继续工作");
  expect(calls("work_control")).toHaveLength(0);
});

test("legacy records disclose the new recipient before binding it", async () => {
  await open(run({ status: "failed" }));
  expect(screen.getByText(/旧版工作未记录原服务/)).toBeTruthy();
  expect(calls("work_control")).toHaveLength(0);
  click("同意并继续");
  await screen.findByText("暂停");
  expect(calls("work_control")[0][1].destination).toEqual({
    model: "test",
    address: "https://example.invalid",
  });
});

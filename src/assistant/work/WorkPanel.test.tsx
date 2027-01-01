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
import { ThreadView } from "./ThreadView";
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
let grants: string[];
const calls = (name: string) => ipc.mock.calls.filter(([cmd]) => cmd === name);
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const planning = vi.fn();
const sameSpace = vi.fn(() => true);
function Harness({
  offline = false,
  knowledge = false,
}: {
  offline?: boolean;
  knowledge?: boolean;
}) {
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
            model={
              offline
                ? undefined
                : {
                    model: "test",
                    address: "https://example.invalid",
                    name: "demo",
                  }
            }
            sources={{
              root: "root",
              ...(knowledge
                ? { project: "p", describe: () => ({ id: "a", title: "方案" }) }
                : {}),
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
  grants = [];
  sameSpace.mockReturnValue(true);
  ipc.mockImplementation(async (name: string, args: any) => {
    if (name === "work_list") return [...data];
    if (name === "work_poll") return null;
    if (name === "work_access_status")
      return { active: grants, system: "", supported: true };
    if (name === "work_access_revoke") {
      grants = grants.filter((id) => id !== args.threadId);
      return;
    }
    if (name === "work_undo_move")
      return { ...data[0], revision: 2, undoMove: false };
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
    if (name === "work_create") {
      const parent = data.find((r) => r.id === args.input.parentId);
      next = run({
        ...args.input,
        status: "running",
        ...(parent && {
          threadId: parent.threadId || parent.id,
          created: parent.created + 1000,
          updated: parent.updated + 1000,
          id: parent.id + "-next",
        }),
      });
      if (args.input.computerFull) grants = [next.threadId || next.id];
    } else if (name === "work_control")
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
    data = [next, ...data.filter((r) => r.id !== next.id)];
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
  click("添加资料或工具");
  click("本机文件");
  await screen.findByText("阅读.md");
  click("添加资料或工具");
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
  click("确认后执行");
  click("授权自动执行");
  click("完成");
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
    locale: "zh-CN",
    builtInOnly: false,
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
  click("添加资料或工具");
  click("空间文档");
  click("方案.md");
  await screen.findByText(/已切换空间/);
  expect(screen.queryByDisplayValue(/周末阅读计划/)).toBeNull();
});

test("one-run authorization lists automatic actions and supports immediate withdrawal, pause and stop", async () => {
  render(<Harness />);
  click("工作");
  fireEvent.click(screen.getByText("工作模板"));
  click("整理会议纪要");
  click("确认后执行");
  click("授权自动执行");
  expect(screen.queryByLabelText("填入文本编辑")).toBeNull();
  expect(screen.queryByRole("button", { name: "完全授权" })).toBeNull();
  click("完成");
  click("开始工作");
  await screen.findByText("撤回自动执行");
  expect(calls("work_create")[0][1].input).toMatchObject({
    full: true,
    skillId: "minutes",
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
  fireEvent.click(screen.getByText("工作模板"));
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

const typeGoal = (goal: string) => {
  const field = screen.getByLabelText("工作目标");
  fireEvent.change(field, { target: { value: goal } });
  return field;
};
test("local disk request without a model, with candidate confirmation and newline guarded", async () => {
  render(<Harness offline />);
  click("工作");
  click("查磁盘容量");
  const field = screen.getByLabelText("工作目标");
  fireEvent.keyDown(field, { key: "Enter", keyCode: 229 });
  fireEvent.keyDown(field, { key: "Enter", isComposing: true });
  fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
  expect(calls("work_create")).toHaveLength(0);
  fireEvent.keyDown(field, { key: "Enter" });
  await screen.findByText("暂停");
  const input = calls("work_create")[0][1].input;
  expect(input.goal).toBe("本机的磁盘容量情况");
  expect(input).not.toHaveProperty("destination");
  expect(input).not.toHaveProperty("computerFull");
  expect(calls("work_probe")).toHaveLength(0);
});

test("history groups attempts and a follow-up names only the latest turn, even after an older receipt changes", async () => {
  const start = run({
    goal: "磁盘容量",
    status: "done",
    outcome: "verified",
    updated: 3000,
    storage: {
      scope: "启动磁盘共享 APFS 容器",
      used: 316e9,
      free: 184e9,
      total: 500e9,
      sampledAt: 1000,
    },
  });
  const next = run({
    id: "next",
    threadId: start.id,
    parentId: start.id,
    created: 2000,
    updated: 2000,
    status: "done",
    outcome: "answered",
    goal: "还够吗",
    answer: "有余量",
  });
  data = [start, next];
  render(<Harness />);
  click("工作");
  const history = within(screen.getByRole("complementary"));
  fireEvent.click(await history.findByText(start.goal));
  expect(
    screen.getByRole("img", { name: "已用 316 GB · 可用 184 GB" }),
  ).toBeTruthy();
  expect(history.queryByText("还够吗")).toBeNull();
  expect(screen.getByText("有余量")).toBeTruthy();
  typeGoal("如果再存一份呢？");
  click("发送消息");
  await screen.findByText("暂停");
  expect(calls("work_create")[0][1].input).toMatchObject({
    parentId: "next",
    goal: "如果再存一份呢？",
    files: [],
    context: "",
    full: false,
  });
  expect(document.querySelectorAll(".work-turn")).toHaveLength(3);
  expect(document.querySelectorAll(".work-history > button")).toHaveLength(1);
});

test("old unverified disk runs offer a fresh read-only turn without replaying permissions", async () => {
  await open(
    run({
      status: "failed",
      outcome: "unverified",
      goal: "本机的磁盘容量情况",
      error: "未读取本机磁盘",
      canRetryStorage: true,
    }),
  );
  expect(screen.queryByText("已完成")).toBeNull();
  click("重新查询");
  await screen.findByText("暂停");
  const input = calls("work_create")[0][1].input;
  expect(input).toMatchObject({
    goal: "本机的磁盘容量情况",
    parentId: "r",
    readOnly: true,
    full: false,
    auto: [],
  });
  expect(input).not.toHaveProperty("destination");
  expect(calls("work_control")).toHaveLength(0);
});

test("queued messages are editable, cancelable and can interrupt only after a confirmed stop", async () => {
  await open(run({ status: "running" }));
  const field = typeGoal("先调整时间");
  fireEvent.keyDown(field, { key: "Enter", metaKey: true });
  click("编辑排队消息 1");
  expect(screen.getByDisplayValue("先调整时间")).toBeTruthy();
  click("排队");
  click("取消排队 1");
  typeGoal("只核对日期");
  click("排队");
  expect(calls("work_create")).toHaveLength(0);
  click("改为立即执行 1");
  await screen.findByText("已停止");
  expect(calls("work_control")[0][1]).toEqual({ id: "r", action: "stop" });
  expect(calls("work_create")[0][1].input).toMatchObject({
    goal: "只核对日期",
    parentId: "r",
    web: false,
    full: false,
    files: [],
    auto: [],
  });
  expect(screen.queryByLabelText("取消排队 1")).toBeNull();
});

test("full computer access is separate from selected-item automation and revocation affects the next turn", async () => {
  await open(run({ status: "done", outcome: "answered" }));
  click("确认后执行");
  click("完全授权");
  typeGoal("整理目录");
  click("发送消息");
  await screen.findByText("完全授权 · 收回");
  expect(calls("work_create")[0][1].input).toMatchObject({
    computerFull: true,
    readOnly: false,
    full: false,
    auto: [],
  });
  click("完全授权 · 收回");
  await screen.findByRole("button", { name: "确认后执行" });
  expect(calls("work_access_revoke")[0][1]).toEqual({ threadId: "r" });
  typeGoal("只整理清单");
  click("现在调整");
  await waitFor(() => expect(calls("work_create")).toHaveLength(2));
  expect(calls("work_create")[1][1].input).not.toHaveProperty("computerFull");
});

test("deep research is explicit and local by default, with inline provenance and a reversible move", async () => {
  await open(
    run({
      status: "done",
      outcome: "executed",
      undoMove: true,
      sources: ["通知.md"],
      evidence: [
        {
          id: 1,
          label: "通知.md",
          quotes: [{ line: 5, text: "集合时间改为周六" }],
        },
      ],
    }),
  );
  click("查看依据 · 1");
  expect(screen.getByText("集合时间改为周六")).toBeTruthy();
  fireEvent.keyDown(document, { key: "Escape" });
  expect(screen.queryByText("集合时间改为周六")).toBeNull();
  click("撤销移动");
  await waitFor(() => expect(screen.queryByText("撤销移动")).toBeNull());
  expect(calls("work_undo_move")[0][1]).toEqual({ id: "r" });
  click("添加资料或工具");
  expect(screen.queryByLabelText("深度查证")).toBeNull();
  fireEvent.click(screen.getByLabelText("检索当前空间"));
  fireEvent.click(screen.getByLabelText("深度查证"));
  click("完成");
  typeGoal("追查更正记录");
  click("发送消息");
  await screen.findByText("暂停");
  expect(calls("work_create")[0][1].input.research).toEqual({
    space: "root",
    deep: true,
    attachments: [],
    review: false,
  });
});

test("an unverified computer operation is editable without replaying it", async () => {
  const goal = "把硬盘里的大文件移动到其他盘，看看还剩多少空间";
  await open(
    run({
      goal,
      status: "failed",
      outcome: "unverified",
      error: "尚未核实结果",
    }),
  );
  expect(screen.queryByText("重新查询")).toBeNull();
  click("调整后重试");
  expect(screen.getByDisplayValue(goal)).toBeTruthy();
  expect(calls("work_create")).toHaveLength(0);
  expect(calls("work_control")).toHaveLength(0);
});
test("a queued turn advances after success without elevated permissions or attachments", async () => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  try {
    await open(run({ status: "running" }));
    typeGoal("列出最新进展");
    click("排队");
    data = [
      run({ status: "done", outcome: "verified", revision: 2, updated: 2000 }),
    ];
    click("刷新工作列表");
    await waitFor(() => expect(calls("work_create")).toHaveLength(1), {
      timeout: 2500,
    });
    expect(calls("work_create")[0][1].input).toMatchObject({
      parentId: "r",
      goal: "列出最新进展",
      files: [],
      context: "",
      web: false,
      full: false,
      auto: [],
    });
    expect(calls("work_control")).toHaveLength(0);
  } finally {
    focus.mockRestore();
  }
});

test("knowledge review keeps sources local. A receipt distinguishes drafts from a graph and a follow-up is editable", async () => {
  const previous = ipc.getMockImplementation()!;
  const a = { doc: "a", line: 1, quote: "周五提交。" };
  const result = {
    topics: [{ id: "t", title: "评审", summary: "约定", sections: [a] }],
    facts: [],
    warnings: [],
  };
  ipc.mockImplementation(async (name: string, args: any) => {
    if (name !== "organize") return previous(name, args);
    const { action } = args.request;
    const applied = action === "apply";
    return {
      docs:
        action === "status"
          ? []
          : [
              {
                id: "a",
                title: "方案",
                hash: "f".repeat(64),
                text: "周五提交。",
              },
            ],
      token: action === "status" ? "" : action,
      result,
      skipped: 0,
      applied,
      notes: [],
      saved: applied ? ["wiki"] : [],
      canUndo: applied,
      goals: ["wiki", "graph", "fields"],
      selected: applied ? ["t"] : [],
    };
  });
  render(<Harness offline knowledge />);
  click("工作");
  fireEvent.change(screen.getByLabelText("工作目标"), {
    target: { value: "保留原始要求" },
  });
  click("整理知识库");
  fireEvent.click(await screen.findByLabelText("方案"));
  click("一键整理");
  await screen.findByText("评审");
  expect(calls("organize").map(([, a]) => a.request.action)).toEqual([
    "status",
    "preview",
    "run",
  ]);
  expect(calls("organize")[2][1].request).toMatchObject({
    remote: false,
    ids: ["a"],
    token: "preview",
    previousToken: "",
  });
  click("保存所选 · 1");
  await screen.findByText("Wiki 草稿待审核");
  expect(screen.queryByText("图谱已更新")).toBeNull();
  click("生成简报");
  expect(screen.getByDisplayValue("保留原始要求")).toBeTruthy();
  expect(calls("work_create")).toHaveLength(0);
});
test("slash menu keeps IME composition and a local request has no model choice", async () => {
  render(<Harness />);
  click("工作");
  const input = screen.getByLabelText("工作目标");
  fireEvent.change(input, { target: { value: "/" } });
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  expect(screen.getByRole("listbox")).toBeTruthy();
  expect(calls("work_create")).toHaveLength(0);
  fireEvent.keyDown(input, { key: "Escape" });
  click("确认后执行");
  fireEvent.click(screen.getByText("仅本机查询"));
  fireEvent.change(input, { target: { value: "本机磁盘容量" } });
  click("本机查询");
  await waitFor(() => expect(calls("work_create")).toHaveLength(1));
  expect(calls("work_create")[0][1].input.builtInOnly).toBe(true);
  expect(calls("work_create")[0][1].input).not.toHaveProperty("destination");
});

test("a reschedule workflow never inherits automation or silently creates an event", async () => {
  render(<Harness />);
  click("工作");
  fireEvent.click(screen.getByText("收到改期通知"));
  expect(
    (screen.getByRole("textbox", { name: "工作目标" }) as HTMLTextAreaElement)
      .value,
  ).toBe("");
  expect(
    (screen.getByRole("button", { name: "开始工作" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(calls("work_create")).toHaveLength(0);
  click("确认后执行");
  expect(screen.queryByRole("button", { name: "完全授权" })).toBeNull();
  expect(screen.queryByRole("button", { name: "授权自动执行" })).toBeNull();
  click("完成");
  typeGoal("场馆通知，周五下午改到周六上午，先核对原安排");
  click("开始工作");
  await waitFor(() => expect(calls("work_create")).toHaveLength(1));
  expect(calls("work_create")[0][1].input).toMatchObject({
    skillId: "reschedule",
    full: false,
    readOnly: false,
    auto: [],
    web: false,
  });
});

test("review filter finds a pending turn even if the latest turn finished", async () => {
  data = [
    run({ id: "s", threadId: "a", goal: "需要核对", status: "review" }),
    run({ id: "later", threadId: "a", created: 2000, status: "done" }),
    run({ id: "other", status: "done", goal: "已归档的说明" }),
  ];
  render(<Harness />);
  click("工作");
  await screen.findByText("已归档的说明");
  fireEvent.click(screen.getByText("待我处理"));
  expect(screen.queryByText("已归档的说明")).toBeNull();
  expect(screen.getByText("需要核对")).toBeTruthy();
  fireEvent.click(screen.getByText("待我处理"));
  expect(screen.getByText("已归档的说明")).toBeTruthy();
});

test("a new queued turn leaves an earlier receipt in view, including on a thread switch", () => {
  const positions = new Map<string, number>();
  const view = (id: string, turn: string) => (
    <ThreadView id={id} positions={positions} last={run({ id: turn })}>
      note
    </ThreadView>
  );
  const { container, rerender } = render(view("a", "1"));
  const scroll = container.querySelector(".work-scroll")!;
  Object.defineProperties(scroll, {
    scrollHeight: { value: 1000 },
    clientHeight: { value: 400 },
  });
  scroll.scrollTop = 165;
  fireEvent.scroll(scroll);
  rerender(view("a", "2"));
  expect(scroll.scrollTop).toBe(165);
  rerender(view("b", "3"));
  rerender(view("a", "2"));
  expect(scroll.scrollTop).toBe(165);
  click("回到最新");
  expect(scroll.scrollTop).toBe(1000);
});

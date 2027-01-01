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
import WorkChanges, { type View, type Request } from "./WorkChanges";
import { WorkSidebar } from "./WorkNavigation";
import type { Run } from "./api";
import type { WorkController } from "./useWork";

const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
const run = {
  id: "r",
  revision: 2,
  goal: "评审",
  status: "done",
  items: [],
  sources: [],
  answer: "",
  readOnly: false,
} as unknown as Run;
const fields = {
  title: "评审",
  body: "保留旧决定",
  start: "2027-01-05T15:00",
  end: "2027-01-05T16:00",
};
const target = {
  key: "e",
  label: "评审",
  zone: "Asia/Shanghai",
  kind: "event" as const,
  fields,
  hash: "h",
  conflict: false,
  previous: null,
  undo: "",
  error: "",
};
const view: View = {
  run,
  version: "v",
  rows: [target],
  files: ["通知.md", "补充.md"],
  tracking: "",
  changed: false,
  unavailable: false,
  excerpt: "",
  pending: false,
  suggested: null,
  quote: "",
  question: "",
};
const props = {
  run,
  accept: vi.fn(),
  model: { model: "demo", address: "https://example.invalid", name: "demo" },
};
const button = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(button(name));
const requests = () =>
  ipc.mock.calls
    .filter(([c]) => c === "work_changes")
    .map(([, body]) => body.request);
beforeEach(() => {
  setLanguagePreference("zh-CN");
  ipc.mockReset();
  props.accept.mockReset();
});
afterEach(() => {
  cleanup();
  setLanguagePreference("zh-CN");
});

test("更正建议逐项给出证据和前后对照，单独确认后才提交", async () => {
  const update = { ...fields, title: "调整评审" };
  ipc.mockImplementation(async (_, { request: q }: { request: Request }) => {
    if (q.action === "suggest")
      return { ...view, run: null, suggested: update, quote: "调整评审" };
    if (q.action === "apply")
      return {
        ...view,
        version: "new",
        rows: [
          {
            ...target,
            fields: update,
            hash: "h2",
            previous: fields,
            undo: "undo-id",
          },
        ],
      };
    return view;
  });
  render(<WorkChanges {...props} />);
  expect(ipc).not.toHaveBeenCalled();
  click("更新原件");
  fireEvent.click(await screen.findByRole("button", { name: "更正" }));
  fireEvent.click(screen.getByText("根据更正说明起草"));
  fireEvent.change(screen.getByLabelText("更正说明"), {
    target: { value: "标题改为调整评审" },
  });
  click("生成建议");
  await waitFor(() =>
    expect(document.querySelector("ins")?.textContent).toBe("调整评审"),
  );
  expect(document.querySelector("del")?.textContent).toBe("评审");
  expect(requests().map((r) => r.action)).toEqual(["inspect", "suggest"]);
  click("确认更新这一项");
  await screen.findByRole("button", { name: "撤销更正" });
  expect(requests()[2]).toEqual({
    action: "apply",
    version: "v",
    key: "e",
    hash: "h",
    fields: update,
    rebase: false,
  });
  click("撤销更正");
  click("确认撤销这一项");
  await waitFor(() =>
    expect(requests()[3]).toEqual({
      action: "undo",
      version: "new",
      key: "e",
      hash: "h2",
      undo: "undo-id",
    }),
  );
});
test("English manual edit must review a conflict and can keep the current version", async () => {
  setLanguagePreference("en");
  ipc.mockResolvedValue({ ...view, rows: [{ ...target, conflict: true }] });
  render(<WorkChanges {...props} />);
  click("Update originals");
  fireEvent.click(
    await screen.findByRole("button", { name: "Review current" }),
  );
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "Updated" },
  });
  const apply = button("Update this item") as HTMLButtonElement;
  expect(apply.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText("Use this verified version"));
  expect(apply.disabled).toBe(false);
  click("Keep current");
  expect(requests().map((r) => r.action)).toEqual(["inspect"]);
});
test("跟踪来源仅发送核对命令，原文件已更新可忽略这版", async () => {
  ipc.mockImplementation(async (_, { request: q }: { request: Request }) =>
    q.action === "watch"
      ? { ...view, version: "w", tracking: "通知.md", count: 2, changed: true }
      : view,
  );
  render(<WorkChanges {...props} />);
  click("更新原件");
  fireEvent.click(await screen.findByRole("button", { name: "跟踪来源变化" }));
  click("跟踪这些依据 · 2");
  fireEvent.click(await screen.findByRole("button", { name: "忽略此版本" }));
  expect(requests().slice(1)).toEqual([
    { action: "watch", all: true, version: "v" },
    { action: "ignore", version: "w" },
  ]);
});
test("local change count stays inside secondary work history and skips inactive external runs", async () => {
  ipc.mockResolvedValue({ ...view, changed: true, count: 2 });
  const work = {
    draft: { current: {} },
    threads: new Map([[run.id, [run]]]),
    access: { active: [] },
    runs: [
      { ...run, watching: true },
      { ...run, id: "foreign", external: "tool", watching: true },
    ],
  } as unknown as WorkController;
  const result = render(<WorkSidebar work={work} />);
  const history = within(
    result.container.querySelector(".work-history") as HTMLElement,
  );
  await history.findByText("有更正 · 2");
  expect(requests()).toEqual([{ action: "poll" }]);
});

test("新说明、来源摘录和失败重试都不能提交旧建议，保留手写内容", async () => {
  let unavailable = false;
  ipc.mockImplementation(async (_, { request: q }: { request: Request }) => {
    if (q.action === "suggest") {
      if (unavailable) throw new Error("服务暂不可用");
      return {
        ...view,
        run: null,
        suggested: { ...fields, title: "旧建议" },
        quote: "替换标题",
      };
    }
    return { ...view, tracking: "通知.md", changed: true, excerpt: "新说明" };
  });
  render(<WorkChanges {...props} />);
  click("更新原件");
  fireEvent.click(await screen.findByRole("button", { name: "更正" }));
  const correction = screen.getByLabelText("更正说明");
  const apply = button("确认更新这一项") as HTMLButtonElement;
  const suggest = async () => {
    click("生成建议");
    await screen.findByDisplayValue("旧建议");
  };
  fireEvent.change(correction, { target: { value: "替换标题" } });
  await suggest();
  expect(apply.disabled).toBe(false);
  fireEvent.change(correction, { target: { value: "改时间" } });
  expect(apply.disabled).toBe(true);
  expect(screen.queryByDisplayValue("旧建议")).toBeNull();
  await suggest();
  click("带入来源前 4000 字");
  expect(apply.disabled).toBe(true);
  await suggest();
  unavailable = true;
  click("生成建议");
  await screen.findByRole("alert");
  expect(apply.disabled).toBe(true);
  expect(screen.queryByDisplayValue("旧建议")).toBeNull();
  expect(requests().some((q) => q.action === "apply")).toBe(false);
  unavailable = false;
  await suggest();
  fireEvent.change(screen.getByLabelText("备注与地点"), {
    target: { value: "保留这行手写备注" },
  });
  fireEvent.change(correction, { target: { value: "再改一次" } });
  expect(screen.queryByDisplayValue("旧建议")).toBeNull();
  expect(screen.getByDisplayValue("保留这行手写备注")).toBeTruthy();
  click("确认更新这一项");
  await waitFor(() =>
    expect(requests().at(-1)?.fields).toEqual({
      ...fields,
      body: "保留这行手写备注",
    }),
  );
});

test("改期技能用明确的已有事项身份完成关联，重名可按日期筛选，关联和解除都不写原件", async () => {
  const first = {
    key: "event:11111111",
    kind: "event",
    hash: "h-1",
    title: "通知会议",
    start: "2027-02-24T14:00",
    zone: "Asia/Shanghai",
  };
  const second = {
    ...first,
    key: "event:22222222",
    hash: "h-2",
    start: "2027-02-27T16:00",
  };
  const link = {
    ...target,
    key: second.key,
    hash: second.hash,
    linked: true,
    source: 0,
    affected: true,
    fields: { ...fields, title: first.title, start: second.start },
  };
  const base = {
    ...view,
    rows: [],
    changed: true,
    tracking: "场地更新.md",
    sources: [
      {
        label: "场地更新.md",
        before: "old-hash",
        current: "new-hash",
        excerpt: "改至 B 厅",
        changed: true,
      },
    ],
  };
  ipc.mockImplementation(async (_, { request: q }: { request: Request }) => {
    if (q.action === "discover")
      return { ...view, run: null, candidates: [first, second] };
    if (q.action === "bind") return { ...base, version: "bound", rows: [link] };
    return base;
  });
  render(<WorkChanges {...props} run={{ ...run, skillId: "reschedule" }} />);
  click("关联已有事项");
  const dialog = within(await screen.findByRole("dialog"));
  expect(dialog.getAllByText("通知会议")).toHaveLength(2);
  fireEvent.change(dialog.getByRole("searchbox"), {
    target: { value: "02-27" },
  });
  fireEvent.click(dialog.getByText("通知会议"));
  expect(requests().map((q) => q.action)).toEqual(["inspect", "discover"]);
  click("关联所选事项");
  await screen.findByText("已关联，原件未改动。");
  expect(requests().at(-1)).toMatchObject({
    action: "bind",
    key: second.key,
    version: "v",
    hash: "h-2",
    source: 0,
  });
  click("更正");
  expect(await screen.findByText("改至 B 厅")).toBeTruthy();
  click("带入关联来源节选");
  expect((screen.getByLabelText("更正说明") as HTMLTextAreaElement).value).toBe(
    "改至 B 厅",
  );
  click("保留现稿");
  click("解除关联");
  click("确认解除");
  await waitFor(() =>
    expect(requests().at(-1)).toMatchObject({
      action: "unlink",
      key: second.key,
      version: "bound",
    }),
  );
  expect(requests().map((q) => q.action)).toEqual([
    "inspect",
    "discover",
    "bind",
    "unlink",
  ]);
});

test("只看受影响的事项。全天日程保留不包含结束日的格式。", async () => {
  const event = {
    ...target,
    allDay: true,
    affected: true,
    linked: true,
    fields: { ...fields, start: "2027-02-24", end: "2027-02-25" },
  };
  ipc.mockResolvedValue({
    ...view,
    rows: [
      event,
      { ...target, key: "2", fields: { ...fields, title: "无影响" } },
    ],
  });
  render(<WorkChanges {...props} />);
  click("更新原件");
  fireEvent.click(
    await screen.findByRole("button", { name: /仅看依据有变化/ }),
  );
  expect(screen.queryByText("无影响")).toBeNull();
  click("更正");
  expect(
    (screen.getByLabelText("结束日期（不含当天）") as HTMLInputElement).type,
  ).toBe("date");
  click("保留现稿");
  expect(requests().map((q) => q.action)).toEqual(["inspect"]);
});

test("修订可带入单条引文，需再确认才请求模型，未保存的段落不外发", async () => {
  const reviseRun = {
    ...run,
    skillId: "revise",
    evidence: [
      {
        label: "评审.md",
        id: 1,
        quotes: [
          { line: 3, text: "改至 B 厅" },
          { line: 5, text: "其余保留" },
        ],
      },
    ],
  };
  ipc.mockResolvedValue({
    ...view,
    run: reviseRun,
    rows: [
      {
        ...target,
        kind: "note",
        path: "原报告.md",
        label: "周报 · L3",
        linked: true,
      },
    ],
  });
  const workspace = {
    dirtyPath: "原报告.md",
    root: "/inbox",
    name: "inbox",
    documents: () => [],
    sameSpace: () => true,
  };
  render(<WorkChanges {...props} run={reviseRun} workspace={workspace} />);
  expect(button("关联笔记段落")).toBeTruthy();
  click("更新原件");
  fireEvent.click(await screen.findByRole("button", { name: "更正" }));
  fireEvent.change(screen.getByLabelText("本轮引文"), {
    target: { value: "0" },
  });
  expect(screen.getByDisplayValue("改至 B 厅")).toBeTruthy();
  expect(requests().map((q) => q.action)).toEqual(["inspect"]);
  click("生成建议");
  expect((await screen.findByRole("alert")).textContent).toContain("保存");
  expect(requests().map((q) => q.action)).toEqual(["inspect"]);
});

test("仅在主动选择后将关联依据的原句一同提交核验", async () => {
  const quote = "改至 B 厅";
  const source = {
    label: "场地.md",
    before: "old",
    current: "new",
    excerpt: quote,
    changed: true,
  };
  ipc.mockImplementation(async (_, { request: q }: { request: Request }) => {
    if (q.action === "suggest")
      return {
        ...view,
        run: null,
        quote,
        suggested: { ...fields, body: "B 厅" },
      };
    return {
      ...view,
      sources: [source],
      changed: true,
      rows: [{ ...target, linked: true, source: 0 }],
    };
  });
  render(<WorkChanges {...props} />);
  click("更新原件");
  fireEvent.click(await screen.findByRole("button", { name: "更正" }));
  click("带入关联来源节选");
  click("生成建议");
  const keep = (await screen.findByLabelText(
    "在本地回执保留这句原文",
  )) as HTMLInputElement;
  expect(keep.checked).toBe(false);
  fireEvent.click(keep);
  click("确认更新这一项");
  await waitFor(() =>
    expect(requests().at(-1)).toMatchObject({ action: "apply", quote }),
  );
});

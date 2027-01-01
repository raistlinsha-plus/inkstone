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
    threads:new Map([[run.id,[run]]]),
    access:{active:[]},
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
      return { ...view, run: null, suggested: { ...fields, title: "旧建议" }, quote: "替换标题" };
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
  expect(requests().some(q => q.action === "apply")).toBe(false);
  unavailable = false;
  await suggest();
  fireEvent.change(screen.getByLabelText("备注与地点"), { target: { value: "保留这行手写备注" } });
  fireEvent.change(correction, { target: { value: "再改一次" } });
  expect(screen.queryByDisplayValue("旧建议")).toBeNull();
  expect(screen.getByDisplayValue("保留这行手写备注")).toBeTruthy();
  click("确认更新这一项");
  await waitFor(() => expect(requests().at(-1)?.fields).toEqual({ ...fields, body: "保留这行手写备注" }));
});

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
import { invoke } from "@tauri-apps/api/core";
import ScopedWritingDialog from "./ScopedWritingDialog";
import {
  captureRewrite,
  applyRewrite,
  approvedScope,
  type EditorAccess,
  type Passage,
  type WritingStart,
} from "./scopedWriting";
import type { EditorHandle } from "../Editor";
import type { Settings } from "../types";
import type { LibraryDocument } from "../library";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const api = vi.mocked(invoke);
const service = {
  enabled: true,
  model: "testing",
  baseUrl: "https://testing.invalid/v1",
  contextChars: 14000,
};
const settings = { chat: service } as Settings;
const first = "原定三点在南出口集合，日落为六点十分。";
const second = "更正为三点半在大厅钟下集合。";
const doc = (id: string): LibraryDocument => ({
  id,
  title: id + ".md",
  projectId: "p",
  path: id + ".md",
  status: "ready",
  updated: 0,
  opened: 0,
  source: "",
});
const passage = (id: string, text: string): Passage => ({
  id,
  title: id + ".md",
  path: id + ".md",
  text,
  start: 0,
  total: text.length,
  hash: "sample-" + id,
});
const available = [
  passage("原计划", first),
  passage("通知", second),
  passage("撤选", "EXCLUDED"),
];
const library = {
  projects: [{ id: "p", title: "测试空间" }],
  documents: available.map((s) => doc(s.id)),
  pendingImports: [],
};
const button = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const actions = (cmd: string) =>
  api.mock.calls.filter(([name]) => cmd === name);
const compose: WritingStart = {
  kind: "compose",
  ids: ["原计划", "通知", "撤选"],
  projectId: "p",
};
function fixture() {
  const base = "OUTSIDE🕰\r\n集合\r\nHISTORY";
  const live = {
    path: "MEMORY.md",
    hash: "hash",
    revision: 1,
    conflict: false,
    content: base,
    saved: base,
  };
  let revision = 0;
  const editor = {
    selectedText: () => "集合",
    capturePosition: () => ({
      anchor: base.indexOf("集"),
      selection: base.indexOf("集") + 2,
      scroll: 0,
    }),
    scopedRevision: () => revision,
    applyScopedEdit: (rev: number, before: string, next: string) => {
      if (before !== live.content || revision !== rev) throw Error("Conflict");
      live.content = next;
      return ++revision;
    },
  } as unknown as EditorHandle;
  const access: EditorAccess = {
    editor: () => editor,
    live: () => live,
    saving: () => false,
    workspace: () =>
      ({ root: "/example", managedProjectId: "p" }) as ReturnType<
        EditorAccess["workspace"]
      >,
  };
  const start = captureRewrite(access, "MEMORY.md");
  const props = {
    access,
    start,
    settings,
    library,
    onClose: vi.fn(),
    onSettings: vi.fn(),
    onRefresh: vi.fn(async () => {}),
    onOpen: vi.fn(async () => true),
  };
  return { live, props, base, editor };
}
beforeEach(() => {
  api.mockReset();
  api.mockImplementation(async (command, args) => {
    if (command === "read_file")
      return { path: "MEMORY.md", hash: "hash", content: fixture().base };
    if (command === "scoped_sources") {
      return (
        args as { ranges: { id: string; start: number; count: number }[] }
      ).ranges.map((r) => {
        const s = available.find((item) => item.id === r.id)!;
        return {
          ...s,
          start: r.start,
          text: s.text.slice(r.start, r.start + r.count),
        };
      });
    }
    if (command === "scoped_generate") {
      const { scope } = args as {
        scope: { text?: string; sources?: Passage[] };
      };
      return {
        model: service.model,
        address: service.baseUrl,
        counts: scope.sources?.map((s) => s.text.length) ?? [
          scope.text!.length,
        ],
        text: scope.sources ? "集合点变更 [2]，日落时间不变 [1]。" : "会合",
      };
    }
    if (command === "scoped_save_note") return doc("新稿");
    throw Error("Unexpected " + command);
  });
});
afterEach(cleanup);

it("keeps strict passage, adjacent text, UI scope and transport separate until confirmation", async () => {
  const { props } = fixture();
  render(<ScopedWritingDialog {...props} />);
  await button("核对发送范围");
  await screen.findByText(/费用未知/);
  expect(screen.getByText(/testing.invalid/)).toBeTruthy();
  await button("取消");
  expect(props.onClose).toHaveBeenCalledTimes(1);
  expect(api.mock.calls.every(([cmd]) => cmd === "read_file")).toBe(true);
  expect(approvedScope(props.start, [])).not.toHaveProperty("base");
});
it("sends exactly one confirmed selection, shows changes, replaces just it and undoes once", async () => {
  const { props, live, base } = fixture();
  render(<ScopedWritingDialog {...props} />);
  await button("核对发送范围");
  await button("发送并生成改写");
  await screen.findByText("改写后");
  const calls = actions("scoped_generate");
  expect(calls).toHaveLength(1);
  const args = calls[0][1] as { scope: { text: string; start: number } };
  expect(args.scope.text).toBe("集合");
  expect(args.scope.start).toBe(
    Array.from(base.slice(0, base.indexOf("集合"))).length,
  );
  expect(JSON.stringify(args)).not.toMatch(/OUTSIDE|HISTORY|EXCLUDED/);
  expect(live.content).toBe(base);
  await button("替换这一段");
  await screen.findByText(/已替换一处/);
  expect(live.content).toBe(base.replace("集合", "会合"));
  await button("撤销替换");
  await screen.findByText(/已撤销/);
  expect(live.content).toBe(base);
});
it("does not overwrite edits made before replace, while checking disk, or after replace", async () => {
  const { props, live, base } = fixture();
  const change = () => applyRewrite(props.access, props.start, "会合");
  live.content += "手改";
  await expect(change()).rejects.toThrow(/原文/);
  live.content = base;
  api.mockImplementationOnce(async () => {
    live.content += "并行";
    return { path: live.path, hash: "hash", content: base };
  });
  await expect(change()).rejects.toThrow(/原文/);
  expect(live.content).toContain("并行");
  live.content = base;
  const applied = await change();
  live.content += "已编辑";
  await expect(
    applyRewrite(props.access, props.start, "会合", applied),
  ).rejects.toThrow(/原文/);
  expect(live.content).toContain("已编辑");
});
it("rejects a stale disk version and ambiguously located rich text", async () => {
  const { props, live, editor } = fixture();
  api.mockResolvedValueOnce({
    path: live.path,
    hash: "other",
    content: "新版本",
  });
  await expect(applyRewrite(props.access, props.start, "会合")).rejects.toThrow(
    /原文/,
  );
  live.content = live.saved = "集合集合";
  editor.capturePosition = () => ({
    visual: { anchor: 0, head: 2 },
    selection: 2,
    scroll: 0,
  });
  expect(() => captureRewrite(props.access, "note")).toThrow(/准确定位/);
});
it("drops unchecked sources, appends the reviewed provenance and only retries failed list refresh", async () => {
  const { props } = fixture();
  props.onRefresh.mockRejectedValueOnce(Error("刷新中断"));
  render(<ScopedWritingDialog {...props} start={compose} />);
  fireEvent.click(screen.getByRole("checkbox", { name: "撤选.md" }));
  await button("核对发送范围");
  await screen.findByText(first);
  expect(actions("scoped_generate")).toHaveLength(0);
  await button("发送并生成草稿");
  await screen.findByText("新笔记标题");
  expect(actions("scoped_save_note")).toHaveLength(0);
  expect(JSON.stringify(actions("scoped_generate"))).not.toMatch(
    /EXCLUDED|撤选/,
  );
  await button("保存为新笔记");
  await screen.findByText(/列表刷新失败/);
  await button("只刷新列表");
  await waitFor(() => expect(props.onRefresh).toHaveBeenCalledTimes(2));
  expect(actions("scoped_generate")).toHaveLength(1);
  expect(actions("scoped_save_note")).toHaveLength(1);
  const args = actions("scoped_save_note")[0][1] as { content: string };
  expect(args.content).toMatch(/\[1\] 原计划.md/);
  expect(args.content).toMatch(/\[2\] 通知.md/);
  expect(args.content).not.toContain("撤选");
  await button("打开新笔记");
  expect(props.onOpen).toHaveBeenCalledWith(doc("新稿"));
});
it("requires renewed review when the selected excerpt or model changes", async () => {
  const { props } = fixture();
  const ui = render(<ScopedWritingDialog {...props} start={compose} />);
  await button("核对发送范围");
  await screen.findByText(first);
  fireEvent.change(screen.getAllByLabelText(/至第/)[0], {
    target: { value: "6" },
  });
  expect(
    (screen.getByText("发送并生成草稿") as HTMLButtonElement).disabled,
  ).toBe(true);
  await button("更新片段预览");
  await screen.findByText(first.slice(0, 6));
  ui.rerender(
    <ScopedWritingDialog
      {...props}
      start={compose}
      settings={{ ...settings, chat: { ...settings.chat, model: "other" } }}
    />,
  );
  expect(screen.getByText(/接收服务或模型已变化/)).toBeTruthy();
  await button("发送并生成草稿");
  expect(actions("scoped_generate")).toHaveLength(0);
});
it("stops without silently retrying or accepting a late reply", async () => {
  const { props } = fixture();
  render(<ScopedWritingDialog {...props} start={compose} />);
  await button("核对发送范围");
  await screen.findByText(first);
  let done!: (value: unknown) => void;
  api.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        done = resolve;
      }),
  );
  await button("发送并生成草稿");
  await button("停止等待");
  await act(async () => done({ text: "迟到", counts: [] }));
  expect(screen.queryByText("迟到")).toBeNull();
  expect(screen.getByText(/无法撤回/)).toBeTruthy();
  expect(actions("cancel_chat")).toHaveLength(1);
  expect(actions("scoped_generate")).toHaveLength(1);
  expect(actions("scoped_save_note")).toHaveLength(0);
});
it("retains the same save receipt after an ambiguous error and never regenerates on save", async () => {
  const { props } = fixture();
  render(<ScopedWritingDialog {...props} start={compose} />);
  await button("核对发送范围");
  await button("发送并生成草稿");
  await screen.findByText("新笔记标题");
  api.mockRejectedValueOnce(Error("保存回执丢失"));
  await button("保存为新笔记");
  await screen.findByText(/保存回执丢失/);
  await button("核对并重试");
  await screen.findByText(/已保存一篇新笔记/);
  const saves = actions("scoped_save_note");
  expect(saves).toHaveLength(2);
  expect(saves[1][1]).toEqual({ ...saves[0][1], checkOnly: true });
  expect(actions("scoped_generate")).toHaveLength(1);
});

it("replays the unchanged snapshot only after a lookup confirms no receipt", async () => {
  const { props } = fixture();
  render(<ScopedWritingDialog {...props} start={compose} />);
  await button("核对发送范围");
  await button("发送并生成草稿");
  await screen.findByText("新笔记标题");
  api.mockRejectedValueOnce(Error("保存中断")).mockResolvedValueOnce(null);
  await button("保存为新笔记");
  await button("核对并重试");
  await screen.findByText(/已保存一篇新笔记/);
  const saves = actions("scoped_save_note");
  expect(saves).toHaveLength(3);
  expect(saves[1][1]).toEqual({ ...saves[0][1], checkOnly: true });
  expect(saves[2][1]).toEqual(saves[0][1]);
  expect(actions("scoped_generate")).toHaveLength(1);
});

it("preserves a draft when its saved file was edited and waits for an explicit copy", async () => {
  const { props } = fixture();
  render(<ScopedWritingDialog {...props} start={compose} />);
  await button("核对发送范围");
  await button("发送并生成草稿");
  const body = await screen.findByLabelText<HTMLTextAreaElement>("笔记正文");
  const original = body.value;
  api.mockRejectedValueOnce(Error("保存中断")).mockRejectedValueOnce("SCOPED_NOTE_CONFLICT");
  await button("保存为新笔记");
  await button("核对并重试");
  await screen.findByText(/原笔记已变化/);
  expect(body.value).toBe(original);
  expect(screen.queryByText(/已保存一篇新笔记/)).toBeNull();
  expect(actions("scoped_save_note")).toHaveLength(2);
  await button("另存当前稿");
  await screen.findByText(/已保存一篇新笔记/);
  const ids = actions("scoped_save_note").map(([, args]) => (args as {operation: string}).operation);
  expect(ids[0]).toBe(ids[1]);
  expect(ids[2]).not.toBe(ids[0]);
  expect(actions("scoped_generate")).toHaveLength(1);
});

it("review460: an old save receipt cannot acknowledge a later edit after a lost reply", async () => {
  const { props } = fixture();
  render(<ScopedWritingDialog {...props} start={compose} />);
  await button("核对发送范围");
  await button("发送并生成草稿");
  const title = await screen.findByLabelText("新笔记标题");
  const body = screen.getByLabelText("笔记正文");
  fireEvent.change(title, { target: { value: "初稿" } });
  fireEvent.change(body, { target: { value: "旧稿正文" } });

  // Model library::create_managed_document: the original operation is durable
  // even if its IPC reply is dropped. A replay returns the original note.
  type Save = { operation: string; title: string; content: string; checkOnly?: boolean };
  const committed = new Map<string, Save>();
  api.mockImplementation(async (command, args) => {
    if (command !== "scoped_save_note") throw Error("Unexpected " + command);
    const input = args as Save;
    const old = committed.get(input.operation);
    if (input.checkOnly && !old) return null;
    if (!old) {
      committed.set(input.operation, input);
      if (committed.size === 1) throw Error("保存回执丢失");
    }
    return doc((old ?? input).title.replace(/\.md$/, ""));
  });
  await button("保存为新笔记");
  await screen.findByText(/保存回执丢失/);
  expect(committed.size).toBe(1);
  fireEvent.change(title, { target: { value: "修订稿" } });
  fireEvent.change(body, { target: { value: "新稿正文" } });
  await button("核对并重试");
  await screen.findByText(/当前修改尚未保存/);
  expect(screen.queryByText(/已保存一篇新笔记/)).toBeNull();
  expect(actions("scoped_save_note")[1][1]).toEqual({
    ...actions("scoped_save_note")[0][1], checkOnly: true,
  });
  expect(committed.size).toBe(1);
  // Native quit must see the edited draft until the second write is confirmed.
  expect(document.querySelector('[data-workspace-dirty="true"]')).not.toBeNull();
  await button("另存当前稿");
  await screen.findByText(/已保存一篇新笔记/);
  expect(document.querySelector('[data-workspace-dirty="true"]')).toBeNull();
  expect(committed.size).toBe(2);
  expect(actions("scoped_generate")).toHaveLength(1);
  const sent = actions("scoped_save_note").at(-1)?.[1] as Save;
  expect(sent.title).toBe("修订稿.md");
  expect(sent.content).toContain("新稿正文");
  const saved = committed.get(sent.operation)!;
  expect({ title: saved.title, content: saved.content }).toEqual({
    title: sent.title, content: sent.content,
  });
});

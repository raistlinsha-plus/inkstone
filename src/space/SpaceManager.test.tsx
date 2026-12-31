// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  cleanup,
  within,
  waitFor,
  act,
} from "@testing-library/react";
import { vi, afterEach, beforeEach, expect, test } from "vitest";
import { setLanguagePreference } from "../i18n";
import SpaceManager, { type SpaceManagerProps } from "./SpaceManager";
import { dismissUpdate } from "./state";
import { type Piece, type SpaceDocument, type PlanRequest } from "./chunkApi";
const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));

const root = "/test/local";
const workspace = {
  root,
  name: "核对空间",
  managedProjectId: "test",
  files: [],
  stats: { documents: 99, chunks: 999, vectors: 333, embeddingReady: true },
};
const docs: SpaceDocument[] = [
  {
    path: "one/a.md",
    title: "项目导航",
    included: true,
    chunkCount: 2,
    vectorCount: 1,
    excludedCount: 1,
    keywordState: "ready",
    vectorState: "missing",
    strategy: "manual",
    canUndo: true,
  },
  {
    path: "two/b.md",
    title: "第二篇",
    included: true,
    chunkCount: 1,
    vectorCount: 0,
    excludedCount: 0,
    keywordState: "ready",
    vectorState: "disabled",
    strategy: "auto",
    canUndo: false,
  },
  {
    path: "three.json",
    title: "配置 JSON",
    included: false,
    chunkCount: 0,
    vectorCount: 0,
    excludedCount: 0,
    keywordState: "excluded",
    vectorState: "excluded",
    canUndo: false,
  },
];
const pieces: Piece[] = [
  {
    index: 0,
    preview: "第一段",
    startLine: 3,
    endLine: 4,
    chars: 5,
    heading: "交付",
    excluded: false,
    vector: true,
  },
  {
    index: 1,
    preview: "下一段",
    startLine: 5,
    endLine: 5,
    chars: 4,
    heading: "交付",
    excluded: false,
    vector: false,
  },
  {
    index: 2,
    preview: "停用段",
    startLine: 6,
    endLine: 7,
    chars: 4,
    heading: "交付",
    excluded: true,
    vector: false,
  },
];
const status = {
  documents: docs,
  checkedAt: 1700000000,
  embeddingProfile: "synthetic",
};
const makePage = (path: string, items: Piece[]) => ({
  sourceHash: "v1",
  indexedHash: "v1",
  revision: "r1",
  strategy: path === docs[0].path ? "manual" : "auto",
  maxChars: 1600,
  stale: false,
  canUndo: true,
  total: items.length,
  items,
});
function mock(cmd: string, args: Record<string, any> = {}): Promise<any> {
  switch (cmd) {
    case "workspace_index_status":
      return Promise.resolve(status);
    case "chunk_page": {
      const items =
        args.path === docs[0].path
          ? pieces
          : [{ ...pieces[0], preview: "第二篇摘要" }];
      if (args.detail !== undefined)
        return Promise.resolve(
          makePage(args.path, [
            {
              ...items[args.detail],
              text: args.path === docs[0].path ? "甲😀乙丙丁" : "第二篇详情",
              source: "来源原文",
            },
          ]),
        );
      return Promise.resolve(
        makePage(
          args.path,
          items.filter(
            (p) =>
              (!args.query || p.preview.includes(args.query)) &&
              (!args.line || p.startLine === args.line),
          ),
        ),
      );
    }
    case "chunk_plan": {
      const request = args.request as PlanRequest;
      return Promise.resolve({
        token: "preview-token",
        changed: 1,
        documents: (request.paths.length
          ? request.paths
          : [docs[0].path, docs[1].path]
        ).map((path) => ({
          path,
          before: 2,
          after: 3,
          excluded: 0,
          characters: 9,
          reusedVectors: 1,
          items: pieces,
          protected: false,
          changed: true,
          strategy: request.strategy,
        })),
      });
    }
    case "apply_chunk_plan":
    case "undo_chunk_plan":
      return Promise.resolve(1);
    case "cancel_chunk_update":
      return Promise.resolve();
    default:
      return Promise.reject("Unexpected command " + cmd);
  }
}
const props = (): SpaceManagerProps => ({
  workspace,
  answerRules: <p>单库偏好</p>,
  retrievalRules: <p>单库检索</p>,
  onWiki: vi.fn(),
  onIndex: vi.fn(),
  onClose: vi.fn(),
  onChanged: vi.fn(),
  onOpenDocument: vi.fn(),
});
const btn = (name: string) => screen.getByRole("button", { name });
const click = (name: string) => fireEvent.click(btn(name));
const actions = () => ipc.mock.calls.map((c) => c[0]);
const review = () => screen.findByRole("dialog", { name: "预览索引变更" });
beforeEach(() => {
  setLanguagePreference("zh-CN");
  ipc.mockImplementation(mock);
});
afterEach(() => {
  cleanup();
  dismissUpdate(root);
  setLanguagePreference("zh-CN");
  vi.resetAllMocks();
});

test("uses live counts, respects skipped files, and avoids eagerly loading the library", async () => {
  const p = props();
  render(<SpaceManager {...p} />);
  await screen.findByText("资料概览");
  expect(actions()).toEqual(["workspace_index_status"]);
  expect(
    screen.getByRole("button", { name: /空间文档 3，1 篇默认跳过/ }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: /索引切片 3，1 片另行排除/ }),
  ).toBeTruthy();
  expect(screen.getByRole("button", { name: /仅关键词文档 · 1/ })).toBeTruthy();
  click("资料与搜索");
  expect(p.onIndex).toHaveBeenCalledOnce();
  click("试问这个空间");
  expect(screen.getByText("单库检索")).toBeTruthy();
  click("切片与检索");
  expect(screen.getByText("单库检索")).toBeTruthy();
  click("问答规则");
  expect(screen.getByText("单库偏好")).toBeTruthy();
  click("知识专题");
  click("打开知识专题");
  expect(p.onWiki).toHaveBeenCalledOnce();
  expect(actions()).toEqual(["workspace_index_status"]);
});
test("loads one exact line and detail, opens the source, clears the line when searching", async () => {
  const p = props();
  render(
    <SpaceManager
      {...p}
      initialPath={docs[0].path}
      initialTab="chunks"
      initialLine={3}
    />,
  );
  await screen.findByText("甲😀乙丙丁");
  expect(ipc).toHaveBeenCalledWith("chunk_page", {
    root,
    path: docs[0].path,
    line: 3,
    offset: 0,
    limit: 24,
  });
  expect(ipc).toHaveBeenCalledWith("chunk_page", {
    root,
    path: docs[0].path,
    detail: 0,
  });
  click("回到原文");
  expect(p.onOpenDocument).toHaveBeenCalledWith(docs[0].path, 3);
  fireEvent.change(screen.getByRole("searchbox", { name: "查找切片" }), {
    target: { value: "下一段" },
  });
  click("查找");
  await screen.findByText("下一段");
  expect(ipc).toHaveBeenCalledWith("chunk_page", {
    root,
    path: docs[0].path,
    query: "下一段",
    offset: 0,
    limit: 24,
  });
  // The matching row can render before the detail fetch effect runs.
  await waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("chunk_page", {
      root,
      path: docs[0].path,
      detail: 1,
    }),
  );
});
test("preview freezes a Unicode split, Escape discards it, apply sends only the frozen token and request", async () => {
  const p = props();
  render(<SpaceManager {...p} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  click("拆分");
  click("预览拆分");
  await review();
  await screen.findByText("可复用向量");
  const request = {
    root,
    paths: [docs[0].path],
    revision: "r1",
    strategy: "keep",
    maxChars: 1600,
    edits: [{ action: "split", index: 0, at: 2 }],
  };
  expect(ipc).toHaveBeenCalledWith("chunk_plan", { request });
  fireEvent.keyDown(document, { key: "Escape" });
  expect(p.onClose).not.toHaveBeenCalled();
  expect(actions()).not.toContain("apply_chunk_plan");
  click("预览拆分");
  await screen.findByText("可复用向量");
  click("确认更新本机索引");
  await waitFor(() => expect(p.onChanged).toHaveBeenCalledOnce());
  expect(ipc).toHaveBeenCalledWith("apply_chunk_plan", {
    request,
    token: "preview-token",
  });
  await waitFor(() =>
    expect(actions().filter((k) => k === "workspace_index_status").length).toBe(
      2,
    ),
  );
});
test("merge, exclude and restore use unfiltered, zero-based indices", async () => {
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  for (const [label, action] of [
    ["与下一片合并", "merge"],
    ["排除检索", "exclude"],
    ["恢复检索", "restore"],
  ]) {
    if (action === "restore") {
      fireEvent.click(screen.getByText("停用段"));
      await screen.findByRole("button", { name: label });
    }
    click(label);
    await screen.findByText("可复用向量");
    expect(ipc).toHaveBeenCalledWith("chunk_plan", {
      request: expect.objectContaining({
        edits: [{ action, index: action === "restore" ? 2 : 0 }],
      }),
    });
    click("取消");
  }
  expect(actions()).not.toContain("apply_chunk_plan");
});
test("manual reset requires an explicit acknowledgement, rollback is revision-bound", async () => {
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  click("恢复自动切分");
  const dialog = await review();
  await screen.findByText("可复用向量");
  expect((btn("确认更新本机索引") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(within(dialog).getByRole("checkbox"));
  expect((btn("确认更新本机索引") as HTMLButtonElement).disabled).toBe(false);
  click("取消");
  click("回退上次更新");
  expect(actions()).not.toContain("undo_chunk_plan");
  click("确认回退");
  await screen.findByText("已回退文档索引");
  expect(ipc).toHaveBeenCalledWith("undo_chunk_plan", {
    root,
    path: docs[0].path,
    revision: "r1",
  });
});
test("a stale preview is rejected and not retried automatically", async () => {
  ipc.mockImplementation((cmd, args) =>
    cmd === "apply_chunk_plan"
      ? Promise.reject("版本已变，请重新预览")
      : mock(cmd, args),
  );
  const p = props();
  render(<SpaceManager {...p} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  click("排除检索");
  await screen.findByText("可复用向量");
  click("确认更新本机索引");
  await screen.findByText(/版本已变，请重新预览/);
  expect(actions().filter((k) => k === "apply_chunk_plan")).toHaveLength(1);
  expect(p.onChanged).not.toHaveBeenCalled();
  click("重新核对");
  await screen.findByText("甲😀乙丙丁");
  expect(screen.queryByRole("button", { name: "确认更新本机索引" })).toBeNull();
});
test("late read responses cannot display another document's excerpt", async () => {
  let finish!: (value: any) => void;
  ipc.mockImplementation((cmd, args) =>
    cmd === "chunk_page" && args.detail === 0 && args.path === docs[0].path
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : mock(cmd, args),
  );
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("正在读取原文…");
  fireEvent.click(screen.getByText("第二篇"));
  await screen.findByText("第二篇详情");
  await act(async () =>
    finish(makePage(docs[0].path, [{ ...pieces[0], text: "绝不能串入" }])),
  );
  expect(screen.queryByText("绝不能串入")).toBeNull();
  expect(screen.getByText("第二篇详情")).toBeTruthy();
});
test("checked-only scope stays explicit, and a disabled field cannot broaden a preview", async () => {
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  expect(
    (screen.getByLabelText("选择 配置 JSON") as HTMLInputElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByLabelText("选择 第二篇"));
  click("试切已选 · 1");
  fireEvent.change(screen.getByLabelText("切片方式"), {
    target: { value: "length" },
  });
  const field = screen.getByRole("spinbutton", { name: /每片字符上限/ });
  fireEvent.change(field, { target: { value: "127" } });
  expect((btn("预览更新范围") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(field, { target: { value: "600" } });
  click("预览更新范围");
  await screen.findByText("可复用向量");
  expect(ipc).toHaveBeenCalledWith("chunk_plan", {
    request: { root, paths: [docs[1].path], strategy: "length", maxChars: 600 },
  });
  expect(actions()).not.toContain("apply_chunk_plan");
});
test("a running update is visible after reopening and cancellation is scoped to its space", async () => {
  let stop!: (reason: string) => void;
  ipc.mockImplementation((cmd, args) =>
    cmd === "apply_chunk_plan"
      ? new Promise((_, reject) => {
          stop = reject;
        })
      : mock(cmd, args),
  );
  const p = props(),
    one = render(<SpaceManager {...p} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  click("排除检索");
  await screen.findByText("可复用向量");
  click("确认更新本机索引");
  one.unmount();
  render(<SpaceManager {...p} />);
  await screen.findByText("资料概览");
  click("取消更新");
  expect(ipc).toHaveBeenCalledWith("cancel_chunk_update", { root });
  await act(async () => stop("事务已取消"));
  expect(screen.getByRole("alert").textContent).toContain("事务已取消");
  expect(p.onChanged).not.toHaveBeenCalled();
});
test("English, read-only mode and keyboard navigation do not expose mutation controls", async () => {
  setLanguagePreference("en");
  render(<SpaceManager {...props()} readOnly />);
  await screen.findByText("Index overview");
  expect(screen.queryByRole("button", { name: "Answer rules" })).toBeNull();
  click("Splitting & retrieval");
  expect(btn("Preview changes")).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: "Retrieval & testing" }),
  ).toBeNull();
  click("Overview");
  fireEvent.keyDown(btn("Overview"), { key: "ArrowDown" });
  expect(btn("Overview").getAttribute("aria-current")).toBe("page");
  expect(document.activeElement).toBe(btn("Documents & chunks"));
  fireEvent.click(document.activeElement!);
  await screen.findByText("甲😀乙丙丁");
  expect(screen.queryByRole("button", { name: "Split" })).toBeNull();
  click("Try splitting");
  click("Preview changes");
  await screen.findByText("Reusable vectors");
  expect((btn("Update local index") as HTMLButtonElement).disabled).toBe(true);
  expect(actions()).not.toContain("apply_chunk_plan");
});
test("whole-space trial is an explicit local preview and shows protected files before approval", async () => {
  ipc.mockImplementation(async (cmd, args) => {
    const value = await mock(cmd, args);
    if (cmd === "chunk_plan") {
      value.documents[0].protected = true;
      value.documents[0].changed = false;
      value.documents[0].after = value.documents[0].before;
    }
    return value;
  });
  render(<SpaceManager {...props()} initialTab="retrieval" />);
  click("切片策略与试切");
  const scope = await screen.findByLabelText("处理范围");
  expect((scope as HTMLSelectElement).value).toBe("one");
  fireEvent.change(scope, { target: { value: "all" } });
  fireEvent.change(screen.getByLabelText("切片方式"), {
    target: { value: "section" },
  });
  click("预览更新范围");
  await screen.findByText(/手动边界或排除规则的文档已受保护/);
  expect(ipc).toHaveBeenCalledWith("chunk_plan", {
    request: { root, paths: [], strategy: "section", maxChars: 1600 },
  });
  expect(actions()).not.toContain("apply_chunk_plan");
  click("取消");
  expect(screen.queryByRole("dialog", { name: "预览索引变更" })).toBeNull();
});
test("single-file preview never substitutes the checked batch", async () => {
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  fireEvent.click(screen.getByLabelText("选择 第二篇"));
  click("预览如何切分");
  click("预览更新范围");
  await screen.findByText("可复用向量");
  expect(ipc).toHaveBeenCalledWith("chunk_plan", {
    request: expect.objectContaining({ paths: [docs[0].path] }),
  });
});
test("source changes suppress stale details and undo, and pagination retains the file identity", async () => {
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd !== "chunk_page") return mock(cmd, args);
    if (args.offset === 24)
      return { ...makePage(args.path, []), stale: true, canUndo: false };
    return { ...(await mock(cmd, args)), total: 52 };
  });
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  click("下一页");
  await screen.findByText(/已停止显示旧定位/);
  expect(ipc).toHaveBeenCalledWith("chunk_page", {
    root,
    path: docs[0].path,
    offset: 24,
    limit: 24,
  });
  expect(screen.queryByText("甲😀乙丙丁")).toBeNull();
  expect(screen.queryByRole("button", { name: "回退上次更新" })).toBeNull();
});
test("only explicitly included JSON files are eligible for selection and whole-space preview", async () => {
  const json = { ...docs[1], title: "已纳入 JSON", path: "extra.JSON" };
  ipc.mockImplementation((cmd, args) =>
    cmd === "workspace_index_status"
      ? Promise.resolve({ ...status, documents: [...docs, json] })
      : mock(cmd, args),
  );
  render(<SpaceManager {...props()} initialTab="chunks" />);
  const allowed = await screen.findByLabelText("选择 已纳入 JSON");
  expect((allowed as HTMLInputElement).disabled).toBe(false);
  expect(
    (screen.getByLabelText("选择 配置 JSON") as HTMLInputElement).disabled,
  ).toBe(true);
  fireEvent.click(allowed);
  fireEvent.click(screen.getByLabelText("选择 第二篇"));
  click("试切已选 · 2");
  expect(
    screen.getByRole("option", { name: "整个空间的纳入项 · 3" }),
  ).toBeTruthy();
  click("预览更新范围");
  await screen.findByText("可复用向量");
  expect(ipc).toHaveBeenCalledWith("chunk_plan", {
    request: expect.objectContaining({ paths: [docs[1].path, json.path] }),
  });
});

test("unsaved rules survive tab changes, Escape and backdrop clicks until explicit discard", async () => {
  const p = props();
  render(
    <SpaceManager
      {...p}
      initialTab="answers"
      answerRules={
        <div data-rules-dirty="true">
          <input aria-label="术语" defaultValue="草稿" />
        </div>
      }
    />,
  );
  const draft = screen.getByLabelText("术语");
  fireEvent.change(draft, { target: { value: "没有保存的术语" } });
  click("问答规则");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  click("概览");
  expect(document.activeElement).toBe(btn("继续编辑"));
  fireEvent.keyDown(document, { key: "Escape" });
  expect((screen.getByLabelText("术语") as HTMLInputElement).value).toBe(
    "没有保存的术语",
  );
  fireEvent.mouseDown(document.querySelector(".modal-backdrop.sm-cover")!);
  click("继续编辑");
  expect(p.onClose).not.toHaveBeenCalled();
  fireEvent.keyDown(document, { key: "Escape" });
  click("放弃更改");
  expect(p.onClose).toHaveBeenCalledOnce();
});
test("rules guard also protects sub-tabs and keyboard selection without prompting for the active item", async () => {
  const p = props();
  render(
    <SpaceManager
      {...p}
      initialTab="retrieval"
      retrievalRules={<div data-rules-dirty="true">检索草案</div>}
    />,
  );
  click("切片与检索");
  click("检索规则与试问");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  fireEvent.keyDown(btn("切片与检索"), { key: "ArrowRight" });
  expect(screen.queryByText("继续编辑")).toBeNull();
  fireEvent.click(document.activeElement!);
  click("继续编辑");
  expect(screen.getByText("检索草案")).toBeTruthy();
  click("切片策略与试切");
  click("放弃更改");
  await screen.findByText("本机试切");
  expect(screen.queryByText("检索草案")).toBeNull();
  click("概览");
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
});
test("busy rules stay mounted and never offer discard until saving has finished", async () => {
  const p = props();
  const ui = render(
    <SpaceManager
      {...p}
      initialTab="answers"
      answerRules={
        <div data-rules-busy="true" data-rules-dirty="true">
          保存中
        </div>
      }
    />,
  );
  click("关闭空间管理");
  click("文档与切片");
  fireEvent.keyDown(document, { key: "Escape" });
  expect(p.onClose).not.toHaveBeenCalled();
  expect(screen.getByText("保存中")).toBeTruthy();
  expect(screen.getAllByRole("dialog")).toHaveLength(1);
  expect(screen.getByText(/正在处理空间规则/)).toBeTruthy();
  ui.rerender(
    <SpaceManager
      {...p}
      initialTab="answers"
      answerRules={<div>保存完成</div>}
    />,
  );
  await waitFor(() =>
    expect(screen.queryByText(/正在处理空间规则/)).toBeNull(),
  );
  expect(p.onClose).not.toHaveBeenCalled();
  click("关闭空间管理");
  expect(p.onClose).toHaveBeenCalledOnce();
});

test("a changed trial hit keeps its question and never exposes the old line for editing", async () => {
  const back = vi.fn();
  render(
    <SpaceManager
      {...props()}
      initialTab="chunks"
      initialPath={docs[0].path}
      initialLine={3}
      hitHash="old-revision"
      trialQuestion="哪天生效？"
      onReturnToTrial={back}
    />,
  );
  await screen.findByText(/命中后文档已更新/);
  expect(screen.queryByRole("button", { name: "拆分" })).toBeNull();
  click("返回试查原问题");
  expect(back).toHaveBeenCalledOnce();
});

test("a removed trial document does not open an unrelated first document", async () => {
  render(
    <SpaceManager
      {...props()}
      initialTab="chunks"
      initialPath="removed.md"
      initialLine={3}
      hitHash="v1"
      trialQuestion="谁负责？"
      onReturnToTrial={vi.fn()}
    />,
  );
  await screen.findByText(/找不到原命中文档/);
  expect(actions()).not.toContain("chunk_page");
});
test("local delimiter trial passes the literal marker, placement and query without applying", async () => {
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  fireEvent.click(screen.getByText("第二篇"));
  await screen.findByText("第二篇详情");
  click("预览如何切分");
  fireEvent.change(screen.getByLabelText("切片方式"), {
    target: { value: "marker" },
  });
  fireEvent.change(screen.getByLabelText("标识符"), { target: { value: " " } });
  expect((btn("预览更新范围") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("标识符"), {
    target: { value: "【通知】" },
  });
  fireEvent.change(screen.getByLabelText(/匹配位置/), {
    target: { value: "prefix" },
  });
  fireEvent.change(screen.getByLabelText(/标识符归属/), {
    target: { value: "skip" },
  });
  fireEvent.change(screen.getByPlaceholderText(/周日几点开门/), {
    target: { value: "周日几点开门" },
  });
  click("预览更新范围");
  await screen.findByText("可复用向量");
  expect(ipc).toHaveBeenCalledWith("chunk_plan", {
    request: {
      root,
      paths: [docs[1].path],
      strategy: "marker2:prefix:skip:【通知】",
      maxChars: 1600,
      previewQuery: "周日几点开门",
    },
  });
  expect(actions()).not.toContain("apply_chunk_plan");
});

test("new document policy is revision checked and does not rebuild existing documents", async () => {
  ipc.mockImplementation((cmd: string, args: any) =>
    cmd === "chunk_defaults"
      ? Promise.resolve(
          args.choice
            ? { ...args.choice, revision: 4 }
            : { revision: 3, strategy: "keep", maxChars: 1600 },
        )
      : mock(cmd, args),
  );
  render(<SpaceManager {...props()} initialTab="chunks" />);
  await screen.findByText("甲😀乙丙丁");
  click("预览如何切分");
  fireEvent.change(screen.getByLabelText("切片方式"), {
    target: { value: "paragraph" },
  });
  fireEvent.click(screen.getByText("新文档默认切片"));
  await screen.findByText(/由应用决定 · v3/);
  click("将上方方案设为默认");
  await screen.findByText(/按段落 · 1600 字符 · v4/);
  expect(ipc).toHaveBeenCalledWith("chunk_defaults", {
    root,
    choice: { revision: 3, strategy: "paragraph", maxChars: 1600 },
  });
  expect(actions()).not.toContain("apply_chunk_plan");
});

function withTools() {
  const library = {
    view: {
      projects: [
        { id: "other", title: "其他空间" },
        { id: "test", title: "旧空间" },
      ],
      documents: ["本地.md", "其他空间.md", "不可选.pdf"].map((title, i) => ({
        id: String(i),
        projectId: i === 1 ? "other" : "test",
        title,
        path: title,
        updated: 1,
        opened: 1,
        source: "managed" as const,
        status: "ready" as const,
      })),
      pendingImports: [],
    },
    onBeforeAction: vi.fn(async () => true),
    onOpen: vi.fn(),
    onMutationBusy: vi.fn(),
    onSpaceRename: vi.fn(),
    onRefresh: vi.fn(async () => {}),
  };
  ipc.mockImplementation(async (command, args) => {
    if (command === "graph_sheet")
      return {
        revision: "1",
        stale: [],
        value: {
          enabled: false,
          entities: [],
          facts: [],
          sources: [],
          schema: { types: [], fields: [] },
        },
      };
    if (command === "attribute_sheet")
      return {
        revision: "1",
        value: { fields: [], rows: {}, entities: [], relations: [] },
      };
    return mock(command, args);
  });
  return { ...props(), library };
}

test("rename selects the current title and cancel returns focus to the pencil", async () => {
  render(<SpaceManager {...withTools()} />);
  await screen.findByText("资料概览");
  expect(screen.getAllByLabelText("空间资料")).toHaveLength(1);
  const selector = btn("重命名空间");
  fireEvent.click(selector);
  const input = screen.getByRole("textbox", {
    name: "空间名称",
  }) as HTMLInputElement;
  expect(input.value.slice(input.selectionStart!, input.selectionEnd!)).toBe(
    "旧空间",
  );
  fireEvent.change(input, { target: { value: " " } });
  expect((btn("保存名称") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.keyDown(input, { key: "Escape" });
  expect(screen.queryByLabelText("空间名称")).toBeNull();
  expect(document.activeElement).toBe(selector);
  expect(actions()).not.toContain("library_rename_project");
});

test("rename preserves the draft if taken concurrently, then updates the managed project only", async () => {
  const p = withTools();
  const rename = vi
    .fn()
    .mockRejectedValueOnce("空间名称重复")
    .mockResolvedValueOnce({});
  ipc.mockImplementation(async (cmd, args) =>
    cmd === "library_rename_project" ? rename() : mock(cmd, args),
  );
  render(<SpaceManager {...p} />);
  await screen.findByText("资料概览");
  click("重命名空间");
  const input = screen.getByRole("textbox", {
    name: "空间名称",
  }) as HTMLInputElement;
  fireEvent.change(input, { target: { value: "晚课" } });
  fireEvent.submit(input.closest("form")!);
  await waitFor(() => expect(input.getAttribute("aria-invalid")).toBe("true"));
  expect(screen.getByRole("alert").textContent).toContain("已有同名空间");
  expect(input.value).toBe("晚课");
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "晚课手记" } });
  fireEvent.submit(input.closest("form")!);
  await waitFor(() => expect(screen.queryByLabelText("空间名称")).toBeNull());
  expect(rename).toHaveBeenCalledTimes(2);
  expect(ipc).toHaveBeenCalledWith("library_rename_project", {
    id: "test",
    title: "晚课手记",
  });
  expect(p.library.onSpaceRename).toHaveBeenCalledWith("test", "晚课手记");
  expect(p.library.onRefresh).toHaveBeenCalledOnce();
  expect(p.onClose).not.toHaveBeenCalled();
});

test("tool navigation is explicit, scoped to eligible notes and returns to the same page", async () => {
  const p = withTools();
  render(<SpaceManager {...p} initialTab="wiki" />);
  const page = btn("知识专题");
  fireEvent.keyDown(page, { key: "End" });
  expect(document.activeElement).toBe(btn("属性表"));
  fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
  const graph = btn("知识图谱");
  expect(document.activeElement).toBe(graph);
  expect(actions()).not.toContain("graph_sheet");
  fireEvent.click(graph);
  await screen.findByText("本地.md");
  expect(screen.queryByText("其他空间.md")).toBeNull();
  expect(screen.queryByText("不可选.pdf")).toBeNull();
  expect(ipc).toHaveBeenCalledWith("graph_sheet", { projectId: "test" });
  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(document.activeElement).toBe(graph));
  expect(page.getAttribute("aria-current")).toBe("page");
  expect(p.onClose).not.toHaveBeenCalled();
});

test("sheet navigation honors the rule draft and its saving state", async () => {
  const p = withTools();
  const tree = (saving: boolean) => (
    <SpaceManager
      {...p}
      initialTab="answers"
      answerRules={
        <div data-rules-dirty="true" data-rules-busy={saving}>
          草稿
        </div>
      }
    />
  );
  const view = render(tree(true));
  click("属性表");
  expect(screen.getByText(/正在处理空间规则/)).toBeTruthy();
  view.rerender(tree(false));
  click("属性表");
  click("继续编辑");
  expect(screen.getByText("草稿")).toBeTruthy();
  expect(actions()).not.toContain("attribute_sheet");
  click("属性表");
  click("放弃更改");
  await waitFor(() =>
    expect(ipc).toHaveBeenCalledWith("attribute_sheet", { projectId: "test" }),
  );
  fireEvent.keyDown(document, { key: "Escape" });
  await screen.findByText("资料概览");
  expect(screen.queryByText("草稿")).toBeNull();
});

test("unmanaged, archived or read-only spaces cannot launch another space's tools", async () => {
  const p = withTools();
  const view = render(<SpaceManager {...p} readOnly />);
  const controls = () =>
    screen.queryByRole("button", { name: /^重命名空间$|^知识图谱$|^属性表$|^自动整理$|^帮我整理$/ });
  expect(controls()).toBeNull();
  view.rerender(
    <SpaceManager
      {...p}
      workspace={{ ...workspace, managedProjectId: undefined }}
    />,
  );
  expect(controls()).toBeNull();
  view.rerender(
    <SpaceManager
      {...p}
      library={{
        ...p.library,
        view: {
          ...p.library.view,
          projects: [{ id: "test", title: "归档", archived: true }],
        },
      }}
    />,
  );
  expect(controls()).toBeNull();
  await screen.findByText("资料概览");
});

test("overview links preserve unsaved profile edits until discard and replay only the chosen destination", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  try {
    const p = withTools();
    ipc.mockImplementation(async (command, args) => {
      if (command === "library_layout")
        return { folders: [], locations: {}, archived: false, pinned: false };
      if (command === "source_impacts")
        return {
          checked: 1, skipped: 0,
          changes: {
            "0": { graph: true, properties: 0, topics: ["W"], notes: [], tasks: [] },
          },
        };
      return mock(command, args);
    });
    render(<SpaceManager {...p} />);
    await screen.findByText("资料概览");
    click("检查影响");
    await screen.findByText("查看原文");
    click("编辑资料");
    fireEvent.change(screen.getByLabelText("空间简介"), { target: { value: "保留这段简介" } });
    for (const name of [
      "查看全部", "试切与预览", "试问这个空间", "资料与搜索",
      "查看原文", "查看专题 · 1", "核对图谱更新",
    ]) {
      click(name);
      const dialog = screen.getByRole("dialog", { name: "放弃草稿？" });
      fireEvent.click(within(dialog).getByRole("button", { name: "继续编辑" }));
      expect(screen.getByDisplayValue("保留这段简介")).toBeTruthy();
    }
    expect(p.onClose).not.toHaveBeenCalled();
    expect(p.onIndex).not.toHaveBeenCalled();
    expect(p.onWiki).not.toHaveBeenCalled();
    expect(p.library.onOpen).not.toHaveBeenCalled();
    expect(actions()).not.toContain("graph_sheet");
    click("试问这个空间");
    click("放弃更改");
    expect(screen.getByText("单库检索")).toBeTruthy();
    expect(screen.queryByDisplayValue("保留这段简介")).toBeNull();
  } finally {
    vi.unstubAllGlobals();
  }
});

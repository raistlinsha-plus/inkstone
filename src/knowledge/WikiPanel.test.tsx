// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { LibraryView } from "../library";
import WikiPanel from "./WikiPanel";
import { setLanguagePreference } from "../i18n";

const api = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: api.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: api.listen }));
vi.mock("../preview/Markdown", () => ({
  default: ({ source, label }: { source: string; label: string }) => (
    <article aria-label={label}>{source}</article>
  ),
}));

const root = "/wiki";
const view: LibraryView = {
  projects: [{ id: "space", title: "合成空间" }],
  documents: [
    {
      id: "manual",
      projectId: "space",
      path: "手册.md",
      title: "手册.md",
      source: "markdown",
      updated: 0,
      opened: 0,
      status: "ready",
    },
  ],
  pendingImports: [],
};
const page = {
  id: "pass",
  title: "凭条",
  revision: 1,
  summary: "手册为 72 小时，周末为 24 小时。",
  sourceCount: 1,
  stale: false,
  body: "手册为 72 小时，周末为 24 小时。",
  refs: [
    {
      documentId: "manual",
      title: "手册.md",
      path: "手册.md",
      startLine: 2,
      endLine: 2,
      quote: "手册为 72 小时。",
      hash: "fixture-hash",
    },
  ],
};
const preview = {
  remaining: 6,
  documents: [{
    documentId:"manual", title:"手册.md", revision:"reviewed-version", lineCount:2,
    selected:{startLine:1,endLine:2}, text:"# 凭条\n手册为 72 小时。",
    sections:[{heading:"凭条",range:{startLine:1,endLine:2}}],
    sent:[],cited:[],unread:[{startLine:1,endLine:2}],unknown:[],stale:false,
  }],
};
const change = {
  id: "change",
  pageId: page.id,
  title: page.title,
  status: "pending",
  reason: "首次整理",
  created: 1,
  canRestore: false,
  sourceCount: 1,
};
const status = {
  policy: {
    revision: 1,
    enabled: true,
    paused: false,
    automatic: false,
    topic: "凭条",
    documentIds: ["manual"],
    maintenanceIds: ["manual"],
  },
  pages: [] as (typeof page)[],
  changes: [change],
  currentPendingCount: 1,
  job: { status: "ready", message: "已生效 0 项，待审阅 1 项" },
};

afterEach(() => {
  cleanup();
  api.invoke.mockReset();
  api.listen.mockReset();
});

function openPanel(
  onOpenSource = vi.fn(),
  catalog = view,
  onOpenCurrentDocument?: (doc: LibraryView["documents"][number]) => void,
) {
  render(
    <WikiPanel
      projectId="space"
      workspaceRoot={root}
      view={catalog}
      onClose={vi.fn()}
      onImport={vi.fn()}
      onOpenSource={onOpenSource}
      onOpenCurrentDocument={onOpenCurrentDocument}
    />,
  );
  return within(screen.getByRole("dialog", { name: "知识 Wiki" }));
}

test("a flagged summary can only publish excerpts and updates the pending count from the review result", async () => {
  const snapshot = {
    ...status,
    changes: [
      {
        ...change,
        summaryIssues: [{ claim: "周末为 24 小时。", reason: "missing" }],
      },
    ],
  };
  const published = { ...page, summary: "", body: "手册为 72 小时。" };
  let eventListener: ((event: { payload: string }) => void) | undefined;
  let staleResponse: ((value: typeof snapshot) => void) | undefined;
  api.listen.mockImplementation((_name, handler) => {
    eventListener = handler;
    return Promise.resolve(vi.fn());
  });
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") {
      if (staleResponse === undefined && api.invoke.mock.calls.length > 1) {
        return new Promise<typeof snapshot>((resolve) => {
          staleResponse = resolve;
        });
      }
      return snapshot;
    }
    if (command === "wiki_read") return args.changeId ? page : published;
    if (command === "wiki_review") {
      return {
        ...snapshot,
        pages: [published],
        changes: [],
        currentPendingCount: 0,
      };
    }
    throw Error(command);
  });

  const panel = openPanel();
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  const warning = within(
    await panel.findByRole("region", { name: "摘要需要核对" }),
  );
  expect(warning.getByText("缺少对应引文")).toBeTruthy();
  expect(warning.getByText(/周末为 24 小时/)).toBeTruthy();
  const actions = within(panel.getByRole("group", { name: "Wiki 审阅操作" }));
  expect(actions.queryByRole("button", { name: "发布改动" })).toBeNull();
  act(() => eventListener?.({ payload: root }));
  fireEvent.click(actions.getByRole("button", { name: "仅发布原文摘录" }));
  expect(await panel.findByText("当前待审阅 0 项")).toBeTruthy();
  expect(panel.getByText("已发布核验过的原文摘录。")).toBeTruthy();
  expect(api.invoke).toHaveBeenCalledWith("wiki_review", {
    input: { id: "change", action: "publish-excerpts" },
  });
  expect(panel.getByText("上次整理").parentElement?.textContent).toContain(
    "待审阅 1 项",
  );
  await act(async () => staleResponse?.(snapshot));
  expect(panel.getByText("当前待审阅 0 项")).toBeTruthy();
  expect(panel.getByRole("button", { name: "审阅与变更" })).toBeTruthy();
});

test("a historical restore with unsupported summary only offers restoring excerpts", async () => {
  api.listen.mockResolvedValue(vi.fn());
  const snapshot = {
    ...status,
    pages: [page],
    currentPendingCount: 0,
    changes: [
      {
        ...change,
        status: "published",
        canRestore: true,
        restoreSummaryIssues: [
          { claim: "旧版为 24 小时。", reason: "conflict" },
        ],
      },
    ],
  };
  api.invoke.mockImplementation(async (command) => {
    if (command === "wiki_status" || command === "wiki_review") return snapshot;
    if (command === "wiki_read") return page;
    throw Error(command);
  });
  const panel = openPanel();
  fireEvent.click(await panel.findByRole("button", { name: "审阅与变更" }));
  fireEvent.click(await panel.findByRole("button", { name: /凭条.*已生效/ }));
  const warning = within(
    await panel.findByRole("region", { name: "可恢复版本的摘要需要核对" }),
  );
  expect(warning.getByText("与已引用原文不一致")).toBeTruthy();
  expect(panel.queryByRole("button", { name: "恢复此版本" })).toBeNull();
  fireEvent.click(panel.getByRole("button", { name: "仅恢复原文摘录" }));
  await panel.findByRole("button", { name: /凭条.*版本 1/ });
  expect(api.invoke).toHaveBeenCalledWith("wiki_review", {
    input: { id: "change", action: "restore-excerpts" },
  });
});

test("opening a Wiki reference uses the selected candidate and only navigates after revalidation", async () => {
  api.listen.mockResolvedValue(vi.fn());
  const open = vi.fn();
  let valid = false;
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") return status;
    if (command === "wiki_read" && args.changeId) return page;
    if (command === "wiki_source") {
      if (!valid) throw Error("原文已更新");
      return page.refs[0];
    }
    throw Error(command);
  });
  const panel = openPanel(open);
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  const original = await panel.findByRole("button", {
    name: /手册.md.*第 2 行/,
  });
  fireEvent.click(original);
  expect((await panel.findByRole("alert")).textContent).toContain("原文已更新");
  expect(open).not.toHaveBeenCalled();
  valid = true;
  fireEvent.click(original);
  await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  expect(api.invoke).toHaveBeenCalledWith("wiki_source", {
    input: {
      pageId: "pass",
      revision: 1,
      changeId: "change",
      documentId: "manual",
      startLine: 2,
      endLine: 2,
      hash: "fixture-hash",
    },
  });
  expect(open).toHaveBeenCalledWith(
    expect.objectContaining({ path: "手册.md", startLine: 2 }),
  );
});

test("shows generation-base deltas and continues to the next pending proposal only when requested", async () => {
  const secondPage = { ...page, id: "other", title: "另一主题" };
  const secondChange = {
    ...change,
    id: "next",
    pageId: secondPage.id,
    title: secondPage.title,
  };
  const candidate = {
    ...page,
    refs: [
      {
        ...page.refs[0],
        quote: "手册改为 96 小时。",
        startLine: 3,
        endLine: 3,
      },
    ],
    reviewComparison: {
      baseRevision: 1,
      currentRevision: 1,
      baseAvailable: true,
      summaryChanged: true,
      outlineChanged: false,
      sources: [
        { title: "手册.md", status: "updated" },
        { title: "旧指南.md", status: "removed" },
      ],
    },
  };
  const snapshot = {
    ...status,
    pages: [page],
    changes: [change, secondChange],
    currentPendingCount: 2,
  };
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") return snapshot;
    if (command === "wiki_read")
      return args.changeId === secondChange.id
        ? secondPage
        : args.changeId
          ? candidate
          : page;
    if (command === "wiki_review")
      return { ...status, pages: [page], changes: [secondChange] };
    throw Error(command);
  });
  const panel = openPanel();
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  const delta = within(await panel.findByRole("region", { name: "改动对照" }));
  expect(delta.getByText("生成基准 · 版本 1")).toBeTruthy();
  expect(delta.getByText("摘要有变化")).toBeTruthy();
  expect(delta.getByText("手册.md").closest("li")?.textContent).toContain(
    "更新引用",
  );
  expect(delta.getByText("旧指南.md").closest("li")?.textContent).toContain(
    "移除引用",
  );
  const quotes = within(
    await panel.findByRole("region", { name: "原文摘录变化" }),
  );
  expect(quotes.getByText("第 2 行 · 手册为 72 小时。")).toBeTruthy();
  expect(quotes.getByText("第 3 行 · 手册改为 96 小时。")).toBeTruthy();
  fireEvent.click(panel.getByRole("button", { name: "发布改动" }));
  const next = await panel.findByRole("button", { name: "审阅下一项" });
  expect(
    api.invoke.mock.calls.some(
      ([command, args]) => command === "wiki_read" && args.changeId === "next",
    ),
  ).toBe(false);
  fireEvent.click(next);
  const target = await panel.findByRole("group", { name: "正在审阅 另一主题" });
  expect(document.activeElement).toBe(target);
  expect(
    api.invoke.mock.calls.filter(([command]) => command === "wiki_review"),
  ).toHaveLength(1);
});

test("an obsolete generation base blocks publishing while the candidate can still be rejected", async () => {
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") return { ...status, pages: [page] };
    if (command === "wiki_read" && args.changeId) {
      return {
        ...page,
        reviewComparison: {
          baseRevision: 1,
          currentRevision: 2,
          baseAvailable: true,
          summaryChanged: false,
          outlineChanged: false,
          sources: [],
        },
      };
    }
    if (command === "wiki_read") return { ...page, revision: 2 };
    throw Error(command);
  });
  const panel = openPanel();
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  expect(await panel.findByText(/生效版本已变化/)).toBeTruthy();
  expect(
    panel.getByRole<HTMLButtonElement>("button", { name: "发布改动" }).disabled,
  ).toBe(true);
  expect(
    panel.getByRole<HTMLButtonElement>("button", { name: "拒绝改动" }).disabled,
  ).toBe(false);
});

test("opens recent changes from the topics home and keeps older excerpts out of source navigation", async () => {
  const published = {
    ...change,
    status: "published",
    stale: true,
    canRestore: true,
    restoreRevision: 1,
    restoreAvailability: "unavailable",
  };
  const snapshot = {
    ...status,
    pages: [page],
    currentPendingCount: 0,
    changes: [published],
  };
  const historical = {
    ...page,
    revision: 2,
    summary: "",
    body: "# 凭条",
    stale: true,
    refs: [],
    historicalSources: [
      {
        documentId: "manual",
        title: "手册.md",
        startLine: 2,
        endLine: 2,
        excerpt: "旧版手册为 72 小时。",
      },
      {
        documentId: "removed",
        title: "停用通知.md",
        startLine: 4,
        endLine: 4,
      },
    ],
  };
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command) => {
    if (command === "wiki_status") return snapshot;
    if (command === "wiki_read") return historical;
    throw Error(command);
  });

  const jump = vi.fn();
  const panel = openPanel(jump);
  expect(
    await panel.findByRole("heading", { name: "已发布主题" }),
  ).toBeTruthy();
  const recent = within(panel.getByRole("region", { name: "最近变化" }));
  fireEvent.click(recent.getByRole("button", { name: /凭条.*已生效/ }));
  const details = (await panel.findByText(/已变化或不可用的出处/)).closest(
    "details",
  );
  expect(details).toBeTruthy();
  details!.open = true;
  expect(within(details!).getByText("旧版手册为 72 小时。")).toBeTruthy();
  expect(within(details!).getByText("原文当前不可用")).toBeTruthy();
  expect(within(details!).queryByRole("button")).toBeNull();
  expect(jump).not.toHaveBeenCalled();
  expect(
    panel.getByRole<HTMLButtonElement>("button", { name: "恢复改动前版本" })
      .disabled,
  ).toBe(true);
});

test("takes the reader to a source problem before routine pending changes", async () => {
  const damaged = {
    ...change,
    id: "stale",
    pageId: "other",
    title: "过时凭条",
    stale: true,
  };
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command) => {
    if (command === "wiki_status")
      return {
        ...status,
        changes: [{ ...change, created: 2 }, damaged],
        currentPendingCount: 2,
      };
    if (command === "wiki_read")
      return {
        ...page,
        id: damaged.pageId,
        title: damaged.title,
        stale: true,
        refs: [],
      };
    throw Error(command);
  });
  const panel = openPanel();
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  expect(
    await panel.findByRole("group", { name: "正在审阅 过时凭条" }),
  ).toBeTruthy();
  expect(
    panel.getByRole<HTMLButtonElement>("button", { name: "仅发布原文摘录" })
      .disabled,
  ).toBe(true);
});

test("review and publication keep a single-source fact separate from a two source accounts of duration", async () => {
  const handoff = {
    ...view.documents[0],
    id: "handoff",
    title: "交接记录.md",
    path: "交接记录.md",
  };
  const catalog = { ...view, documents: [...view.documents, handoff] };
  const refs = [
    { ...page.refs[0], quote: "每场 45 分钟。" },
    {
      ...page.refs[0],
      documentId: handoff.id,
      title: handoff.title,
      path: handoff.path,
      quote: "每场 60 分钟。",
      hash: "handoff-v2",
    },
    {
      ...page.refs[0],
      documentId: handoff.id,
      title: handoff.title,
      path: handoff.path,
      quote: "签到处在前台。",
      startLine: 5,
      endLine: 5,
      hash: "handoff-v2",
    },
  ];
  const claims = [
    {
      claim: "每场时长分别记录为 45、60 分钟。",
      status: "parallel",
      refIndices: [0, 1],
    },
    {
      claim: "仅交接记录提到签到处。",
      status: "singleSource",
      refIndices: [2],
    },
  ];
  const candidate = {
    ...page,
    refs,
    claimReviews: claims,
    reviewComparison: {
      baseRevision: 1,
      currentRevision: 1,
      baseAvailable: true,
      summaryChanged: true,
      outlineChanged: false,
      sources: [{ title: handoff.title, status: "updated" }],
    },
  };
  const baseline = { ...page, refs, claimReviews: [claims[1]] };
  let published = false;
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") return { ...status, pages: [baseline] };
    if (command === "wiki_read")
      return published
        ? { ...candidate, revision: 2 }
        : args.changeId
          ? candidate
          : baseline;
    if (command === "wiki_source") return refs[2];
    if (command === "wiki_review") {
      published = true;
      return {
        ...status,
        currentPendingCount: 0,
        pages: [{ ...page, revision: 2 }],
        changes: [],
      };
    }
    throw Error(command);
  });
  const jump = vi.fn();
  const panel = openPanel(jump, catalog);
  fireEvent.click(await panel.findByRole("button", { name: "查看待审阅改动" }));
  const review = within(
    await panel.findByRole("region", { name: "结论与依据" }),
  );
  expect(
    within(review.getByText("来源并列").closest("li")!).getAllByRole("button"),
  ).toHaveLength(2);
  expect(review.queryByText("原文取值不同")).toBeNull();
  expect(review.queryByText("原文支持")).toBeNull();
  const signIn = within(review.getByText("单方记载").closest("li")!);
  expect(signIn.getByText("签到处在前台。")).toBeTruthy();
  expect(signIn.queryByText("手册.md")).toBeNull();
  expect(await signIn.findByText("沿用表述")).toBeTruthy();
  expect(review.getByText("本次新增表述")).toBeTruthy();
  fireEvent.click(signIn.getByRole("button", { name: /交接记录.md.*第 5 行/ }));
  await waitFor(() =>
    expect(jump).toHaveBeenCalledWith(
      expect.objectContaining({
        startLine: 5,
        documentId: "handoff",
        hash: "handoff-v2",
      }),
    ),
  );
  fireEvent.click(panel.getByRole("button", { name: "发布改动" }));
  expect(
    await panel.findByText("改动已发布，可在主题中查看生效版本。"),
  ).toBeTruthy();
  const formal = within(
    await panel.findByRole("region", { name: "结论与依据" }),
  );
  expect(formal.getByText("仅交接记录提到签到处。")).toBeTruthy();
  expect(formal.queryByText("沿用表述")).toBeNull();
});

test("opening a changed source rechecks permission and opens today's document without historical coordinates", async () => {
  const historical = {
    ...page,
    stale: true,
    refs: [],
    body: "# 历史",
    historicalSources: [
      {
        documentId: "manual",
        title: "手册.md",
        startLine: 23,
        endLine: 23,
        excerpt: "当时活动为 45 分钟。",
      },
    ],
    claimReviews: [
      { claim: "旧版资料已有变更。", status: "sourceChanged", refIndices: [] },
    ],
  };
  const snapshot = {
    ...status,
    pages: [historical],
    changes: [],
    currentPendingCount: 0,
  };
  const openCurrent = vi.fn(),
    jump = vi.fn();
  let permitted = true;
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command) => {
    if (command === "wiki_status") return snapshot;
    if (command === "wiki_read")
      return permitted ? historical : { ...historical, historicalSources: [] };
    if (command === "library_answer_source")
      return { document: view.documents[0] };
    throw Error(command);
  });
  const panel = openPanel(jump, view, openCurrent);
  fireEvent.click(await panel.findByRole("button", { name: /凭条.*版本 1/ }));
  expect(await panel.findByText("来源已变")).toBeTruthy();
  const detail = panel.getByText(/已变化或不可用的出处/).closest("details")!;
  detail.open = true;
  const open = within(detail).getByRole("button", {
    name: "打开当前文档 手册.md",
  });
  fireEvent.click(open);
  await waitFor(() => expect(openCurrent).toHaveBeenCalledTimes(1));
  expect(openCurrent.mock.calls[0]).toEqual([view.documents[0]]);
  permitted = false;
  fireEvent.click(
    within(detail).getByRole("button", { name: "打开当前文档 手册.md" }),
  );
  expect((await panel.findByRole("alert")).textContent).toContain("已移出范围");
  expect(panel.queryByText("当时活动为 45 分钟。")).toBeNull();
  expect(openCurrent).toHaveBeenCalledTimes(1);
  expect(
    api.invoke.mock.calls.filter(
      ([command]) => command === "library_answer_source",
    ),
  ).toHaveLength(1);
  expect(jump).not.toHaveBeenCalled();
});

test("selects a whole space and clears only matching sources through the removal preview", async () => {
  const manual = view.documents[0];
  const docs = Array.from({ length: 268 }, (_, index) => ({
    ...manual,
    id: String(index),
    title: index < 2 ? `专题${index}.md` : `普通${index}.md`,
  }));
  const catalog = {
    ...view,
    documents: [
      manual,
      ...docs,
      { ...manual, id: "other", projectId: "elsewhere" },
      { ...manual, id: "trash", status: "trashed" as const },
    ],
  };
  let saved = status;
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") return saved;
    if (command === "wiki_removal_impact")
      return { pages: 1, revisions: 2, pending: 0, token: "scope-preview" };
    if (command === "wiki_set_policy") {
      saved = {
        ...saved,
        policy: {
          ...saved.policy,
          documentIds: args.input.documentIds,
          maintenanceIds: args.input.maintenanceIds,
          revision: saved.policy.revision + 1,
        },
      };
      return saved;
    }
    throw Error(command);
  });

  const panel = openPanel(vi.fn(), catalog);
  fireEvent.click(await panel.findByRole("button", { name: "资料范围" }));
  fireEvent.click(panel.getByText(/允许全文取材/));
  const all = panel.getByRole("checkbox", {
    name: /全选 269/,
  }) as HTMLInputElement;
  expect(all.indeterminate).toBe(true);
  fireEvent.click(all);
  expect(all.checked).toBe(true);
  fireEvent.click(panel.getByRole("button", { name: "保存范围与维护" }));
  await waitFor(() =>
    expect(saved.policy.documentIds).toEqual([
      "manual",
      ...docs.map((doc) => doc.id),
    ]),
  );
  fireEvent.click(panel.getByRole("button", { name: "资料范围" }));
  fireEvent.click(panel.getByText(/允许全文取材/));
  const filter = panel.getByRole("searchbox", { name: "筛选资料" });
  fireEvent.change(filter, { target: { value: "缺失" } });
  expect(
    (panel.getByRole("checkbox", { name: /全选筛选结果/ }) as HTMLInputElement)
      .disabled,
  ).toBe(true);
  fireEvent.change(filter, { target: { value: "专题" } });
  const matches = panel.getByRole("checkbox", {
    name: /全选筛选结果/,
  }) as HTMLInputElement;
  expect(matches.checked).toBe(true);
  fireEvent.click(panel.getByRole("button", { name: "清除筛选内已选" }));
  expect(matches.checked).toBe(false);
  fireEvent.click(matches);
  fireEvent.click(panel.getByRole("checkbox", { name: "专题1.md" }));
  expect(matches.indeterminate).toBe(true);
  expect(panel.queryByRole("button", { name: "查看清除范围" })).toBeNull();
  fireEvent.click(panel.getByRole("button", {name:"管理出处与清理"}));
  const retainedSources = within(document.querySelector<HTMLElement>(".wm-retain")!);
  fireEvent.click(retainedSources.getByRole("checkbox", {name:"专题1.md"}));
  fireEvent.click(panel.getByRole("button", { name: "查看清除范围" }));
  const retained = [
    "manual",
    ...docs.filter((doc) => doc.id !== "1").map((doc) => doc.id),
  ];
  expect(api.invoke).toHaveBeenCalledWith("wiki_removal_impact", {
    projectId: "space",
    expectedRevision: 2,
    documentIds: expect.arrayContaining(retained),
  });
  fireEvent.click(await panel.findByRole("button", { name: "确认保存并清除" }));
  await waitFor(() =>
    expect(api.invoke).toHaveBeenCalledWith("wiki_set_policy", {
      input: expect.objectContaining({
        expectedRevision: 2,
        removalToken: "scope-preview",
      }),
    }),
  );
  expect([...saved.policy.documentIds].sort()).toEqual(retained.sort());
});

test("clear selection can revoke a previously selected document that is no longer listed", async () => {
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command) => {
    if (command === "wiki_status") return status;
    if (command === "wiki_removal_impact")
      return { pages: 0, revisions: 0, pending: 0, token: "clear-all" };
    throw Error(command);
  });
  const panel = openPanel(vi.fn(), { ...view, documents: [] });
  fireEvent.click(await panel.findByRole("button", { name: "资料范围" }));
  fireEvent.click(panel.getByRole("button", {name:"管理出处与清理"}));
  fireEvent.click(within(document.querySelector<HTMLElement>(".wm-retain")!).getByRole("button", { name: "清除已选" }));
  fireEvent.click(panel.getByRole("checkbox", { name: "启用当前空间的 Wiki" }));
  fireEvent.click(panel.getByRole("button", { name: "查看清除范围" }));
  expect(
    await panel.findByRole("button", { name: "确认保存并清除" }),
  ).toBeTruthy();
  expect(api.invoke).toHaveBeenCalledWith("wiki_removal_impact", {
    projectId: "space",
    expectedRevision: 1,
    documentIds: [],
  });
});

test("Wiki guards dirty close, backdrop and Escape; keep, discard and save have distinct effects", async () => {
  const onClose = vi.fn();
  api.listen.mockResolvedValue(vi.fn());
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status") return status;
    if (command === "wiki_set_policy") return {...status, policy: {...status.policy, topic: args.input.topic}};
    throw Error(command);
  });
  render(<WikiPanel projectId="space" workspaceRoot={root} view={view} onOpenSource={vi.fn()} onImport={vi.fn()} onClose={onClose}/>);
  fireEvent.click(await screen.findByRole("button", {name:"资料范围"}));
  const topic = await screen.findByRole("textbox", {name:"关注的知识专题"});
  fireEvent.change(topic, {target:{value:"暂存主题"}});
  fireEvent.keyDown(document, {key:"Escape"});
  const dialog = () => within(screen.getByRole("dialog", {name:"保存 Wiki 更改？"}));
  expect(document.activeElement).toBe(dialog().getByRole("button", {name:"继续编辑"}));
  fireEvent.keyDown(document, {key:"Escape"});
  expect((topic as HTMLInputElement).value).toBe("暂存主题");
  fireEvent.mouseDown(screen.getByRole("dialog", {name:"知识 Wiki"}).closest(".modal-backdrop")!);
  fireEvent.click(dialog().getByRole("button", {name:"继续编辑"}));
  fireEvent.click(screen.getByRole("button", {name:"关闭知识 Wiki"}));
  fireEvent.click(dialog().getByRole("button", {name:"放弃更改"}));
  expect(onClose).toHaveBeenCalledOnce();
  expect(api.invoke.mock.calls.filter(([command]) => command === "wiki_set_policy")).toHaveLength(0);
  // The parent normally unmounts Wiki after accepting onClose.
  fireEvent.keyDown(document, {key:"Escape"});
  fireEvent.click(screen.getByRole("button", {name:"关闭知识 Wiki"}));
  fireEvent.click(dialog().getByRole("button", {name:"保存并关闭"}));
  await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  expect(api.invoke).toHaveBeenCalledWith("wiki_set_policy", {input:expect.objectContaining({topic:"暂存主题"})});
});

test("English source revocation shows affected counts and requires explicit confirmation even when closing", async () => {
  setLanguagePreference("en");
  try {
    api.listen.mockResolvedValue(vi.fn());
    api.invoke.mockImplementation(async command => {
      if (command === "wiki_status" || command === "wiki_set_policy") return status;
      if (command === "wiki_removal_impact") return {pages:1, revisions:3, pending:2, token:"checked"};
      throw Error(command);
    });
    render(<WikiPanel projectId="space" workspaceRoot={root} view={view} onOpenSource={vi.fn()} onImport={vi.fn()} onClose={vi.fn()}/>);
    expect(await screen.findByText("Citation sources: 1 · Full-text access: 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", {name:"Sources"}));
    fireEvent.click(screen.getByRole("checkbox", {name:"Enable Wiki for this space"}));
    fireEvent.click(screen.getByRole("button", {name:"Manage citation history"}));
    fireEvent.click(within(document.querySelector<HTMLElement>(".wm-retain")!).getByRole("checkbox", {name:"手册.md"}));
    fireEvent.keyDown(document, {key:"Escape"});
    fireEvent.click(within(screen.getByRole("dialog", {name:"Save Wiki changes?"})).getByRole("button", {name:"Review items to clear"}));
    const warning = await screen.findByText(/Topics to clear: 1. Published revisions: 3. Pending changes: 2/);
    expect(warning.textContent).toContain("Original documents are kept.");
    expect(document.activeElement).toBe(warning);
    const confirm = document.querySelector<HTMLButtonElement>(".wiki-policy-footer .wiki-danger")!;
    expect(confirm.getAttribute("aria-describedby")).toBe(warning.id);
    expect(api.invoke.mock.calls.filter(([command]) => command === "wiki_set_policy")).toHaveLength(0);
    fireEvent.click(confirm);
    await waitFor(() => expect(api.invoke).toHaveBeenCalledWith("wiki_set_policy", {input:expect.objectContaining({removalToken:"checked"})}));
  } finally {
    setLanguagePreference("zh-CN");
  }
});

test("inline topics keep selected sources through review, publication and a revision-scoped question", async () => {
  const ask = vi.fn();
  const untouched = { ...view.documents[0], id: "elsewhere", title: "无关.md" };
  api.listen.mockResolvedValue(() => {});
  api.invoke.mockImplementation(
    async (command: string, args: Record<string, unknown>) => {
      if (command === "wiki_status")
        return { ...status, changes: [], currentPendingCount: 0 };
      if (command === "wiki_topic_reading") return preview;
      if (command === "wiki_create_topic") return status;
      if (command === "wiki_review")
        return {
          ...status,
          pages: [page],
          changes: [{ ...change, status: "published" }],
          currentPendingCount: 0,
        };
      if (command === "wiki_read") return page;
      throw Error("Unexpected " + command + JSON.stringify(args));
    },
  );
  render(
    <WikiPanel
      inline
      projectId="space"
      workspaceRoot={root}
      view={{ ...view, documents: [...view.documents, untouched] }}
      initialSources={["manual"]}
      provider={{ baseUrl: "https://fixture.invalid", model: "fixture" }}
      onClose={vi.fn()}
      onImport={vi.fn()}
      onOpenSource={vi.fn()}
      onAskTopic={ask}
    />,
  );
  const region = within(screen.getByRole("region", { name: "知识专题" }));
  fireEvent.change(await region.findByRole("textbox", { name: "专题名称" }), {
    target: { value: page.title },
  });
  expect(
    (region.getByRole("checkbox", { name: /无关.md/ }) as HTMLInputElement)
      .checked,
  ).toBe(false);
  fireEvent.click(region.getByRole("button", { name: "核对节选" }));
  await region.findByText(/本次发送全文/);
  expect(api.invoke.mock.calls.some(([cmd])=>cmd==="wiki_create_topic")).toBe(false);
  fireEvent.click(region.getByRole("button", { name: "确认资料并生成待审稿" }));
  expect(api.invoke).toHaveBeenCalledWith(
    "wiki_create_topic",
    expect.objectContaining({
      projectId: "space",
      title: page.title,
      documentIds: ["manual"],
      ranges: [{documentId:"manual",revision:"reviewed-version",startLine:1,endLine:2}],
      recipient: "https://fixture.invalid",
      model: "fixture",
      expectedRevision: 1,
    }),
  );
  fireEvent.click(await region.findByRole("button", { name: "发布改动" }));
  fireEvent.click(await region.findByRole("button", { name: "问这个专题" }));
  expect(ask).toHaveBeenCalledWith(page.id, 1);
});

test("pinned topics sort first and this device remembers them separately for each space", async () => {
  const space = "pin-test-space";
  const later = { ...page, id: "second", title: "另一专题" };
  api.listen.mockResolvedValue(() => {});
  api.invoke.mockImplementation(async (command, args) => {
    if (command === "wiki_status")
      return {
        ...status,
        pages: [page, later],
        changes: [],
        currentPendingCount: 0,
      };
    if (command === "wiki_read") return args.pageId === later.id ? later : page;
    throw Error("Unexpected command " + command);
  });
  const mount = (projectId: string) =>
    render(
      <WikiPanel
        inline
        projectId={projectId}
        view={view}
        workspaceRoot={root}
        onClose={vi.fn()}
        onImport={vi.fn()}
        onOpenSource={vi.fn()}
      />,
    );
  const listed = () =>
    Array.from(
      document.querySelectorAll(".wiki-list button strong"),
      (item) => item.textContent,
    );
  const first = mount(space);
  fireEvent.click(await screen.findByRole("button", { name: /另一专题/ }));
  fireEvent.click(await screen.findByRole("button", { name: "固定专题" }));
  expect(listed()).toEqual([later.title, page.title]);
  first.unmount();
  const other = mount(space + "-other");
  await screen.findByRole("button", { name: /另一专题/ });
  expect(listed()).toEqual([page.title, later.title]);
  other.unmount();
  mount(space);
  fireEvent.click(await screen.findByRole("button", { name: /另一专题/ }));
  expect(listed()).toEqual([later.title, page.title]);
  fireEvent.click(await screen.findByRole("button", { name: "取消固定" }));
  expect(listed()).toEqual([page.title, later.title]);
});

test("topic preparation restores separate target drafts, and newly opened sources require opt-in", async () => {
  const newDoc = {...view.documents[0], id:"extra", title:"复盘.md"};
  const mount = (initialSources:string[]) => render(<WikiPanel inline projectId="space" workspaceRoot="/draft-test"
    initialSources={initialSources} view={{...view,documents:[...view.documents,newDoc]}}
    provider={{baseUrl:"https://fixture.invalid",model:"fixture"}} onClose={vi.fn()} onImport={vi.fn()} onOpenSource={vi.fn()} />);
  api.listen.mockResolvedValue(() => {});
  api.invoke.mockResolvedValue({...status, pages:[page]});
  const first = mount(["manual"]);
  const name = await screen.findByLabelText("专题名称") as HTMLInputElement;
  fireEvent.change(name,{target:{value:"季度回顾"}});
  fireEvent.change(screen.getByLabelText("整理目标"), {target:{value:page.id}});
  fireEvent.click(screen.getByRole("checkbox",{name:/复盘/}));
  fireEvent.change(screen.getByLabelText("整理目标"), {target:{value:""}});
  expect(name.value).toBe("季度回顾");
  expect((screen.getByRole("checkbox",{name:/复盘/}) as HTMLInputElement).checked).toBe(false);
  first.unmount();
  mount(["extra"]);
  expect((await screen.findByLabelText("专题名称") as HTMLInputElement).value).toBe("季度回顾");
  expect((screen.getByRole("checkbox",{name:/复盘/}) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByRole("button",{name:"将当前文档加入草稿"}));
  expect((screen.getByRole("checkbox",{name:/复盘/}) as HTMLInputElement).checked).toBe(true);
  expect(api.invoke.mock.calls.some(([cmd])=>cmd==="wiki_create_topic")).toBe(false);
});

test("the active topic form displays native progress and stops the precise run", async () => {
  let notify = () => {};
  let runId = "";
  let rejectRequest:(error:Error)=>void = ()=>{};
  api.listen.mockImplementation(async (_event, callback) => {notify = () =>callback({payload:"/slow-test"}); return ()=>{};});
  api.invoke.mockImplementation(async (cmd,args) => {
    if(cmd==="wiki_status") return {...status,changes:[],job:runId?{status:"running",message:"",runId}:status.job};
    if(cmd==="wiki_topic_reading") return preview;
    if(cmd==="wiki_create_topic") {
      runId=args.runId;
      notify();
      return new Promise((_resolve,reject)=>{rejectRequest=reject;});
    }
    if(cmd==="wiki_cancel") {runId="";rejectRequest(Error("整理已停止"));return;}
    throw Error(cmd);
  });
  render(<WikiPanel inline projectId="space" workspaceRoot="/slow-test" initialSources={["manual"]} view={view}
    provider={{baseUrl:"https://fixture.invalid",model:"fixture"}} onClose={vi.fn()} onImport={vi.fn()} onOpenSource={vi.fn()} />);
  fireEvent.change(await screen.findByLabelText("专题名称"),{target:{value:"慢速整理"}});
  fireEvent.click(screen.getByRole("button",{name:"核对节选"}));
  await screen.findByText(/本次发送全文/);
  fireEvent.click(screen.getByRole("button",{name:"确认资料并生成待审稿"}));
  const activeId=runId;
  expect(await screen.findByText("正在根据 1 篇资料生成待审稿…")).toBeTruthy();
  const stop = screen.getByRole("button",{name:"停止整理"}) as HTMLButtonElement;
  await waitFor(()=>expect(stop.disabled).toBe(false));
  fireEvent.click(stop);
  await screen.findByRole("alert");
  expect(api.invoke).toHaveBeenCalledWith("wiki_cancel",{projectId:"space",runId:activeId});
  fireEvent.click(screen.getByRole("button",{name:"返回选材"}));
  expect((screen.getByLabelText("专题名称") as HTMLInputElement).value).toBe("慢速整理");
});

test("view topic resolves the requested page on entry, and reports a removed target", async () => {
  api.listen.mockResolvedValue(() => {});
  api.invoke.mockImplementation(async (cmd) => cmd==="wiki_status" ? {...status,pages:[page]} : page);
  const props={inline:true,projectId:"space",workspaceRoot:root,view,onClose:vi.fn(),onImport:vi.fn(),onOpenSource:vi.fn()};
  const current=render(<WikiPanel {...props} initialPageId={page.id}/>);
  await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith("wiki_read",{pageId:page.id,changeId:null}));
  current.unmount();
  render(<WikiPanel {...props} initialPageId="removed"/>);
  expect((await screen.findByRole("alert")).textContent).toContain("请在列表重新核对");
});

test("document review shortcut opens its pending proposal and submits just the checked statement", async () => {
  api.listen.mockResolvedValue(vi.fn());
  const prior={...page, stale:true};
  const proposal={...page, conclusionChanges:[
    {key:"replace",before:{...page.refs[0],quote:"48 小时。"},after:page.refs[0],available:true},
    {key:"add",before:null,after:{...page.refs[0],quote:"需附编号。"},available:true},
  ]};
  const remaining={...change,id:"later"};
  api.invoke.mockImplementation(async(cmd,args)=>{
    if(cmd==="wiki_status")return {...status,pages:[prior]};
    if(cmd==="wiki_read")return args.changeId==="later"?{...proposal,conclusionChanges:proposal.conclusionChanges.slice(1)}:args.changeId?proposal:prior;
    if(cmd==="wiki_review")return {...status,pages:[page],changes:[remaining]};
    throw Error(cmd);
  });
  render(<WikiPanel projectId="space" workspaceRoot={root} view={view} initialPageId={page.id}
    initialChangeId={change.id} onClose={vi.fn()} onImport={vi.fn()} onOpenSource={vi.fn()}/>);
  const group=within(await screen.findByRole("group",{name:/逐条核对/}));
  fireEvent.click(group.getAllByRole("checkbox")[0]);
  fireEvent.click(group.getByRole("button",{name:/发布所选结论/}));
  await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith("wiki_review",{input:{id:"change",action:"publish-selected",keys:["replace"]}}));
  await waitFor(()=>expect(api.invoke).toHaveBeenCalledWith("wiki_read",{pageId:page.id,changeId:"later"}));
});

test("space maintenance keeps legacy references local until explicit selection, and can pause draft mode", async () => {
  api.listen.mockResolvedValue(() => {});
  api.invoke.mockImplementation(async (command) => {
    if (command === "wiki_status" || command === "wiki_set_policy")
      return {
        ...status,
        observedRecipient: "slot",
        policy: { ...status.policy, automatic: true, maintenanceIds: null },
      };
    throw Error(command);
  });
  render(
    <WikiPanel
      settingsOnly
      projectId="space"
      workspaceRoot={root}
      view={view}
      provider={{ baseUrl: "https://fixture.invalid", model: "fixture" }}
      onClose={vi.fn()}
      onImport={vi.fn()}
      onOpenSource={vi.fn()}
    />,
  );
  await screen.findByText(/旧版无法区分/);
  const doc = screen.getByRole("checkbox", { name: /手册.md/ });
  expect((doc as HTMLInputElement).checked).toBe(false);
  fireEvent.click(screen.getByText("自动起草"));
  fireEvent.click(doc);
  fireEvent.click(screen.getByRole("checkbox", { name: "暂停维护" }));
  fireEvent.click(screen.getByRole("button", { name: "保存范围与维护" }));
  await waitFor(() => expect(api.invoke).toHaveBeenCalledWith("wiki_set_policy", {
    input: expect.objectContaining({
      documentIds: ["manual"],
      maintenanceIds: ["manual"],
      automatic: false,
      autoDraft: true,
      paused: true,
      observedRecipient: "slot",
      projectId: "space",
    }),
  }));
  expect(api.invoke.mock.calls.some(([name]) => name === "wiki_removal_impact")).toBe(false);
});

test("batch preview follows changed grants, excludes citation-only notes, and reflects pause before saving", async () => {
  api.listen.mockResolvedValue(() => {});
  const docs = Array.from({length:8},(_,i)=>({...view.documents[0],id:"n"+i,title:"资料"+i+".md"}));
  api.invoke.mockImplementation(async (command)=>{
    if(command!=="wiki_status") throw Error(command);
    return {...status, observedRecipient:"slot", remainingCalls:3,
      policy:{...status.policy,documentIds:docs.map(d=>d.id), maintenanceIds:docs.slice(0,7).map(d=>d.id),autoDraft:true},
      coverage:docs.map((d,i)=>({documentId:d.id,status:i===0?"unavailable":"pending",title:d.title})),
    };
  });
  render(<WikiPanel settingsOnly projectId="space" workspaceRoot={root} view={{...view,documents:docs}}
    provider={{baseUrl:"https://fixture.invalid",model:"fixture"}} onClose={vi.fn()} onImport={vi.fn()} onOpenSource={vi.fn()}/>);
  const panel=within(await screen.findByRole("group",{name:"下次整理范围"}));
  expect(panel.getAllByRole("listitem").map(n=>n.textContent)).toEqual(docs.slice(1,6).map(d=>d.title));
  fireEvent.click(screen.getByRole("checkbox",{name:/资料1.md/}));
  expect(panel.getAllByRole("listitem").map(n=>n.textContent)).toEqual(docs.slice(2,7).map(d=>d.title));
  fireEvent.click(screen.getByRole("checkbox",{name:"暂停维护"}));
  expect(panel.queryAllByRole("listitem")).toHaveLength(0);
  expect(panel.getByText(/原有自动维护授权仍有效/)).toBeTruthy();
  expect(api.invoke.mock.calls.every(([cmd])=>cmd==="wiki_status")).toBe(true);
});

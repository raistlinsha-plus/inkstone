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
import { DecisionDialog, Decisions, markdown, type Entry } from "./Decisions";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const seed = {
  question: "为什么换方案？",
  project: "inbox",
  answer: "模型推断",
  hints: [],
  comparison: false,
};
const entry: Entry = {
  at: 10,
  draft: {
    question: seed.question,
    id: "d",
    revision: 2,
    decision: "暂缓",
    reason: "超支",
    counter: "延期",
    pending: "预算",
    tracking: true,
    expires: 0,
    comparison: false,
    anchors: [
      { documentId: "a", hash: "x", role: "against", startLine: 1, endLine: 1 },
    ],
  },
  snapshot: "",
  references: [
    {
      status: "changed",
      quote: "预算 1200",
      previous: "预算 2000",
      current: {
        documentId: "a",
        hash: "y",
        startLine: 1,
        endLine: 1,
        role: "against",
      },
      path: "A.md",
      title: "项目 A",
    },
  ],
};
it("never promotes an answer into the user's decision, requires explicit save", async () => {
  const done = vi.fn();
  render(<DecisionDialog seed={seed} close={() => {}} done={done} />);
  const save = screen.getByRole("button", {
    name: "确认保存",
  }) as HTMLButtonElement;
  expect(save.disabled).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("我的决定"), {
    target: { value: "本周先暂停" },
  });
  fireEvent.click(save);
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(invoke).toHaveBeenCalledWith(
    "decision_save",
    expect.objectContaining({
      preview: false,
      draft: expect.objectContaining({
        decision: "本周先暂停",
        reason: "",
        tracking: false,
      }),
    }),
  );
});
it("requires approval before moving evidence to a new version", async () => {
  const done = vi.fn();
  render(
    <DecisionDialog
      seed={seed}
      previous={entry}
      close={() => {}}
      done={done}
    />,
  );
  const save = screen.getByRole("button", {
    name: "保存新版本",
  }) as HTMLButtonElement;
  expect(save.disabled).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/已核对来源变化/));
  fireEvent.click(save);
  await waitFor(() => expect(done).toHaveBeenCalled());
  expect(invoke).toHaveBeenCalledWith(
    "decision_save",
    expect.objectContaining({
      draft: expect.objectContaining({
        anchors: [entry.references[0].current],
      }),
    }),
  );
  expect(markdown(entry)).toContain("预算 2000");
});
it("searches objections and confirms deletion of all versions", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce([entry])
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce([]);
  render(<Decisions project="inbox" />);
  fireEvent.click(await screen.findByText(/暂缓/));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "延期" },
  });
  fireEvent.click(await screen.findByRole("button", { name: "删除" }));
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "确认删除全部版本" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("decision_forget", {
      project: "inbox",
      id: "d",
      revision: 2,
    }),
  );
});
const comparison: Entry = {
  ...entry,
  draft: { ...entry.draft, comparison: true },
  snapshot: "上次合计 2000",
};
const newQuote = {
  ...comparison.references[0],
  status: "current" as const,
  previous: "",
  quote: "项目\n地区：东部\n预算：1500",
  current: { ...comparison.references[0].current!, hash: "new", endLine: 3 },
};
const recalculated: Entry = {
  ...comparison,
  references: [newQuote],
  snapshot: "合计 2300",
};
const renderComparison = () =>
  render(
    <DecisionDialog
      seed={{ ...seed, comparison: true }}
      previous={comparison}
      close={() => {}}
      done={() => {}}
    />,
  );

it("only saves the source positions returned with the current comparison", async () => {
  vi.mocked(invoke)
    .mockResolvedValueOnce(recalculated)
    .mockResolvedValueOnce(recalculated);
  renderComparison();
  fireEvent.click(screen.getByRole("button", { name: "按当前原文重算" }));
  await screen.findByText(/地区：东部/);
  expect(screen.getByText(/L1–3/)).toBeTruthy();
  expect(screen.getByText("预算 2000")).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/已核对来源变化/));
  fireEvent.click(screen.getByRole("button", { name: "保存新版本" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenLastCalledWith(
      "decision_save",
      expect.objectContaining({
        draft: expect.objectContaining({ anchors: [newQuote.current] }),
        preview: false,
      }),
    ),
  );
});

it("clears a previous preview and locks edits while rechecking even if the recheck fails", async () => {
  let fail!: (reason: string) => void;
  vi.mocked(invoke)
    .mockResolvedValueOnce(recalculated)
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    );
  renderComparison();
  const rerun = screen.getByRole("button", { name: "按当前原文重算" });
  fireEvent.click(rerun);
  await screen.findByText("合计 2300");
  fireEvent.click(screen.getByLabelText(/已核对来源变化/));
  const save = screen.getByRole("button", {
    name: "保存新版本",
  }) as HTMLButtonElement;
  expect(save.disabled).toBe(false);
  fireEvent.click(rerun);
  expect(screen.queryByText("合计 2300")).toBeNull();
  expect(screen.getByLabelText("比较名称").matches(":disabled")).toBe(true);
  fail("Refresh and check the sources.");
  await screen.findByRole("alert");
  expect(screen.queryByText("合计 2300")).toBeNull();
  expect(save.disabled).toBe(true);
  expect(
    (screen.getByLabelText(/已核对来源变化/) as HTMLInputElement).checked,
  ).toBe(false);
});
it("requests older versions using the oldest loaded revision as a cursor", async () => {
  const withRevision = (revision: number) => ({
    ...entry,
    draft: { ...entry.draft, revision },
  });
  vi.mocked(invoke)
    .mockResolvedValueOnce([withRevision(23)])
    .mockResolvedValueOnce([withRevision(3)])
    .mockResolvedValueOnce([withRevision(2), withRevision(1)]);
  render(<Decisions project="inbox" />);
  fireEvent.click(await screen.findByText(/暂缓/));
  fireEvent.click(await screen.findByRole("button", { name: "查看历史版本" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "加载更多历史版本" }),
  );
  await screen.findByText(/v1 · 暂缓/);
  expect(invoke).toHaveBeenLastCalledWith("decision_list", {
    project: "inbox",
    id: "d",
    beforeRevision: 3,
  });
  expect(screen.queryByText("加载更多历史版本")).toBeNull();
});
const stable: Entry = {
  ...entry,
  draft: {
    ...entry.draft,
    id: "other",
    decision: "保留",
    anchors: [{ ...entry.draft.anchors[0], documentId: "b", hash: "stable" }],
  },
  references: [
    {
      ...entry.references[0],
      status: "current",
      title: "项目 B",
      path: "B.md",
      current: {
        ...entry.references[0].current!,
        documentId: "b",
        hash: "stable",
      },
      previous: "预算 1200",
    },
  ],
};
it("groups changed sources by document, supports source search and skips reviews of stable evidence", async () => {
  vi.mocked(invoke).mockResolvedValueOnce([
    entry,
    stable,
    { ...entry, draft: { ...entry.draft, id: "second", decision: "重审" } },
  ]);
  render(<Decisions project="inbox" />);
  fireEvent.click(await screen.findByRole("button", { name: /项目 A.*2/ }));
  expect(screen.queryByText(/^保留/)).toBeNull();
  expect(screen.getByText(/暂缓/)).toBeTruthy();
  expect(screen.getByText(/重审/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: /全部/ }));
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "项目 B" },
  });
  expect(screen.getByText(/^保留/)).toBeTruthy();
  expect(screen.queryByText(/重审/)).toBeNull();
});
it("shows only changes first without dropping untouched anchors", async () => {
  const done = vi.fn();
  const mixed = {
    ...entry,
    draft: {
      ...entry.draft,
      anchors: [...entry.draft.anchors, ...stable.draft.anchors],
    },
    references: [...entry.references, ...stable.references],
  };
  render(
    <DecisionDialog
      seed={seed}
      previous={mixed}
      close={() => {}}
      done={done}
    />,
  );
  expect(screen.queryByText("项目 B")).toBeNull();
  fireEvent.click(screen.getByLabelText(/只看变化/));
  expect(screen.getByText("项目 B")).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/已核对来源变化/));
  fireEvent.click(screen.getByText("保存新版本"));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(invoke).toHaveBeenCalledWith(
    "decision_save",
    expect.objectContaining({
      draft: expect.objectContaining({
        anchors: mixed.references.map((r) => r.current),
      }),
    }),
  );
});
it("never jumps to the old line when a quote changed", async () => {
  vi.mocked(invoke).mockResolvedValueOnce([entry]);
  render(<Decisions project="inbox" open={vi.fn()} />);
  fireEvent.click(await screen.findByText(/暂缓/));
  await screen.findByText("预算 2000");
  expect(screen.queryByRole("button", { name: /查看原文/ })).toBeNull();
});
it("rechecks the exact historical source before jumping and again after any prompt", async () => {
  const open = vi.fn();
  vi.mocked(invoke)
    .mockResolvedValueOnce([stable])
    .mockResolvedValueOnce([stable])
    .mockResolvedValueOnce([]);
  render(<Decisions project="inbox" open={open} />);
  fireEvent.click(await screen.findByText(/^保留/));
  fireEvent.click(await screen.findByRole("button", { name: /查看原文/ }));
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith(
      "B.md",
      1,
      expect.objectContaining({ hash: "stable", project: "inbox" }),
    ),
  );
  expect(invoke).toHaveBeenLastCalledWith("decision_list", {
    project: "inbox",
    id: "other",
    beforeRevision: 3,
  });
  expect(await open.mock.calls[0][2].check()).toBe(false);
});
it("hides cached source details if access was revoked just before opening", async () => {
  const open = vi.fn();
  vi.mocked(invoke).mockResolvedValueOnce([stable]).mockResolvedValueOnce([]);
  render(<Decisions project="inbox" open={open} />);
  fireEvent.click(await screen.findByText(/^保留/));
  fireEvent.click(await screen.findByRole("button", { name: /查看原文/ }));
  await screen.findByText(/无法精确定位/);
  expect(screen.queryByText("预算 1200")).toBeNull();
  expect(open).not.toHaveBeenCalled();
});

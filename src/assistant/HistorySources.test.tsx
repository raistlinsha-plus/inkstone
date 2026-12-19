// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import HistorySources from "./HistorySources";
import QuestionSources from "./QuestionSources";
import type { SearchResult } from "../types";
import type { AssistantSourcePlan } from "./types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
const plan = {
  projectId: "space",
  documentIds: ["one", "two", "photo"],
  image: { documentId: "photo", mode: "vision" as const },
  attachments: ["temp"],
};
const topic = { projectId: "space", topic: { pageId: "page", revision: 2 } };
const doc = {
  projectId: "space",
  title: "周报",
  path: "week.md",
  status: "ready",
  id: "one",
  source: "managed",
  updated: 1,
  opened: 1,
} as const;
const view = {
  projects: [{ id: "space", title: "试点项目" }],
  pendingImports: [],
  documents: [doc, { ...doc, id: "two" }],
};
function setup(sources: AssistantSourcePlan = plan) {
  const reuse = {
    current: { projectId: "different" },
    apply: vi.fn(),
    choose: vi.fn(),
  };
  const citations = ["one", "two", "one"].map(
    (documentId) => ({ external: { documentId } }) as SearchResult,
  );
  const props = { reuse, citations, plan: sources, disabled: false };
  const result = render(
    <HistorySources {...props} text={"通过 [1] [3]。\n\n`[2]`"} />,
  );
  return { reuse, props, result };
}
test("counts visible citations by stable document, updates per candidate, reuses only text documents", async () => {
  invoke
    .mockResolvedValueOnce(view)
    .mockResolvedValueOnce({ locations: { one: "原稿", two: "本周" } });
  const { reuse, props, result } = setup();
  expect(screen.getByText(/引用其中 1 篇/)).toBeTruthy();
  result.rerender(<HistorySources {...props} text="改为两份：[2][1]" />);
  expect(screen.getByText(/引用其中 2 篇/)).toBeTruthy();
  fireEvent.click(screen.getByText("沿用这 2 篇"));
  await screen.findByText("原稿");
  expect(screen.getByText("本周")).toBeTruthy();
  expect(screen.getByText(/替换输入区/)).toBeTruthy();
  expect(reuse.apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("确认沿用"));
  expect(reuse.apply).toHaveBeenCalledWith(
    { projectId: "space", documentIds: ["one", "two"] },
    view,
  );
  expect(invoke.mock.calls.map((c) => c[0])).toEqual([
    "library_list",
    "library_layout",
  ]);
});
test("missing note needs explicit partial confirmation; all missing can never widen to the whole space", async () => {
  invoke
    .mockResolvedValueOnce({ ...view, documents: [doc] })
    .mockResolvedValueOnce({ locations: {} })
    .mockResolvedValueOnce({ ...view, documents: [] })
    .mockResolvedValueOnce({ locations: {} });
  const { reuse } = setup();
  fireEvent.click(screen.getByText("沿用这 2 篇"));
  fireEvent.click(await screen.findByText("仅沿用其余 1 篇"));
  expect(reuse.apply.mock.calls[0][0]).toEqual({
    projectId: "space",
    documentIds: ["one"],
  });
  fireEvent.click(screen.getByText("沿用这 2 篇"));
  fireEvent.click(await screen.findByText("重新选择"));
  expect(reuse.choose).toHaveBeenCalledOnce();
  expect(reuse.apply).toHaveBeenCalledOnce();
});
test("v2 stays in history, v3 must be confirmed; a stale topic is never used", async () => {
  const page = { id: "page", title: "试点", revision: 3, stale: false };
  invoke
    .mockResolvedValueOnce(view)
    .mockResolvedValueOnce([page])
    .mockResolvedValueOnce(view)
    .mockResolvedValueOnce([{ ...page, stale: true }]);
  const { reuse } = setup(topic);
  fireEvent.click(screen.getByText("核对专题版本"));
  fireEvent.click(await screen.findByText("使用 v3"));
  expect(reuse.apply.mock.calls[0][0].topic.revision).toBe(3);
  expect(screen.getByText("已发布专题 · v2")).toBeTruthy();
  fireEvent.click(screen.getByText("核对专题版本"));
  await screen.findByText(/当前没有可用/);
  expect(screen.queryByText("使用 v3")).toBeNull();
  fireEvent.click(screen.getByText("取消"));
  expect(reuse.apply).toHaveBeenCalledOnce();
});
test("obsolete lookup and cancel leave the new draft alone", async () => {
  let release!: (v: unknown) => void;
  invoke.mockImplementationOnce(
    () =>
      new Promise((r) => {
        release = r;
      }),
  );
  const { props, result, reuse } = setup();
  fireEvent.click(screen.getByText("沿用这 2 篇"));
  result.rerender(
    <HistorySources
      {...props}
      text="回答"
      reuse={{ ...reuse, current: topic }}
    />,
  );
  release(view);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(reuse.apply).not.toHaveBeenCalled();
});
test("menu distinguishes persistent topics, one-turn documents and web state", async () => {
  invoke.mockResolvedValue([]);
  const common = {
    view,
    disabled: false,
    onChange: vi.fn(),
    ensureConversation: vi.fn(),
    onBusy: vi.fn(),
  };
  const ui = render(
    <QuestionSources
      {...common}
      selected={topic}
      publishedTopic={{ title: "试点", valid: true }}
      localOnly
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /添加资料/ }));
  expect(
    screen.getByText(/后续提问沿用《试点》 v2.*网页搜索已关闭/),
  ).toBeTruthy();
  ui.rerender(
    <QuestionSources
      {...common}
      selected={{ projectId: "space", documentIds: ["one", "two"] }}
    />,
  );
  expect(screen.getByText(/本轮使用 2 篇，发送后清空/)).toBeTruthy();
});

test("a space result can prepare a scoped re-ask, leaving room to add a missing note", () => {
  const refine = vi.fn();
  const citations = ["one", "one", "two", "three", "four", "five", "outside"].map(
    documentId => ({ external: { kind: "document", documentId, projectId: documentId === "outside" ? "other" : "space" } }) as SearchResult,
  );
  const reuse = {refine, choose: vi.fn(), apply: vi.fn()};
  render(<HistorySources plan={{projectId: "space"}} question="我在哪儿提到灯塔？" citations={citations}
    text="一共 [1] [3]" reuse={reuse} disabled={false} />);
  expect(screen.getByText("命中 5 篇文档")).toBeTruthy();
  fireEvent.click(screen.getByText("选取前 4 篇并补充"));
  expect(refine).toHaveBeenCalledWith("space", ["one", "two", "three", "four"], "我在哪儿提到灯塔？");
  expect(reuse.apply).not.toHaveBeenCalled();
});

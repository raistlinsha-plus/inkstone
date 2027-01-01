// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "../../i18n";
import type { Job, Queue } from "../../space/organizeApi";
import {
  ExcerptReview,
  ProgressStrip,
  remember,
  recall,
  separateSources,
} from "./knowledgeReview";

const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
beforeEach(() => setLanguagePreference("zh-CN"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  ipc.mockReset();
});
const job: Job = {
  token: "revision",
  canUndo: true,
  result: {
    facts: [],
    topics: [{ id: "topic", title: "test", sections: [], summary: "" }],
    warnings: [],
  },
  watching: false,
  paused: false,
  busy: false,
  done: 1,
  total: 1,
  calls: 0,
  limit: 0,
  model: "",
  host: "",
  docs: [],
  skipped: 0,
  goals: ["wiki", "graph", "fields"],
  remote: false,
  applied: false,
  stale: false,
  notes: [],
  selected: [],
};

test("scroll and choices resume only for the same space, revision and candidate IDs", () => {
  const snapshot = {
    token: job.token,
    tab: "review" as const,
    checked: ["topic"],
    scroll: 90,
  };
  remember("alpha", snapshot);
  expect(recall("alpha", job)).toEqual(snapshot);
  expect(recall("beta", job)).toBeUndefined();
  expect(recall("alpha", { ...job, token: "updated" })).toBeUndefined();
  expect(recall("alpha", { ...job, stale: true })).toBeUndefined();
  expect(
    recall("alpha", {
      ...job,
      result: { topics: [], facts: [], warnings: [] },
    }),
  ).toBeUndefined();
});
test("a long topic cannot monopolize the twelve Work references", () => {
  const items = [
    ...Array.from({ length: 15 }, () => ({ doc: "a" })),
    { doc: "b" },
    { doc: "c" },
  ];
  const result = separateSources(items);
  expect(result.slice(0, 4).map((i) => i.doc)).toEqual(["a", "b", "c", "a"]);
  expect(result).toHaveLength(items.length);
});
test("advancing with undo requires an explicit, current confirmation", () => {
  const queue: Queue = {
    pending: 1,
    active: false,
    reviewed: 20,
    size: 21,
    failed: [],
    skipped: 0,
    scanning: false,
    watch: false,
    imports: false,
    paused: false,
    scanned: 21,
    total: 21,
    budget: 0,
    used: 0,
    price: 0,
  };
  const run = vi.fn();
  render(
    <ProgressStrip
      job={job}
      queue={queue}
      run={run}
      edit={() => {}}
      busy={false}
    />,
  );
  fireEvent.click(screen.getByText("核对下一批"));
  expect(run).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("确认继续"));
  expect(run).toHaveBeenCalledWith("queueNext");
});
test("excerpts stay local, retain page and chapter, vanish when selection changes", async () => {
  const items = [
    { label: "第一册", page: 7, text: "测试摘录" },
    {
      label: "第二册",
      bookId: "id",
      chapter: 3,
      paragraph: 2,
      text: "核对内容",
    },
  ];
  ipc.mockResolvedValue({ facts: [], topics: [] });
  const check = vi.fn();
  const props = { project: "alpha", items, check, disabled: false };
  const { rerender } = render(<ExcerptReview {...props} />);
  expect(ipc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("预览专题与关系"));
  expect(await screen.findByText(/第 7 页/)).toBeTruthy();
  expect(screen.getByText(/第 3 章 · 第 2 段/)).toBeTruthy();
  expect(ipc).toHaveBeenCalledWith("organize", {
    request: {
      project: "alpha",
      action: "excerptPreview",
      excerpts: ["测试摘录", "核对内容"],
    },
  });
  fireEvent.click(screen.getByText("回到工作查证摘录"));
  expect(check).toHaveBeenCalledOnce();
  rerender(<ExcerptReview {...props} items={items.slice(1)} />);
  expect(screen.queryByText(/第 7 页/)).toBeNull();
});

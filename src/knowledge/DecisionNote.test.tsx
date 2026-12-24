// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { markdown, type Entry } from "./Decisions";
import { DecisionNote } from "./DecisionNote";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const call = vi.mocked(invoke);
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});
const anchor = {
  documentId: "doc",
  hash: "h",
  startLine: 3,
  endLine: 3,
  role: "support" as const,
};
const entry: Entry = {
  at: 17,
  draft: {
    id: "decision",
    revision: 2,
    question: "是否采购？",
    decision: "暂缓/采购",
    reason: "超支",
    counter: "",
    pending: "",
    tracking: true,
    expires: 0,
    comparison: false,
    anchors: [anchor],
  },
  snapshot: "",
  references: [
    {
      status: "current",
      title: "计划",
      path: "plan.md",
      quote: "预算 1200",
      previous: "预算 1200",
      current: anchor,
    },
  ],
};
const start = () => fireEvent.click(screen.getByText("另存为笔记"));
const confirm = () => fireEvent.click(screen.getByText("保存笔记"));
const note = (e = entry, project = "p") => (
  <DecisionNote entry={e} project={project} />
);
it("previews read-only Markdown, checks the title and rechecks sources before creating a uniquely named copy", async () => {
  call
    .mockResolvedValueOnce([entry])
    .mockResolvedValueOnce([entry])
    .mockResolvedValueOnce({ title: "采购 副本2.md" });
  render(note());
  start();
  const box = (await screen.findByLabelText("Markdown")) as HTMLTextAreaElement;
  expect(box.readOnly).toBe(true);
  expect(box.value).toBe(markdown(entry));
  const field = screen.getByLabelText(/笔记文件名/);
  for (const value of ["", "../a", "a/b", "..", ".md", "请".repeat(120)]) {
    fireEvent.change(field, { target: { value } });
    expect((screen.getByText("保存笔记") as HTMLButtonElement).disabled).toBe(
      true,
    );
  }
  fireEvent.change(field, { target: { value: "采购.md" } });
  confirm();
  confirm();
  await screen.findByText(/采购 副本2\.md/);
  expect(call.mock.calls).toEqual([
    ["decision_list", { project: "p", id: "decision", beforeRevision: null }],
    ["decision_list", { project: "p", id: "decision", beforeRevision: null }],
    [
      "library_create_document",
      { projectId: "p", title: "采购.md", content: markdown(entry) },
    ],
  ]);
});
it.each(["unavailable", "changed", "moved"] as const)(
  "does not preview %s references",
  async (status) => {
    call.mockResolvedValueOnce([
      { ...entry, references: [{ ...entry.references[0], status }] },
    ]);
    render(note());
    start();
    await screen.findByRole("alert");
    expect(screen.queryByLabelText("Markdown")).toBeNull();
    expect(call).toHaveBeenCalledTimes(1);
  },
);
it.each(
  [
    [],
    [{ ...entry, draft: { ...entry.draft, revision: 3 } }],
    [{ ...entry, references: [] }],
    [
      {
        ...entry,
        references: [
          { ...entry.references[0], current: { ...anchor, hash: "new" } },
        ],
      },
    ],
  ].map((records) => ({ records })),
)(
  "drops the preview on missing or stale data at save ($#)",
  async ({ records }) => {
    call.mockResolvedValueOnce([entry]).mockResolvedValueOnce(records);
    render(note());
    start();
    await screen.findByLabelText("Markdown");
    confirm();
    await screen.findByRole("alert");
    expect(screen.queryByLabelText("Markdown")).toBeNull();
    expect(call).toHaveBeenCalledTimes(2);
  },
);
it("rejects a late recheck after switching spaces", async () => {
  let release!: (e: Entry[]) => void;
  call.mockResolvedValueOnce([entry]).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const view = render(note());
  start();
  await screen.findByLabelText("Markdown");
  confirm();
  view.rerender(note(entry, "other"));
  await act(async () => release([entry]));
  expect(screen.queryByLabelText("Markdown")).toBeNull();
  expect(call).toHaveBeenCalledTimes(2);
});
it("expires an open preview and never sends the expired note", async () => {
  vi.useFakeTimers();
  const exp = {
    ...entry,
    draft: { ...entry.draft, expires: Date.now() + 100 },
  };
  call.mockResolvedValueOnce([exp]);
  render(note(exp));
  await act(async () => {
    start();
  });
  expect(screen.getByLabelText("Markdown")).toBeTruthy();
  act(() => vi.advanceTimersByTime(101));
  expect(screen.queryByLabelText("Markdown")).toBeNull();
  expect(call).toHaveBeenCalledTimes(1);
});
it("never displays backend errors containing private text", async () => {
  call.mockRejectedValueOnce(new Error("private"));
  render(note());
  start();
  await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
  expect(screen.queryByText(/private/)).toBeNull();
});
it("removes the saved filename when access is revoked", async () => {
  call
    .mockResolvedValueOnce([entry])
    .mockResolvedValueOnce([entry])
    .mockResolvedValueOnce({ title: "private.md" });
  const view = render(note());
  start();
  await screen.findByLabelText("Markdown");
  confirm();
  await screen.findByText(/private.md/);
  view.rerender(
    note({
      ...entry,
      references: [
        { ...entry.references[0], status: "unavailable", current: null },
      ],
    }),
  );
  expect(screen.queryByText(/private.md/)).toBeNull();
});

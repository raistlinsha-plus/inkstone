// @vitest-environment jsdom
import {
  render,
  screen,
  fireEvent,
  waitFor,
  cleanup,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { setLanguagePreference } from "../i18n";
import MeetingFollowup from "./MeetingFollowup";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.mocked(invoke).mockReset();
});
const doc = {
  id: "m",
  projectId: "inbox",
  title: "月会",
  path: "月会.md",
  updated: 1,
  opened: 0,
  status: "ready" as const,
  source: "",
};
it("requires explicit source submission and write opt-in; preserves receipt identity", async () => {
  setLanguagePreference("zh-CN");
  const actions = [
    {
      kind: "action",
      title: "验收清单",
      quote: "验收清单改至 16 日。",
      line: 2,
      due: "2026-12-16",
    },
  ];
  let review = false,
    applied = false,
    undone = false;
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "meeting_review")
      return {
        review: review ? { id: "job", items: actions } : null,
        receipts: applied
          ? [
              {
                index: 0,
                documentId: "t",
                status: undone ? "undone" : "applied",
                title: "验收清单",
              },
            ]
          : [],
        tasks: [
          {
            documentId: "t",
            taskId: "q",
            title: "验收清单",
            hash: "f1",
            documentTitle: "行动",
            due: "2026-12-14",
          },
        ],
        previous: [],
        earlier: [],
        hash: "h1",
        profile: "service",
        recipient: "https://test.invalid",
        model: "test",
        characters: 33,
      };
    if (cmd === "meeting_extract") review = true;
    if (cmd === "meeting_apply") applied = true;
    if (cmd === "meeting_undo") undone = true;
    return {};
  });
  const props = {
    source: "m",
    project: "inbox",
    documents: [doc],
    onOpen: vi.fn(),
    onClose: vi.fn(),
    onRefresh: vi.fn(async () => {}),
    onSource: vi.fn(),
  };
  render(<MeetingFollowup {...props} />);
  const generate = await screen.findByRole("button", { name: "生成审阅草案" });
  expect(invoke).not.toHaveBeenCalledWith("meeting_extract", expect.anything());
  fireEvent.click(generate);
  const trial = await screen.findByRole("checkbox", {
    name: "试用逐项任务写入",
  });
  expect(screen.queryByRole("button", { name: "确认这一项" })).toBeNull();
  fireEvent.click(trial);
  fireEvent.change(screen.getByRole("combobox", { name: "处理方式" }), {
    target: { value: "t:q" },
  });
  fireEvent.click(screen.getByRole("button", { name: "确认这一项" }));
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("meeting_apply", {
      review: "job",
      index: 0,
      trial: true,
      target: expect.objectContaining({ taskId: "q", hash: "f1" }),
    }),
  );
  fireEvent.click(await screen.findByRole("button", { name: "撤销这一项" }));
  await screen.findByText(/已撤销/);
  fireEvent.click(screen.getByRole("button", { name: /行 2/ }));
  expect(props.onSource).toHaveBeenCalledWith({
    documentId: "m",
    hash: "h1",
    startLine: 2,
    endLine: 2,
  });
});

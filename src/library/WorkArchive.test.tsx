// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { invoke } from "../platform/ipc";
import WorkArchive from "./WorkArchive";

vi.mock("../platform/ipc", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("work archive is inert on open and only copies a private template on a separate action", async () => {
  const page = {
    runs: 1,
    templates: 1,
    turn: {
      created: 123,
      goal: "改期",
      answer: "<img src=remote>",
      status: "applying",
      items: [],
      receipts: [{ tool: "move", state: "pending" }],
      edits: [
        {
          before: { title: "周二" },
          after: { title: "周三" },
          reversal: false,
          basis: { label: "通知", version: "v1", quote: "会议改到周三" },
        },
      ],
      evidence: [
        { id: 2, label: "讨论记录", quotes: [{ line: 3, text: "下周再议" }] },
      ],
    },
    template: null,
    origins: ["missing"],
  };
  const template = { name: "例会", steps: "检查来源", format: "清单" };
  const wire = vi.mocked(invoke);
  wire
    .mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, turn: null, template })
    .mockResolvedValueOnce([]);
  const location = { path: "/checked.zip", manifestHash: "trusted" };
  const { container } = render(<WorkArchive archive={location} busy={false} />);
  expect(wire).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "查看包内工作存档" }));
  await screen.findByText("<img src=remote>");
  expect(container.querySelector("img")).toBeNull();
  expect(screen.getByText(/找不到原文/)).toBeTruthy();
  expect(screen.getByText(/move · 待核对/)).toBeTruthy();
  expect(screen.getByText(/当时依据 · 通知 · v1/)).toBeTruthy();
  expect(screen.getByText(/会议改到周三/)).toBeTruthy();
  expect(wire).toHaveBeenCalledWith("library_backup_work", {
    archive: location,
    templates: false,
    index: 0,
  });
  fireEvent.click(screen.getByRole("button", { name: /个人模板 1/ }));
  await screen.findByText("检查来源");
  expect(wire).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole("button", { name: "另存为个人模板" }));
  await screen.findByText("已另存为个人模板");
  expect(wire).toHaveBeenLastCalledWith("work_recipes", {
    save: { ...template, id: expect.any(String), share: [], remindAt: null },
  });
  expect(wire).toHaveBeenCalledTimes(3);
});

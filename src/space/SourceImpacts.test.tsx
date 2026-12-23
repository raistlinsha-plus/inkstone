// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  act,
} from "@testing-library/react";
import { vi, beforeEach, afterEach, test, expect } from "vitest";
import { setLanguagePreference } from "../i18n";
import type { LibraryDocument } from "../library";
import SourceImpacts from "./SourceImpacts";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const docs: LibraryDocument[] = ["plan", "note", "task", "other", "trash"].map(
  (id) => ({
    id,
    title: id + ".md",
    projectId: id === "other" ? "foreign" : "here",
    status: id === "trash" ? "trashed" : "ready",
    source: "",
    path: id + ".md",
    opened: 0,
    updated: 0,
  }),
);
const report = {
  checked: 3,
  skipped: 0,
  changes: {
    plan: {
      graph: true,
      properties: 1,
      topics: ["项目安排"],
      notes: ["other", "note", "trash"],
      tasks: ["task"],
    },
  },
};
beforeEach(() => {
  invoke.mockReset();
  setLanguagePreference("zh-CN");
});
afterEach(() => {
  cleanup();
  setLanguagePreference("system");
});
test("checks on request, groups by source, never opens a removed or foreign target", async () => {
  const onOpen = vi.fn(),
    onReview = vi.fn();
  invoke.mockResolvedValue(report);
  render(
    <SourceImpacts
      projectId="here"
      documents={docs}
      onOpen={onOpen}
      onReview={onReview}
    />,
  );
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("检查影响"));
  expect(await screen.findByText("项目安排")).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("source_impacts", { projectId: "here" });
  expect(screen.queryByText("trash.md")).toBeNull();
  expect(screen.queryByText("other.md")).toBeNull();
  fireEvent.click(screen.getByText("核对图谱更新"));
  expect(onReview).toHaveBeenCalledWith("plan", "graph");
  fireEvent.click(screen.getByText(/检查属性/));
  expect(onReview).toHaveBeenCalledWith("plan", "properties");
  fireEvent.click(screen.getByText("task.md"));
  expect(onOpen).toHaveBeenCalledWith(docs[2]);
  fireEvent.click(screen.getByText("收起"));
  expect(screen.queryByText("项目安排")).toBeNull();
});
test("ignores late responses and limits results to the selected sources", async () => {
  let finish!: (result: typeof report) => void;
  invoke
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    )
    .mockResolvedValue(report);
  const view = render(<SourceImpacts projectId="here" documents={docs} />);
  fireEvent.click(screen.getByText("检查影响"));
  view.rerender(<SourceImpacts projectId="here" documents={docs} paused />);
  await act(async () => finish(report));
  expect(screen.queryByText("项目安排")).toBeNull();
  view.rerender(
    <SourceImpacts projectId="here" documents={docs} selected={["note"]} />,
  );
  fireEvent.click(screen.getByText("检查影响"));
  expect(await screen.findByText(/未发现受影响/)).toBeTruthy();
  expect(invoke).toHaveBeenLastCalledWith("source_impacts", {
    projectId: "here",
    selected: ["note"],
  });
  expect(screen.queryByText("项目安排")).toBeNull();
});

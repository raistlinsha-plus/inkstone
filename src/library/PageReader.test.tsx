// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { test, afterEach, expect, vi } from "vitest";
import PageReader from "./PageReader";
const wire = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: wire }));
afterEach(() => {
  cleanup();
  wire.mockReset();
});
test("leave Vision without waiting and reject a late result after switching notes", async () => {
  const save = vi.fn();
  let done!: (v: unknown) => void;
  wire.mockImplementationOnce(
    () =>
      new Promise((r) => {
        done = r;
      }),
  );
  const view = render(<PageReader id="a" commit={save} />);
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  click("识别 PDF 页面");
  click("在本机识别");
  expect(wire).toHaveBeenCalledWith("library_scan_page", {
    documentId: "a",
    page: 1,
  });
  click("结束等待");
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<PageReader id="b" commit={save} />);
  click("识别 PDF 页面");
  expect((screen.getByText("在本机识别") as HTMLButtonElement).disabled).toBe(
    true,
  );
  await act(async () => done({ text: "stale", jpeg: "" }));
  expect(screen.queryByRole("textbox")).toBeNull();
  wire.mockRejectedValueOnce(new Error("retry"));
  click("在本机识别");
  expect((await screen.findByRole("alert")).textContent).toContain("retry");
  wire.mockResolvedValueOnce({ text: "current", jpeg: "" });
  click("在本机识别");
  await screen.findByDisplayValue("current");
  click("追加到笔记");
  expect(save).toHaveBeenCalledOnce();
  expect(save).toHaveBeenCalledWith(expect.stringContaining("current"));
});

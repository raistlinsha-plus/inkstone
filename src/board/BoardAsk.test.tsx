// @vitest-environment jsdom
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { Vision } from "./BoardDialogs";
import type { Settings } from "../types";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
function preview(image = "") {
  const insert = vi.fn(),
    onDraft = vi.fn(),
    close = vi.fn();
  const settings = {
    chat: { model: "sample", baseUrl: "https://example.invalid/v1" },
  } as Settings;
  render(
    <Vision
      {...{ image, settings, insert, close, onDraft }}
      count={1}
      connections={0}
      excerpt="3 · 末班车"
      selected
    />,
  );
  return { insert, onDraft };
}
test("switching a picture to text sends only what is previewed and keeps a custom prompt", async () => {
  invoke.mockResolvedValueOnce("去北站");
  const { insert } = preview("data:image/png;base64,AAAA");
  fireEvent.change(screen.getByLabelText("问题"), {
    target: { value: "去哪儿" },
  });
  fireEvent.click(screen.getByText("改用文字"));
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("region").textContent).toBe("3 · 末班车");
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("确认发送"));
  const keep = await screen.findByText("保留为卡片");
  expect(invoke.mock.calls).toEqual([
    [
      "board_text",
      {
        model: "sample",
        address: "https://example.invalid/v1",
        excerpt: "3 · 末班车",
        prompt: "去哪儿",
      },
    ],
  ]);
  expect(insert).not.toHaveBeenCalled();
  fireEvent.click(keep);
  expect(insert).toHaveBeenCalledWith("去北站");
});
test("handing the excerpt to chat does not contact a provider", () => {
  const { onDraft } = preview();
  fireEvent.click(screen.getByText("转到问答草稿"));
  expect(onDraft).toHaveBeenCalledWith(expect.stringContaining("3 · 末班车"));
  expect(invoke).not.toHaveBeenCalled();
});

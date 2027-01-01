// @vitest-environment jsdom
import { afterEach, test, vi, expect } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import ShareClippings from "./ShareClippings";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test("two selected passages and a card share the exact reviewed image and Markdown offline", async () => {
  const draw = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: vi.fn(),
    measureText: () => ({ width: 5 }),
    fillText: draw,
  } as unknown as CanvasRenderingContext2D);
  const data = "data:image/png;base64,AAAA";
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(data);
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  const api = vi.mocked(invoke);
  api.mockImplementation(async (cmd) => {
    if (cmd === "note_source_snapshot")
      return {
        content:
          "# 私人卡\n\n> 选中的引文\n\n《书名》 · 第二章 · 9 · [回到原文](inkstone-source:epub/fff)\n\n私人批注",
      };
    if (cmd === "save_clipping") return false;
    throw Error(cmd);
  });
  const doc = {
    id: "1",
    projectId: "space",
    path: "quote.card.md",
    title: "书摘",
    status: "ready" as const,
    updated: 0,
    opened: 0,
    source: "",
  };
  render(
    <ShareClippings
      seed={{
        project: "space",
        path: "note.md",
        selection: "",
        source: "第一段\n\n别选我\n\n第二段\n\n/Users/private/file",
      }}
      docs={[doc, { ...doc, id: "2", projectId: "other", title: "异空间" }]}
      close={vi.fn()}
    />,
  );
  expect(screen.queryByText("异空间")).toBeNull();
  fireEvent.click(screen.getByText("第一段"));
  fireEvent.click(screen.getByText("第二段"));
  fireEvent.change(screen.getByLabelText("添加知识卡片"), {
    target: { value: "1" },
  });
  await screen.findByText("选中的引文");
  const picture = screen.getByAltText("长图预览");
  expect(picture.getAttribute("src")).toBe(data);
  expect(draw.mock.calls.map(([text]) => text).join(" ")).not.toMatch(
    /私人|别选我|Users|private|书名|inkstone-source/,
  );
  fireEvent.click(screen.getByText("保存长图"));
  expect(api).toHaveBeenLastCalledWith("save_clipping", {
    format: "png",
    content: data,
  });
  await waitFor(() =>
    expect(screen.getByText("Markdown").matches(":disabled")).toBe(false),
  );
  fireEvent.click(screen.getByText("Markdown"));
  const preview = screen.getByText(
    (_, el) => el?.tagName === "PRE",
  ).textContent;
  expect(preview).toBe("> 选中的引文\n\n> 第一段\n\n> 第二段\n");
  fireEvent.click(screen.getByText("保存 Markdown"));
  await waitFor(() =>
    expect(api).toHaveBeenLastCalledWith("save_clipping", {
      format: "md",
      content: preview,
    }),
  );
  expect(network).not.toHaveBeenCalled();
});

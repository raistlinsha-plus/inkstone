// @vitest-environment jsdom
import { render, fireEvent, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryDocument } from "../library";
import InsertSavedImage, { NoteImageContext } from "./InsertSavedImage";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const base = { status: "ready" as const, updated: 0, opened: 0, source: "" };
const photo: LibraryDocument = {
  ...base,
  id: "cover",
  title: "封面.png.md",
  path: "封面.png.md",
  projectId: "one",
};
const note: LibraryDocument = {
  ...base,
  id: "agenda",
  title: "议程.md",
  path: "议程.md",
  projectId: "two",
};
const preview = {
  noteHash: "a",
  imageHash: "b",
  markdown: "![封面](assets/b.png)",
  attachment: "b.png",
};
it("previews another space, then checks the editor again before writing", async () => {
  const saved = vi.fn();
  const check = vi
    .fn()
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw Error("请先保存目标文档的编辑。");
    });
  vi.mocked(invoke).mockResolvedValue(preview);
  render(
    <NoteImageContext.Provider
      value={{
        check,
        saved,
        library: {
          documents: [photo, note],
          pendingImports: [],
          projects: [
            { id: "one", title: "图片" },
            { id: "two", title: "会议" },
          ],
        },
      }}
    >
      <InsertSavedImage photo={photo} documents={[photo]} />
    </NoteImageContext.Provider>,
  );
  fireEvent.click(screen.getByText("插入笔记…"));
  fireEvent.change(screen.getByLabelText("目标空间"), {
    target: { value: "two" },
  });
  fireEvent.change(screen.getByLabelText("目标笔记"), {
    target: { value: "agenda" },
  });
  fireEvent.click(screen.getByText("预览插入"));
  fireEvent.click(await screen.findByText("追加到笔记末尾"));
  await screen.findByText(/请先保存目标文档/);
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("note_image_preview", {
    photo: "cover",
    note: "agenda",
  });
  expect(saved).not.toHaveBeenCalled();
});

// @vitest-environment jsdom
import { render, cleanup, screen, fireEvent } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VideoNote } from "./VideoNote";
import { NoteImageContext } from "./InsertSavedImage";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it.each([false, true])(
  "checks note freshness before appending an approved local MP4 (changed = %s)",
  async (changed) => {
    const note = {
      id: "n",
      title: "Note",
      path: "Note.md",
      projectId: "a",
      updated: 0,
      opened: 0,
      status: "ready" as const,
      source: "",
    };
    const preview = {
      noteHash: "hash",
      bytes: 2000,
      markdown: "[MP4](assets/clip.mp4)",
    };
    const result = {
      before: "",
      after: preview.markdown,
      hash: "next",
      warning: null,
    };
    vi.mocked(invoke)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce(result);
    const check = vi
      .fn()
      .mockImplementationOnce(() => {})
      .mockImplementationOnce(() => {
        if (changed) throw Error("请先保存目标笔记");
      });
    const saved = vi.fn();
    render(
      <NoteImageContext.Provider
        value={{
          check,
          saved,
          library: {
            projects: [{ id: "a", title: "Library" }],
            documents: [note],
            pendingImports: [],
          },
        }}
      >
        <VideoNote projectId="a" id="v" busy={false} setBusy={vi.fn()} />
      </NoteImageContext.Provider>,
    );
    fireEvent.click(screen.getByText("插入笔记…"));
    fireEvent.change(screen.getByLabelText("目标笔记"), {
      target: { value: "n" },
    });
    fireEvent.click(screen.getByText("预览插入"));
    fireEvent.click(await screen.findByText("追加到笔记末尾"));
    await screen.findByText(changed ? /请先保存目标笔记/ : /已插入/);
    expect(check).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledTimes(changed ? 1 : 2);
    if (!changed) {
      expect(invoke).toHaveBeenLastCalledWith("video_note_append", {
        projectId: "a",
        id: "v",
        note: "n",
        approved: preview,
      });
      expect(saved).toHaveBeenCalledWith(note, preview, result);
    }
  },
);

// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import type { LibraryDocument } from "../library";
import type { Reference } from "./ImageEditReference";
import { NoteImageContext } from "./InsertSavedImage";
import NoteImageEditor from "./NoteImageEditor";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./ImageGeneration", () => ({
  default: ({ inlineReference }: { inlineReference: Reference }) => (
    <p>Selected occurrence {inlineReference.noteSource?.target.start}</p>
  ),
}));

const note: LibraryDocument = {
  id: "brief",
  title: "简报",
  projectId: "space",
  path: "brief.md",
  source: "",
  opened: 1,
  updated: 1,
  status: "ready",
};
function mount(clicked: { name: string; start?: number }) {
  const entries = [10, 50].map((start, i) => ({
    selection: { note: note.id, revision: "v1", start },
    line: 2 + i,
    name: "图",
    path: "assets/p.png",
  }));
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "note_image_gallery")
      return { revision: "v1", entries, canUndo: false };
    if (command === "note_image_reference")
      return { url: "data:image/jpeg;base64,AA", hash: "ref" };
    throw Error(String(command));
  });
  render(
    <NoteImageContext.Provider
      value={{
        library: { projects: [], pendingImports: [], documents: [note] },
        check: vi.fn(),
        saved: vi.fn(),
      }}
    >
      <NoteImageEditor
        note={note}
        clicked={clicked}
        quitGuard={{ current: null }}
        refresh={async () => undefined}
        onOpen={vi.fn()}
        onClose={vi.fn()}
      />
    </NoteImageContext.Provider>,
  );
}
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it("opens the clicked occurrence when two images have the same label and file", async () => {
  mount({ name: "图", start: 50 });
  expect(await screen.findByText("Selected occurrence 50")).toBeTruthy();
  expect(invoke).toHaveBeenCalledWith("note_image_reference", {
    target: { note: note.id, revision: "v1", start: 50 },
  });
});
it("lets the author pick by line when the rich editor supplies only an ambiguous label", async () => {
  mount({ name: "图" });
  const rows = await screen.findAllByRole("button", { name: /改这张图/ });
  expect(rows).toHaveLength(2);
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(rows[1]);
  expect(await screen.findByText("Selected occurrence 50")).toBeTruthy();
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import NoteClip, { ClipLinks, clipText } from "./NoteClip";
import { NoteImageContext } from "./InsertSavedImage";
import type { LibraryView } from "../library";
import { chunkStructured } from "../content/indexing";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
  localStorage.clear();
});
const origin = {
  general: true,
  turn: "turn",
  conversation: "chat",
  candidate: "variant",
};
function view() {
  const library = {
    projects: [{ id: "inbox", title: "我的笔记" }],
    documents: [
      {
        projectId: "inbox",
        id: "day",
        title: "旅行",
        status: "ready",
        path: "trip.md",
      },
    ],
  } as LibraryView;
  const saved = vi.fn(),
    created = vi.fn();
  const ui = render(
    <NoteImageContext.Provider value={{ library, check: vi.fn(), saved }}>
      <NoteClip
        clip={{ ...origin, text: "码头", selected: true }}
        created={created}
        close={vi.fn()}
        open={vi.fn()}
      />
    </NoteImageContext.Provider>,
  );
  return { ui, saved, created };
}
test("appending confirms the saved version, stores only a local conversation shortcut and restores its branch", async () => {
  const { ui, saved } = view();
  invoke
    .mockResolvedValueOnce({ hash: "hash", content: "周末" })
    .mockResolvedValueOnce({ hash: "after", before: "周末", after: "内容" });
  fireEvent.change(ui.getByLabelText("目标笔记"), { target: { value: "day" } });
  fireEvent.click(ui.getByText("预览位置"));
  await ui.findByText(/周末/);
  expect(invoke).toHaveBeenCalledTimes(1);
  fireEvent.click(ui.getByText("确认追加"));
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  const { markdown, expected } = invoke.mock.calls[1][1];
  expect(markdown).toContain("> 码头");
  expect(markdown).not.toContain("variant");
  expect(expected).toBe("hash");
  ui.unmount();
  const go = vi.fn();
  const links = render(<ClipLinks content={markdown} doc="day" go={go} />);
  fireEvent.click(links.getByText("回到摘录对话"));
  expect(go).toHaveBeenCalledWith(expect.objectContaining(origin));
  links.rerender(<ClipLinks content={markdown} doc="copy" go={go} />);
  expect(links.queryByRole("button")).toBeNull();
});
test("new clip refreshes the catalog on success even if the note is not opened", async () => {
  const { ui, created } = view();
  invoke.mockResolvedValueOnce({ id: "new" });
  fireEvent.change(ui.getByLabelText("保存方式"), { target: { value: "new" } });
  fireEvent.change(ui.getByLabelText("笔记名称"), {
    target: { value: "新笔记" },
  });
  fireEvent.click(ui.getByText("新建并保存"));
  await waitFor(() => expect(created).toHaveBeenCalledWith("inbox"));
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(clipText("a\n<!--inkstone-task:v1 -->", "x")).toContain("> &lt;!--");
});
test("board vector input excludes geometry and keeps references aligned", () => {
  const chunks = chunkStructured(
    '# Plan\n\n> Basil\n\n~~~inkstone-board\n{"version":1,"cards":[{"points":"PRIVATE"}]}\n~~~\n',
    "Garden.board.md",
    1024,
  );
  expect(JSON.stringify(chunks)).not.toContain("PRIVATE");
  expect(JSON.stringify(chunks)).toContain("Basil");
});

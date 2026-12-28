// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { webcrypto } from "node:crypto";
import ReadingNotes, { type ReadingHandle } from "./ReadingNotes";
import type { EditorHandle } from "../Editor";
import type { LibraryDocument } from "../library";
import { attachedReadings } from "../content/readingNotes";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("../platform/ipc", () => ({ invoke }));
const first = {
  id: "12345678-1111-2222-3333-444444444444",
  title: "行程",
  path: "行程.md",
  projectId: "p",
  status: "ready",
} as LibraryDocument;
const second = {
  ...first,
  id: "11111111-1111-2222-3333-444444444444",
  title: "另一本",
  path: "另一本.md",
};
const hash = "a".repeat(64);
const content = "# 项目\n\n去灯塔。";
const handle: { current: ReadingHandle | null } = { current: null };
const editor = {
  selectedText: () => "去灯塔。",
  getContent: () => content,
  capturePosition: () => undefined,
} as unknown as EditorHandle;
const mount = (refresh = vi.fn().mockResolvedValue(undefined)) => {
  render(
    <ReadingNotes
      handle={handle}
      doc={first}
      docs={[first, second]}
      editor={() => editor}
      snapshot={() => ({ hash, content })}
      begin={() => true}
      end={vi.fn()}
      refresh={refresh}
      changed={vi.fn()}
      open={vi.fn()}
      warn={vi.fn()}
    />,
  );
  act(() => handle.current!.capture());
};
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  invoke.mockImplementation(async (command, args) => {
    if (command === "library_answer_source")
      return { hash, document: args.documentId === first.id ? first : second };
    if (command === "library_create_document") return second;
    if (command === "reading_note_update") return { hash };
    throw Error("Unexpected command " + command);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  invoke.mockReset();
});

test("offline capture writes once despite a failed refresh and accepts an empty thought", async () => {
  mount(vi.fn().mockRejectedValue(new Error("refresh")));
  const save = screen.getByText("保存读书笔记");
  fireEvent.click(save);
  fireEvent.click(save);
  await screen.findByText("读书笔记已保存");
  expect(screen.getByRole("alert").textContent).toContain("已保存");
  expect(invoke.mock.calls.map(([name]) => name)).toEqual([
    "library_answer_source",
    "library_create_document",
  ]);
  expect(
    attachedReadings(invoke.mock.calls[1][1].content)[0].source.documentId,
  ).toBe(first.id);
  expect(screen.queryByText("保存读书笔记")).toBeNull();
});

test("explicit append checks identity, preserves input on failure, never creates a substitute", async () => {
  mount();
  const text = screen.getByRole("textbox", {
    name: /想法/,
  }) as HTMLTextAreaElement;
  fireEvent.change(text, { target: { value: "提前半小时" } });
  fireEvent.change(screen.getByRole("combobox"), {
    target: { value: second.id },
  });
  await waitFor(() =>
    expect((screen.getByText("确认追加") as HTMLButtonElement).disabled).toBe(
      false,
    ),
  );
  invoke.mockImplementation(async (cmd, args) => {
    if (cmd === "library_answer_source")
      return { hash, document: args.documentId === first.id ? first : second };
    throw Error("磁盘故障");
  });
  fireEvent.click(screen.getByText("确认追加"));
  await screen.findByText("磁盘故障");
  expect(text.value).toBe("提前半小时");
  expect(invoke).toHaveBeenLastCalledWith("reading_note_update", {
    change: expect.objectContaining({
      documentId: second.id,
      expectedHash: hash,
      addition: expect.stringContaining("提前半小时"),
    }),
  });
  expect(
    invoke.mock.calls.some(([name]) => name === "library_create_document"),
  ).toBe(false);
});

test("a saved knowledge card is ordinary Markdown with an anchored passage", async () => {
  mount();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "card" } });
  fireEvent.click(screen.getByText("保存卡片"));
  await screen.findByText("知识卡片已保存");
  const created = invoke.mock.calls[1][1];
  expect(created.title).toBe("去灯塔.card.md");
  expect(attachedReadings(created.content)[0].source.documentId).toBe(first.id);
});

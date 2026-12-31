// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import Shelf from "./Shelf";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: async () => false }));
const ipc = vi.mocked(invoke);
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it("resumes by book id, hides without forgetting and restores an imported copy", async () => {
  const rows = [
    {
      id: "A",
      title: "北岸",
      author: "雪松",
      chapterTitle: "春水",
      imported: true,
      progress: 99,
      offShelf: false,
    },
    {
      id: "B",
      title: "海图",
      author: "阿梁",
      chapterTitle: "桥",
      imported: false,
      progress: 100,
      offShelf: false,
    },
  ];
  ipc.mockImplementation(async (cmd, args) => {
    if (cmd === "epub_files") return rows.map((r) => ({ ...r }));
    if (cmd === "epub_visibility") {
      const { id, visible } = args as { id: string; visible: boolean };
      rows.find((r) => r.id === id)!.offShelf = !visible;
      return;
    }
    throw Error("unexpected command " + cmd);
  });
  const open = vi.fn();
  render(<Shelf open={open} collapsed={false} />);
  fireEvent.click(await screen.findByRole("button", { name: /继续阅读/ }));
  expect(open).toHaveBeenCalledWith({ id: "A" });
  fireEvent.click(screen.getByRole("button", { name: "已读" }));
  expect(screen.queryByText("北岸")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "在读" }));
  fireEvent.click(screen.getByRole("button", { name: "移出书架 · 北岸" }));
  await waitFor(() => expect(screen.queryByText("北岸")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "已移出" }));
  fireEvent.click(screen.getByRole("button", { name: "删除副本" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "放回书架 · 北岸" }),
  );
  await waitFor(() => expect(screen.queryByText("北岸")).toBeNull());
  expect(rows[0].offShelf).toBe(false);
  expect(ipc.mock.calls.some(([c]) => c === "epub_forget")).toBe(false);
});

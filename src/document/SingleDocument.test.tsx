// @vitest-environment jsdom
import { vi, afterEach, it, expect } from "vitest";
import {
  cleanup,
  fireEvent,
  screen,
  render,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import { SingleDocument } from "./SingleDocument";
import { useImperativeHandle, type Ref } from "react";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../TextEditor", () => ({
  default: ({
    handleRef,
    content,
    onChange,
  }: {
    handleRef: Ref<unknown>;
    content: string;
    onChange: (v: string) => void;
  }) => {
    useImperativeHandle(handleRef, () => ({ getContent: () => content }));
    return (
      <textarea value={content} onChange={(e) => onChange(e.target.value)} />
    );
  },
}));
const ipc = vi.mocked(invoke);
afterEach(() => {
  cleanup();
  ipc.mockReset();
});
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }));
const open = async () => {
  ipc.mockResolvedValueOnce({
    file: { path: "memo.txt", content: "old", hash: "start" },
    token: "ticket",
  });
  render(<SingleDocument fail={vi.fn()} />);
  await click("打开单个文件");
  const field = await screen.findByRole("textbox");
  fireEvent.change(field, { target: { value: "edited" } });
  return field;
};

it("keeps the original open when export succeeds and protects Chinese composition from save and quit", async () => {
  const field = await open();
  fireEvent.compositionStart(field);
  expect(field.closest('[data-workspace-busy="true"]')).toBeTruthy();
  await click("另存副本");
  await click("保存");
  expect(ipc).toHaveBeenCalledTimes(1);
  fireEvent.compositionEnd(field);
  ipc.mockResolvedValueOnce(true);
  await click("另存副本");
  await screen.findByRole("status");
  expect(ipc).toHaveBeenLastCalledWith("export_peer_copy", {
    name: "memo.txt",
    content: "edited",
  });
  await click("关闭");
  await click("继续编辑");
  expect(field.closest('[data-workspace-dirty="true"]')).toBeTruthy();
});
it("keeps edits after a conflict, retries with the original hash and closes only on success", async () => {
  const field = await open();
  ipc.mockRejectedValueOnce("external update");
  fireEvent.keyDown(field, { key: "s", metaKey: true });
  expect((await screen.findByRole("alert")).textContent).toBe(
    "external update",
  );
  expect((field as HTMLTextAreaElement).value).toBe("edited");
  await click("关闭");
  ipc.mockResolvedValueOnce("new").mockResolvedValueOnce(undefined);
  await click("保存并关闭");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(ipc).toHaveBeenNthCalledWith(3, "single_document_save", {
    token: "ticket",
    expectedHash: "start",
    content: "edited",
  });
  expect(ipc).toHaveBeenLastCalledWith("single_document_close", {
    token: "ticket",
  });
});

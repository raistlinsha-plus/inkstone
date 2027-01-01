// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { paneText, useSideDocument } from "./SideDocument";
import { otherPaneBusy } from "./otherPane";
import type { Workspace } from "../types";
const ipc = vi.hoisted(() => vi.fn());
vi.mock("../platform/ipc", () => ({ invoke: ipc }));
vi.mock("../Editor", () => ({ default: () => null }));
afterEach(() => {
  cleanup();
  ipc.mockReset();
});
function pane() {
  const fail = vi.fn(),
    workspaceRef = {
      current: { root: "root", managedProjectId: "space" } as Workspace,
    };
  const hook = renderHook(() =>
    useSideDocument({
      workspaceRef,
      disabled: false,
      primary: "A.md",
      fail,
      onSaved: vi.fn(),
    }),
  );
  return {
    ...hook,
    workspaceRef,
    fail,
    open: (path: string) => act(() => hook.result.current.open(path)),
  };
}
const file = { path: "B.md", hash: "1", content: "text" };
test("same-file mirror has no second writer, unsupported objects are excluded", async () => {
  const { open, result } = pane();
  await open("A.md");
  expect(result.current.mirrored).toBe(true);
  expect(result.current.p.document).toBeNull();
  expect(ipc).not.toHaveBeenCalled();
  expect(
    [
      "x.board.md",
      "x.mind.md",
      "x.mindmap.md",
      "x.mindmap 副本2.md",
      "x.board 副本.md",
      "x.epub",
      "x.png",
    ].some(paneText),
  ).toBe(false);
});
test("opening a peer with recovery data preserves the currently open peer", async () => {
  const { open, result, fail } = pane();
  ipc.mockResolvedValueOnce(file).mockResolvedValueOnce({
    ...file,
    path: "C.md",
    draft: { content: "unsaved" },
  });
  await open(file.path);
  await open("C.md");
  expect(result.current.peer).toBe(file.path);
  expect(fail).toHaveBeenCalledOnce();
});
test("late reads cannot install after a workspace change", async () => {
  const { open, result, workspaceRef, rerender } = pane();
  let finish!: (value: typeof file) => void;
  ipc.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => {
    void result.current.open(file.path);
    await Promise.resolve();
  });
  workspaceRef.current = { ...workspaceRef.current, root: "new" };
  rerender();
  await act(async () => finish(file));
  expect(result.current.peer).toBeUndefined();
  await open("A.md");
  expect(result.current.mirrored).toBe(true);
});
test("a draft blocks a write only in its own space, a conflict prevents closing", async () => {
  const { open, result, fail } = pane();
  ipc.mockResolvedValueOnce(file);
  await open(file.path);
  act(() =>
    result.current.p.setDocument(
      (old) => old && { ...old, content: "edit", conflict: true },
    ),
  );
  expect(otherPaneBusy(file.path, "space")).toBe(true);
  expect(otherPaneBusy(file.path, "another")).toBe(false);
  await act(() => result.current.close());
  expect(ipc).toHaveBeenCalledWith(
    "save_draft",
    expect.objectContaining({
      path: "B.md",
      content: "edit",
      workspaceRoot: "root",
    }),
  );
  expect(fail).toHaveBeenCalledOnce();
  expect(result.current.peer).toBe(file.path);
  ipc.mockResolvedValueOnce(true);
  await act(() => result.current.exportAndClose());
  expect(ipc).toHaveBeenCalledWith("export_peer_copy", {
    name: "B.md",
    content: "edit",
  });
  expect(result.current.peer).toBeUndefined();
});
test("an identically named note in another space stays a detached read-only snapshot", async () => {
  const { open, result, workspaceRef } = pane();
  ipc.mockResolvedValueOnce("secondary");
  await act(async () => {
    expect(await result.current.openReference("note", "B", "B / A.md")).toBe(
      true,
    );
  });
  expect(ipc).toHaveBeenCalledWith("reference_snapshot", {
    documentId: "note",
    projectId: "B",
  });
  expect(result.current.reference?.content).toBe("secondary");
  expect(result.current.p.document).toBeNull();
  expect(result.current.peer).toBeUndefined();
  expect(workspaceRef.current.managedProjectId).toBe("space");
  await act(() => result.current.drain());
  await open("A.md");
  expect(ipc).toHaveBeenCalledOnce();
  expect(result.current.reference).toBeUndefined();
});

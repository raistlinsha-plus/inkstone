import { test, expect, vi } from "vitest";
const wire = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: wire }));
import { invoke } from "./ipc";
test("preserves identity/hash payload and original rejection at the IPC boundary", async () => {
  const args = {
    path: "中文.md",
    content: "draft",
    expectedHash: "v1",
    workspaceRoot: "/test",
  };
  const result = { hash: "v2", indexStale: true, warning: null };
  wire.mockResolvedValueOnce(result);
  expect(await invoke("save_file", args)).toBe(result);
  expect(wire).toHaveBeenLastCalledWith("save_file", args);
  const e = Error("CONFLICT:changed");
  wire.mockRejectedValueOnce(e);
  await expect(invoke("save_file", args)).rejects.toBe(e);
});
// These assertions are checked by tsc, without issuing any runtime command.
if (false) {
  // @ts-expect-error a save without version protection is invalid
  void invoke("save_file", { path: "a.md", content: "a" });
  // @ts-expect-error unknown wire name
  void invoke("made_up_command");
  // @ts-expect-error request identity is required for cancellation
  void invoke("cancel_search", {});
}

test("new desktop commands preserve wire keys and typed receipts", async () => {
  wire.mockReset();
  const groups = [
    {
      id: "g",
      name: "Desk",
      items: [{ kind: "document" as const, id: "n" }],
      active: null,
    },
  ];
  const updated = {
    groups,
    entries: [],
    readOnly: false,
    choices: [],
    revision: 3,
  };
  wire.mockResolvedValueOnce(updated);
  expect(
    await invoke("desk_update", { projectId: "p", groups, revision: 2 }),
  ).toEqual(updated);
  expect(wire).toHaveBeenLastCalledWith("desk_update", {
    projectId: "p",
    groups,
    revision: 2,
  });
  await invoke("desk_groups", { projectId: "p", query: "doc" });
  expect(wire).toHaveBeenLastCalledWith("desk_groups", {
    projectId: "p",
    query: "doc",
  });
  await invoke("configure_quick_capture", { shortcut: null });
  expect(wire).toHaveBeenLastCalledWith("configure_quick_capture", {
    shortcut: null,
  });
  await invoke("return_quick_capture_focus", { stay: false });
  expect(wire).toHaveBeenLastCalledWith("return_quick_capture_focus", {
    stay: false,
  });
  await invoke("library_backup_estimate");
  expect(wire).toHaveBeenLastCalledWith("library_backup_estimate", undefined);
});
if (false) {
  // @ts-expect-error revisions are mandatory
  void invoke("desk_update", { projectId: "p", groups: [] });
  // @ts-expect-error explicit window-focus choice required
  void invoke("return_quick_capture_focus", {});
  // @ts-expect-error never guess the caller's permission by accepting an empty question
  void invoke("assistant_ask", { question: "x" });
  // @ts-expect-error a note needs its operation ID
  void invoke("scoped_save_note", {
    projectId: "p",
    title: "Note",
    content: "x",
    sources: [],
  });
}

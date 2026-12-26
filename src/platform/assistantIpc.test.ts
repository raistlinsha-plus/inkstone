import { expect, test, vi } from "vitest";
import { invoke, type Commands } from "./ipc";
const wire = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: wire }));

test("scoped writing transports only the approved ranges and permits a read-only receipt lookup", async () => {
  const source = { id: "doc", title: "a.md", path: "a.md", start: 0, total: 2, hash: "v1", text: "样本" };
  const projectId = "inbox";
  const target = { model: "fixture", address: "https://testing.invalid/v1", revision: 1, contextChars: 4096 };
  const ranges = [{ id: "doc", start: 0, count: 2 }];
  wire.mockResolvedValueOnce([source]);
  const sources = await invoke("scoped_sources", { projectId, ranges });
  expect(wire).toHaveBeenLastCalledWith("scoped_sources", { projectId, ranges });
  const generation = {
    requestId: "scoped-sample", scope: { kind: "compose" as const, projectId, sources },
    instruction: "整理", target,
  };
  wire.mockResolvedValueOnce({ model: target.model, address: target.address, text: "样本", counts: [2] });
  const delivery = await invoke("scoped_generate", generation);
  expect(wire).toHaveBeenLastCalledWith("scoped_generate", generation);
  const save = { projectId, sources, title: "样本.md", content: delivery.text, operation: "sample", checkOnly: true };
  wire.mockResolvedValueOnce(null);
  expect(await invoke("scoped_save_note", save)).toBeNull();
  expect(wire).toHaveBeenLastCalledWith("scoped_save_note", save);
});

test("source-free chat carries a disabled space web policy without general conversation ownership", async () => {
  const space = { projectId: "inbox", root: null };
  wire.mockResolvedValueOnce({ revision: 4, rules: { allowWeb: false }, previous: null });
  const { rules } = await invoke("space_answer_rules", space);
  expect(wire).toHaveBeenLastCalledWith("space_answer_rules", space);
  const args: Commands["assistant_ask"]["args"] = {
    question: "概括最新新闻。", requestId: "sample", conversationId: "test", expectedRevision: 4,
    parentTurnId: null, regenerateTurnId: null, semantic: false, retrievalMode: "keyword",
    memoryOptions: { readingMode: "general", skipPreferences: false, history: null },
    ...(!rules.allowWeb ? { webAccess: "local-only" } : {}),
  };
  await invoke("assistant_ask", args);
  expect(wire).toHaveBeenLastCalledWith("assistant_ask", expect.objectContaining({
    webAccess: "local-only", memoryOptions: expect.objectContaining({ readingMode: "general" }),
  }));
  expect(wire.mock.calls.at(-1)?.[1]).not.toHaveProperty("general");
});

if (false) {
  // @ts-expect-error a range must carry its count
  void invoke("scoped_sources", { projectId: "p", ranges: [{ id: "d", start: 0 }] });
  // @ts-expect-error the reviewed generation target is mandatory
  void invoke("scoped_generate", { requestId: "r", instruction: "test", scope: { kind: "compose", projectId: "p", sources: [] } });
  // @ts-expect-error use the native camelCase project identifier
  void invoke("space_answer_rules", { root: null, project_id: "p" });
}

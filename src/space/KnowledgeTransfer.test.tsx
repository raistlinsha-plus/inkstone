// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { vi, beforeEach, afterEach, test, expect } from "vitest";
import { setLanguagePreference, languageNames, type Language } from "../i18n";
import KnowledgeTransfer from "./KnowledgeTransfer";
import { transferCopy } from "./transferCopy";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const item = { ready: 1, same: 0, conflicts: 0, missing: 0, examples: [] };
const report = {
  properties: item,
  graph: item,
  wiki: item,
  decisions: item,
  sources: 2,
  matched: 1,
  unmatched: ["原文.md"],
};
beforeEach(() => {
  setLanguagePreference("zh-CN");
  invoke.mockReset();
});
afterEach(cleanup);

test("preview is explicit, private decisions opt in and changing scope discards confirmation", async () => {
  render(<KnowledgeTransfer project="local" />);
  expect(invoke).not.toHaveBeenCalled();
  invoke.mockResolvedValue({ report, token: "local-preview" });
  fireEvent.click(screen.getByRole("button", { name: "预览清单" }));
  await screen.findByRole("button", { name: "保存迁移包" });
  expect(invoke.mock.calls[0][1].request.selection.decisions).toBe(false);
  fireEvent.click(screen.getByRole("checkbox", { name: /决定与引用/ }));
  expect(screen.queryByRole("button", { name: "保存迁移包" })).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
});
test("import explains skipped sources and expires the ticket on failure", async () => {
  render(<KnowledgeTransfer project="space" />);
  fireEvent.click(screen.getByRole("button", { name: "导入" }));
  invoke
    .mockResolvedValueOnce({ report, token: "ticket" })
    .mockRejectedValueOnce("changed");
  fireEvent.click(screen.getByRole("button", { name: "选取迁移包并预演" }));
  const apply = await screen.findByRole("button", { name: "仅导入可用项" });
  expect(screen.getByText(/原文.md/)).toBeTruthy();
  fireEvent.click(apply);
  expect((await screen.findByRole("alert")).textContent).toMatch(/过期/);
  expect(invoke.mock.calls[1][1].request.token).toBe("ticket");
  expect(screen.queryByRole("button", { name: "仅导入可用项" })).toBeNull();
});
test("all supported languages have transfer controls", () => {
  for (const locale of Object.keys(languageNames) as Language[]) {
    const text = transferCopy(locale);
    for (const key of [
      "guide",
      "title",
      "protect",
      "rules",
      "apply",
      "preview",
      "export",
      "changed",
    ] as const) {
      expect(text(key).length).toBeGreaterThan(1);
    }
  }
});

test("a busy write preserves the original preview and retries using the same ticket", async () => {
  render(<KnowledgeTransfer project="space" />);
  fireEvent.click(screen.getByRole("button", { name: "导入" }));
  invoke
    .mockResolvedValueOnce({ report, token: "shared-ticket" })
    .mockRejectedValueOnce("BUSY:busy")
    .mockResolvedValueOnce({ report, token: "" });
  fireEvent.click(screen.getByRole("button", { name: "选取迁移包并预演" }));
  fireEvent.click(await screen.findByRole("button", { name: "仅导入可用项" }));
  expect((await screen.findByRole("alert")).textContent).toMatch(/重试/);
  fireEvent.click(screen.getByRole("button", { name: "仅导入可用项" }));
  await screen.findByText("已导入");
  expect(invoke.mock.calls[2][1].request.token).toBe("shared-ticket");
  expect(screen.queryByRole("alert")).toBeNull();
});

test("decisions and document selection do not leak between import and export",()=>{
  render(<KnowledgeTransfer project="p"/>);
  const boxes=()=>screen.getAllByRole("checkbox") as HTMLInputElement[];
  fireEvent.click(boxes()[3]); fireEvent.click(boxes()[0]);
  fireEvent.click(screen.getByRole("button",{name:"导入"}));
  expect(boxes().map(box=>box.checked)).toEqual([true,true,true,false]);
  fireEvent.click(screen.getByRole("button",{name:"导出"}));
  expect(boxes().map(box=>box.checked)).toEqual([false,true,true,true]);
});

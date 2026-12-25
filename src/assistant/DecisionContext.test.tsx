// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { useDecisionContext } from "./DecisionContext";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
const choice = {
  id: "one",
  revision: 2,
  digest: "hash",
  at: 300000,
  sources: 1,
  preview: {
    decision: "加印纸样",
    question: "是否加印",
    reason: "成本低",
    counter: "不耐光",
    pending: "预算",
  },
};
const props = {
  project: "p",
  context: "root",
  space: "印刷",
  address: "local",
  model: "test",
  conversation: undefined as string | undefined,
};
function UI(data: typeof props) {
  const context = useDecisionContext(data);
  return (
    <>
      {context.trigger}
      {context.strip}
      {context.dialog}
      <output>{context.request?.id}</output>
    </>
  );
}
async function pick() {
  fireEvent.click(screen.getByText("选用上次决定"));
  fireEvent.click(await screen.findByText("加印纸样"));
  fireEvent.click(screen.getByText("仅本轮使用"));
}
test("no lookup until opened, local search, review and explicit removal", async () => {
  invoke.mockResolvedValue([choice]);
  render(<UI {...props} />);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("选用上次决定"));
  const search = await screen.findByRole("searchbox");
  fireEvent.change(search, { target: { value: "zzz" } });
  expect(screen.queryByText("加印纸样")).toBeNull();
  fireEvent.change(search, { target: { value: "耐光" } });
  fireEvent.click(screen.getByText("加印纸样"));
  expect(screen.getByText("预算")).toBeTruthy();
  expect(screen.queryByText("one")).toBeNull();
  fireEvent.keyDown(document, { key: "Escape" });
  expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe(
    "耐光",
  );
  fireEvent.click(screen.getByText("加印纸样"));
  fireEvent.click(screen.getByText("仅本轮使用"));
  expect(screen.getByText("one")).toBeTruthy();
  fireEvent.click(screen.getByLabelText("移除决定"));
  expect(screen.queryByText("one")).toBeNull();
  expect(invoke).toHaveBeenCalledTimes(1);
});
test("autosave retains a choice, changing the conversation, branch, provider or project invalidates it", async () => {
  invoke.mockResolvedValue([choice]);
  const ui = render(<UI {...props} />);
  await pick();
  ui.rerender(<UI {...props} conversation="first" />);
  expect(screen.getByText("one")).toBeTruthy();
  ui.rerender(<UI {...props} conversation="second" />);
  expect(screen.queryByText("one")).toBeNull();
  for (const change of [
    { context: "other branch" },
    { address: "new host" },
    { project: "other" },
  ]) {
    ui.rerender(<UI {...props} />);
    await pick();
    ui.rerender(<UI {...props} {...change} />);
    ui.rerender(<UI {...props} />);
    expect(screen.queryByText("one")).toBeNull();
  }
});

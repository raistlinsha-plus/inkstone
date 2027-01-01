// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, test, vi, expect } from "vitest";
import type { Settings } from "../types";
import {
  buildLibrary,
  updateAssignments,
  readChecks,
  saveChecks,
} from "../modelLibrary";
import { ModelQuickPick, useConversationModel } from "./ModelQuickPick";
import type { ModelService } from "../modelCatalog";
const fixture = (name: string, vision = false): ModelService => ({
  id: name,
  name,
  enabled: true,
  hasKey: true,
  address: "https://example.test",
  models: [
    {
      id: "test-chat",
      uses: vision ? ["chat", "vision"] : ["chat"],
      reference: "ink:model:" + name + ".hash",
    },
  ],
});
afterEach(() => {
  cleanup();
  localStorage.clear();
});
test("provider and role distinguish duplicate IDs; filtering, keyboard selection, starred and inherited defaults work", () => {
  const services = [fixture("alpha"), fixture("beta", true), fixture("gamma")];
  services[2].models[0].id = "gpt-5-textonly";
  const opts = {
    settings: {
      modelCatalog: {
        revision: 0,
        defaults: { chat: services[0].models[0].reference },
        services,
      },
    } as Settings,
    model: "",
    inherited: "",
    vision: true,
    disabled: false,
    onChange: vi.fn(),
    onManage: vi.fn(),
  };
  const { rerender } = render(<ModelQuickPick {...opts} />);
  const trigger = () => screen.getByText("test-chat", { selector: "span" });
  fireEvent.click(trigger());
  expect(
    screen.getByText("gpt-5-textonly", { selector: "b" }).parentElement!
      .textContent,
  ).toContain("未标注读图");
  const search = screen.getByRole("searchbox");
  expect(document.activeElement).toBe(search);
  expect(
    screen.getAllByText("test-chat", { selector: "b" })[0].parentElement!
      .textContent,
  ).toContain("beta");
  fireEvent.change(search, { target: { value: "alpha" } });
  expect(screen.getAllByText("test-chat", { selector: "b" })).toHaveLength(1);
  fireEvent.keyDown(search, { key: "Escape" });
  expect(opts.onChange).not.toHaveBeenCalled();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByLabelText("收藏 beta test-chat"));
  fireEvent.keyDown(screen.getByRole("searchbox"), { key: "Enter" });
  expect(opts.onChange).toHaveBeenCalledWith(services[1].models[0].reference);
  rerender(
    <ModelQuickPick {...opts} model={services[1].models[0].reference} />,
  );
  fireEvent.click(trigger());
  fireEvent.click(screen.getByText("将当前模型设为默认…"));
  expect(opts.onManage).toHaveBeenCalledWith(services[1].models[0].reference);
  expect(opts.settings.modelCatalog!.defaults.chat).toBe(
    services[0].models[0].reference,
  );
});
test("an autosaved draft retains its model without leaking it to another chat", () => {
  const ui = renderHook(({ id }) => useConversationModel("owner", id, true), {
    initialProps: { id: undefined as string | undefined },
  });
  act(() => ui.result.current.choose("model-a"));
  ui.rerender({ id: "first" });
  expect(ui.result.current.selection).toBe("model-a");
  ui.rerender({ id: undefined });
  expect(ui.result.current.selection).toBe("");
  ui.rerender({ id: "second" });
  expect(ui.result.current.selection).toBe("");
  ui.rerender({ id: "first" });
  expect(ui.result.current.selection).toBe("model-a");
});
test("sync of 1000 models keeps unlisted IDs, assignments and per-use changes. No unknown use is inferred", () => {
  const f = fixture("alpha", true);
  const ids = Array.from({ length: 1000 }, (_, i) => "org/qwen-image-" + i);
  const remove = updateAssignments(f, ["test-chat"], "vision", false);
  const add = updateAssignments(
    { ...f, models: remove },
    ids.slice(3, 12),
    "generation",
    true,
  );
  const rows = buildLibrary(ids, ids.slice(1), add, f.models);
  expect(rows).toHaveLength(1001);
  expect(rows[0]).toMatchObject({ family: "Qwen", fresh: true, uses: [] });
  expect(rows[3].added).toEqual(["generation"]);
  expect(rows.at(-1)).toMatchObject({
    missing: true,
    removed: ["vision"],
    uses: ["chat"],
  });
  expect(add[0].reference).toEqual(f.models[0].reference);
  saveChecks(20, {
    "ink:model:key.hash|chat": { state: "verified", at: 1 },
    "draft:key|chat": { state: "failed", at: 2 },
  });
  expect(Object.keys(readChecks(20))).toEqual(["ink:model:key.hash|chat"]);
  expect(readChecks(21)).toEqual({});
});

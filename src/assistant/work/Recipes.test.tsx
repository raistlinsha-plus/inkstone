// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "../../i18n";
import { Recipes, suggestion } from "./Recipes";
import type { Run } from "./api";
import type { WorkController } from "./useWork";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  invoke.mockReset();
});
test("has no original text or inherited access and does not start overdue work", async () => {
  setLanguagePreference("zh-CN");
  const sensitive = "unpublished-unique";
  const draft = suggestion({
    goal: sensitive,
    answer: sensitive,
    items: [{ kind: "event", body: sensitive }],
    full: true,
    evidence: [{ bookId: sensitive }],
  } as unknown as Run);
  expect(JSON.stringify(draft)).not.toContain(sensitive);
  expect(draft.share).toEqual([]);
  expect(draft.steps).toContain("书摘");
  const saved = { ...draft, name: "清单", remindAt: 100 };
  invoke.mockResolvedValue([saved]);
  const compose = vi.fn();
  render(<Recipes work={{ compose } as unknown as WorkController} />);
  const dismiss = await screen.findByText(/提醒已到/);
  expect(compose).not.toHaveBeenCalled();
  fireEvent.click(dismiss);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("work_recipes", {
      dismiss: [saved.id, 100],
    }),
  );
  fireEvent.click(screen.getByText("清单"));
  expect(compose).toHaveBeenCalledWith({
    goal: saved.steps + "\n\n" + saved.format,
  });
});

test("an unavailable connection cannot silently keep access to an edited recipe", async () => {
  setLanguagePreference("zh-CN");
  const saved = { ...suggestion(), name: "周报", share: ["external"] };
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "external_grants") throw Error("offline");
    return [saved];
  });
  render(<Recipes work={{ compose: vi.fn() } as unknown as WorkController} />);
  fireEvent.click(await screen.findByLabelText("编辑 周报"));
  const save = await screen.findByText("保存模板");
  expect(save.hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByText("取消全部共享"));
  expect(save.hasAttribute("disabled")).toBe(false);
  fireEvent.click(save);
  await waitFor(() =>
    expect(invoke).toHaveBeenCalledWith("work_recipes", {
      save: { ...saved, share: [] },
    }),
  );
});

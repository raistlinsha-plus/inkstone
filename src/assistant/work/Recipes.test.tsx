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

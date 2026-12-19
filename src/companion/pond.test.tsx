// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { CharacterPicker } from "./CompanionViews";
import MotuanStudy from "./MotuanStudy";
import { seasonEpisodes } from "./localizedStories";
import { ajiPaths } from "./aji";
import { played, pondChange, usePondDays } from "./pond";
import { PondSettings } from "./PondView";
const native = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({
  invoke: native,
  isTauri: () => true,
}));
const pond = { days: 7, cloud: false, enabled: true, unlocked: true };
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  native.mockReset();
});
test("a locked dragon is a scale, an unlocked dragon keeps the same native pixel palette", () => {
  expect(ajiPaths).toHaveLength(8);
  expect(ajiPaths.every((p) => p.d.length > 0)).toBe(true);
  const select = vi.fn();
  const picked = (days: number) => (
    <CharacterPicker
      selected="motuan"
      onSelect={select}
      pond={{ ...pond, days, unlocked: days >= 7 }}
    />
  );
  const { container, rerender } = render(picked(5));
  const button = () => screen.getByRole("button", { name: /阿霁/ });
  fireEvent.click(button());
  expect(select).not.toHaveBeenCalled();
  expect(container.querySelector('[data-companion-sprite="aji"]')).toBeNull();
  rerender(picked(7));
  expect(container.querySelector('[data-companion-sprite="aji"]')).toBeTruthy();
  fireEvent.click(button());
  expect(select).toHaveBeenCalledWith("aji");
  expect(seasonEpisodes("aji", "zh-CN")[0].title).toBe("雨停以后");
  expect(seasonEpisodes("aji", "en")[2].choices.map((c) => c.id)).toEqual([
    "aji.c1.a",
    "aji.c1.b",
  ]);
});
test("the study reveals 3/5 day keepsakes without opening the panel", () => {
  const { rerender } = render(
    <MotuanStudy
      animate={false}
      pond={{ ...pond, days: 3, unlocked: false }}
    />,
  );
  expect(screen.getByText(/第三天/)).toBeTruthy();
  expect(screen.queryByText(/第五天/)).toBeNull();
  rerender(
    <MotuanStudy
      animate={false}
      pond={{ ...pond, days: 5, unlocked: false }}
    />,
  );
  expect(screen.getByText(/第五天/)).toBeTruthy();
  expect(native).not.toHaveBeenCalled();
});
test("rain has an accessible ending and never opens a panel until explicitly requested", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  native.mockResolvedValue(true);
  const cloud = vi.fn();
  const view = (collected: boolean) => (
    <MotuanStudy
      animate={false}
      role="aji"
      pond={{ ...pond, cloud: collected }}
      onCloud={cloud}
    />
  );
  const { container, rerender } = render(view(false));
  fireEvent.click(screen.getByRole("button", { name: "摸摸阿霁" }));
  expect(container.querySelector(".aji-bead")).toBeTruthy();
  for (let i = 1; i <= 3; i++)
    fireEvent.click(screen.getByRole("button", { name: "接雨珠 " + i + "/3" }));
  expect(cloud).toHaveBeenCalledTimes(1);
  rerender(view(true));
  expect(screen.getByText("云纹")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "再玩一次" }));
  fireEvent.click(screen.getByRole("button", { name: "直接看结局" }));
  expect(cloud).toHaveBeenCalledTimes(1);
  expect(native).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "让阿霁来桌面" }));
  await waitFor(() =>
    expect(native).toHaveBeenCalledWith("motuan_desktop", {
      action: "show",
      item: "paper",
      sill: true,
      dragon: true,
      english: false,
    }),
  );
});
test("daily listener ignores duplicate signals and carries no content", async () => {
  native.mockResolvedValue({ ...pond, days: 1, unlocked: false });
  const { unmount } = renderHook(() => usePondDays());
  played();
  played();
  await waitFor(() => expect(native).toHaveBeenCalledTimes(1));
  expect(native).toHaveBeenCalledWith("companion_activity", {
    action: "mark",
    context: null,
  });
  played();
  expect(native).toHaveBeenCalledTimes(1);
  await pondChange("resume", { generation: "fake", revision: 2 });
  played();
  expect(native).toHaveBeenCalledTimes(3);
  unmount();
  played();
  expect(native).toHaveBeenCalledTimes(3);
});
test("clear is explicit and separate from pausing", () => {
  const change = vi.fn();
  render(<PondSettings pond={pond} onChange={change} busy={false} />);
  fireEvent.click(screen.getByText("清除解锁进度"));
  expect(change).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("确认清除并暂停"));
  expect(change).toHaveBeenLastCalledWith("clear");
  fireEvent.click(screen.getByRole("checkbox"));
  expect(change).toHaveBeenLastCalledWith("pause");
});

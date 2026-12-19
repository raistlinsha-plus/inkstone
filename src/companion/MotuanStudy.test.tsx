// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import MotuanStudy, { closeStudy } from "./MotuanStudy";

const native = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: native }));
const mount = () => render(<MotuanStudy animate={false} />);
const click = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  native.mockReset();
});

test("play offline, place a keepsake and reopen in reduced motion without changing growth", () => {
  localStorage.setItem("inkstone:companion:pet-generation", "untouched");
  const view = mount();
  click("碰一碰纸团");
  click("拨回纸团");
  expect(screen.getByRole("button", { name: "窗台 · 纸鱼" })).toBeTruthy();
  click("灯盏");
  click("案边");
  click("暮色");
  view.unmount();
  mount();
  expect(screen.getByRole("button", { name: "案边 · 灯盏" })).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "暮色" }).getAttribute("aria-pressed"),
  ).toBe("true");
  expect(
    document.querySelector(".study-stage")?.getAttribute("data-animate"),
  ).toBe("false");
  click("再玩一次");
  click("拨回纸团");
  expect(screen.getByRole("button", { name: "案边 · 灯盏" })).toBeTruthy();
  expect(localStorage.getItem("inkstone:companion:pet-generation")).toBe(
    "untouched",
  );
  expect(native).not.toHaveBeenCalled();
});
test("show is explicit and only ornament values cross the native boundary", async () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  native.mockImplementation(
    async (_: string, args: { action: string }) => args.action === "show",
  );
  mount();
  expect(native).not.toHaveBeenCalled();
  click("玩纸团");
  click("拨回纸团");
  click("叶片");
  expect(native.mock.calls.every(([, args]) => args.action === "refresh")).toBe(
    true,
  );
  click("放到桌面");
  await waitFor(() =>
    expect(native).toHaveBeenLastCalledWith("motuan_desktop", {
      action: "show",
      item: "leaf",
      sill: true,
      english: false,
    }),
  );
  click("收起小窗");
  expect(native.mock.calls.at(-1)?.[1].action).toBe("hide");
  closeStudy(true);
  expect(localStorage.getItem("inkstone:companion:study-v1")).toBeNull();
});
test("read-only storage does not interrupt the game", () => {
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw Error("read only");
  });
  mount();
  click("碰一碰纸团");
  click("拨回纸团");
  expect(screen.getByRole("alert").textContent).toContain("继续玩");
  expect(screen.getByRole("button", { name: "窗台 · 纸鱼" })).toBeTruthy();
});

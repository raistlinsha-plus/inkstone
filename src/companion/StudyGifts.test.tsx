// @vitest-environment jsdom
import { fireEvent, screen, render, cleanup } from "@testing-library/react";
import { afterEach, test, expect, vi } from "vitest";
import { StudyGifts, KeepWork, clearGifts, workReady } from "./StudyGifts";
const invoke = vi.hoisted(() => vi.fn(async () => true));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  invoke.mockClear();
});
test("a paper boat waits across missed days and collecting is explicit", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 9, 2, 20));
  const v = render(<StudyGifts />);
  fireEvent.click(screen.getByText("藏纸片"));
  expect((screen.getByText("正在折纸") as HTMLButtonElement).disabled).toBe(
    true,
  );
  v.unmount();
  vi.setSystemTime(new Date(2026, 9, 7, 9));
  render(<StudyGifts />);
  fireEvent.click(screen.getByText("收下小船"));
  expect(screen.getByText("墨团的纸船 · 1")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();
});
test("a work is a local pointer, only an opt-in signal reaches the tile", () => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const link = { id: "work", projectId: "project", kind: "image" as const };
  render(
    <>
      <StudyGifts />
      <KeepWork {...link} />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "设为小书房纪念物" }));
  expect(screen.getByText("我的纪念物")).toBeTruthy();
  workReady(link);
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("checkbox"));
  workReady(link);
  expect(invoke).toHaveBeenCalledWith("motuan_desktop", {
    action: "letter",
    item: "paper",
    sill: true,
    english: false,
  });
  fireEvent.click(screen.getByText("取下"));
  expect(screen.queryByText("我的纪念物")).toBeNull();
  cleanup();
  clearGifts();
  expect(localStorage.getItem("inkstone:study:gifts-v1")).toBeNull();
});

import { closeStudy } from "./MotuanStudy";
import { StudyLetter } from "./StudyGifts";
test("closing clears both existing and subsequent paper notices, without removing saved items", () => {
  const item = { projectId: "space", id: "work", kind: "video" as const };
  render(
    <>
      <StudyLetter hidden={false} />
      <StudyGifts />
      <KeepWork {...item} />
      <button onClick={() => workReady(item)}>send</button>
      <button onClick={() => closeStudy()}>close</button>
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "设为小书房纪念物" }));
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByText("send"));
  expect(screen.getByText("墨团送来了创作纸签")).toBeTruthy();
  fireEvent.click(screen.getByText("close"));
  fireEvent.click(screen.getByText("send"));
  expect(screen.queryByText("墨团送来了创作纸签")).toBeNull();
  expect(screen.getByText("我的纪念物")).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.queryByText("墨团送来了创作纸签")).toBeNull();
});

test("desk stories grow independently by local day, remember placement and never send note data", () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2028, 1, 28, 9));
  const v = render(<StudyGifts />);
  fireEvent.click(screen.getByText("留张纸签"));
  expect(screen.getByText(/爪子/)).toBeTruthy();
  v.rerender(<StudyGifts dragon />);
  fireEvent.click(screen.getByText("留张纸签"));
  expect(screen.getByText(/雨滴/)).toBeTruthy();
  v.unmount();
  vi.setSystemTime(new Date(2028, 2, 1, 9));
  const v2 = render(<StudyGifts dragon />);
  expect(screen.getByText(/晴空/)).toBeTruthy();
  fireEvent.click(screen.getByText("收进抽屉"));
  v2.rerender(<StudyGifts />);
  expect(screen.getByText(/透出/)).toBeTruthy();
  expect(screen.getByText("收进抽屉")).toBeTruthy();
  v2.rerender(<StudyGifts dragon />);
  expect(screen.getByText("摆回桌上")).toBeTruthy();
  expect(invoke).not.toHaveBeenCalled();
});

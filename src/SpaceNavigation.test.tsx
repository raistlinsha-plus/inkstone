// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { setLanguagePreference } from "./i18n";
import SpaceNavigation from "./shell/SpaceNavigation";
const ipc = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc }));
const props = () => ({
  disabled: false,
  homeOpen: true,
  calendarOpen: false,
  tasksOpen: false,
  generalOpen: false,
  canIndex: true,
  indexDirty: true,
  onHome: vi.fn(),
  onGeneralAsk: vi.fn(),
  onCalendar: vi.fn(),
  onTasks: vi.fn(),
  onSearch: vi.fn(),
  onIndex: vi.fn(),
  onCompanion: vi.fn(),
});
const trigger = () => screen.getByRole("button", { name: "更多" });
beforeEach(() => {
  setLanguagePreference("zh-CN");
  ipc.mockResolvedValue({ settings: { enabled: false } });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  setLanguagePreference("zh-CN");
  localStorage.clear();
});
test("first four destinations use short labels, and a pending index keeps its accessible shortcut", () => {
  const p = props();
  render(<SpaceNavigation {...p} onCompanion={undefined} />);
  const buttons = within(screen.getByRole("navigation")).getAllByRole("button");
  expect(buttons.map((b) => b.textContent)).toEqual([
    "文档",
    "AI 问答",
    "搜索",
    "任务",
    "日历",
    "索引",
    "更多",
  ]);
  expect(buttons[0].getAttribute("aria-current")).toBe("page");
  expect(
    screen.getByRole("button", { name: "资料索引", description: /有待处理项/ }),
  ).toBe(buttons[5]);
  buttons.slice(0, 6).forEach((b) => fireEvent.click(b));
  [
    p.onHome,
    p.onGeneralAsk,
    p.onSearch,
    p.onTasks,
    p.onCalendar,
    p.onIndex,
  ].forEach((fn) => expect(fn).toHaveBeenCalledOnce());
  expect(ipc).not.toHaveBeenCalled();
});
test("new users can reach the companion via More, navigate by keyboard, and pin or unpin across sessions", async () => {
  const p = props();
  const ui = render(<SpaceNavigation {...p} />);
  await act(async () => {});
  expect(screen.queryByRole("button", { name: "书房同伴" })).toBeNull();
  fireEvent.keyDown(trigger(), { key: "ArrowDown" });
  const item = screen.getByRole("menuitem", { name: "书房同伴" });
  expect(document.activeElement).toBe(item);
  fireEvent.keyDown(item, { key: "ArrowDown" });
  expect(document.activeElement).toBe(
    screen.getByRole("menuitem", { name: "固定书房同伴到侧栏" }),
  );
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  expect(document.activeElement).toBe(trigger());
  expect(screen.queryByRole("menu")).toBeNull();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole("menuitem", { name: "书房同伴" }));
  expect(p.onCompanion).toHaveBeenCalledOnce();
  expect(document.getElementById("companion-entry")).toBe(trigger());
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole("menuitem", { name: "固定书房同伴到侧栏" }));
  expect(document.getElementById("companion-entry")).toBe(
    screen.getByRole("button", { name: "书房同伴" }),
  );
  ui.unmount();
  render(<SpaceNavigation {...p} companionOpen />);
  expect(
    screen.getByRole("button", { name: "书房同伴", current: "page" }),
  ).toBeTruthy();
  expect(ipc).toHaveBeenCalledOnce();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole("menuitem", { name: "取消固定书房同伴" }));
  expect(screen.queryByRole("button", { name: "书房同伴" })).toBeNull();
  expect(trigger().getAttribute("aria-current")).toBe("page");
  expect(ipc).toHaveBeenCalledWith("companion_state", undefined);
});
test("enabled companions keep a visible shortcut and an explicit unpin wins on reopening", async () => {
  ipc.mockResolvedValue({ settings: { enabled: true } });
  const p = props(),
    ui = render(<SpaceNavigation {...p} />);
  const companion = await screen.findByRole("button", { name: "书房同伴" });
  fireEvent.click(companion);
  expect(p.onCompanion).toHaveBeenCalledOnce();
  fireEvent.click(trigger());
  fireEvent.click(screen.getByRole("menuitem", { name: "取消固定书房同伴" }));
  ui.unmount();
  render(<SpaceNavigation {...p} />);
  expect(screen.queryByRole("button", { name: "书房同伴" })).toBeNull();
  expect(ipc).toHaveBeenCalledOnce();
  fireEvent.click(trigger());
  fireEvent.pointerDown(document.body);
  expect(screen.queryByRole("menu")).toBeNull();
});
test("English labels and busy states keep search, assistant and document actions independent", () => {
  setLanguagePreference("en");
  localStorage.setItem("inkstone:quick-search:pinned", "true");
  const p = props();
  render(
    <SpaceNavigation
      {...p}
      onCompanion={undefined}
      disabled
      generalDisabled={false}
      canIndex={false}
      searchOpen
    />,
  );
  expect(
    (screen.getByRole("button", { name: "My documents" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    (screen.getByRole("button", { name: "Source index" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  expect(
    screen.getByRole("button", { name: "Search sources", current: "page" }),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "AI chat" }));
  expect(p.onGeneralAsk).toHaveBeenCalledOnce();
});

test("AI-first order and an unpinned search survive closing the application", () => {
  const p = props();
  const ui = render(<SpaceNavigation {...p} onCompanion={undefined} />);
  for (const name of ["AI 问答排在首位", "固定搜索到侧栏"]) {
    fireEvent.click(trigger());
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name }));
  }
  ui.unmount();
  render(<SpaceNavigation {...p} onCompanion={undefined} />);
  expect(
    within(screen.getByRole("navigation"))
      .getAllByRole("button")
      .slice(0, 4)
      .map((b) => b.textContent),
  ).toEqual(["AI 问答", "文档", "任务", "日历"]);
});

test("2.0 empty-library layout keeps search and indexing off the main rail and respects later preferences", async () => {
  const {
    initializeFreshRail,
    rememberAiFirst,
    rememberSearchPin,
    aiFirstPreference,
    searchPinned,
  } = await import("./shell/workLocation");
  initializeFreshRail();
  render(<SpaceNavigation {...props()} />);
  expect(
    within(screen.getByRole("navigation"))
      .getAllByRole("button")
      .map((b) => b.textContent),
  ).toEqual(["AI 问答", "文档", "任务", "日历", "更多"]);
  fireEvent.click(trigger());
  expect(screen.getByRole("menuitem", { name: /资料索引/ })).toBeTruthy();
  rememberAiFirst(false);
  rememberSearchPin(true);
  initializeFreshRail();
  expect(aiFirstPreference()).toBe(false);
  expect(searchPinned()).toBe(true);
});

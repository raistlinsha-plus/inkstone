// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { useState } from "react";
import { GlobalQuickNoteSetting, useGlobalQuickNote } from "./GlobalQuickNote";
const { invoke, listen } = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke, isTauri: () => true }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));
beforeEach(() => {
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  invoke.mockResolvedValue(true);
  listen.mockResolvedValue(() => {});
});
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
  invoke.mockReset();
  listen.mockReset();
});

test("global capture starts off, keeps the previous binding on a conflict", async () => {
  const { container } = render(<GlobalQuickNoteSetting />);
  const select = container.querySelector("select")!;
  expect(select.value).toBe("");
  expect(invoke).not.toHaveBeenCalled();
  fireEvent.change(select, { target: { value: "J" } });
  await waitFor(() => expect(select.value).toBe("J"));
  invoke.mockRejectedValueOnce(new Error("busy"));
  fireEvent.change(select, { target: { value: "K" } });
  await screen.findByText(/快捷键不可用/);
  expect(select.value).toBe("J");
});
test("repeated activation focuses the same draft and only an ordinary close returns focus", async () => {
  const launch = vi.fn();
  function Host() {
    const [open, set] = useState(false);
    useGlobalQuickNote(
      open,
      () => {
        launch();
        set(true);
        return true;
      },
      vi.fn(),
    );
    return open ? (
      <div className="quick-note">
        <textarea defaultValue="旧稿" />
        <button onClick={() => set(false)}>收起</button>
      </div>
    ) : null;
  }
  render(<Host />);
  const trigger = listen.mock.calls[0][1];
  act(() => trigger());
  const text = screen.getByRole("textbox") as HTMLTextAreaElement;
  fireEvent.change(text, { target: { value: "新稿未丢" } });
  act(() => trigger());
  expect(document.activeElement).toBe(text);
  expect(text.value).toBe("新稿未丢");
  expect(launch).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText("收起"));
  expect(invoke).toHaveBeenLastCalledWith("return_quick_capture_focus", {
    stay: false,
  });
  act(() => trigger());
  window.dispatchEvent(new Event("inkstone:stay-after-capture"));
  fireEvent.click(screen.getByText("收起"));
  expect(invoke).toHaveBeenLastCalledWith("return_quick_capture_focus", {
    stay: true,
  });
});

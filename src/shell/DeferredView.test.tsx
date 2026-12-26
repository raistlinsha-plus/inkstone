// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { deferView } from "./DeferredView";

afterEach(cleanup);

test("the panel alone retries a failed chunk and shares the resolved component", async () => {
  const load = vi.fn(async () => ({ default: () => <div>available</div> }))
    .mockRejectedValueOnce(new Error("unavailable"));
  const Panel = deferView(load);
  const { unmount } = render(<><input defaultValue="draft" /><Panel /></>);
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button"));
  await screen.findByText("available");
  expect(screen.getByDisplayValue("draft")).toBeTruthy();
  unmount();
  render(<Panel />);
  expect(screen.getByText("available")).toBeTruthy();
  expect(load).toHaveBeenCalledTimes(2);
});

test("Escape closes a pending panel and a late load cannot reopen it", async () => {
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => { finish = resolve; });
  const close = vi.fn();
  const Panel = deferView(async () => {
    await pending;
    return { default: () => <div>late</div> };
  }, close);
  const { unmount } = render(<Panel />);
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  expect(close).toHaveBeenCalledOnce();
  unmount();
  finish();
  await pending;
  expect(screen.queryByText("late")).toBeNull();
});

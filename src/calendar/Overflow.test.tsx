// @vitest-environment jsdom
import {
  render,
  cleanup,
  act,
  screen,
  fireEvent,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { MonthOverflow } from "./CalendarBoard";
import { useCalendarFocus } from "./useCalendarFocus";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("month overflow distinguishes total from additional count even with a multi-day plan", () => {
  const day = (hidden: number) => (
    <div role="cell" data-date="2026-12-18">
      <MonthOverflow
        hidden={hidden}
        coverage={[
          { start: "2026-12-12", end: "2026-12-20" },
          { start: "2026-12-18", end: "2026-12-19" },
          { start: "2026-12-17", end: "2026-12-18" },
        ]}
      />
    </div>
  );
  const view = render(day(2));
  expect(screen.getByText("共 2 项")).toBeTruthy();
  view.rerender(day(1));
  expect(screen.getByText("还有 1 项")).toBeTruthy();
});

test("closing task details restores the same day after its overflow popover unmounts", async () => {
  vi.useFakeTimers();
  function Example({ open }: { open: boolean }) {
    const focus = useCalendarFocus();
    return (
      <>
        <section ref={focus.scope}>
          <div role="cell" data-date="2026-12-17">
            <button aria-haspopup="dialog">Other day</button>
          </div>
          <div role="cell" data-date="2026-12-18">
            <button aria-haspopup="dialog">This day</button>
          </div>
          <button onClick={focus.restore}>Close details</button>
        </section>
        {open && (
          <div role="dialog" data-date="2026-12-18">
            <button onClick={focus.remember}>Edit</button>
          </div>
        )}
      </>
    );
  }
  const view = render(<Example open />);
  const edit = screen.getByText("Edit");
  edit.focus();
  fireEvent.click(edit);
  view.rerender(<Example open={false} />);
  fireEvent.click(screen.getByText("Close details"));
  await act(() => vi.advanceTimersByTimeAsync(150));
  expect(document.activeElement).toBe(screen.getByText("This day"));
});

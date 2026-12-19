// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  fireEvent,
  screen,
  render,
  cleanup,
  waitFor,
} from "@testing-library/react";
import { scanTrackedTasks, setTaskPlan } from "../content/tasks";
import {
  calendarTemplate,
  parseCalendar,
  type CalendarEvent,
} from "../content/calendar";
import { repeatTask } from "./recurrence";
import { personalRow } from "./personal";
import { previewMove, rescheduleRequest, exception } from "./reschedule";
import { useSeriesMove } from "./SeriesMove";
import { scheduleEvents, saveEvents, seriesOf } from "../calendar/eventSeries";
const draft = {
  id: crypto.randomUUID(),
  title: "整理照片",
  due: "2028-01-31",
  plan: { start: "2028-01-28", end: "2028-01-29" },
};
const docs = () =>
  repeatTask(draft, 32, 5, true).map((c, i) =>
    personalRow({ ...c, hash: String(i) }),
  );
const move = (d: ReturnType<typeof personalRow>) => ({
  documentId: d.documentId,
  expectedHash: d.hash,
  content: setTaskPlan(
    d.content,
    d.documentId.slice("personal:".length),
    draft.id === d.documentId.slice(9)
      ? { start: "2028-01-27", end: "2028-01-28" }
      : { start: "2028-02-24", end: "2028-02-25" },
  ),
});
afterEach(cleanup);
describe("rescheduling", () => {
  it("selects last Fridays, preserves leap day and recovers month end", () => {
    expect(
      docs().map((d) => scanTrackedTasks(d.content)[0].plan?.start),
    ).toEqual([
      "2028-01-28",
      "2028-02-25",
      "2028-03-31",
      "2028-04-28",
      "2028-05-26",
    ]);
    expect(
      repeatTask({ ...draft, plan: undefined }, 31, 3, false).map(
        (d) => scanTrackedTasks(d.content)[0].due,
      ),
    ).toEqual(["2028-01-31", "2028-02-29", "2028-03-31"]);
    expect(
      scanTrackedTasks(repeatTask(draft, 5, 2, false)[1].content)[0].plan
        ?.start,
    ).toBe("2028-01-31");
  });
  it("skips exceptions and completed instances, updates due dates only on request", () => {
    const rows = docs();
    rows[2].content += "\n" + exception;
    rows[3].content = rows[3].content.replace("[ ]", "[x]");
    const request = rescheduleRequest(rows, move(rows[1]))!;
    const one = previewMove(request, "one", false);
    expect(one.result.content).toContain(exception);
    expect(one.updates).toHaveLength(0);
    const future = previewMove(request, "future", false);
    expect(future.updates.map((r) => r.expectedHash)).toEqual(["4"]);
    expect(future.current.due).toBe("2028-02-28");
    const all = previewMove(request, "all", true);
    expect(all.updates.map((r) => r.expectedHash)).toEqual(["0", "4"]);
    expect(all.updates[0].task.plan?.start).toBe("2028-01-27");
    expect(all.updates[0].task.due).toBe("2028-01-30");
  });
  it("previews before committing hashes for the full series", async () => {
    const rows = docs(),
      commit = vi.fn(async () => {});
    function Demo() {
      const { dialog, onPatch } = useSeriesMove(rows, commit);
      return (
        <>
          <button onClick={() => onPatch(move(rows[1]))}>move</button>
          {dialog}
        </>
      );
    }
    render(<Demo />);
    fireEvent.click(screen.getByText("move"));
    fireEvent.click(screen.getByText("整个系列"));
    expect(commit).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("确认改期 · 5"));
    await waitFor(() =>
      expect(commit).toHaveBeenCalledWith(
        expect.objectContaining({
          occurrences: expect.arrayContaining([
            expect.objectContaining({ expectedHash: "4" }),
          ]),
        }),
      ),
    );
  });
  it("handles notes with event recurrence and skips exceptions, including on daylight saving transitions", () => {
    const base: CalendarEvent = {
      id: crypto.randomUUID(),
      title: "拍照",
      start: "2026-03-07T10:00:00-05:00",
      end: "2026-03-07T11:00:00-05:00",
      allDay: false,
      timeZone: "America/New_York",
      status: "planned",
      notes: "",
    };
    const [first, ...tail] = scheduleEvents(base, 1, 3);
    expect(tail[0].start).toBe("2026-03-08T10:00:00-04:00");
    const initial = saveEvents(calendarTemplate(), first, tail);
    const changed = saveEvents(initial, {
      ...tail[0],
      start: "2026-03-08T09:30:00-04:00",
    });
    const final = saveEvents(
      changed,
      { ...first, start: "2026-03-07T09:00:00-05:00" },
      [],
      "all",
    );
    const rows = parseCalendar(final).events;
    expect(rows).toHaveLength(3);
    expect(seriesOf(rows[1])?.exception).toBe(true);
    expect(rows[1].start).toContain("09:30");
    expect(rows[2].start).toContain("09:00");
    expect(() =>
      scheduleEvents({ ...base, start: "2026-03-07T02:30:00-05:00" }, 1, 2),
    ).toThrow();
  });
});

import { seriesHistory } from "./seriesHistory";
import { applyPersonalChanges } from "./personal";
it("undo restores each payload, including separate reminders and existing exceptions, and rejects stale edits", () => {
  const rows = docs();
  rows[2].content += "\n" + exception;
  const patch = previewMove(
    rescheduleRequest(rows, move(rows[1]))!,
    "all",
    true,
  ).result;
  const history = seriesHistory(rows, patch);
  const hashes = history.changes.map((c) => "new-" + c.id);
  const after = applyPersonalChanges(
    rows,
    history.changes.map((c, i) => ({ ...c, hash: hashes[i] })),
  );
  const undo = history.undo(hashes);
  expect(undo).toHaveLength(4);
  expect(
    undo.every((c) => c.content.includes("<!--inkstone-reminder:v1-->")),
  ).toBe(true);
  expect(undo.map((c) => c.expectedHash)).toEqual(hashes);
  const restored = applyPersonalChanges(
    after,
    undo.map((c) => ({ ...c, hash: "restored" })),
  );
  expect(restored.map((r) => r.content)).toEqual(rows.map((r) => r.content));
  expect(() => seriesHistory(after, patch)).toThrow();
});

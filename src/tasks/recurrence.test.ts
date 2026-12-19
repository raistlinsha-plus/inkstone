import { test, expect } from "vitest";
import { repeatTask, dueReminder, seriesInfo } from "./recurrence";
import { scanTrackedTasks, changeTrackedTask } from "../content/tasks";
const task = {
  title: "读书会",
  id: crypto.randomUUID(),
  due: "2026-12-28",
  plan: { start: "2026-12-26", end: "2026-12-29" },
};
test("each weekly occurrence survives edits, has independent dates and can be skipped", () => {
  const all = repeatTask(task, 7, 3, true);
  expect(new Set(all.map((i) => i.id)).size).toBe(3);
  const [a, b] = all;
  const one = scanTrackedTasks(a.content)[0];
  const changed = changeTrackedTask(a.content, one, { ...one, done: true });
  expect(seriesInfo(changed)?.[3]).toBe("1");
  expect(dueReminder(changed, new Date(2026, 11, 28, 10))).toBeUndefined();
  expect(dueReminder(a.content, new Date(2026, 11, 28, 8))).toBeUndefined();
  expect(dueReminder(a.content, new Date(2026, 11, 28, 10))?.title).toBe(
    task.title,
  );
  expect(scanTrackedTasks(b.content)[0]).toMatchObject({
    done: false,
    due: "2027-01-04",
    plan: { start: "2027-01-02", end: "2027-01-05" },
  });
  expect(() => repeatTask(task, 7, 100, true)).toThrow();
});
test("a recurring time slot keeps the local hour through daylight saving", () => {
  const [, second] = repeatTask(
    {
      ...task,
      slot: {
        zone: "America/New_York",
        start: "2026-03-07T15:00:00Z",
        end: "2026-03-07T16:00:00Z",
      },
    },
    1,
    2,
    false,
  );
  expect(Date.parse(scanTrackedTasks(second.content)[0].slot!.start)).toEqual(
    Date.parse("2026-03-08T14:00Z"),
  );
});

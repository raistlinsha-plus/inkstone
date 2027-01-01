// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { mergeOrder, readOrder, saveOrder } from "./timelineOrder";
import { planningDocuments, personalRow, setPersonalRow } from "./personal";
import { projectTasks } from "./project";
import { scanTrackedTasks, setTaskPlan, taskLine } from "../content/tasks";
import { documentCalendars } from "../content/calendar";

afterEach(() => localStorage.clear());

it("moves visible rows across planned and pending sections without reordering hidden rows", () => {
  const saved = ["A", "hidden", "B", "C", "D"];
  const visible = ["A", "B", "C", "D"];
  expect(mergeOrder(saved, visible, "D", "A", false)).toEqual([
    "D",
    "hidden",
    "A",
    "B",
    "C",
  ]);
  expect(mergeOrder([], visible, "A", "C", true)).toEqual(["B", "C", "A", "D"]);
  expect(mergeOrder(saved, visible, "A", "missing", false)).toBe(saved);
  expect(mergeOrder(saved, ["A", "B", "C", "D", "E"], "E", "C", true)).toEqual([
    "A",
    "hidden",
    "B",
    "C",
    "E",
    "D",
  ]);
  expect(saveOrder("one", saved)).toBe(true);
  expect(readOrder("two")).toEqual([]);
  expect(readOrder("one")).toEqual(saved);
  saveOrder("one", []);
  expect(readOrder("one")).toEqual([]);
});

it("reuses unchanged projections, isolates personal records and keeps deferred notes out of the event picker", () => {
  const document = {
    documentId: "file",
    path: "a.md",
    title: "a",
    hash: "1",
    content: "",
  };
  const task = { id: "t", content: "~~~calendar\n{}\n~~~", hash: "2" };
  const data = {
    documents: [document],
    personalTasks: [task],
    deferredIds: ["file"],
  };
  const rows = planningDocuments(data);
  expect(rows.map((d) => d.documentId)).toEqual(["file", "personal:t"]);
  expect(rows[0].deferred).toBe(true);
  expect(documentCalendars(rows[1])).toHaveLength(0);
  expect(
    planningDocuments({ ...data, documents: [{ ...document }] }, rows),
  ).toBe(rows);
  const next = planningDocuments(
    { ...data, documents: [{ ...document, title: "changed" }] },
    rows,
  );
  expect(next[0]).not.toBe(rows[0]);
  expect(next[1]).toBe(rows[1]);
  const removed = setPersonalRow(next, { id: "t", content: "", hash: "" });
  expect(removed).toEqual([next[0]]);
  expect(setPersonalRow(removed, task)[0].personal).toBe(true);
});

it("projects plain personal tasks with exact Markdown offsets and keeps complex or invalid records consistent", () => {
  const id = "21d79f4a-146f-4fb0-a255-d30793d6a770";
  const task = { id, title: "评审准备第10000项", due: "2027-01-02" };
  const line = taskLine(task);
  const examples = [
    line,
    taskLine({ ...task, title: "Review 12 (中文) - 2027", done: true }),
    taskLine({ ...task, waiting: true, followOn: "2027-01-04" }),
    taskLine({ ...task, inProgress: true }),
    taskLine({ ...task, title: "**重要**，请检查 🗓️" }),
    setTaskPlan(line, id, { start: "2027-01-01", end: "2027-01-02" }),
    line + "\n" + line,
    "> " + line,
    line.replace("2027-01-02", "2027-02-30"),
    line.replace('"due":', '"due":"2027-01-01","due":'),
  ];
  for (const content of examples) {
    const doc = personalRow({ id, content, hash: "1" });
    expect(projectTasks([doc]).map(({ task }) => task)).toEqual(
      scanTrackedTasks(content),
    );
  }
});

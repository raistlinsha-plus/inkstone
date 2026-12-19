// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { mergeOrder, readOrder, saveOrder } from "./timelineOrder";
import { planningDocuments, setPersonalRow } from "./personal";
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

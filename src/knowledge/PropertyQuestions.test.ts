import { expect, test } from "vitest";
import { groupRows, suggestFilter } from "./PropertyQuestions";
import { type Field, type Sheet, type Cell } from "./attributeModel";
const F = (id: string, name: string, kind: Field["kind"]): Field => ({
  id,
  name,
  kind,
  options: "",
  hint: "",
});
const fields = [
  F("event", "活动编号", "entity"),
  F("time", "活动时间", "date"),
  F("location", "地点", "entity"),
];
test("The visible property and month resolve on the calendar boundary and never invent fields", () => {
  expect(
    suggestFilter(
      "下个月哪些活动改过地点，还有哪些没确认？",
      fields,
      new Date(2026, 11, 31),
    ),
  ).toEqual({ field: "location", month: "2027-01", kind: "issues" });
  expect(suggestFilter("未确认的天气", fields)).toEqual({
    field: "",
    month: "",
    kind: "missing",
  });
});
test("Separate namesakes, group explicit links, reject stale and manual values and show both sides of a date change", () => {
  const cell = (field: string, value: string, entity?: string): Cell => ({
    hash: "ok",
    hits: [{ field, value, line: 1 }],
    accepted: value,
    origin: "local",
    entity,
    locked: true,
  });
  const row = (location: string, m: string, id?: string) => ({
    cells: {
      time: cell("time", m),
      location: cell("location", location),
      event: cell("event", "同名", id),
    },
    partial: false,
    schema: "",
    hash: "ok",
  });
  const sheet: Sheet = {
    fields,
    rows: {
      a: row("old", "2026-12-11", "1"),
      b: row("new", "2027-01-01", "1"),
      c: row("same", "2027-01-04"),
      d: row("stale", "2027-01-31"),
      e: row("typed", "2027-01-09"),
      f: row("x", "2028-02-20"),
    },
  };
  sheet.rows.e.cells.location.origin = "manual";
  const docs = Object.keys(sheet.rows).map((id) => ({ id, title: id }));
  const hashes = Object.fromEntries(
    docs.map(({ id }) => [id, id === "d" ? "changed" : "ok"]),
  );
  const out = groupRows(
    docs,
    sheet,
    hashes,
    "location",
    "event",
    "time",
    "2027-01",
  );
  expect(out.result.map((g) => g.kind)).toEqual([
    "conflict",
    "confirmed",
    "missing",
  ]);
  expect(out.result[0].rows.map((d) => d.id)).toEqual(["a", "b"]);
  expect(out.undated).toBe(1);
  expect(out.outside).toBe(1);
});

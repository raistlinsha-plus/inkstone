import { describe, test, expect } from "vitest";
import {
  validValue,
  newField,
  extract,
  localHits,
  evidence,
  csvCell,
  type Sheet,
} from "./attributeModel";
describe("reviewed space properties", () => {
  const fields = [
    newField("活动编号", "entity"),
    newField("地点"),
    newField("时间", "date"),
    newField("人员", "multi"),
    newField("类别", "select", "初版,改期"),
  ];
  const [event, place, date, , kind] = fields;
  test("60 documents, 300 cells, exact lines, omissions and fenced samples", () => {
    for (let i = 0; i < 60; i++) {
      const text = [
        "---",
        "活动编号: RD-0" + i,
        ...(i % 2 ? ["地点：书店"] : []),
        "时间：2027-01-12 09:30",
        "人员：小王、小林",
        "类别：改期",
        "---",
        "~~~md",
        "地点：不应提取",
        "~~~",
      ].join("\n");
      const row = extract(fields, {
        text,
        hash: "id" + i,
        target: "",
        host: "",
        model: "",
        partial: false,
      });
      expect(
        fields.map((f) => row.cells[f.id].hits.map((h) => h.value)),
      ).toEqual([
        ["RD-0" + i],
        i % 2 ? ["书店"] : [],
        ["2027-01-12 09:30"],
        ["小王", "小林"],
        ["改期"],
      ]);
      for (const h of localHits(text, fields))
        expect(text.split("\n")[h.line - 1]).toContain(h.value);
    }
  });
  test("locked evidence cannot become current just by rerunning", () => {
    const source = {
      text: "活动编号：RD-01",
      hash: "a",
      target: "",
      host: "",
      model: "",
      partial: false,
    };
    const row = extract(fields, source);
    Object.assign(row.cells[event.id], {
      locked: true,
      entity: "alice",
      accepted: "RD-01",
    });
    const updated = extract(
      fields,
      { ...source, text: "活动编号：RD-02", hash: "b" },
      row,
    );
    const sheet: Sheet = { fields, rows: { doc: updated } };
    expect(updated.cells[event.id].accepted).toBe("RD-01");
    expect(evidence(sheet, { doc: "b" })).toHaveLength(0);
    expect(evidence(sheet, {})).toHaveLength(0);
    expect(evidence(sheet, { doc: "a" })).toHaveLength(1);
  });
  test("separate candidates for conflict, enum date and CSV protection", () => {
    expect(localHits("地点：甲\n地点：乙", fields)).toHaveLength(2);
    expect(validValue(place, "另行通知")).toBe(false);
    expect(validValue(date, "2027-02-29")).toBe(false);
    expect(validValue(date, "2028-02-29")).toBe(true);
    expect(validValue(date, "2028-02-29 28:59")).toBe(false);
    expect(validValue(kind, "纪要")).toBe(false);
    expect(csvCell("=1+1")).toBe('"\'=1+1"');
  });
});

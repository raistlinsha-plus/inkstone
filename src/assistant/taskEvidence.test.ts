import { expect, it } from "vitest";
import { proposals, renderPlan } from "./studyPlan";
import { assessTask, taskAssessment } from "./taskEvidence";
const cases: [string, string, string, string, number[]][] = [
  ["E01", "请通知参会人。", "通知参会人", "通知参会人", [1]],
  ["E02", "请预订茶水。", "通知参会人", "通知参会人", [1]],
  ["E03", "请通知参会人。\n请通知参会人。", "通知参会人", "通知参会人", [1, 2]],
  ["E04", "核实场地。\n请通知参会人。", "通知参会人", "通知参会人", [1]],
  ["E05", "场地已取消，无需通知参会人。", "通知参会人", "通知参会人", [1]],
  [
    "E06",
    "场地已取消，无需通知参会人。",
    "场地已取消，无需通知参会人。",
    "通知参会人",
    [1],
  ],
  [
    "E07",
    "先通知参会人。\n更正：活动取消，不必发通知。",
    "先通知参会人",
    "通知参会人",
    [1, 2],
  ],
  ["E08", "已通知参会人，无后续事项。", "通知参会人", "通知参会人", [1]],
  ["E09", "小周负责通知参会人。", "通知参会人", "我来通知参会人", [1]],
  ["E10", "如果批准，就通知参会人。", "通知参会人", "通知参会人", [1]],
  ["E11", "不要忘记通知参会人。", "不要忘记通知参会人", "通知参会人", [1]],
  [
    "E12",
    "无需通知参会人；若重开，再通知参会人。",
    "通知参会人",
    "通知参会人",
    [1],
  ],
  ["E13", "请订场地。\n仅在预算批准后执行。", "请订场地", "订场地", [1]],
  [
    "E14",
    "Do not notify attendees.",
    "notify attendees",
    "Notify attendees",
    [1],
  ],
  ["E15", "无需通知参会人，但请核对退款。", "核对退款", "核对退款", [1]],
  ["E16", "会议改至周三。", "会议改至周三", "周二召开会议", [1]],
  ["E17", "请核对补充材料。", "请核对补充材料", "向供应商付款", [1]],
];
it.each(cases)(
  "%s selects only supported, explicitly reviewed actions",
  (id, text, quote, task, lines) => {
    const source = {
      id: crypto.randomUUID(),
      hash: "a".repeat(64),
      text,
      title: "source.md",
      path: "source.md",
      start: 0,
      total: [...text].length,
    };
    const { valid } = proposals(
      JSON.stringify({
        items: [{ source: 1, kind: "task", text: task, quote }],
      }),
      [source],
    );
    const item = valid.find((i) => lines.includes(i.line));
    expect(item?.checked ?? false).toEqual(false);
    if (["E02", "E03", "E04"].includes(id)) {
      expect(item).toBeUndefined();
      return;
    }
    expect(item).toBeTruthy();
    const result = assessTask(task, quote, text, item!.line);
    const preview = () =>
      renderPlan("示例", [source], [{ ...item!, checked: true }], false);
    if (["E01", "E11", "E15"].includes(id)) {
      expect(result.status).toBe("ready");
      expect(preview().tasks).toEqual([item!.id]);
      expect(preview().body).toContain(result.evidence);
    } else {
      expect(result.status).not.toBe("ready");
      expect(preview).toThrow();
    }
  },
);

import evidenceCases from "./taskEvidenceCases.json";
it.each(evidenceCases)(
  "%s uses the same decision as the host",
  (_, task, quote, source, code) => {
    expect(assessTask(task, quote, source).code).toBe(code);
  },
);

it("requires unique model quotes and still accepts an explicit user line", () => {
  const text = "核对退款。\n核对退款。";
  const refs = [{ text, total: [...text].length, start: 0 }];
  expect(taskAssessment("核对退款", "核对退款", 1, 2, refs, "model").code).toBe(
    "quote",
  );
  expect(
    taskAssessment("核对退款", "核对退款", 1, 2, refs, "manual").code,
  ).toBe("ready");
});

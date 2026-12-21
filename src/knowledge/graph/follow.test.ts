// @vitest-environment jsdom
import { expect, test } from "vitest";
import { setLanguagePreference } from "../../i18n";
import { followUp } from "./follow";
import definitions from "./domains.json";
import type { Schema } from "./model";
const project = (definitions as Schema[])[0].fields;
const ok = {
  status: "full",
  ids: ["id", "value"],
  anchor: "PX-17",
  subject: "project",
  text: "",
};
test("one verified project changes fields without importing an earlier date or inferring a new one", () => {
  setLanguagePreference("zh-CN");
  const first = "2026 年 5 月 1 日 PX-17 的进度是什么？";
  expect(followUp(first, ok, "那预算呢？", project)).toBe(
    "PX-17 的预算是多少？",
  );
  expect(followUp(first, ok, "那进度呢？", project)).toBe("");
  expect(followUp(first, ok, "那预算呢？", project.concat(project))).toBe("");
  for (const reply of [
    { ...ok, status: "partial" },
    { ...ok, ids: [] },
    { ...ok, anchor: "" },
  ])
    expect(followUp(first, reply, "那预算呢？", project)).toBe("");
  setLanguagePreference("en");
  expect(followUp(first, ok, "What about budget?", project)).toBe(
    "What is the Budget of PX-17?",
  );
  setLanguagePreference("zh-CN");
});
test("changing seasons keeps all filters and rejects multiple or implicit seasons", () => {
  const answer = { ...ok, aggregate: true, anchor: "", subject: "" };
  const q = "2026 年枫桥分馆春季活动登记人数合计多少？排除取消和并场记录。";
  expect(followUp(q, answer, "那秋季呢？", [])).toBe(q.replace("春季", "秋季"));
  expect(followUp("冬季" + q, answer, "那秋季呢？", [])).toBe("");
  expect(followUp(q, answer, "那预算呢？", project)).toBe("");
  expect(followUp("Total spring 2026 events?", answer, "And autumn?", [])).toBe(
    "Total autumn 2026 events?",
  );
});

test("normalize US fall to the supported season", () => {
  expect(
    followUp(
      "Total spring events?",
      { text: "", status: "full", aggregate: true, ids: ["id"] },
      "what about fall?",
      [],
    ),
  ).toBe("Total autumn events?");
});

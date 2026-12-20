import { expect, test } from "vitest";
import { exclusionHint, localLookup, narrowSelection } from "./sourceIntent";

test("the preview follows explicit local commands, not questions about a title", () => {
  for (const q of ["精确查找 A-017", "请查原文：语文", "逐字查找 展览", "Exact search A-017", "更多原句 #123456123456"])
    expect(localLookup(q)).toBe(true);
  expect(localLookup("总结《A-017》")).toBe(false);
});

test("a suggested edit requires an unambiguous exclusion and retains the remaining question", () => {
  const docs = [{ id: "a", title: "A.md" }, { id: "b", title: "B.md" }];
  for (const q of ["不要读取《A》，主题？", "请忽略 《a》，主题？", "请勿使用《A》, 主题？"]) {
    expect(exclusionHint(q)).toBe(true);
    expect(narrowSelection(q, docs)).toEqual({ remove: docs[0], rest: "主题？" });
    expect(narrowSelection(q, docs.slice(0, 1))).toBeUndefined();
    expect(narrowSelection(q, docs.concat({id:"c",title:"a"}))).toBeUndefined();
  }
  expect(narrowSelection("不要看《A》，忽略《B》", docs)).toBeUndefined();
  expect(exclusionHint("不要使用网页，只阅读《A》")).toBe(false);
});

test("refuse indirect requests to disclose a document without falsely matching 分别",()=>{
  for (const q of ["不要让模型读取《A》","禁止上传《A》","请勿向模型发送《A》","Do not upload 《A》"]) expect(exclusionHint(q)).toBe(true);
  for (const q of ["不要联网，只读《A》","分别读取《A》和《B》"]) expect(exclusionHint(q)).toBe(false);
});

test("local property commands include English, empty requests and full-width separators", () => {
  for (const q of ["查属性 活动编号", "请查属性：活动编号", "/PROPERTY: Event ID", "/property\tEvent ID", "查属性", "/property", "/property:"])
    expect(localLookup(q)).toBe(true);
  for (const q of ["介绍查属性功能", "查属性表是什么", "/propertyList"])
    expect(localLookup(q)).toBe(false);
});

import { expect, it } from "vitest";
import { chatImageRequest } from "./chatImageRequest";

it("opens image tools only for explicit commands, preserving the requested visual", () => {
  expect(chatImageRequest("给我画一张海边的灯塔")).toEqual({edit:false, prompt:"海边的灯塔"});
  expect(chatImageRequest("沿用上张图，只换背景")).toEqual({edit:true, prompt:"只换背景"});
  expect(chatImageRequest("/edit-image add a border")).toEqual({edit:true, prompt:"add a border"});
  expect(chatImageRequest("怎么用模型生成一张图片？")).toBeUndefined();
  expect(chatImageRequest("/imagery 是什么意思？")).toBeUndefined();
});

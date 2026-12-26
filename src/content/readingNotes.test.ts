import { expect, test } from "vitest";
import {
  attachedReadings,
  candidates,
  inspectAnchor,
  passageAt,
  readingBlock,
  readingSource,
  sourceDocument,
} from "./readingNotes";
import { answerSourceUrl, parseAnswerSourceUrl } from "./answerSourceLink";
import type { LibraryDocument } from "../library";

const id = "12345678-abcd-4abc-8aaa-111111111111";
const hash = "e".repeat(64);
const newer = "b".repeat(64);
const excerpt = "十八点十分到灯塔拍日落。";
const body =
  "# 周末\n\n## 傍晚行程\n\n" +
  "沿途风景。".repeat(12) +
  excerpt +
  "回程。".repeat(20);
const p = passageAt(body, excerpt)!;

test("R1 offline quote, chapter and timestamp are independently readable; version and context survive round trip", async () => {
  const source = await readingSource(id, hash, body, p.start, excerpt);
  const md = readingBlock(p, source, "周末摄影", "提前半小时到");
  expect(md).toContain("> " + excerpt);
  expect(md).toContain("摘自《周末摄影》 ／ 傍晚行程");
  expect(md).toContain("摘录于");
  expect(md).toContain("提前半小时到");
  const [item] = attachedReadings(md);
  expect(item.source).toEqual(source);
  expect(item.excerpt).toEqual(excerpt);
  expect(parseAnswerSourceUrl(item.url + "/junk")).toBeUndefined();
  expect(parseAnswerSourceUrl(item.url.replace(hash, ""))).toBeUndefined();
  expect(
    parseAnswerSourceUrl(
      answerSourceUrl({ documentId: id, hash, startLine: 1, endLine: 1 })!,
    )?.reading,
  ).toBeUndefined();
});

test("R2 version changes require notice, duplicate occurrences or changed context require manual review", async () => {
  const source = await readingSource(id, hash, body, p.start, excerpt);
  const inserted = "一\n二\n三\n" + body;
  expect(await inspectAnchor(source, inserted, newer, excerpt)).toBe("moved");
  expect(
    await inspectAnchor(source, inserted + excerpt + excerpt, newer, excerpt),
  ).toBe("review");
  expect(
    await inspectAnchor(
      source,
      body.replace(excerpt, "新的语境" + excerpt),
      newer,
      excerpt,
    ),
  ).toBe("review");
  expect(await inspectAnchor(source, "删除", newer, excerpt)).toBe("review");
  expect(await inspectAnchor(source, inserted, newer, "摘录已编辑")).toBe(
    "review",
  );
  expect(candidates("aaa", "aa").map((hit) => hit.offset)).toEqual([0, 1]);
  expect(passageAt("a a", "a")).toBeUndefined();
  expect(passageAt("a a", "a", 2, 3)?.start).toBe(2);
});

test("R3 explicit navigation verifies the stored range with no layout or history dependency", async () => {
  const source = await readingSource(id, hash, body, p.start, excerpt);
  expect(await inspectAnchor(source, body, hash, "")).toBe("exact");
  expect(
    await inspectAnchor({ ...source, startLine: 1 }, body, hash, excerpt),
  ).toBe("review");
  expect(
    await inspectAnchor(
      { ...source, reading: { ...source.reading, offset: 0 } },
      body,
      hash,
      excerpt,
    ),
  ).toBe("review");
});

test("same title, trashed source or copied link in another space never substitutes an identity", () => {
  const current = {
    id: "note",
    title: "同名",
    path: "同名.md",
    status: "ready",
    projectId: "one",
  } as LibraryDocument;
  const original = { ...current, id };
  expect(
    sourceDocument([current, { ...original, id: "replacement" }], current, id),
  ).toBeUndefined();
  expect(
    sourceDocument([{ ...original, projectId: "two" }], current, id),
  ).toBeUndefined();
  expect(
    sourceDocument([{ ...original, status: "trashed" }], current, id),
  ).toBeUndefined();
  expect(
    sourceDocument([{ ...original, path: "renamed.md" }], current, id)?.path,
  ).toBe("renamed.md");
});

test("plain source syntax cannot turn into a new image or an embedded action by quoting it", async () => {
  const raw = "![图片](https://example.invalid/1)\r\n- [ ] 示例";
  const selected = passageAt(raw, raw)!;
  const source = await readingSource(
    id,
    hash,
    selected.body,
    0,
    selected.excerpt,
  );
  const block = readingBlock(selected, source, "摄影", "");
  expect(block).not.toContain("![图片]");
  expect(attachedReadings(block)[0].excerpt).toBe(selected.excerpt);
});

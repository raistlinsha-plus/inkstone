import { expect, test } from "vitest";
import {
  blankBoard,
  decode,
  describe,
  encode,
  inside,
  newCard,
  remove,
  stroke,
  subBoard,
  type Board,
} from "./board";
import { boardName, isTaskNote } from "../library/mediaTypes";
function fixture(): Board {
  const a = newCard(
      "text",
      { x: 0, y: 0 },
      "灯塔\n\n~~~inkstone-board\n> ## 原文\n\n",
    ),
    b = newCard("note", { x: 240, y: 0 }, "步行十分钟", {
      id: "doc-1",
      name: "路线.md",
    }),
    c = newCard("text", { x: 650, y: 400 }, "未选中的信息");
  return {
    ...blankBoard("海边"),
    cards: [a, b, c],
    links: [
      { from: a.id, to: b.id, id: "arrival", text: "下一站" },
      { from: b.id, to: c.id, id: "other", text: "范围外" },
    ],
  };
}
test("portable prose roundtrips with immutable card IDs, source line mapping and trailing text", () => {
  const b = fixture();
  b.cards.push(
    stroke([
      { x: 20, y: 24 },
      { x: -10, y: 44 },
    ]),
  );
  const text = encode(b);
  const parsed = decode(text.replace(/\n/g, "\r\n") + "附加内容");
  expect(parsed?.board).toEqual(b);
  expect(parsed?.tail).toBe("附加内容");
  expect(parsed?.rows.get(4)).toBe(b.cards[0].id);
  expect(
    parsed?.rows.get(text.split("\n").findIndex((s) => s.includes("步行")) + 1),
  ).toBe(b.cards[1].id);
  expect(text.split("\n~~~inkstone-board")[0]).toContain("灯塔");
  expect(text.split("\n~~~inkstone-board")[1]).not.toContain("灯塔");
  expect(decode(encode(blankBoard("空白")))).toBeDefined();
});
test("unknown layout versions, orphan links, duplicate keys and destructive source edits fail closed", () => {
  const b = fixture(),
    s = encode(b);
  expect(decode(s.replace('"version":1', '"version":3'))).toBeUndefined();
  expect(decode(s.replace("### 1", "### altered"))).toBeUndefined();
  expect(decode(s.replace("灯塔", "码头"))?.board.cards[0].text).toContain(
    "码头",
  );
  expect(decode(encode({ ...b, cards: b.cards.slice(0, 2) }))).toBeUndefined();
  expect(
    decode(encode({ ...b, cards: [...b.cards, b.cards[0]] })),
  ).toBeUndefined();
});
test("a selected frame expands only to enclosed cards, text and connections", () => {
  const b = fixture(),
    f = { ...newCard("frame", { x: 120, y: 0 }, "行程"), w: 513 };
  b.cards.push(f);
  const selected = subBoard(b, [f.id]),
    text = describe(b, [f.id]);
  expect(selected.cards).toHaveLength(3);
  expect(selected.links).toHaveLength(1);
  expect(text).toContain("路线.md");
  expect(text).toContain("1 → 2");
  expect(text).toContain("下一站");
  expect(text).not.toContain("范围外");
  expect(text).not.toContain("未选中的信息");
  expect(inside(b.cards, [b.cards[0].id])).toHaveLength(1);
  const next = remove(b, [b.cards[1].id]);
  expect(next.links).toHaveLength(0);
  expect(next.cards).toHaveLength(3);
});
test("board names, including copies, are excluded from ordinary task notes", () => {
  for (const path of [
    "周末.board.md",
    "documents/xx/周末.BOARD 副本2.md",
    "周末.board 副本.md",
  ]) {
    expect(boardName(path)).toBe(true);
    expect(isTaskNote(path)).toBe(false);
  }
  expect(boardName("board.md")).toBe(false);
});

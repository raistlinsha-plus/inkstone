import { test, expect } from "vitest";
import { blankBoard, encode, decode, bounds } from "./board";
import {
  makeShape,
  starterBoard,
  extendCard,
  nearestSide,
  hitCard,
  resize,
} from "./drawing";
import { anchor } from "./geometry";

test.each(["flow", "cluster", "ideas"] as const)(
  "%s starters use separate IDs, round trip and keep existing work clear",
  (kind) => {
    const board = blankBoard("草图");
    const c = makeShape("sticky", { x: 0, y: -140 }, "不能丢");
    board.cards.push(c);
    const addition = starterBoard(board, kind, { x: 200, y: 0 });
    expect(board.cards).toEqual([c]);
    expect(bounds(addition.cards).x).toBeGreaterThan(c.x + c.w);
    const ids = new Set(addition.cards.map((c) => c.id));
    for (const l of addition.links)
      expect(ids.has(l.from) && ids.has(l.to)).toBe(true);
    expect(ids.size).toEqual(kind === "ideas" ? 6 : 5);
    const next = {
      ...board,
      cards: [c, ...addition.cards],
      links: addition.links,
    };
    const parsed = decode(encode(next) + "尾注");
    expect(parsed?.board).toEqual(next);
    expect(parsed?.tail).toEqual("尾注");
  },
);
test("all four ports continue the same style without carrying over text or id", () => {
  const a = makeShape("diamond", { x: 10, y: 25 }, "出发", "sky");
  for (const side of ["left", "right", "top", "bottom"] as const) {
    const b = extendCard(a, side);
    expect(b.id).not.toBe(a.id);
    expect(b).toMatchObject({ shape: "diamond", paint: "sky", text: "" });
    expect(nearestSide(a, anchor(b, side))).toBe(side);
    expect(hitCard([a, b], anchor(b, side), a.id, 0)).toBe(b);
  }
});
test("resizing from north west keeps opposite corner fixed and respects aspect lock", () => {
  const c = makeShape("rect", { x: 0, y: 0 });
  const r = resize(c, "nw", -20, -45, true);
  expect(r.x + r.w).toBeCloseTo(c.x + c.w);
  expect(r.y + r.h).toBeCloseTo(c.y + c.h);
  expect(r.w / r.h).toBeCloseTo(c.w / c.h);
  expect(resize(c, "e", -500, 0, false).w).toBeGreaterThan(0);
});

import { expect, test } from "vitest";
import {
  blankBoard,
  newCard,
  encode,
  decode,
  describe,
  type Card,
  type Board,
  type Side,
} from "./board";
import {
  anchor,
  cardStyle,
  routeLink,
  arrange,
  duplicate,
  snap,
  shapeOf,
} from "./geometry";

function card(x: number, y: number, patch: Partial<Card> = {}): Card {
  return {
    ...newCard("text", { x, y }, "test"),
    x,
    y,
    w: 100,
    h: 80,
    ...patch,
  };
}
function sample(): Board {
  const cards = [
    card(0, 0, {
      shape: "diamond",
      bold: true,
      fontSize: 20,
      border: "dash",
      align: "right",
    }),
    card(300, 0, { shape: "round" }),
    card(340, 200),
  ];
  return {
    ...blankBoard("旧资料"),
    en: false,
    cards,
    links: [
      {
        id: "e1",
        from: cards[0].id,
        to: cards[1].id,
        fromSide: "right",
        toSide: "left",
        route: "elbow",
        text: "判断",
        arrow: "both",
        dashed: true,
      },
      {
        id: "e2",
        from: cards[1].id,
        to: cards[2].id,
        text: "无方向",
        arrow: "none",
      },
    ],
  };
}

test("an existing oval keeps its original bytes and uses an ellipse boundary", () => {
  const old = { ...blankBoard("原稿"), cards: [card(0, 0, { oval: true })] };
  const raw = encode(old);
  const parsed = decode(raw)!;
  expect(shapeOf(parsed.board.cards[0])).toBe("ellipse");
  expect(encode(parsed.board)).toBe(raw);
  expect(shapeOf({ ...old.cards[0], shape: "sticky" })).toBe("sticky");
});
test("shape and connector data survive editing without leaking layout into the knowledge text", () => {
  const board = sample();
  const raw = encode(board);
  expect(decode(raw)?.board).toEqual(board);
  const prose = raw.split("\n~~~inkstone-board")[0];
  expect(prose).toContain("菱形");
  expect(prose).toContain("1 ↔ 2");
  expect(prose).toContain("2 — 3");
  expect(prose).not.toContain("fromSide");
  const question = describe(
    board,
    board.cards.slice(0, 2).map((c) => c.id),
  );
  expect(question).toContain("1 ↔ 2");
  expect(question).not.toContain("无方向");
  const first = cardStyle(board.cards[0]);
  expect(first).toMatchObject({
    align: "right",
    weight: 600,
    size: 20,
    lineHeight: 30,
  });
  expect(cardStyle(card(0, 0, { shape: "label" })).align).toBe("center");
});
test("invalid style or routing metadata does not produce a writable canvas", () => {
  const raw = encode(sample());
  for (const [valid, bad] of [
    ['"shape":"diamond"', '"shape":"unknown"'],
    ['"fontSize":20', '"fontSize":82000'],
    ['"border":"dash"', '"border":22'],
    ['"route":"elbow"', '"route":"loop"'],
    ['"fromSide":"right"', '"fromSide":"other"'],
    ['"arrow":"both"', '"arrow":0'],
  ]) {
    expect(raw).toContain(valid);
    expect(decode(raw.replace(valid, bad))).toBeUndefined();
  }
});

test("straight arrows meet true diagonal outlines of a diamond and ellipse", () => {
  const r = routeLink(
    card(0, 0, { shape: "diamond" }),
    card(200, 160, { oval: true }),
    {},
  );
  expect(r.start.x).toBeCloseTo(75);
  expect(r.start.y).toBeCloseTo(60);
  expect(((250 - r.end.x) / 50) ** 2 + ((200 - r.end.y) / 40) ** 2).toBeCloseTo(
    1,
  );
  const circle = routeLink(
    card(0, 0, { shape: "round", h: 100 }),
    card(100, 100, { h: 100 }),
    {},
  );
  expect(Math.hypot(circle.start.x - 50, circle.start.y - 50)).toBeCloseTo(50);
});
test("explicit anchor positions survive reflow and curved captions follow the cubic", () => {
  const a = card(0, 0),
    b = card(300, 100);
  const r = routeLink(a, b, {
    route: "curve",
    fromSide: "bottom",
    toSide: "top",
  });
  expect(r.start).toEqual(anchor(a, "bottom"));
  expect(r.end).toEqual(anchor(b, "top"));
  expect(r.path).toContain(" C");
  expect(r.middle).toEqual({ x: 200, y: 90 });
  const moved = routeLink(
    a,
    { ...b, x: -300 },
    { route: "curve", fromSide: "bottom", toSide: "top" },
  );
  expect(moved.start).toEqual(r.start);
  expect(moved.middle.x).toBe(-100);
});

test("elbows avoid blocking cards, put labels along the actual path and ignore grouping frames", () => {
  const [a, b] = sample().cards;
  const options = { route: "elbow" as const };
  const blocked = routeLink(a, b, options, [card(140, 0)]);
  expect(blocked.start).toEqual({ x: 100, y: 40 });
  expect(blocked.end).toEqual({ x: 300, y: 40 });
  expect(blocked.middle.x).toBeCloseTo(200);
  expect(blocked.middle.y < 0 || blocked.middle.y > 80).toBe(true);
  expect(routeLink(a, b, options, [card(140, 0, { kind: "frame" })]).path).toBe(
    "M100 40 L300 40",
  );
  expect(routeLink(a, b, options, [card(140, 0, { kind: "ink" })]).path).toBe(
    "M100 40 L300 40",
  );
});
test("all sixteen elbow port pairs exit and enter in the right directions", () => {
  const a = card(0, 0),
    b = card(300, 160);
  const sides: Side[] = ["left", "right", "top", "bottom"];
  for (const fromSide of sides)
    for (const toSide of sides) {
      const r = routeLink(a, b, { route: "elbow", fromSide, toSide });
      const p = r.path
        .slice(1)
        .split(" L")
        .map((s) => s.split(" ").map(Number));
      expect(p[0]).toEqual(Object.values(anchor(a, fromSide)));
      expect(p.at(-1)).toEqual(Object.values(anchor(b, toSide)));
      for (let i = 1; i < p.length; i++) {
        expect(p[i][0] === p[i - 1][0] || p[i][1] === p[i - 1][1]).toBe(true);
      }
      const check = (point: number[], neighbour: number[], side: Side) => {
        const dim = side === "top" || side === "bottom" ? 1 : 0;
        const direction = side === "top" || side === "left" ? -1 : 1;
        expect((neighbour[dim] - point[dim]) * direction).toBeGreaterThan(0);
      };
      check(p[0], p[1], fromSide);
      check(p.at(-1)!, p.at(-2)!, toSide);
    }
});
test("coincident cards never generate non-finite path commands", () => {
  for (const route of ["elbow", "curve", "straight"] as const) {
    const r = routeLink(card(0, 0), card(0, 0), { route });
    expect(r.path).not.toMatch(/NaN|Infinity/);
    expect(
      Number.isFinite(r.middle.x + r.middle.y + r.startAngle + r.endAngle),
    ).toBe(true);
  }
});

test("selected frames preserve child offsets during alignment", () => {
  const frame = card(18, 10, { kind: "frame", w: 240, h: 150 }),
    child = card(44, 30),
    outside = card(0, 330);
  const cards = [frame, child, outside];
  const board = { ...blankBoard(""), cards };
  const aligned = arrange(
    board,
    cards.map((c) => c.id),
    "left",
  );
  expect(aligned.cards.map((c) => c.x)).toEqual([0, 26, 0]);
  expect(board.cards[1].x).toBe(44);
  const down = arrange(board, [frame.id, outside.id], "bottom");
  expect(down.cards.map((c) => c.y)).toEqual([260, 280, 330]);
});
test("distribution equalizes visible gaps of unequal cards, sorting by position", () => {
  const cards = [card(355, 140), card(300, 60, { w: 20 }), card(5, 0)];
  const board = { ...blankBoard(""), cards };
  const x = arrange(
    board,
    cards.map((c) => c.id),
    "distributeX",
  );
  expect(x.cards.map((c) => c.x)).toEqual([355, 220, 5]);
  expect(arrange(board, [cards[0].id, cards[1].id], "distributeY")).toBe(board);
});
test("duplicating a frame remaps only its enclosed cards and internal routes", () => {
  const b = sample(),
    frame = card(-20, -20, { w: 440, h: 120, kind: "frame" });
  b.cards.push(frame);
  const copy = duplicate(b, [frame.id], { x: 500, y: 100 });
  expect(copy.ids).toHaveLength(3);
  const overlap = duplicate(b, [frame.id], { x: 5, y: 5 });
  expect(overlap.added.cards.map((c) => c.id)).toEqual(overlap.ids);
  expect(overlap.added.links).toHaveLength(1);
  expect(copy.board.cards[4].x).toBe(500);
  expect(copy.board.links).toHaveLength(3);
  expect(copy.board.links[2]).toMatchObject({
    from: copy.ids[0],
    to: copy.ids[1],
    route: "elbow",
    dashed: true,
  });
  expect(copy.board.links[2].id).not.toBe(b.links[0].id);
  expect(decode(encode(copy.board))?.board).toEqual(copy.board);
});
test("snap resolves both axes and guides use the final position at any zoom", () => {
  const moving = card(198, 244);
  const targets = [card(170, 0, { w: 160 }), card(50, 240)];
  const s = snap(moving, targets, 6);
  expect([s.dx, s.dy]).toEqual([2, -4]);
  expect(s.guides).toContainEqual({ x1: 250, x2: 250, y1: 0, y2: 320 });
  expect(s.guides).toContainEqual({ x1: 50, x2: 300, y1: 280, y2: 280 });
  expect(snap(moving, targets, 1)).toEqual({ dx: 0, dy: 0, guides: [] });
});

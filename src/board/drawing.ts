import {
  newCard,
  uid,
  bounds,
  type Shape,
  type Board,
  type Card,
  type Point,
  type Side,
  type Rect,
  type Paint,
  type Link,
} from "./board";
import { shapeOf, anchor } from "./geometry";
import { translate as t } from "../i18n";
export const sides: Side[] = ["top", "right", "bottom", "left"];
export const opposite: Record<Side, Side> = {
  left: "right",
  right: "left",
  top: "bottom",
  bottom: "top",
};
export const shapeNames = {
  sticky: ["便签", "Sticky note"],
  label: ["文字", "Text"],
  rect: ["矩形", "Rectangle"],
  ellipse: ["椭圆", "Ellipse"],
  diamond: ["菱形", "Diamond"],
  round: ["圆角矩形", "Rounded rectangle"],
} as const;
const dimensions: Record<Shape, [number, number]> = {
  sticky: [190, 138],
  label: [188, 50],
  rect: [164, 74],
  diamond: [156, 114],
  round: [156, 62],
  ellipse: [156, 84],
};
export function makeShape(s: Shape, at: Point, text = "", color?: Paint): Card {
  const [w, h] = dimensions[s];
  return {
    ...newCard("text", at, text),
    w,
    h,
    x: at.x - w / 2,
    y: at.y - h / 2,
    shape: s,
    paint: color ?? (s === "sticky" ? "sun" : "paper"),
  };
}
export function extendCard(a: Card, side: Side, point?: Point) {
  const horizontal = side === "left" || side === "right";
  const clone =
    a.kind === "text" ? { ...a, id: uid(), text: "" } : makeShape("sticky", a);
  const p = anchor(a, side),
    sign = side === "left" || side === "top" ? -1 : 1;
  const pos = point ?? {
    x: p.x + (horizontal ? sign * (clone.w / 2 + 72) : 0),
    y: p.y + (horizontal ? 0 : sign * (clone.h / 2 + 72)),
  };
  return { ...clone, x: pos.x - clone.w / 2, y: pos.y - clone.h / 2 };
}
export function nearestSide(c: Rect, p: Point) {
  const dist = (s: Side) => {
    const a = anchor(c, s);
    return Math.hypot(a.x - p.x, a.y - p.y);
  };
  return [...sides].sort((a, b) => dist(a) - dist(b))[0];
}
export function hitCard(
  cards: Card[],
  p: Point,
  exclude: string,
  gutter: number,
) {
  return [...cards]
    .reverse()
    .find(
      (c) =>
        c.id !== exclude &&
        c.kind !== "ink" &&
        c.kind !== "frame" &&
        p.x >= c.x - gutter &&
        p.x <= c.x + c.w + gutter &&
        p.y >= c.y - gutter &&
        p.y <= c.y + c.h + gutter,
    );
}
export const grips = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export function resize(
  c: Card,
  handle: string,
  dx: number,
  dy: number,
  ratio: boolean,
): Card {
  const sx = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0,
    sy = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0;
  const shape = shapeOf(c);
  let w = Math.max(shape === "diamond" ? 76 : 56, c.w + sx * dx),
    h = Math.max(
      c.kind === "photo" ? 108 : shape === "label" ? 30 : 44,
      c.h + sy * dy,
    );
  if (ratio && sx && sy) {
    const k = Math.max(w / c.w, h / c.h);
    w = k * c.w;
    h = k * c.h;
  }
  return {
    ...c,
    x: c.x + (sx === -1 ? c.w - w : 0),
    y: c.y + (sy === -1 ? c.h - h : 0),
    w,
    h,
  };
}
export type StarterKind = "flow" | "cluster" | "ideas";
export function starterBoard(board: Board, kind: StarterKind, center: Point) {
  const cards: Card[] = [],
    links: Link[] = [];
  const insert = (
    s: Shape,
    x: number,
    y: number,
    paint: Paint,
    text: string,
  ) => {
    const c = makeShape(s, { x, y }, text, paint);
    cards.push(c);
    return c;
  };
  function link(
    a: Card,
    b: Card,
    fromSide: Side,
    toSide: Side,
    text = "",
    route: Link["route"] = "elbow",
  ) {
    links.push({
      from: a.id,
      to: b.id,
      id: uid(),
      text,
      route,
      fromSide,
      toSide,
    });
  }
  if (kind === "flow") {
    const start = insert("round", 0, 0, "mint", t("提出想法", "Idea"));
    const plan = insert("rect", 238, 0, "sky", t("设计方案", "Design"));
    const check = insert("diamond", 476, 0, "sun", t("可行？", "Feasible?"));
    const end = insert("round", 716, 0, "mint", t("开始行动", "Take action"));
    const revise = insert("rect", 476, 164, "rose", t("调整方案", "Revise"));
    link(start, plan, "right", "left");
    link(plan, check, "right", "left");
    link(check, end, "right", "left", t("是", "Yes"));
    link(check, revise, "bottom", "top", t("否", "No"));
    link(revise, plan, "left", "bottom");
  } else if (kind === "cluster") {
    const center = insert("round", 0, 0, "mint", t("中心主题", "Main topic"));
    center.bold = true;
    const entries = [
      t("背景", "Context"),
      t("目标", "Goals"),
      t("行动", "Actions"),
      t("问题", "Questions"),
    ];
    for (let i = 0; i < 4; i++) {
      const l = i < 2;
      const sub = insert(
        "rect",
        l ? -248 : 248,
        i % 2 ? -82 : 82,
        (["sky", "sun", "rose", "sky"] as Paint[])[i],
        entries[i],
      );
      link(
        center,
        sub,
        l ? "left" : "right",
        l ? "right" : "left",
        "",
        "curve",
      );
    }
  } else {
    [
      t("灵感", "Ideas"),
      t("待确认", "Questions"),
      t("下一步", "Next steps"),
    ].forEach((text, i) => {
      const x = 270 * i;
      const frame = newCard("frame", { x, y: 0 }, text);
      cards.push({
        ...frame,
        x: x - 124,
        y: -140,
        w: 248,
        h: 280,
        paint: "paper",
      });
      insert(
        "sticky",
        x,
        8,
        (["sun", "sky", "mint"] as Paint[])[i],
        [
          t("记下一个灵感", "An idea"),
          t("还缺哪些信息？", "What is missing?"),
          t("先做一件小事", "One small action"),
        ][i],
      );
    });
  }
  const old = bounds(board.cards),
    box = bounds(cards);
  const x = board.cards.length ? old.x + old.w + 108 : center.x - box.w / 2;
  return {
    cards: cards.map((c) => ({
      ...c,
      x: c.x + x - box.x,
      y: c.y + center.y - box.y - box.h / 2,
    })),
    links,
  };
}

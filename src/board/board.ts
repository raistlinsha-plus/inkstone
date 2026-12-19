import { translate as t } from "../i18n";
export type Point = { x: number; y: number };
export type Rect = Point & { w: number; h: number };
export const paints = ["paper", "mint", "sun", "sky", "rose"] as const;
export type Paint = (typeof paints)[number];
export type Side = "left" | "right" | "top" | "bottom";
export type Shape =
  "rect" | "round" | "diamond" | "ellipse" | "label" | "sticky";
export type Card = Rect & {
  id: string;
  kind: "text" | "photo" | "note" | "frame" | "ink";
  text: string;
  paint: Paint;
  // Retain the old field so untouched v2.4 boards roundtrip byte for byte.
  locked?: boolean;
  collapsed?: boolean;
  oval?: boolean;
  shape?: Shape;
  fontSize?: number;
  bold?: boolean;
  align?: "left" | "center" | "right";
  border?: "solid" | "dash" | "none";
  layer?: number;
  ref?: { id: string; name: string };
  points?: Point[];
};
export type Link = {
  id: string;
  from: string;
  to: string;
  text: string;
  fromSide?: Side;
  toSide?: Side;
  route?: "straight" | "elbow" | "curve";
  arrow?: "end" | "both" | "none";
  dashed?: boolean;
  bend?: Point;
};
export type Board = {
  version: 1;
  title: string;
  en: boolean;
  cards: Card[];
  links: Link[];
};
export const uid = () => crypto.randomUUID();
export const blankBoard = (title: string): Board => ({
  version: 1,
  title: title.replace(/[\r\n]+/g, " "),
  en: t("zh", "en") === "en",
  cards: [],
  links: [],
});
const names = {
  text: ["便签", "Note"],
  photo: ["图片", "Image"],
  note: ["摘录", "Excerpt"],
  frame: ["分组", "Frame"],
  ink: ["画笔", "Drawing"],
} as const;
const shapeNames = {
  rect: ["矩形", "Rectangle"],
  round: ["圆角矩形", "Rounded rectangle"],
  diamond: ["菱形", "Diamond"],
  ellipse: ["椭圆", "Ellipse"],
  label: ["文字", "Text"],
  sticky: names.text,
} as const;
const kindName = (c: Card) => (c.shape ? shapeNames[c.shape] : names[c.kind]);
const marker = "~~~inkstone-board";
const lines = (val: string) =>
  val
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((s) => "· " + s)
    .join("\n");
export const tag = (board: Board, id: string) =>
  String(board.cards.findIndex((c) => c.id === id) + 1);
function heading(board: Board, c: Card) {
  return (
    "### " +
    tag(board, c.id) +
    " · " +
    kindName(c)[Number(board.en)] +
    (c.ref ? " · " + c.ref.name : "")
  );
}
function arrow(board: Board, l: Link) {
  const sign = l.arrow === "none" ? " — " : l.arrow === "both" ? " ↔ " : " → ";
  return tag(board, l.from) + sign + tag(board, l.to);
}
// Keep card prose and captions indexable, separate from geometric metadata.
export function encode(board: Board) {
  const sections = [
    "# " + board.title,
    ...board.cards.map((c) => heading(board, c) + "\n" + lines(c.text)),
    ...board.links.map((l) => "### " + arrow(board, l) + "\n" + lines(l.text)),
  ];
  const layout = {
    ...board,
    cards: board.cards.map(({ text, ...rest }) => rest),
    links: board.links.map(({ text, ...rest }) => rest),
  };
  return (
    sections.join("\n\n") +
    "\n\n" +
    marker +
    "\n" +
    JSON.stringify(layout) +
    "\n~~~\n"
  );
}
const finite = (v: number) => Number.isFinite(v) && Math.abs(v) <= 1e7;
const point = (p: Point) => finite(p.x) && finite(p.y);
const key = (id: string) => typeof id === "string" && /^[\w-]{1,80}$/.test(id);
const optional = (value: unknown, options: readonly string[]) =>
  value === undefined || (typeof value === "string" && options.includes(value));
const sides: Side[] = ["left", "right", "top", "bottom"];
const shapes = Object.keys(shapeNames);
const distinct = (a: string[]) => new Set(a).size === a.length;
function valid(b: Board) {
  if (
    b.version !== 1 ||
    typeof b.title !== "string" ||
    typeof b.en !== "boolean" ||
    !Array.isArray(b.cards) ||
    !Array.isArray(b.links)
  )
    return false;
  const ids = b.cards.map((c) => c.id);
  if (!distinct([...ids, ...b.links.map((l) => l.id)])) return false;
  return (
    b.cards.every(
      (c) =>
        key(c.id) &&
        typeof c.kind === "string" &&
        Object.hasOwn(names, c.kind) &&
        (c.shape === undefined ||
          (c.kind === "text" && optional(c.shape, shapes))) &&
        (c.fontSize === undefined ||
          (Number.isFinite(c.fontSize) &&
            c.fontSize >= 10 &&
            c.fontSize <= 72)) &&
        optional(c.align, ["left", "center", "right"]) &&
        optional(c.border, ["solid", "dash", "none"]) &&
        (c.locked === undefined || typeof c.locked==="boolean") &&
        (c.collapsed === undefined || (c.kind==="frame" && typeof c.collapsed==="boolean")) &&
        (c.bold === undefined || typeof c.bold === "boolean") &&
        paints.includes(c.paint) &&
        (c.oval === undefined ||
          (typeof c.oval === "boolean" && c.kind === "text")) &&
        (c.layer === undefined || finite(c.layer)) &&
        point(c) &&
        finite(c.w) &&
        finite(c.h) &&
        c.w > 0 &&
        c.h > 0 &&
        (c.kind === "photo" || c.kind === "note"
          ? typeof c.ref?.id === "string" &&
            typeof c.ref.name === "string" &&
            !/[\n\r]/.test(c.ref.name)
          : !c.ref) &&
        (c.kind !== "ink" ||
          (Array.isArray(c.points) &&
            c.points.length > 0 &&
            c.points.every(point))),
    ) &&
    b.links.every(
      (l) =>
        key(l.id) &&
        optional(l.fromSide, sides) &&
        optional(l.toSide, sides) &&
        optional(l.route, ["straight", "elbow", "curve"]) &&
        optional(l.arrow, ["end", "both", "none"]) &&
        (l.bend===undefined || point(l.bend)) &&
        (l.dashed === undefined || typeof l.dashed === "boolean") &&
        l.from !== l.to &&
        ids.includes(l.from) &&
        ids.includes(l.to),
    )
  );
}
export type Parsed = { board: Board; tail: string; rows: Map<number, string> };
export function decode(content: string): Parsed | undefined {
  try {
    const all = content.replace(/\r\n/g, "\n");
    const parts = all.split("\n" + marker + "\n");
    if (parts.length !== 2) return;
    const json = parts[1].split("\n", 1)[0];
    const board: Board = JSON.parse(json);
    if (!valid(board)) return;
    const rows = new Map<number, string>(),
      body = parts[0].split("\n");
    let at = 2;
    for (const item of [...board.cards, ...board.links]) {
      const current = "from" in item ? item.from : item.id;
      rows.set(at + 1, current);
      at++;
      const texts = [];
      while (at < body.length && body[at].startsWith("· ")) {
        rows.set(at + 1, current);
        texts.push(body[at++].slice(2));
      }
      item.text = texts.join("\n");
      at++;
    }
    // Any unexpected edits to structure must fail closed, never overwrite hand-edited notes.
    const canonical = encode(board);
    if (!all.startsWith(canonical)) return;
    return { board, tail: all.slice(canonical.length), rows };
  } catch {
    return;
  }
}
export function bounds(rects: Rect[]): Rect {
  if (!rects.length) return { x: 0, y: 0, w: 1, h: 1 };
  let x = Infinity,
    y = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const p of rects) {
    x = Math.min(x, p.x);
    y = Math.min(y, p.y);
    r = Math.max(r, p.x + p.w);
    b = Math.max(b, p.y + p.h);
  }
  return { x, y, w: r - x, h: b - y };
}
export function contains(a: Rect, b: Rect) {
  return (
    a.x <= b.x && a.y <= b.y && a.x + a.w >= b.x + b.w && a.y + a.h >= b.y + b.h
  );
}
export function inside(cards: Card[], ids: string[]) {
  const frames = cards.filter((c) => ids.includes(c.id) && c.kind === "frame");
  return cards.filter(
    (c) => ids.includes(c.id) || frames.some((f) => contains(f, c)),
  );
}
export function subBoard(b: Board, ids: string[]): Board {
  const cards = inside(b.cards, ids),
    seen = new Set(cards.map((c) => c.id));
  return {
    ...b,
    cards,
    links: b.links.filter((l) => seen.has(l.from) && seen.has(l.to)),
  };
}
export function remove(b: Board, ids: string[]): Board {
  return {
    ...b,
    cards: b.cards.filter((c) => !ids.includes(c.id)),
    links: b.links.filter(
      (l) =>
        !ids.includes(l.id) && !ids.includes(l.from) && !ids.includes(l.to),
    ),
  };
}
export function describe(b: Board, ids: string[], plain = false) {
  const { cards, links } = subBoard(b, ids);
  const lines = cards.map((c) => {
    const grouped =
      c.kind === "frame"
        ? cards
            .filter((d) => d !== c && contains(c, d))
            .map((d) => tag(b, d.id))
            .join(", ")
        : "";
    const label = kindName(c)[t("zh", "en") === "en" ? 1 : 0];
    return [
      tag(b, c.id) + " · " + label,
      c.ref?.name,
      c.text,
      grouped && t("框内 ", "Contains ") + grouped,
    ]
      .filter(Boolean)
      .join(" · ");
  });
  lines.push(
    ...links.map((l) => [arrow(b, l), l.text].filter(Boolean).join(" · ")),
  );
  if (plain) return lines.join("\n");
  return lines
    .map((s) =>
      s
        .split("\n")
        .map((row) => "> " + row)
        .join("\n"),
    )
    .join("\n\n");
}
export function stack(cards: Card[]) {
  return [...cards].sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
}
export function endpoints(
  a: Rect & { oval?: boolean },
  b: Rect & { oval?: boolean },
) {
  const dx = b.x + b.w / 2 - a.x - a.w / 2,
    dy = b.y + b.h / 2 - a.y - a.h / 2;
  const edge = (c: Rect & { oval?: boolean }, d: number) => {
    const x = (Math.abs(dx) * 2) / c.w,
      y = (Math.abs(dy) * 2) / c.h;
    const k =
      d / Math.max(c.oval ? Math.hypot(x, y) : Math.max(x, y), 0.000001);
    return { x: c.x + c.w / 2 + dx * k, y: c.y + c.h / 2 + dy * k };
  };
  const start = edge(a, 1),
    end = edge(b, -1);
  return {
    start,
    end,
    middle: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
  };
}
export function newCard(
  kind: Card["kind"],
  p: Point,
  text = "",
  ref?: Card["ref"],
): Card {
  const w = kind === "frame" ? 490 : kind === "photo" ? 266 : 216,
    h = kind === "frame" ? 320 : kind === "photo" ? 212 : 142;
  return {
    id: uid(),
    kind,
    x: p.x - w / 2,
    y: p.y - h / 2,
    w,
    h,
    paint: kind === "text" ? "sun" : kind === "frame" ? "mint" : "paper",
    text,
    ...(ref ? { ref } : {}),
  };
}
export function stroke(points: Point[]): Card {
  const { x, y, w, h } = bounds(points.map((p) => ({ ...p, w: 1, h: 1 })));
  return {
    ...newCard("ink", { x, y }),
    x: x - 4,
    y: y - 4,
    w: w + 8,
    h: h + 8,
    points: points.map((p) => ({ x: p.x - x + 4, y: p.y - y + 4 })),
  };
}

// Positions and distances are in board coordinates. The interaction layer
// converts the visual snap tolerance to these units at the current zoom.
import {
  bounds,
  contains,
  subBoard,
  uid,
  type Board,
  type Card,
  type Link,
  type Point,
  type Rect,
  type Shape,
  type Side,
} from "./board";

export function shapeOf(c: Card): Shape {
  return c.shape ?? (c.oval ? "ellipse" : "sticky");
}

export function cardStyle(c: Card) {
  const shape = shapeOf(c);
  const size = c.fontSize ?? (shape === "label" ? 18 : 14);
  const inset = shape === "diamond" ? 0.24 : shape === "ellipse" ? 0.16 : 0;
  const radius =
    shape === "round"
      ? Math.min(c.w, c.h) / 2
      : shape === "sticky"
        ? 10
        : shape === "rect"
          ? 3
          : 0;
  const padX = inset
    ? c.w * inset
    : shape === "label"
      ? 4
      : shape === "round"
        ? Math.max(12, radius * 0.4)
        : 12;
  const padY = inset ? c.h * inset : shape === "label" ? 3 : 10;
  return {
    size,
    weight: (c.bold ?? c.kind === "frame") ? 600 : 400,
    align: c.align ?? (shape === "sticky" ? "left" : "center"),
    lineHeight: size * 1.5,
    padX,
    padY,
    radius,
  } as const;
}

export type Guide = { x1: number; y1: number; x2: number; y2: number };
const center = (r: Rect) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
export function snap(moving: Rect, others: Rect[], tolerance: number) {
  function best(axis: "x" | "y") {
    const cross = axis === "x" ? "y" : "x";
    const size = axis === "x" ? "w" : "h";
    let target: Rect | undefined;
    let delta = 0,
      offset = 0,
      separation = Infinity;
    for (const other of others) {
      for (const [p, q] of [
        [0.5, 0.5],
        [0, 0],
        [1, 1],
        [0, 1],
        [1, 0],
      ]) {
        const amount = p * moving[size];
        const d = other[axis] + q * other[size] - (moving[axis] + amount);
        if (Math.abs(d) > tolerance) continue;
        const dist = Math.abs(center(other)[cross] - center(moving)[cross]);
        if (
          !target ||
          Math.abs(d) < Math.abs(delta) ||
          (Math.abs(d) === Math.abs(delta) && dist < separation)
        ) {
          target = other;
          delta = d;
          offset = amount;
          separation = dist;
        }
      }
    }
    return { target, delta, offset };
  }
  const horizontal = best("x"),
    vertical = best("y");
  const dx = horizontal.delta,
    dy = vertical.delta;
  const guides: Guide[] = [];
  if (horizontal.target) {
    const r = horizontal.target,
      x = moving.x + dx + horizontal.offset;
    guides.push({
      x1: x,
      x2: x,
      y1: Math.min(r.y, moving.y + dy),
      y2: Math.max(r.y + r.h, moving.y + dy + moving.h),
    });
  }
  if (vertical.target) {
    const r = vertical.target,
      y = moving.y + dy + vertical.offset;
    guides.push({
      x1: Math.min(r.x, moving.x + dx),
      x2: Math.max(r.x + r.w, moving.x + dx + moving.w),
      y1: y,
      y2: y,
    });
  }
  return { dx, dy, guides };
}

export type Arrange =
  | "left"
  | "center"
  | "right"
  | "top"
  | "middle"
  | "bottom"
  | "distributeX"
  | "distributeY";
export function arrange(board: Board, ids: string[], mode: Arrange): Board {
  const selected = board.cards.filter((c) => ids.includes(c.id));
  // Treat selected frames and their contents as one unit, even after Select all.
  const parents = selected
    .filter((c) => c.kind === "frame")
    .sort((a, b) => b.w * b.h - a.w * a.h);
  const owner = new Map<string, string>();
  for (const c of board.cards) {
    const frame = parents.find((f) => contains(f, c));
    if (frame && frame !== c) owner.set(c.id, frame.id);
  }
  const items = selected.filter((c) => !owner.has(c.id));
  const distribute = mode === "distributeX" || mode === "distributeY";
  if (items.length < (distribute ? 3 : 2)) return board;
  const axis = ["left", "center", "right", "distributeX"].includes(mode)
    ? "x"
    : "y";
  const dim = axis === "x" ? "w" : "h";
  const area = bounds(items);
  const moves = new Map<string, number>();
  if (distribute) {
    items.sort((a, b) => center(a)[axis] - center(b)[axis]);
    const first = items[0],
      last = items[items.length - 1];
    const span = last[axis] + last[dim] - first[axis];
    const spacing =
      (span - items.reduce((sum, c) => sum + c[dim], 0)) / (items.length - 1);
    let cursor = first[axis] + first[dim] + spacing;
    for (const c of items.slice(1, -1)) {
      moves.set(c.id, cursor - c[axis]);
      cursor += c[dim] + spacing;
    }
  } else {
    const ratio =
      mode === "center" || mode === "middle"
        ? 0.5
        : mode === "right" || mode === "bottom"
          ? 1
          : 0;
    for (const c of items)
      moves.set(c.id, area[axis] + ratio * (area[dim] - c[dim]) - c[axis]);
  }
  return {
    ...board,
    cards: board.cards.map((c) => {
      const shift = moves.get(owner.get(c.id) ?? c.id);
      return shift ? { ...c, [axis]: c[axis] + shift } : c;
    }),
  };
}

export function duplicate(
  board: Board,
  ids: string[],
  offset: Point = { x: 24, y: 24 },
) {
  const selection = subBoard(board, ids);
  const keys = new Map(selection.cards.map((c) => [c.id, uid()]));
  const copies = selection.cards.map((c) => ({
    ...c,
    id: keys.get(c.id)!,
    x: c.x + offset.x,
    y: c.y + offset.y,
  }));
  const edges = selection.links.map((l) => ({
    ...l,
    id: uid(),
    from: keys.get(l.from)!,
    to: keys.get(l.to)!,
  }));
  return {
    board: {
      ...board,
      cards: [...board.cards, ...copies],
      links: [...board.links, ...edges],
    },
    // A frame pasted on top of another frame can enclose the old children.
    // Keep the exact subgraph for paste, without a spatial selection pass.
    added: { ...board, cards: copies, links: edges },
    ids: copies.map((c) => c.id),
  };
}

const normals: Record<Side, Point> = {
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
  top: { x: 0, y: -1 },
  bottom: { x: 0, y: 1 },
};
export function anchor(c: Rect, side: Side): Point {
  const d = normals[side];
  return { x: c.x + (c.w * (1 + d.x)) / 2, y: c.y + (c.h * (1 + d.y)) / 2 };
}

const plus = (p: Point, n: Point, k: number): Point => ({
  x: p.x + n.x * k,
  y: p.y + n.y * k,
});
const lerp = (a: Point, b: Point, t = 0.5) => ({
  x: a.x * (1 - t) + b.x * t,
  y: a.y * (1 - t) + b.y * t,
});
const angle = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const xy = (p: Point) => p.x + " " + p.y;
const box = (points: Point[]) =>
  bounds(points.map((p) => ({ ...p, w: 0, h: 0 })));

// Intersect a ray from the centre with the true outline. Fixed ports use
// anchor() instead, so rotating or dragging a neighbour cannot swap sides.
function perimeter(c: Card, toward: Point, fallback: Side) {
  const p = center(c),
    d = distance(p, toward);
  if (!d) return anchor(c, fallback);
  const n = { x: (toward.x - p.x) / d, y: (toward.y - p.y) / d };
  const u = (Math.abs(n.x) * 2) / c.w,
    v = (Math.abs(n.y) * 2) / c.h;
  const shape = shapeOf(c);
  if (shape === "ellipse") return plus(p, n, 1 / Math.hypot(u, v));
  if (shape === "diamond") return plus(p, n, 1 / (u + v));
  const k = 1 / Math.max(u, v);
  const r = Math.min(c.w / 2, c.h / 2, cardStyle(c).radius);
  const corner = { x: c.w / 2 - r, y: c.h / 2 - r };
  if (!r || Math.abs(n.x) * k <= corner.x || Math.abs(n.y) * k <= corner.y)
    return plus(p, n, k);
  const proj = Math.abs(n.x) * corner.x + Math.abs(n.y) * corner.y;
  const cross = Math.abs(n.x) * corner.y - Math.abs(n.y) * corner.x;
  return plus(p, n, proj + Math.sqrt(Math.max(0, r * r - cross * cross)));
}

function nearestSides(a: Rect, b: Rect): [Side, Side] {
  const dx = center(b).x - center(a).x,
    dy = center(b).y - center(a).y;
  const gapX = Math.abs(dx) - (a.w + b.w) / 2,
    gapY = Math.abs(dy) - (a.h + b.h) / 2;
  if (gapX < 0 && gapY < 0)
    return Math.abs(dx) >= Math.abs(dy) ? ["top", "top"] : ["right", "right"];
  if (gapX >= gapY) return dx >= 0 ? ["right", "left"] : ["left", "right"];
  return dy >= 0 ? ["bottom", "top"] : ["top", "bottom"];
}

function simplify(points: Point[]) {
  const result: Point[] = [];
  for (const p of points) {
    const a = result.at(-2),
      b = result.at(-1);
    if (b && b.x === p.x && b.y === p.y) continue;
    if (
      a &&
      b &&
      ((a.x === b.x && b.x === p.x) || (a.y === b.y && b.y === p.y)) &&
      (p.x - b.x) * (b.x - a.x) + (p.y - b.y) * (b.y - a.y) >= 0
    )
      result.pop();
    result.push(p);
  }
  return result;
}
const expand = (r: Rect, g: number): Rect => ({
  x: r.x - g,
  y: r.y - g,
  w: r.w + g * 2,
  h: r.h + g * 2,
});
function crosses(p: Point, q: Point, r: Rect) {
  return (
    Math.max(p.x, q.x) > r.x &&
    Math.min(p.x, q.x) < r.x + r.w &&
    Math.max(p.y, q.y) > r.y &&
    Math.min(p.y, q.y) < r.y + r.h
  );
}
function elbow(
  a: Card,
  b: Card,
  start: Point,
  end: Point,
  from: Side,
  to: Side,
  obstacles: Card[],
) {
  const d = normals[from],
    e = normals[to];
  const axis = d.x !== 0 ? "x" : "y";
  const facing =
    d[axis] === -e[axis] && (end[axis] - start[axis]) * d[axis] > 0;
  const lead = facing
    ? Math.min(20, Math.abs(end[axis] - start[axis]) / 2)
    : 20;
  const p = plus(start, d, lead),
    q = plus(end, e, lead);
  const blocks = [
    expand(a, Math.min(9, lead * 0.7)),
    expand(b, Math.min(9, lead * 0.7)),
  ];
  for (const c of obstacles) {
    if (
      c.kind === "frame" ||
      c.kind === "ink" ||
      c.id === a.id ||
      c.id === b.id
    )
      continue;
    blocks.push(expand(c, 10));
  }
  // Prefer balanced doglegs. If one hits a node, try both outside lanes
  // of the blocking rectangles. Limit the search during pointer movement.
  let best: Point[] = [];
  let min = Infinity;
  const blocked = new Set<Rect>();
  function consider(...via: Point[]) {
    const inner = simplify([p, ...via, q]);
    const points = simplify([start, ...inner, end]);
    let cost = points.length * 18;
    for (let i = 1; i < points.length; i++)
      cost += distance(points[i - 1], points[i]);
    if (cost >= min) return;
    let hits = 0;
    for (const r of blocks) {
      for (let i = 1; i < inner.length; i++) {
        if (crosses(inner[i - 1], inner[i], r)) {
          blocked.add(r);
          hits += r === blocks[0] || r === blocks[1] ? 10 : 1;
          break;
        }
      }
    }
    cost += hits * 1e9;
    if (cost < min) {
      best = points;
      min = cost;
    }
  }
  const laneX = (x: number) => consider({ x, y: p.y }, { x, y: q.y });
  const laneY = (y: number) => consider({ x: p.x, y }, { x: q.x, y });
  const mid = lerp(p, q);
  if (d.x) laneX(mid.x);
  else laneY(mid.y);
  consider({ x: q.x, y: p.y });
  consider({ x: p.x, y: q.y });
  if (d.x) laneY(mid.y);
  else laneX(mid.x);
  if (min < 1e9) return best;
  for (let n = 0; n < 4; n++) {
    const count = blocked.size;
    const r = bounds([...blocked]);
    laneX(r.x);
    laneX(r.x + r.w);
    laneY(r.y);
    laneY(r.y + r.h);
    if (min < 1e9 || count === blocked.size) break;
  }
  if (min >= 1e9) {
    // Staggered blockers may need turns on both axes.
    const r = bounds([...blocked, box([p, q])]);
    for (const x of [r.x - 12, r.x + r.w + 12])
      for (const y of [r.y - 12, r.y + r.h + 12]) {
        consider({ x, y: p.y }, { x, y }, { x: q.x, y });
        consider({ x: p.x, y }, { x, y }, { x, y: q.y });
      }
  }
  return best;
}
function halfway(points: Point[]) {
  const lengths = points.slice(1).map((p, i) => distance(points[i], p));
  let left = lengths.reduce((sum, x) => sum + x, 0) / 2;
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i])
      return lerp(points[i], points[i + 1], left / lengths[i]);
    left -= lengths[i];
  }
  return points[0];
}
export type Route = {
  path: string;
  start: Point;
  end: Point;
  middle: Point;
  startAngle: number;
  endAngle: number;
  bounds: Rect;
};
export function routeLink(
  a: Card,
  b: Card,
  l: Partial<Link>,
  obstacles: Card[] = [],
): Route {
  const [aSide, bSide] = nearestSides(a, b);
  const from = l.fromSide ?? aSide,
    to = l.toSide ?? bSide;
  let start = anchor(a, from),
    end = anchor(b, to);
  if (l.bend) {
    const mid=lerp(center(a),center(b),.5);
    const middle={x:mid.x+l.bend.x,y:mid.y+l.bend.y};
    if(!l.fromSide)start=perimeter(a,middle,"right");
    if(!l.toSide)end=perimeter(b,middle,"left");
    const points=[start,middle,end];
    return {start,end,middle,path:"M"+points.map(xy).join(" L"),startAngle:angle(middle,start),endAngle:angle(middle,end),bounds:box(points)};
  }
  if (l.route === "curve") {
    const pull = Math.min(240, Math.max(30, distance(start, end) * 0.42));
    const p = plus(start, normals[from], pull),
      q = plus(end, normals[to], pull);
    const middle = lerp(lerp(start, end), lerp(p, q), 0.75);
    return {
      start,
      end,
      middle,
      path: "M" + xy(start) + " C" + xy(p) + " " + xy(q) + " " + xy(end),
      startAngle: angle(p, start),
      endAngle: angle(q, end),
      bounds: box([start, end, p, q]),
    };
  }
  let points: Point[];
  if (l.route === "elbow")
    points = elbow(a, b, start, end, from, to, obstacles);
  else {
    if (!l.fromSide) start = perimeter(a, l.toSide ? end : center(b), "right");
    if (!l.toSide) end = perimeter(b, l.fromSide ? start : center(a), "left");
    points = [start, end];
  }
  return {
    start,
    end,
    path: "M" + points.map(xy).join(" L"),
    middle: halfway(points),
    startAngle: angle(points[1] ?? end, start),
    endAngle: angle(points.at(-2) ?? start, end),
    bounds: box(points),
  };
}

import {
  bounds,
  stack,
  type Board,
  type Card,
  type Paint,
  type Link,
  type Point,
} from "./board";
import { cardStyle, routeLink, shapeOf, type Route } from "./geometry";
import { translate as t } from "../i18n";

export const tint: Record<Paint, string> = {
  paper: "#fff",
  mint: "#dcf2e7",
  sun: "#fff2d2",
  sky: "#ddeafa",
  rose: "#fee5e2",
};
const darkText = "#243229";
const accent = "#406d56";
type Context = CanvasRenderingContext2D;

// Cap line formation at the number that fits the card. A pasted long article
// should not freeze export or squeeze thousands of words into the preview.
function wrap(ctx: Context, text: string, width: number, limit: number) {
  const lines: string[] = [];
  for (const para of text.split("\n", limit + 1)) {
    let row = "";
    for (const ch of para) {
      if (row && ctx.measureText(row + ch).width > width) {
        lines.push(row);
        if (lines.length >= limit) return lines;
        row = "";
      }
      row += ch;
    }
    lines.push(row);
    if (lines.length >= limit) break;
  }
  return lines;
}
function ellipsis(ctx: Context, text: string, width: number) {
  if (ctx.measureText(text).width <= width) return text;
  let result = "";
  for (const ch of text) {
    if (ctx.measureText(result + ch + "…").width > width) break;
    result += ch;
  }
  return result + "…";
}
function paintCard(
  ctx: Context,
  c: Card,
  photos: Map<string, HTMLImageElement>,
) {
  const { w, h } = c;
  ctx.save();
  ctx.translate(c.x, c.y);
  if (c.kind === "ink") {
    ctx.lineWidth = 3;
    ctx.strokeStyle = darkText;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    c.points?.forEach((p) => ctx.lineTo(p.x, p.y));
    ctx.stroke();
    ctx.restore();
    return;
  }
  const frame = c.kind === "frame",
    shape = shapeOf(c);
  const { align, size, lineHeight, weight, padX, padY, radius } = cardStyle(c);
  const border = c.border ?? (frame ? "dash" : "solid");
  ctx.beginPath();
  if (shape === "ellipse")
    ctx.ellipse(w / 2, h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
  else if (shape === "diamond") {
    ctx.moveTo(w / 2, 0);
    ctx.lineTo(w, h / 2);
    ctx.lineTo(w / 2, h);
    ctx.lineTo(0, h / 2);
    ctx.closePath();
  } else ctx.roundRect(0, 0, w, h, radius);
  if (shape !== "label") {
    ctx.fillStyle = tint[c.paint];
    if (frame) ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.globalAlpha = 1;
    if (border !== "none") {
      ctx.strokeStyle = shape === "sticky" ? "#abbcaf" : "#769583";
      ctx.lineWidth = shape === "sticky" ? 1 : 1.5;
      if (border === "dash") ctx.setLineDash([6, 4]);
      ctx.stroke();
    }
  }
  ctx.clip();
  const width = Math.max(1, w - 2 * padX);
  const bottom = h - padY;
  let top = padY;
  ctx.textBaseline = "middle";
  if (c.ref) {
    ctx.fillStyle = accent;
    ctx.font = "12px system-ui";
    ctx.fillText(ellipsis(ctx, c.ref.name, width), padX, top + 9);
    top += 24;
  }
  if (c.kind === "photo") {
    const image = photos.get(c.id);
    if (!image?.naturalWidth || !image.naturalHeight)
      throw Error(
        t(
          "图片尚未加载或已移除。请检查引用。",
          "Photo missing or loading. Check its source.",
        ),
      );
    const height = Math.max(1, bottom - top - (c.text ? lineHeight + 6 : 0));
    const scale = Math.min(
      width / image.naturalWidth,
      height / image.naturalHeight,
    );
    const iw = image.naturalWidth * scale,
      ih = image.naturalHeight * scale;
    ctx.drawImage(image, (w - iw) / 2, top + (height - ih) / 2, iw, ih);
    top += height + 6;
  }
  ctx.fillStyle = darkText;
  ctx.font = weight + " " + size + "px system-ui";
  ctx.textAlign = align;
  const limit = frame
    ? 1
    : Math.max(1, Math.floor((bottom - top) / lineHeight));
  const lines = wrap(ctx, c.text, width, limit);
  const x = align === "center" ? w / 2 : align === "right" ? w - padX : padX;
  if (shape !== "sticky")
    top = Math.max(0, (h - lineHeight * lines.length) / 2);
  lines.forEach((row, i) => ctx.fillText(row, x, top + (i + 0.5) * lineHeight));
  ctx.restore();
}

function arrow(ctx: Context, p: Point, angle: number) {
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(-10, -5);
  ctx.lineTo(0, 0);
  ctx.lineTo(-10, 5);
  ctx.fill();
  ctx.restore();
}
function paintLink(ctx: Context, l: Link, r: Route) {
  ctx.save();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.8;
  ctx.lineJoin = "round";
  if (l.dashed) ctx.setLineDash([7, 5]);
  ctx.stroke(new Path2D(r.path));
  ctx.setLineDash([]);
  ctx.fillStyle = accent;
  if (l.arrow !== "none") arrow(ctx, r.end, r.endAngle);
  if (l.arrow === "both") arrow(ctx, r.start, r.startAngle);
  ctx.restore();
}

function paintLabel(ctx: Context, text: string, p: Point) {
  ctx.save();
  ctx.font = "12px system-ui";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const label = ellipsis(ctx, text, 146);
  const width = ctx.measureText(label).width + 14;
  ctx.beginPath();
  ctx.roundRect(p.x - width / 2, p.y - 10, width, 20, 7);
  ctx.fillStyle = "#fff";
  ctx.fill();
  ctx.strokeStyle = "#d0ddd2";
  ctx.stroke();
  ctx.fillStyle = accent;
  ctx.fillText(label, p.x, p.y);
  ctx.restore();
}

// Export only the approved subgraph. In particular, a path's detours must
// not disclose the positions of other cards omitted from the selection.
export function snapshot(
  _board: Board,
  selected: Board,
  photos: Map<string, HTMLImageElement>,
  vision: boolean,
) {
  const nodes = new Map(selected.cards.map((c) => [c.id, c]));
  const links = selected.links.map((l) => ({
    l,
    r: routeLink(nodes.get(l.from)!, nodes.get(l.to)!, l, selected.cards),
  }));
  const area = bounds([
    ...selected.cards,
    ...links.map(({ r }) => r.bounds),
    ...links
      .filter(({ l }) => l.text)
      .map(({ r }) => ({
        x: r.middle.x - 80,
        y: r.middle.y - 10,
        w: 160,
        h: 20,
      })),
  ]);
  const size = vision ? 2048 : 4096;
  const scale = Math.min(2, size / Math.max(area.w + 64, area.h + 64));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((area.w + 64) * scale);
  canvas.height = Math.ceil((area.h + 64) * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx || scale < 0.12)
    throw Error(
      t("画面过大，请缩小选区。", "Canvas too large. Select a smaller area."),
    );
  ctx.fillStyle = "#fbfaf7";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(32 - area.x, 32 - area.y);
  const paint = (c: Card) => paintCard(ctx, c, photos);
  const sorted = stack(selected.cards);
  sorted.filter((c) => c.kind === "frame").forEach(paint);
  links.forEach(({ l, r }) => paintLink(ctx, l, r));
  links.forEach(({ l, r }) => {
    if (l.text) paintLabel(ctx, l.text, r.middle);
  });
  sorted.filter((c) => c.kind !== "frame").forEach(paint);
  return vision
    ? canvas.toDataURL("image/jpeg", 0.9)
    : canvas.toDataURL("image/png");
}

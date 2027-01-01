import { parseMarkdown, type MarkdownNode } from "../content/blocks";
import { translate as t } from "../i18n";

export type Clipping = { text: string; credit?: string };

// Export only visible prose. No rendered DOM, remote fonts, embedded media,
// metadata, HTML attributes, task records or link destinations are sampled.
function prose(n: MarkdownNode): string {
  switch (n.type) {
    case "text":
      return n.value ?? "";
    case "break":
      return "\n";
    case "emphasis":
    case "strong":
    case "delete":
    case "heading":
    case "paragraph":
    case "blockquote":
    case "list":
    case "listItem":
      return (n.children ?? [])
        .map(prose)
        .join(["blockquote", "list", "listItem"].includes(n.type) ? "\n" : "");
    default:
      return "";
  }
}
function plain(value: string) {
  return (
    value
      .normalize("NFC")
      .replace(
        /[\u0000-\u0009\u000b-\u001f\u007f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g,
        "",
      )
      .replace(/\[\[.*?\]\]/g, "")
      .replace(/(?:file|inkstone[\w-]*|asset|tauri|https?|app|data):\S*/gi, "")
      .replace(/(?:^|\s)(?:\S*[%]2[fF]|\S*[%]5[cC])\S*/g, " ")
      // Omit text after a path separator up to a sentence boundary. This
      // deliberately covers spaces in unquoted file names and relative paths.
      .replace(/[^，。；！、\n]+/g, (phrase) => {
        const slash = phrase.search(/[\\/]/);
        if (slash < 0) return phrase;
        const prefix = phrase.slice(0, slash);
        return prefix.slice(
          0,
          Math.max(prefix.lastIndexOf(" "), prefix.lastIndexOf("：")) + 1,
        );
      })
      .replace(
        /^.*(?:批注|私密|私人备注|我的想法|private note|annotation)\s*[:：].*$/gim,
        "",
      )
      .replace(/[ \t]+/g, " ")
      .trim()
  );
}
export function clippings(input: string, card = false): Clipping[] {
  if (input.length > 300000)
    throw Error(
      t(
        "文档较长，请选取需要分享的段落。",
        "Select a passage from this long note.",
      ),
    );
  let source = input.replace(/\r\n?/g, "\n").replace(/^\ufeff/, "");
  if (/^(?:---|\+\+\+)\s*\n/.test(source)) {
    const end = source.indexOf("\n" + source.slice(0, 3) + "\n");
    if (end < 0) return [];
    source = source.slice(end + 5);
  }
  source = source.replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const nodes = parseMarkdown(source).children ?? [];
  const rows: Clipping[] = [];
  let afterCredit = false;
  const raw = (node: MarkdownNode) =>
    source.slice(node.position.start.offset, node.position.end.offset);
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.type === "heading" && !card)
      afterCredit = /批注|私密|我的想法|私人备注|private note|annotation/i.test(
        prose(node),
      );
    if (card && node.type !== "blockquote") continue;
    const next = nodes[i + 1];
    const credit =
      node.type === "blockquote" &&
      next &&
      next.type === "paragraph" &&
      /inkstone-source:/i.test(raw(next))
        ? raw(next)
        : "";
    if (credit) {
      // A card contains its own title, the quote, an internal source link,
      // and a free-form *private* thought. Only the quote may be selected.
      const text = plain(prose(node));
      const name = credit.match(/《([^》]+)》(?: (?:／|·) ([^·\n]+))?/);
      const title = name ? plain(name[1]) : "";
      const chapter = name ? plain(name[2] ?? "") : "";
      if (text)
        rows.push({
          text,
          credit: title
            ? "《" + title + "》" + (chapter ? " · " + chapter : "")
            : undefined,
        });
      afterCredit = true;
      i++;
      if (card) break;
      continue;
    }
    if (afterCredit || /<[^>]+>/i.test(raw(node))) continue;
    const text = plain(prose(node));
    if (text) rows.push({ text });
    if (card && rows.length) break;
  }
  return rows;
}
export function markdownClips(rows: Clipping[], credits: boolean) {
  const escape = (s: string) =>
    s
      .replace(/[\\\x60*_\[\]{}#|<>!~$&]/g, "\\$&")
      .replace(/^(\s*)([-+]|\d+[.)]) /gm, "$1\\$2 ");
  return (
    rows
      .map(
        (row) =>
          escape(row.text)
            .split("\n")
            .map((line) => "> " + line)
            .join("\n") +
          (credits && row.credit ? "\n\n" + escape(row.credit) : ""),
      )
      .join("\n\n") + "\n"
  );
}
export function paintClips(rows: Clipping[], credits: boolean): string {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx)
    throw Error(
      t("长图暂不可用，请改用 Markdown。", "Image unavailable. Try Markdown."),
    );
  const tooLong = t(
    "内容超出长图尺寸，请减少选段或导出 Markdown。",
    "Too long for one image. Select fewer passages or use Markdown.",
  );
  const width = 1080,
    left = 90,
    right = 90;
  const body = "34px system-ui, sans-serif",
    small = "26px system-ui, sans-serif";
  const lines: { text: string; y: number; muted: boolean }[] = [];
  let y = 90;
  const segmenter =
    typeof Intl.Segmenter === "function"
      ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
      : null;
  function draw(text: string, muted: boolean) {
    const pen = ctx!;
    pen.font = muted ? small : body;
    const lineHeight = muted ? 45 : 60;
    if (text.length > 16000) throw Error(tooLong);
    for (const para of text.split("\n")) {
      let line = "";
      const flush = () => {
        lines.push({ text: line, y, muted });
        line = "";
        y += lineHeight;
        if (y + 90 > 8192) throw Error(tooLong);
      };
      for (const ch of segmenter
        ? Array.from(segmenter.segment(para), (item) => item.segment)
        : Array.from(para)) {
        if (
          line &&
          !/^[，。；？！、》”’：）…]/.test(ch) &&
          pen.measureText(line + ch).width > width - left - right
        )
          flush();
        line += ch;
      }
      flush();
    }
  }
  rows.forEach((row, i) => {
    if (i) y += 44;
    draw(row.text, false);
    if (credits && row.credit) {
      y += 10;
      draw(row.credit, true);
    }
  });
  canvas.width = width;
  canvas.height = y + 90;
  ctx.fillStyle = "#FAF9F5";
  ctx.fillRect(0, 0, width, canvas.height);
  ctx.fillStyle = "#497563";
  ctx.fillRect(left, 50, 54, 5);
  ctx.textBaseline = "top";
  for (const l of lines) {
    ctx.fillStyle = l.muted ? "#497563" : "#222A27";
    ctx.font = l.muted ? small : body;
    ctx.fillText(l.text, left, l.y, width - left - right);
  }
  const uri = canvas.toDataURL("image/png");
  if (!uri.startsWith("data:image/png;base64,") || uri.length > 13981030)
    throw Error(tooLong);
  return uri;
}

import { headingOutline } from "./blocks";
import { readMarkdownMind } from "./markdownMind";
import { positionedMind } from "./mindPositions";
import type { CanvasNode } from "./editableMind";
import { translate as t } from "../i18n";

export interface Origin {
  line: number;
  excerpt: string;
}
export interface SourceMap {
  documentId: string;
  items: Map<string, Origin>;
}

export function plainLabel(text: string) {
  return text
    .replace(/[\r\n]+/g, " ")
    .trim()
    .replace(/[\\`*_\[\]<>#|&~.:@!=+\-]/g, "\\$&");
}

export function noteLink(path: string, target: string, label: string) {
  const base = path.split("/").slice(0, -1);
  const dest = target.split("/");
  while (base.length && base[0] === dest[0]) {
    base.shift();
    dest.shift();
  }
  const safe = dest
    .map((s) =>
      encodeURIComponent(s).replace(/\(/g, "%28").replace(/\)/g, "%29"),
    )
    .join("/");
  return `[${plainLabel(label)}](${"../".repeat(base.length)}${safe})`;
}

export function splitOrigin(source: string): {
  body: string;
  references?: SourceMap;
} {
  const marker = /^<!-- inkstone-mind-origin:v1 (.+) -->\r?\n/.exec(source);
  if (marker) {
    try {
      const [documentId, rows] = JSON.parse(marker[1]);
      if (
        typeof documentId !== "string" ||
        !Array.isArray(rows) ||
        rows.length > 500
      )
        throw Error();
      const items = new Map<string, Origin>();
      for (const row of rows) {
        const [key, line, excerpt] = row;
        if (
          typeof key !== "string" ||
          !Number.isSafeInteger(line) ||
          line < 0 ||
          typeof excerpt !== "string"
        )
          throw Error();
        items.set(key, { line, excerpt });
      }
      return {
        body: source.slice(marker[0].length),
        references: { documentId, items },
      };
    } catch {
      /* Keep unknown or damaged comments unchanged in source. */
    }
  }
  return { body: source };
}
export function withOrigin(body: string, refs?: SourceMap) {
  if (!refs?.items.size) return body;
  const meta = JSON.stringify([
    refs.documentId,
    Array.from(refs.items, ([key, o]) => [key, o.line, o.excerpt]),
  ])
    .replace(/-/g, "\\u002d")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");
  return `<!-- inkstone-mind-origin:v1 ${meta} -->\n${body}`;
}
export function locateOrigin(lines: string[], origin: Origin) {
  if (origin.line && lines[origin.line - 1] === origin.excerpt)
    return origin.line;
  const indices = lines.flatMap((s, i) =>
    s === origin.excerpt ? [i + 1] : [],
  );
  return indices.length === 1 ? indices[0] : undefined;
}

export function materialForMap(source: string, selection: string) {
  const lines = source.split(/\r?\n/);
  const selected = selection
    .trim()
    .split(/\r?\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (selected.length > 0) {
    if (selected.length > 499)
      throw Error(
        t("请将选段缩短到 499 行以内。", "Select at most 499 lines."),
      );
    return selected.map((raw) => {
      const line = lines.findIndex((s) => s.includes(raw));
      const precise =
        line >= 0 && !lines.slice(line + 1).some((s) => s.includes(raw));
      return {
        line: precise ? line + 1 : 0,
        excerpt: precise ? lines[line] : raw,
        label: raw,
        depth: 1,
      };
    });
  }
  const headings = headingOutline(source);
  if (headings.length > 499)
    throw Error(
      t(
        "标题超过 499 个，请选择一部分正文。",
        "More than 499 headings. Select a smaller passage.",
      ),
    );
  return headings
    .filter((h) => h.label.trim())
    .map((h) => ({ ...h, excerpt: lines[h.line - 1] }));
}
export function makeMap(
  title: string,
  documentId: string,
  rows: ReturnType<typeof materialForMap>,
) {
  if (!rows.length || rows.length > 499)
    throw Error(
      t("请先选择一段正文或添加标题。", "Select text or add headings first."),
    );
  let body = "# " + plainLabel(title) + "\n\n";
  const levels: number[] = [];
  for (const row of rows) {
    while (levels.length && levels.at(-1)! >= row.depth) levels.pop();
    body +=
      "  ".repeat(levels.length) +
      "- " +
      plainLabel(Array.from(row.label).slice(0, 100).join("")) +
      "\n";
    levels.push(row.depth);
  }
  const items = new Map<string, Origin>();
  const tree = positionedMind(readMarkdownMind(body, title), new Map());
  let count = 0;
  const visit = (node: CanvasNode) => {
    if (node !== tree) items.set(node.positionKey!, rows[count++]);
    node.children.forEach(visit);
  };
  visit(tree);
  if (count !== rows.length)
    throw Error(
      t("段落结构较复杂，请重新选取。", "Choose a simpler selection."),
    );
  const result = withOrigin(body, { documentId, items });
  if (result.length > 280000)
    throw Error(
      t("内容过长，请减少选段。", "This map is too large. Select less text."),
    );
  return result;
}

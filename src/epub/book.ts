import { invoke } from "../platform/ipc";
import { translate as t } from "../i18n";

export type Summary = {
  id: string;
  title: string;
  author: string;
  chapter: number;
  chapterTitle: string;
  chapters: number;
  progress: number;
  opened?: number;
  offShelf?: boolean;
  imported: boolean;
};
export type Opened = {
  id: string;
  container: string;
  notes: string;
  revision: number;
  imported: boolean;
};
export type Entry = { name: string; title: string; depth: number };
export type Block = {
  text: string;
  heading: boolean;
  anchor: string[];
  links: { title: string; href: string }[];
  image?: string;
};
export type Book = {
  id: string;
  title: string;
  author: string;
  entries: Entry[];
  images: Set<string>;
  cover?: string;
};
export type Mark = {
  id: string;
  chapter: number;
  name: string;
  chapterTitle: string;
  para: number;
  start: number;
  text: string;
  thought: string;
  before: string;
  after: string;
  card?: boolean;
};
export type Notes = {
  marks: Mark[];
  chapter: number;
  para: number;
  size: number;
  spacing: number;
  width: number;
  bookmarks: number[];
  draft?: Mark;
  writing?: string;
  finished?: boolean;
};
const defaults = (): Notes => ({
  marks: [],
  chapter: 0,
  para: 0,
  size: 19,
  spacing: 1.95,
  width: 36,
  bookmarks: [],
});
function invalid(): never {
  throw Error(
    t(
      "无法读取这本电子书，请检查 EPUB 内容。",
      "Unable to read this EPUB. Check its contents.",
    ),
  );
}
function isMark(m: Mark) {
  return (
    m &&
    [m.id, m.name, m.chapterTitle, m.text, m.thought, m.before, m.after].every(
      (v) => typeof v === "string",
    ) &&
    [m.start, m.chapter, m.para].every((n) => Number.isInteger(n) && n >= 0)
  );
}
export function restore(raw: string): Notes {
  if (!raw) return defaults();
  const o = JSON.parse(raw) as Notes;
  if (
    !o ||
    !Array.isArray(o.marks) ||
    !o.marks.every(isMark) ||
    !Array.isArray(o.bookmarks) ||
    !o.bookmarks.every(Number.isInteger) ||
    !Number.isInteger(o.chapter) ||
    !Number.isInteger(o.para) ||
    (o.draft && !isMark(o.draft)) ||
    (o.writing != null && typeof o.writing !== "string")
  )
    return invalid();
  return {
    ...o,
    size: o.size >= 14 && o.size <= 34 ? o.size : 19,
    spacing: o.spacing >= 1.4 && o.spacing <= 2.5 ? o.spacing : 1.95,
    width: o.width >= 25 && o.width <= 60 ? o.width : 36,
  };
}
export function internal(base: string, ref: string): string | undefined {
  if (!ref) return;
  const target = ref.split(/[?#]/)[0];
  if (!target) return base || undefined;
  if (target.startsWith("/") || target.length > 2048) return;
  const path = base.split("/");
  path.pop();
  try {
    for (const part of decodeURIComponent(target).split("/")) {
      if (part === ".") continue;
      if (part === "..") {
        if (!path.length) return;
        path.pop();
      } else if (!part || /[\u0000-\u001f\\:]/.test(part)) return;
      else path.push(part);
    }
  } catch {
    return;
  }
  return path.join("/") || undefined;
}
// This XML tree is never attached to the page. Render only the extracted text,
// ordinary headings, internal anchors and checked image bytes.
function xml(raw: string) {
  if (/<!ENTITY\b|<\?xml-stylesheet/i.test(raw)) return invalid();
  const source = raw
    .replace(/<!DOCTYPE\s+[^<>\[\]]*>/gi, "")
    .replace(/&nbsp;/g, "&#160;");
  if (/<!DOCTYPE/i.test(source)) return invalid();
  const tree = new DOMParser().parseFromString(source, "application/xml");
  if (nodes(tree, "parsererror").length) return invalid();
  return tree;
}
const nodes = (root: Document | Element, name: string) =>
  Array.from(root.getElementsByTagNameNS("*", name));
const text = (e: Element | undefined) =>
  e?.textContent?.replace(/\s+/g, " ").trim().slice(0, 300) || "";
const prop = (e: Element, property: string) =>
  e.getAttribute("properties")?.split(/\s+/).includes(property);
const resource = (id: string, name: string) =>
  invoke("epub_resource", { id, name, image: false });
export async function manifest(
  o: Opened,
  get = (name: string) => resource(o.id, name),
): Promise<Book> {
  const packageName = internal(
    "",
    nodes(xml(o.container), "rootfile")[0]?.getAttribute("full-path") || "",
  );
  if (!packageName) return invalid();
  const opf = xml(await get(packageName));
  const meta = nodes(opf, "meta");
  const spine = nodes(opf, "itemref");
  if (
    meta.some(
      (e) =>
        e.getAttribute("property") === "rendition:layout" &&
        text(e) === "pre-paginated",
    ) ||
    spine.some(
      (e) =>
        prop(e, "rendition:layout-pre-paginated") ||
        prop(e, "layout-pre-paginated"),
    )
  )
    throw Error(
      t(
        "暂不支持固定版式或混合版式电子书。请打开可重排版的 EPUB。",
        "Fixed and mixed layout books are not supported. Choose a reflowable EPUB.",
      ),
    );
  const items = nodes(opf, "item");
  const byId = new Map(items.map((el) => [el.getAttribute("id"), el]));
  const path = (e?: Element) =>
    internal(packageName, e?.getAttribute("href") || "");
  const images = new Set(
    items
      .filter((e) =>
        /^image\/(?:jpg|jpeg|gif|png|webp)$/i.test(
          e.getAttribute("media-type") || "",
        ),
      )
      .map((e) => path(e))
      .filter((p): p is string => !!p),
  );
  const cover = path(
    items.find((e) => prop(e, "cover-image")) ||
      byId.get(
        meta
          .find((m) => m.getAttribute("name") === "cover")
          ?.getAttribute("content") || "",
      ),
  );
  const titles = new Map<string, { title: string; depth: number }>();
  const toc = items.find((e) => prop(e, "nav"));
  const nav = path(
    toc ||
      items.find(
        (e) => e.getAttribute("media-type") === "application/x-dtbncx+xml",
      ),
  );
  if (nav)
    try {
      const tree = xml(await get(nav));
      const section =
        nodes(tree, "nav").find(
          (n) =>
            n.getAttribute("epub:type") === "toc" ||
            n.getAttribute("role") === "doc-toc",
        ) || tree;
      for (const link of nodes(section, toc ? "a" : "content")) {
        const key = internal(
          nav,
          link.getAttribute(toc ? "href" : "src") || "",
        );
        const title = toc
          ? text(link)
          : text(
              (link.parentElement && nodes(link.parentElement, "text")[0]) ||
                undefined,
            );
        let depth = -1;
        for (let p = link.parentElement; p; p = p.parentElement)
          if (["ol", "navPoint"].includes(p.localName)) depth++;
        if (key && title && !titles.has(key))
          titles.set(key, { title, depth: Math.max(0, Math.min(4, depth)) });
      }
    } catch {
      /* Some legacy NCX files are malformed. The spine still orders chapters. */
    }
  const entries: Entry[] = [];
  for (const ref of spine) {
    const item = byId.get(ref.getAttribute("idref")),
      name = path(item);
    if (!item || !name) return invalid();
    if (
      !["application/xhtml+xml", "text/html"].includes(
        item.getAttribute("media-type") || "",
      )
    )
      continue;
    entries.push({
      name,
      ...(titles.get(name) || {
        title: t("第 ", "Section ") + (entries.length + 1) + t(" 章", ""),
        depth: 0,
      }),
    });
  }
  if (!entries.length || entries.length > 5000) return invalid();
  return {
    id: o.id,
    title: text(nodes(opf, "title")[0]) || t("未命名电子书", "Untitled book"),
    author: text(nodes(opf, "creator")[0]),
    images,
    entries,
    cover: cover && images.has(cover) ? cover : undefined,
  };
}
export function chapter(raw: string, book: Book, index: number): Block[] {
  const dom = xml(raw),
    root = nodes(dom, "body")[0];
  if (!root) return invalid();
  const breaks = new Set(
    "p blockquote section div article li br pre tr dt dd h1 h2 h3 h4 h5 h6 aside figcaption".split(
      " ",
    ),
  );
  const blocks: Block[] = [];
  const fresh = (): Block => ({
    text: "",
    heading: false,
    links: [],
    anchor: [],
  });
  let current = fresh();
  const flush = () => {
    current.text = current.text.replace(/\s+/g, " ").trim();
    if (current.text || current.image) {
      blocks.push(current);
      current = fresh();
    }
    if (blocks.length > 25000) return invalid();
  };
  function walk(n: Node, depth: number) {
    if (depth > 120) return invalid();
    if (n.nodeType === 3 || n.nodeType === 4) {
      current.text += n.nodeValue;
      return;
    }
    if (n.nodeType !== 1) return;
    const el = n as Element,
      name = el.localName.toLowerCase();
    if (
      [
        "script",
        "style",
        "object",
        "iframe",
        "audio",
        "video",
        "form",
        "template",
        "rt",
        "noscript",
        "canvas",
      ].includes(name) ||
      el.hasAttribute("hidden")
    )
      return;
    if (breaks.has(name)) flush();
    if (el.id) current.anchor.push(el.id);
    if (name === "img" || name === "image") {
      flush();
      const image = internal(
        book.entries[index].name,
        el.getAttribute("src") ||
          el.getAttribute("xlink:href") ||
          el.getAttribute("href") ||
          "",
      );
      current.text = el.getAttribute("alt") || "";
      if (image && book.images.has(image)) current.image = image;
      flush();
      return;
    }
    if (name === "td" || name === "th") current.text += " ";
    if (name === "li") current.text += "• ";
    if (/^h[1-6]$/.test(name)) current.heading = true;
    if (name === "a") {
      const href = el.getAttribute("href");
      if (href && internal(book.entries[index].name, href))
        current.links.push({
          href,
          title: text(el).slice(0, 48) || t("注释", "Note"),
        });
    }
    for (const child of el.childNodes) walk(child, depth + 1);
    if (breaks.has(name)) flush();
  }
  walk(root, 0);
  flush();
  if (!blocks.length)
    blocks.push({
      ...fresh(),
      text: t(
        "此页无可读文字或支持的图片。",
        "No supported text or image on this page.",
      ),
    });
  return blocks;
}
export function chapters(book: Book) {
  const recent = new Map<number, Promise<Block[]>>();
  return (c: number) => {
    const cached = recent.get(c);
    if (cached) return cached;
    const loading = resource(book.id, book.entries[c].name)
      .then((raw) => chapter(raw, book, c))
      .catch((e) => {
        recent.delete(c);
        throw e;
      });
    recent.set(c, loading);
    if (recent.size > 5) recent.delete(recent.keys().next().value!);
    return loading;
  };
}
export function mark(
  book: Book,
  c: number,
  para: number,
  body: string,
  start: number,
  end: number,
): Mark {
  return {
    id: crypto.randomUUID(),
    name: book.entries[c].name,
    chapter: c,
    chapterTitle: book.entries[c].title,
    para,
    start,
    text: body.slice(start, end),
    before: body.slice(Math.max(0, start - 48), start),
    after: body.slice(end, end + 48),
    thought: "",
  };
}
export function locate(item: Mark, blocks: Block[]) {
  const body = blocks[item.para]?.text;
  const at = (s: string, start: number) =>
    s.slice(start, start + item.text.length) === item.text &&
    s.slice(Math.max(0, start - 48), start) === item.before &&
    s.slice(start + item.text.length, start + item.text.length + 48) ===
      item.after;
  if (body && at(body, item.start)) return item;
  let hit: Mark | undefined;
  if (!item.text) return;
  for (const [para, b] of blocks.entries()) {
    for (
      let start = b.text.indexOf(item.text);
      start >= 0;
      start = b.text.indexOf(item.text, start + 1)
    ) {
      if (!at(b.text, start)) continue;
      if (hit) return;
      hit = { ...item, para, start };
    }
  }
  return hit;
}
export function summary(
  book: Book,
  notes: Notes,
  parts: number,
  imported: boolean,
): Summary {
  const { chapter, para } = notes;
  return {
    id: book.id,
    title: book.title,
    author: book.author,
    chapter,
    chapterTitle: book.entries[chapter].title,
    chapters: book.entries.length,
    imported,
    progress: notes.finished
      ? 100
      : Math.min(
          99,
          Math.round(
            (100 * (chapter + para / Math.max(parts, 1))) / book.entries.length,
          ),
        ),
  };
}
export function plain(text: string) {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[&<>]/g, (c) =>
      c === "&" ? "&amp;" : c === "<" ? "&lt;" : "&gt;",
    )
    .replace(/([\\*_\x60#\[\]{}!|~])/g, "\\$1");
}
export function excerpt(
  book: Pick<Book, "id" | "title">,
  m: Mark,
  linked = false,
) {
  const caption = plain(
    "《" + book.title + "》 · " + m.chapterTitle + " · " + (m.para + 1),
  );
  return (
    "> " +
    plain(m.text) +
    "\n\n" +
    caption +
    (linked
      ? " · [" +
        t("回到原文", "Open book") +
        "](inkstone-source:epub/" +
        book.id +
        "/" +
        m.id +
        ")"
      : "") +
    (m.thought ? "\n\n" + plain(m.thought) : "")
  );
}

export async function exportNotes(title: string, id: string, notes: Notes) {
  const content = [
    "# " + plain(title),
    ...notes.marks.map((m) => excerpt({ id, title }, m)),
    notes.writing || "",
  ].join("\n\n");
  return invoke("epub_export", { content });
}

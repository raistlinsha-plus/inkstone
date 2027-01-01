// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import {
  chapter,
  excerpt,
  internal,
  locate,
  manifest,
  mark,
  restore,
  type Opened,
} from "./book";
import {
  answerSourceUrl,
  parseAnswerSourceUrl,
} from "../content/answerSourceLink";
import Books from "./Books";
import type { Settings } from "../types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  confirm: async () => true,
  open: async () => "/tmp/book.epub",
}));
const ipc = vi.mocked(invoke);
const id = "9".repeat(64),
  pack: Opened = {
    container: '<container><rootfile full-path="OPS/content.opf"/></container>',
    id,
    imported: false,
    notes: "",
    revision: 0,
  };
const content =
  '<package xmlns:dc="urn:dc"><metadata><dc:title>沿河手记</dc:title><dc:creator>墨河</dc:creator></metadata>' +
  '<manifest><item id="b" href="Text/2.xhtml" media-type="application/xhtml+xml"/><item id="a" href="Text/A%201.xhtml" media-type="application/xhtml+xml"/><item id="toc" href="index.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="cover.jpg" media-type="image/jpeg" properties="cover-image"/></manifest><spine><itemref idref="a"/><itemref idref="b"/></spine></package>';
const source: Record<string, string> = {
  "OPS/content.opf": content,
  "OPS/index.xhtml":
    '<html><nav><ol><li><a href="Text/A%201.xhtml">晨渡</a></li><li><a href="Text/2.xhtml">归程</a></li></ol></nav></html>',
  "OPS/Text/A 1.xhtml":
    '<html><body><p>天色还浅，渡船靠上石阶。</p><p>仅本机可见</p><script>bad()</script><img src="https://example.com/foo"/><a href="Text/../2.xhtml#f">注释</a></body></html>',
  "OPS/Text/2.xhtml":
    '<html><body><h2>沿途</h2><p id="f">金色芦苇。</p><img src="../cover.jpg" alt="插图"/></body></html>',
};
const read = async (name: string) => source[name];
afterEach(() => {
  cleanup();
  ipc.mockReset();
});
it("resolves EPUB 3 spine, UTF-8 paths, tables of contents and sandboxed resources", async () => {
  const book = await manifest(pack, read);
  expect(book.entries.map((e) => e.title)).toEqual(["晨渡", "归程"]);
  expect(book.author).toBe("墨河");
  expect(book.entries[0].name).toBe("OPS/Text/A 1.xhtml");
  const parts = chapter(source[book.entries[0].name], book, 0);
  expect(parts.map((b) => b.text)).toEqual([
    "天色还浅，渡船靠上石阶。",
    "仅本机可见",
    "注释",
  ]);
  expect(parts.some((b) => !!b.image)).toBe(false);
  expect(chapter(source[book.entries[1].name], book, 1)[2].image).toBe(
    "OPS/cover.jpg",
  );
  expect(internal(book.entries[0].name, "../cover.jpg")).toBe("OPS/cover.jpg");
  for (const path of [
    "file:///private",
    "http://example.com",
    "/tmp/a",
    "..%2F..%2Fx",
    "%2Fetc",
    "x\\..\\y",
  ])
    expect(internal("OPS/a", path)).toBeUndefined();
});
it("falls back to legacy NCX labels and rejects fixed layouts and active XML", async () => {
  const book = await manifest(pack, async (name) =>
    name === "OPS/content.opf"
      ? content
          .replace('properties="nav"', "")
          .replace(
            'href="index.xhtml" media-type="application/xhtml+xml"',
            'href="toc.ncx" media-type="application/x-dtbncx+xml"',
          )
      : '<ncx><navPoint><navLabel><text>第二章</text></navLabel><content src="Text/2.xhtml"/></navPoint></ncx>',
  );
  expect(book.entries[1].title).toBe("第二章");
  await expect(
    manifest(pack, async () =>
      content.replace(
        "<metadata>",
        '<metadata><meta property="rendition:layout">pre-paginated</meta>',
      ),
    ),
  ).rejects.toThrow();
  expect(() =>
    chapter(
      '<!DOCTYPE html [<!ENTITY ex "abc">]><html><body>&ex;</body></html>',
      book,
      0,
    ),
  ).toThrow();
  expect(() => restore('{"marks":[{}]}')).toThrow();
});
it("keeps stable citations, author notes and chapter identity without guessing duplicates", async () => {
  const book = await manifest(pack, read),
    lines = chapter(source[book.entries[0].name], book, 0);
  const m = {
    ...mark(book, 0, 0, lines[0].text, 0, 4),
    thought: "[test](http://example.org)",
  };
  expect(locate(m, lines)).toEqual(m);
  expect(locate({ ...m, para: 12 }, [...lines, ...lines])).toBeUndefined();
  const link = excerpt(book, m, true).match(/inkstone-source:epub\/[^)]+/)![0];
  expect(excerpt(book, m, true)).not.toContain("[test](");
  expect(excerpt(book, m, false)).not.toContain("inkstone-source:");
  expect(answerSourceUrl(parseAnswerSourceUrl(link)!)).toBe(link);
  expect(parseAnswerSourceUrl(link + "/bad")).toBeUndefined();
});
it("creates a grounded card, opens a chapter, restores a saved quote and exports offline", async () => {
  let notes = "",
    revision = 0;
  ipc.mockImplementation(async (cmd, args: any) => {
    if (cmd === "epub_shelf") return [];
    if (cmd === "epub_open") return { ...pack, notes, revision };
    if (cmd === "epub_resource")
      return args.image ? "data:image/jpeg;base64,AA==" : source[args.name];
    if (cmd === "epub_store") {
      expect(args.save.revision).toBe(revision);
      notes = args.save.notes;
      return ++revision;
    }
    if (cmd === "library_create_document") return { title: args.title };
    if (cmd === "epub_export") return true;
    if (cmd === "scoped_generate") return { text: "解读测试" };
    throw Error(cmd);
  });
  const quit = { current: null };
  const close = vi.fn();
  const setup = () =>
    render(
      <Books
        start={{ id }}
        projects={[{ id: "p", title: "阅读" }]}
        projectId="p"
        settings={
          {
            chat: {
              enabled: true,
              baseUrl: "https://example.org",
              model: "test",
              contextChars: 8000,
            },
          } as Settings
        }
        close={close}
        refresh={async () => {}}
        quit={quit}
      />,
    );
  const view = setup();
  await screen.findByText("天色还浅，渡船靠上石阶。");
  const click = async (name: string) =>
    fireEvent.click(await screen.findByRole("button", { name }));
  await click("摘录第 1 段");
  await click("问选段");
  expect(ipc.mock.calls.some((x) => x[0] === "scoped_generate")).toBe(false);
  await click("确认发送");
  await screen.findByText("解读测试");
  const call = ipc.mock.calls.find((x) => x[0] === "scoped_generate")![1] as {
    scope: { kind: string; text: string };
  };
  expect(call.scope).toEqual({
    kind: "book",
    text: "天色还浅，渡船靠上石阶。",
  });
  await click("返回笔记");
  fireEvent.change(screen.getByLabelText("我的想法"), {
    target: { value: "清晨取景" },
  });
  await click("存为卡片");
  await click("新建知识卡片");
  await waitFor(() =>
    expect(ipc.mock.calls.some((x) => x[0] === "library_create_document")).toBe(
      true,
    ),
  );
  const note = ipc.mock.calls.find(
    (x) => x[0] === "library_create_document",
  )![1] as { title: string; content: string };
  expect(note.title.endsWith(".card.md")).toBe(true);
  expect(note.content).toContain("清晨取景");
  expect(note.content).toContain("inkstone-source:epub/");
  await click("下一章");
  await screen.findByText("金色芦苇。");
  await click("回到原文");
  await waitFor(() =>
    expect(document.querySelector("mark")?.textContent).toBe(
      "天色还浅，渡船靠上石阶。",
    ),
  );
  await click("导出 Markdown");
  expect(ipc.mock.calls.some((x) => x[0] === "epub_export")).toBe(true);
  await click("关闭阅读器");
  await waitFor(() => expect(close).toHaveBeenCalled());
  view.unmount();
  setup();
  await waitFor(() =>
    expect(document.querySelector("mark")?.textContent).toBe(
      "天色还浅，渡船靠上石阶。",
    ),
  );
});

it("copies a linked EPUB once with exact notes, skips duplicate bytes, and isolates bad and cancelled entries",async()=>{
  const {importBook}=await import("./importBook");
  const notes=JSON.stringify({...restore(""),chapter:1,para:1,writing:"私人记录"});
  let imported=false;
  ipc.mockImplementation(async(cmd,args:any)=>{
    if(cmd==="epub_open"){
      if(args.path==="bad.epub")throw Error("bad");
      return {...pack,revision:4,notes,imported};
    }
    if(cmd==="epub_resource")return source[args.name];
    if(cmd==="epub_store"){
      expect(args.save).toMatchObject({copy:true,revision:4,notes,summary:{chapter:1}});
      imported=true;
      return 5;
    }
    throw Error(cmd);
  });
  expect((await importBook("bad.epub",()=>false))?.status).toBe("failed");
  expect(await importBook("book.epub",()=>true)).toBeNull();
  expect((await importBook("book.epub",()=>false))?.status).toBe("imported");
  expect((await importBook("renamed.epub",()=>false))?.status).toBe("skipped");
  expect(ipc.mock.calls.filter(([cmd])=>cmd==="epub_store")).toHaveLength(1);
});

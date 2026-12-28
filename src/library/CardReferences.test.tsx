// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  cleanup,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import {
  cardBlock,
  cardParts,
  references,
  resolvePart,
} from "../content/cardReferences";
import { NoteTools } from "./NoteTools";
import { SourceUpdates } from "./CardReferences";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
const doc = {
  id: "12345678-1111-2222-3333-444444444444",
  projectId: "p",
  path: "notes/报价.card.md",
  title: "报价.card.md",
  status: "ready" as const,
  updated: 0,
  opened: 0,
  source: "",
};
const current = {
  ...doc,
  id: "11111111-1111-2222-3333-444444444444",
  title: "报告.md",
  path: "报告.md",
};
const space = {
  current,
  documents: [
    current,
    doc,
    { ...doc, id: "foreign", projectId: "q", title: "私人.card.md" },
  ],
  open: vi.fn(),
  createMap: vi.fn(),
};
const old = "# 旅程 🥰\r\n\r\n半天 1600 元";
const next = old + " 含投影";
const hash = "a".repeat(64);
const fresh = { content: next, hash: "b".repeat(64) };
const make = (mode: "snapshot" | "follow" | "text", content = old) =>
  cardBlock(doc.title, doc.id, hash, content, cardParts(content).at(-1)!, mode);
beforeEach(() => {
  vi.stubGlobal("crypto", webcrypto);
  invoke.mockResolvedValue(fresh);
});
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  invoke.mockReset();
});
test("preserves CRLF coordinates, disambiguates repeated quotes, leaves a portable snapshot", async () => {
  const quote = await make("follow");
  const body = ["# 🐱", quote, "决定", await make("snapshot")]
    .join("\n\n")
    .replace(/\n/g, "\r\n");
  const rows = references(body);
  expect(rows.map((r) => r.mode)).toEqual(["follow", "snapshot"]);
  expect(rows[0].source.reading?.offset).toBe(
    old.replace(/\r\n/g, "\n").indexOf("半天"),
  );
  expect(body.slice(rows[0].start, rows[0].end)).toBe(
    quote.replace(/\n/g, "\r\n"),
  );
  expect(rows[0].excerpt).toBe("半天 1600 元");
  expect(
    (await resolvePart(rows[0], next, fresh.hash, cardParts(next)))?.excerpt,
  ).toBe("半天 1600 元 含投影");
  expect(
    await resolvePart(
      rows[0],
      old + "\n\n" + old,
      hash,
      cardParts(old + "\n\n" + old),
    ),
  ).toBeUndefined();
  expect(references("~~~\n" + body + "\n~~~")).toHaveLength(0);
  expect(await make("text")).toBe("半天 1600 元");
  expect(await make("text", "- [ ] 任务")).toBe("\\- \\[ \\] 任务");
});
test("shows new text for follow, does not rewrite a neighboring decision or a duplicate snapshot", async () => {
  const saved = await make("snapshot"),
    body = [saved, "决定", await make("follow")].join("\n\n");
  const replace = vi.fn();
  render(
    <>
      <SourceUpdates content={body} space={space} review={vi.fn()} />
      <NoteTools
        space={space}
        draft={{
          mode: "review",
          content: body,
          selection: "",
          insert: vi.fn(),
          replace,
        }}
        onClose={vi.fn()}
      />
    </>,
  );
  expect(
    await screen.findByText(/2 处引用待核对/, {}, { timeout: 3000 }),
  ).toBeTruthy();
  expect(screen.getByText(/2 处引用待核对/).textContent).toContain("含投影");
  expect(replace).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("选择引用"), {
    target: { value: "1" },
  });
  await waitFor(() =>
    expect(screen.getByText("替换这一处").hasAttribute("disabled")).toBe(false),
  );
  fireEvent.click(screen.getByText("替换这一处"));
  await waitFor(() => expect(replace).toHaveBeenCalledTimes(1));
  const updated = replace.mock.calls[0][0];
  expect(updated.startsWith(saved + "\n\n决定\n\n")).toBe(true);
  expect(references(updated)[1].excerpt).toContain("含投影");
});
test("picker respects workspace and stops a stale insertion", async () => {
  const insert = vi.fn();
  render(
    <NoteTools
      space={space}
      draft={{ mode: "cards", content: "", selection: "", insert }}
      onClose={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByText("只看卡片"));
  expect(screen.queryByText("私人.card.md")).toBeNull();
  fireEvent.click(screen.getByText(doc.title));
  await screen.findByText("插入正文");
  invoke.mockResolvedValueOnce({ content: old, hash });
  fireEvent.click(screen.getByText("插入正文"));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(insert).not.toHaveBeenCalled();
});

test("a reused card renders punctuation once and anchors its raw Markdown", async () => {
  const content = "# 读书会\n\n> C\\# 版本均为虚构，预算 \\$18,000。";
  const part = cardParts(content).at(-1)!;
  const block = await make("follow", content);
  expect(part.excerpt).toBe("C# 版本均为虚构，预算 $18,000。");
  expect(block.split("\n")[0]).toBe(content.split("\n")[2]);
  const item = references(block)[0];
  expect(item.excerpt).toBe(part.excerpt);
  expect(item.source.reading!.length).toBe(part.excerpt.length + 2);
  expect(await resolvePart(item, content, hash, [part])).toEqual(part);
});

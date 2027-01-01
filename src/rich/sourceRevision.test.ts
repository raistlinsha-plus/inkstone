import { afterEach, expect, test, vi } from "vitest";
import * as blocks from "../content/blocks";
import { sourceReconciler } from "./sourceRevision";

afterEach(() => vi.restoreAllMocks());

test("100 IME commits in one paragraph reuse just the two immutable baseline parses", () => {
  const parser = vi.spyOn(blocks, "parseMarkdown");
  const before = "##   旧标题  ##\r\n\r\n",
    after = "\n\n~~~js\nconst x = 1\n~~~\n";
  const text = "风吹过湖面。";
  const reconcile = sourceReconciler(
    before + text + after,
    "## 旧标题\n\n" + text + "\n\n\x60\x60\x60js\nconst x = 1\n\x60\x60\x60\n",
  );
  for (let i = 1; i <= 100; i++) {
    const value = text + "左乙。".repeat(i);
    expect(
      reconcile(
        "## 旧标题\n\n" +
          value +
          "\n\n\x60\x60\x60js\nconst x = 1\n\x60\x60\x60\n",
      ),
    ).toBe(before + value + after);
  }
  expect(parser).toHaveBeenCalledTimes(2);
});

test("a second editor cannot inherit raw syntax or unrelated paragraphs from the first", () => {
  const base = "# 标题\n\n第一段\n\n第二段\n";
  const a = sourceReconciler("#  标题  ##\r\n\r\n第一段\n\n第二段\n", base);
  const b = sourceReconciler("# 标题\n\n第一段\r\n\r\n第二段\r\n", base);
  expect(a(base.replace("第一段", "新增"))).toBe(
    "#  标题  ##\r\n\r\n新增\n\n第二段\n",
  );
  expect(b(base.replace("第二段", "新增"))).toBe(
    "# 标题\n\n第一段\r\n\r\n新增\r\n",
  );
  expect(a(base.replace("第一段", "**强调**").replace("第二段", "末尾"))).toBe(
    "#  标题  ##\r\n\r\n**强调**\n\n末尾\n",
  );
  const added = base.replace("第一段", "第一段\n\n### 新标题");
  expect(a(added)).toBe(added);
  expect(b(base)).toBe("# 标题\n\n第一段\r\n\r\n第二段\r\n");
});

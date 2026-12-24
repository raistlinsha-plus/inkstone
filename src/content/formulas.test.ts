import { describe, expect, test } from "vitest";
import { parseMarkdown, type MarkdownNode } from "./blocks";
import { formulaParts } from "./formulas";

function formulas(source: string) {
  const items: string[] = [];
  const visit = (n: MarkdownNode) => {
    if (n.type === "inkFormula") {
      items.push(n.value!);
      expect(source.slice(n.position.start.offset, n.position.end.offset)).toBe(
        n.value,
      );
    }
    n.children?.forEach(visit);
  };
  visit(parseMarkdown(source));
  return items;
}
describe("Markdown formulas", () => {
  test("retains TeX and offsets before Markdown consumes emphasis or escapes", () => {
    const a = String.raw`$a_{i} * x + y * 2 + \$5$`;
    const b = String.raw`\(\frac{x_1}{x_2}\)`;
    const c = String.raw`\[x = \sqrt{y}\]`;
    const d =
      "$$\r\n\\begin{matrix}\r\n1 & 2 \\\\\r\n3 & 4\r\n\\end{matrix}\r\n$$";
    expect(formulas(`中文 ${a} **${b}** \n\n${c}\n\n${d}\n\n$$z$$`)).toEqual([
      a,
      b,
      c,
      d,
      "$$z$$",
    ]);
    expect(formulaParts(c)).toMatchObject({
      display: true,
      body: String.raw`x = \sqrt{y}`,
    });
  });
  test("does not reinterpret literal prices, escaped dollars, code, links or incomplete input", () => {
    for (const source of [
      "C\\[123\\]",
      "$5 and $10, $11–$20",
      "$1 $2 $3",
      "\\$x\\$",
      "$x",
      "$$\n- task\n# heading",
      "`$x$`",
      "~~~latex\n$xy$\n~~~",
      "[website](https://example.com/$x$)",
      "    $indented$",
      "<!-- $x$ -->",
      "$" + "x".repeat(9000) + "$",
    ])
      expect(formulas(source), source).toEqual([]);
    expect(formulas("cost $5 and formula $x^2$")).toEqual(["$x^2$"]);
  });
});

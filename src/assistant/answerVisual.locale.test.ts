import { expect, test } from "vitest";
import { answerVisuals } from "./answerVisual";

const table = "| A | B | C |\n|---|---|---|\n| Q | 青 | 1 |\n| Z | 赤 | 2 |";
const steps = "1. Read\n2. Review";

test.each([
  ["對比路線", "優先級矩陣", "分層架構", "路徑樹", "步驟", "不要圖表"],
  ["予算を比較", "マトリックス", "階層", "分岐", "手順", "テキストのみ"],
  ["예산 비교", "행렬", "아키텍처", "분기", "단계", "텍스트만"],
  ["Compara", "Matriz", "Capas", "Ramas", "Pasos", "Solo texto"],
  [
    "Comparez",
    "Matrice",
    "Couches",
    "Arbre de décision",
    "Étapes",
    "Texte uniquement",
  ],
  ["Vergleich", "Matrix", "Schichten", "Verzweigung", "Schritte", "Nur Text"],
])(
  "reads %s and respects explicit text-only requests",
  (compare, matrix, layers, branches, sequence, noCards) => {
    expect(answerVisuals(compare, table)[0]?.kind).toBe("compare");
    expect(answerVisuals(matrix, table)[0]?.kind).toBe("matrix");
    expect(answerVisuals(layers, table)[0]?.kind).toBe("layers");
    expect(answerVisuals(branches, table)[0]?.kind).toBe("branches");
    expect(answerVisuals(sequence, steps)[0]?.kind).toBe("steps");
    expect(answerVisuals(compare + " · " + noCards, table)).toEqual([]);
    expect(answerVisuals(sequence + " · " + noCards, steps)).toEqual([]);
  },
);

test("keeps a plain table unadorned without structural intent", () => {
  expect(answerVisuals("List players", table)).toEqual([]);
  expect(answerVisuals("Optional fields", table)).toEqual([]);
  expect(answerVisuals("Compare without changes", table)[0]?.source).toBe(
    table,
  );
});

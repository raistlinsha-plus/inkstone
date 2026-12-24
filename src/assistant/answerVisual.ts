// A normal Markdown table is the interchange format. Only text and local
// citation numbers reach the visual components. The source stays editable.
import { parseMarkdown, textOf, type MarkdownNode } from "../content/blocks";

type Kind = "matrix" | "compare" | "layers" | "branches" | "steps";
export type Visual = {
  offset: number;
  kind: Kind;
  title: string;
  headers: string[];
  rows: string[][];
  source: string;
};
// Match the question's language independently of the interface language.
const intent: [Kind, RegExp][] = [
  [
    "matrix",
    /矩[阵陣]|四象限|matrix|matrice|matriz|マトリ(?:ッ)?クス|行列|행렬|매트릭스/i,
  ],
  [
    "layers",
    /架[构構]|分[层層]|architecture|\blayers?\b|アーキテクチャ|階層|계층|아키텍처|arquitectura|\bcapas\b|\bcouches\b|architektur|schichten/i,
  ],
  [
    "branches",
    /分[支岔]|二[选選]一|路[线線][选選][择擇]|路[径徑][树樹]|\bbranch(?:es|ing)?\b|分岐|분기|\bramas?\b|arbre de décision|verzweigung|entscheidungsbaum/i,
  ],
  [
    "steps",
    /流程|步[骤驟]|[阶階]段|[时時][间間][线線]|pipeline|timeline|\bsteps?\b|workflow|phases?|\betapas?\b|\bpasos?\b|étapes?|schritte?|ablauf|手順|ステップ|단계|절차/i,
  ],
  [
    "compare",
    /[对對][比照]|比[较較]|取[舍捨]|方案|[优優]缺[点點]|差[异異]|路[线線]|[預预]算|\bcompar(?:e|ison|ar|a|ativa|ativo|aison|er|ez|ación)\b|versus|\bvs\b|\boptions?\b|비교|예산|予算|vergleich|gegenüberstell|presupuesto|budget/i,
  ],
];
const textOnly = [
  /不要(?:[图圖]|卡片)|只(?:[给給]|要)(?:文字|原文|代[码碼]|程式碼)|[纯純](?:文本|文字)/,
  /plain text|text only|no (?:charts?|cards?|diagrams?)/i,
  /(?:テキスト|文章|文字)(?:だけ|のみ)|プレーンテキスト|(?:図|カード|グラフ)(?:は)?(?:不要|なし)/,
  /(?:텍스트|글자|글)만|일반\s*텍스트|(?:도표|그림|카드|그래프)\s*없이/,
  /s[oó]lo (?:en )?texto|texto plano|sin (?:gráficos?|tarjetas?|diagramas?)/i,
  /texte (?:seul|uniquement|brut)|uniquement (?:du |en )?texte|sans (?:graphiques?|cartes?|diagrammes?)/i,
  /nur (?:reinen? )?text|klartext|ohne (?:grafik|karte|diagramm)/i,
];
const kindOf = (s: string) =>
  intent.find(([, pattern]) => pattern.test(s))?.[0];
function unsafe(n: MarkdownNode): boolean {
  return (
    ![
      "table",
      "tableRow",
      "tableCell",
      "text",
      "strong",
      "emphasis",
      "list",
      "listItem",
      "paragraph",
      "heading",
    ].includes(n.type) || !!n.children?.some(unsafe)
  );
}
export function answerVisuals(
  q: string,
  answer: string,
  ast?: MarkdownNode,
): Visual[] {
  if (
    answer.length > 60000 ||
    !answer.trim() ||
    textOnly.some((pattern) => pattern.test(q)) ||
    (!answer.includes("|") && !/^\s*\d+[.)] /m.test(answer))
  )
    return [];
  const cards: Visual[] = [];
  let title = "";
  const nodes = (ast ?? parseMarkdown(answer)).children ?? [];
  for (const n of nodes) {
    if (cards.length === 3) break;
    if (n.type === "heading") {
      title = unsafe(n) ? "" : textOf(n).trim().slice(0, 100);
      continue;
    }
    if (n.type !== "table" && n.type !== "list") continue;
    const caption = title;
    title = "";
    if (
      unsafe(n) ||
      /[\u202a-\u202e\u2066-\u2069]/.test(
        caption + answer.slice(n.position.start.offset, n.position.end.offset),
      )
    )
      continue;
    // Keep tick boxes and custom list numbering in the original renderer.
    if (
      n.type === "list" &&
      ((n as { start?: number }).start !== 1 ||
        n.children?.some(
          (item) => (item as { checked?: boolean }).checked != null,
        ))
    )
      continue;
    const source = answer.slice(n.position.start.offset, n.position.end.offset);
    if (/\\\[|&#(?:x[0-9a-f]+|[0-9]+);/i.test(source)) continue;
    let headers: string[] = [],
      rows: string[][] = [];
    let kind = kindOf(caption) ?? kindOf(q);
    if (n.type === "table") {
      [headers, ...rows] = (n.children ?? []).map(
        (r) => r.children?.map((c) => textOf(c).trim()) ?? [],
      );
      if (
        !headers ||
        headers.length < 2 ||
        headers.length > 5 ||
        headers.some((h) => !h || h.length > 65)
      )
        continue;
      if (rows.some((row) => row.length !== headers.length)) continue;
      const field = kindOf(headers[0]);
      if (!kind && field && field !== "compare") kind = field;
      if (
        !kind &&
        /^(?:[项項]目|方案|計画|選択肢|プロジェクト|프로젝트|항목|선택지|plan|option|project|proyecto|opción|projet|projekt)$/i.test(
          headers[0],
        )
      )
        kind = "compare";
      // Support a labelled two-axis table. Never invent quadrant scores.
      if (kind === "matrix" && (headers.length !== 3 || rows.length !== 2))
        kind = "compare";
      if (kind === "branches" && headers.length !== 3) kind = "compare";
    } else {
      if (
        !n.ordered ||
        kind !== "steps" ||
        n.children?.some(
          (x) => x.children?.length !== 1 || x.children[0].type !== "paragraph",
        )
      )
        continue;
      rows = n.children?.map((x) => [textOf(x).trim()]) ?? [];
    }
    if (
      !kind ||
      rows.length < 2 ||
      rows.length > 8 ||
      source.length > 3000 ||
      rows.some((r) =>
        r.some(
          (x) => !x || x.length > 320 || /[\u202a-\u202e\u2066-\u2069]/.test(x),
        ),
      )
    )
      continue;
    cards.push({
      offset: n.position.start.offset,
      kind,
      title: caption,
      headers,
      rows,
      source,
    });
  }
  return cards;
}

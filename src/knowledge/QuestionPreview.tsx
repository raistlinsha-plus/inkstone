import { translate as t } from "../i18n";

/** Treat both keyboard layouts identically. Everything after the first separator is literal. */
export function parseQuestion(line: string) {
  const i = line.search(/[|｜]/u);
  return {
    question: (i < 0 ? line : line.slice(0, i)).trim(),
    expected: i < 0 ? "" : line.slice(i + 1).trim(),
  };
}

export default function QuestionPreview({ rows }: { rows: ReturnType<typeof parseQuestion>[] }) {
  if (!rows.length) return null;
  return (
    <div className="sr-parsed sr-wide">
      <small>{t("兼容 | 和 ｜，仅有预期原句的题目参与命中统计。", "Use | or ｜. Only items with an expected quote are scored.")}</small>
      <table>
        <thead><tr><th>{t("问题", "Question")}</th><th>{t("预期原句", "Expected quote")}</th></tr></thead>
        <tbody>{rows.map(({ question, expected }, i) =>
          <tr key={i}>
            <td>{i + 1}. {question || t("缺少问题", "Missing question")}</td>
            <td>{expected || t("不计分", "Not scored")}</td>
          </tr>)}</tbody>
      </table>
    </div>
  );
}

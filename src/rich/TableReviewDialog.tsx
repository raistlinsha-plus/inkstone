import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import { applyBatch, applyPaste, type TableReview } from "./tableEditing";

export function TableReviewDialog({
  review,
  close,
}: {
  review: TableReview;
  close: () => void;
}) {
  const {
    axis,
    paste,
    grid: { map, left, top, table },
  } = review;
  const [chosen, choose] = useState(new Set<number>());
  const [error, setError] = useState("");
  const anchor = useRef<number | undefined>(undefined);
  const isRow = axis === "row";
  const count = isRow ? map.height : map.width;
  const title = paste
    ? t("粘贴表格数据", "Paste table data")
    : isRow
      ? t("批量编辑行", "Edit rows")
      : t("批量编辑列", "Edit columns");
  const submit = (alt = false) => {
    try {
      if (paste) applyPaste(review, alt);
      else applyBatch(review, chosen, alt);
      close();
    } catch (e) {
      setError(String(e));
    }
  };
  const [limit, setLimit] = useState(100);
  const blockDelete =
    chosen.size >= (isRow ? count - 1 : count) || (isRow && chosen.has(0));
  return createPortal(
    <ModalDialog
      className="ed-grid-review"
      label={title}
      onClose={close}
      returnFocus={review.view.dom}
    >
      <h2>{title}</h2>
      {paste ? (
        <>
          <p>
            {t(
              `从第 ${top + 1} 行、第 ${left + 1} 列开始，粘贴 ${paste.values.length} 行 × ${paste.values[0].length} 列。`,
              `Paste ${paste.values.length} rows × ${paste.values[0].length} columns starting at row ${top + 1}, column ${left + 1}.`,
            )}
          </p>
          <div className="ed-grid-preview">
            <table>
              <tbody>
                {paste.values.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    {r.slice(0, 6).map((v, c) => (
                      <td key={c} title={v.slice(0, 200)}>
                        {v.slice(0, 60)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {(paste.values.length > 5 || paste.values[0].length > 6) && (
            <small>
              {t(
                "仅预览前 5 行、6 列。",
                "Preview limited to 5 rows and 6 columns.",
              )}
            </small>
          )}
          <p>
            {paste.expands
              ? t("将扩展现有表格。", "The table will expand. ")
              : ""}
            {paste.overwritten
              ? t(
                  `将替换 ${paste.overwritten} 个非空单元格，可整次撤销。`,
                  `Overwrites ${paste.overwritten} non-empty cells. Undo as one step.`,
                )
              : ""}
          </p>
        </>
      ) : (
        <>
          <p>
            {t(
              `已选 ${chosen.size} 项。按住 Shift 连选，点击逐项切换。`,
              `${chosen.size} selected. Shift-click a range or toggle individual items.`,
            )}
          </p>
          <div className="ed-grid-picker">
            {Array.from({ length: Math.min(limit, count) }, (_, i) => {
              const row = table.child(isRow ? i : 0);
              const label = isRow
                ? row.textBetween(0, row.content.size, " · ")
                : row.child(i).textContent;
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={chosen.has(i)}
                  onClick={(e) => {
                    const next = new Set(chosen),
                      from = e.shiftKey ? (anchor.current ?? i) : i;
                    if (!e.shiftKey && next.has(i)) next.delete(i);
                    else
                      for (
                        let j = Math.min(i, from);
                        j <= Math.max(i, from);
                        j++
                      )
                        next.add(j);
                    choose(next);
                    anchor.current = i;
                  }}
                >
                  <span>{i + 1}</span>
                  <span>{label.slice(0, 80) || t("空白", "Empty")}</span>
                </button>
              );
            })}
            {count > limit && (
              <button type="button" onClick={() => setLimit((n) => n + 100)}>
                {t("更多", "More")}
              </button>
            )}
          </div>
          {blockDelete && (
            <small>
              {t(
                "请保留表头以及至少一行数据、一列。",
                "Keep the header, one data row and one column.",
              )}
            </small>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button className="button" type="button" onClick={close}>
          {t("取消", "Cancel")}
        </button>
        {paste ? (
          <button
            className="button primary"
            type="button"
            onClick={() => submit()}
          >
            {t("确认粘贴", "Paste")}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="button"
              disabled={!chosen.size}
              onClick={() => submit(true)}
            >
              {t("清空内容", "Clear contents")}
            </button>
            <button
              type="button"
              className="button danger"
              disabled={!chosen.size || blockDelete}
              onClick={() => submit()}
            >
              {t("删除选中项", "Delete selected")}
            </button>
          </>
        )}
      </footer>
    </ModalDialog>,
    document.body,
  );
}

import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowRight,
  Check,
  ChevronDown,
  Layers3,
  Maximize2,
  X,
} from "lucide-react";
import { translate as t } from "../i18n";
import ModalDialog from "../ModalDialog";
import CopyTextButton from "../CopyTextButton";
import { answerVisuals, type Visual } from "./answerVisual";
import "./answer-visuals.css";

function label(v: Visual) {
  return (
    v.title ||
    {
      matrix: t("优先级矩阵", "Priority matrix"),
      compare: t("方案对比", "Comparison"),
      layers: t("分层架构", "Layers"),
      branches: t("分支选择", "Explore options"),
      steps: t("步骤概览", "Steps"),
    }[v.kind]
  );
}
type RefProps = {
  citations: boolean[];
  open: (index: number, trigger: HTMLButtonElement) => void;
};
export function Card({
  v,
  citations,
  open,
  original,
  startTable = false,
}: RefProps & { v: Visual; startTable?: boolean; original?: React.ReactNode }) {
  const [large, expand] = useState(false);
  const [folded, fold] = useState(startTable);
  const [selected, select] = useState<number[]>([]);
  const render = (value: string) =>
    value.split(/(\[[1-9]\d{0,2}\])/g).map((piece, i) => {
      const index = Number(piece.slice(1, -1)) - 1;
      return i % 2 === 1 && citations[index] ? (
        <button
          className="av-ref"
          type="button"
          key={i}
          aria-label={t("查看引用", "View citation") + " " + (index + 1)}
          onClick={(e) => {
            expand(false);
            open(index, e.currentTarget);
          }}
        >
          {piece}
        </button>
      ) : (
        piece
      );
    });
  const body = (
    <div className="av-layout" data-view={v.kind}>
      {v.kind === "matrix"
        ? v.rows.flatMap(([axis, ...cells], i) =>
            cells.map((cell, j) => (
              <article key={2 * i + j}>
                <small>
                  {render(v.headers[0])} · {render(axis)} ·{" "}
                  {render(v.headers[j + 1])}
                </small>
                <strong>{render(cell)}</strong>
              </article>
            )),
          )
        : v.rows.map(([name, ...cells], i) => (
            <article key={i}>
              <header>
                {v.kind === "steps" && <b>{String(i + 1).padStart(2, "0")}</b>}
                <strong>
                  {v.headers[0] && <small>{render(v.headers[0])}</small>}
                  {render(name)}
                </strong>
              </header>
              {v.kind === "branches"
                ? cells.map((value, j) => (
                    <div
                      key={j}
                      className="av-option"
                      data-picked={selected[i] === j}
                    >
                      <button
                        type="button"
                        aria-pressed={selected[i] === j}
                        onClick={() =>
                          select((old) => {
                            const a = old.slice();
                            a[i] = a[i] === j ? -1 : j;
                            return a;
                          })
                        }
                      >
                        {v.headers[j + 1]}
                        {selected[i] === j && <Check size={15} />}
                      </button>
                      <span>{render(value)}</span>
                    </div>
                  ))
                : cells.map((cell, j) => (
                    <div key={j}>
                      <small>{render(v.headers[j + 1])}</small>
                      {render(cell)}
                    </div>
                  ))}
              {v.kind === "steps" && i < v.rows.length - 1 && (
                <ArrowRight aria-hidden size={16} />
              )}
            </article>
          ))}
      {v.kind === "branches" && (
        <footer aria-live="polite">
          {selected.some(i => i >= 0) ? <>
            {t("仅预览","Preview only")} · <span>{v.rows.map((r,i)=>r[selected[i]+1]).filter(Boolean).join(" → ")}</span>
            <CopyTextButton label={t("复制当前组合","Copy current choices")} text={v.rows.map((r,i)=>r[selected[i]+1]).filter(Boolean).join(" → ")}/>
          </> : t("逐行选择，预览组合。仅在此卡片中有效。","Choose one per row to preview a path. Local to this card.")}
        </footer>
      )}
    </div>
  );
  return (
    <section className="av" aria-label={label(v)}>
      <header>
        <button
          type="button"
          aria-expanded={!folded}
          onClick={() => fold(!folded)}
        >
          <Layers3 size={16} />
          <strong>{label(v)}</strong>
          {original && (
            <span>{folded ? t("卡片", "Card") : t("原文", "Original")}</span>
          )}
          <ChevronDown size={15} />
        </button>
        <button type="button" onClick={() => expand(true)}>
          <Maximize2 size={15} />
          {t("预览", "Preview")}
        </button>
      </header>
      {folded ? original : body}
      {large &&
        createPortal(
          <ModalDialog
            label={label(v)}
            className="av-preview"
            onClose={() => expand(false)}
          >
            <div className="av">
              <header>
                <strong>{label(v)}</strong>
                <CopyTextButton
                  label={t("复制原始 Markdown", "Copy original Markdown")}
                  text={v.source}
                />
                <button
                  type="button"
                  aria-label={t("关闭", "Close")}
                  onClick={() => expand(false)}
                >
                  <X size={18} />
                </button>
              </header>
              {body}
            </div>
          </ModalDialog>,
          document.body,
        )}
    </section>
  );
}
export function AnswerVisuals({
  question,
  text,
  ...props
}: RefProps & { question: string; text: string }) {
  const visuals = useMemo(() => {
    try {
      return answerVisuals(question, text);
    } catch {
      return [];
    }
  }, [question, text]);
  return (
    <>
      {visuals.map((v, i) => (
        <Card v={v} {...props} key={i + v.source} />
      ))}
    </>
  );
}

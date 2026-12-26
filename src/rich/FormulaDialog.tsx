import { useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { X, Sigma } from "lucide-react";
import ModalDialog from "../ModalDialog";
import { useLocale } from "../i18n";
import { formulaLimit, formulaParts } from "../content/formulas";
import FormulaBlock from "../preview/FormulaBlock";
import { isFormula, type FormulaEdit } from "./formulas";

export default function FormulaDialog({
  edit,
  close,
}: {
  edit: FormulaEdit;
  close: () => void;
}) {
  const { t } = useLocale();
  const { left, right, display, body } = formulaParts(edit.raw);
  const input = useRef<HTMLTextAreaElement>(null);
  const [draft, setDraft] = useState(body.trim());
  const [problem, setProblem]=useState<number>();
  const [valid, setValid] = useState(false);
  const [stale, setStale] = useState(false);
  const raw = useMemo(() => {
    if (draft === body.trim()) return edit.raw;
    const multiline = display && (body.includes("\n") || draft.includes("\n"));
    const pad = multiline ? "\n" : "";
    return left + pad + draft.trim() + pad + right;
  }, [left, right, display, draft, body, edit.raw]);
  const complete = useMemo(() => isFormula(raw), [raw]);
  const canSave = valid && complete && !stale;
  function apply() {
    if (!canSave) return;
    if (edit.apply(raw)) close();
    else setStale(true);
  }
  const samples = [
    ["ᵃ⁄ᵦ", t("分数", "Fraction"), "\\frac{a}{b}"],
    ["√x", t("平方根", "Square root"), "\\sqrt{x}"],
    ["∑", t("求和", "Sum"), "\\sum_{i=1}^{n} i"],
    ["∫", t("积分", "Integral"), "\\int_0^1 x^2\\,dx"],
    [
      "[⋯]",
      t("矩阵", "Matrix"),
      "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
    ],
  ];
  if (display)
    samples.push([
      "≡",
      t("分行对齐", "Align multiple lines"),
      "\\begin{aligned}\na &= b + c \\\\\n  &= d\n\\end{aligned}",
    ]);
  function example(value: string) {
    const area = input.current!;
    const from = area.selectionStart;
    if (draft.length + value.length - (area.selectionEnd - from) > formulaLimit)
      return;
    setDraft(draft.slice(0, from) + value + draft.slice(area.selectionEnd));
    requestAnimationFrame(() => {
      area.focus();
      area.setSelectionRange(from, from + value.length);
    });
  }
  return createPortal(
    <ModalDialog
      label={t("编辑公式", "Edit formula")}
      className="formula-dialog"
      onClose={close}
      dismissOnBackdrop={false}
      returnFocus={edit.trigger}
    >
      <div className="modal-heading">
        <Sigma size={18} aria-hidden="true" />
        <h2>
          {display
            ? t("独立公式", "Display formula")
            : t("行内公式", "Inline formula")}
        </h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t("关闭", "Close")}
          onClick={close}
        >
          <X size={17} />
        </button>
      </div>
      <div className="formula-preview" aria-label={t("预览", "Preview")}>
        <FormulaBlock source={draft} display={display} onValidity={setValid} onProblem={setProblem} />
      </div>
      <div className="formula-samples">
        {samples.map(([symbol, title, value]) => (
          <button
            key={value}
            type="button"
            title={title}
            aria-label={title}
            onClick={() => example(value)}
          >
            {symbol}
          </button>
        ))}
      </div>
      <textarea
        data-autofocus=""
        value={draft}
        spellCheck={false}
        maxLength={formulaLimit}
        aria-label="LaTeX"
        aria-invalid={!canSave && !!draft.trim()}
        rows={display ? 5 : 3}
        ref={input}
        onFocus={(e) => {
          if (draft === "E = mc^2") e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (
            !e.nativeEvent.isComposing &&
            e.key === "Enter" &&
            (e.metaKey || e.ctrlKey)
          ) {
            e.preventDefault();
            apply();
          }
        }}
      />
      {problem!==undefined && !valid && !stale && <button type="button" className="formula-problem" onClick={()=>{
        input.current?.focus();input.current?.setSelectionRange(problem,problem+1);
      }}>{t("定位问题","Locate problem")} · {t("第 "+draft.slice(0,problem).split("\n").length+" 行","Line "+draft.slice(0,problem).split("\n").length)}　<code>{draft.slice(Math.max(0,problem-12),problem+12)}</code></button>}
      <small role="status">
        {stale
          ? t(
              "原文已变化，请重新打开公式。",
              "The source changed. Reopen the formula.",
            )
          : !canSave && draft.trim()
            ? t("请检查公式或分隔符。", "Check the formula or delimiters.")
            : t(
                "输入 LaTeX，无需添加分隔符。",
                "Enter LaTeX without delimiters.",
              )}
      </small>
      <div className="modal-actions">
        <button type="button" className="button" onClick={close}>
          {t("取消", "Cancel")}
        </button>
        <button
          type="button"
          className="button primary"
          onClick={apply}
          disabled={!canSave}
        >
          {t("应用", "Apply")}
        </button>
      </div>
    </ModalDialog>,
    document.body,
  );
}

import { useLayoutEffect, useRef, useState } from "react";
import katex from "katex";
import { formulaLimit } from "../content/formulas";
import { translate as t } from "../i18n";
import "./formula.css";

// Use native, selectable MathML. No remote fonts, links, images, HTML or
// shared macros are needed. Incomplete and invalid input stays editable.
export function paintFormula(
  host: HTMLElement,
  body: string,
  display: boolean,
) {
  host.replaceChildren();
  try {
    if (!body.trim() || body.length > formulaLimit) return false;
    katex.render(body, host, {
      displayMode: display,
      output: "mathml",
      trust: false,
      maxSize: 15,
      maxExpand: 500,
      throwOnError: true,
      strict: "ignore",
    });
    return true;
  } catch {
    host.replaceChildren();
    return false;
  }
}

export default function FormulaBlock({
  source,
  display = true,
  raw = source,
  onValidity,
}: {
  source: string;
  display?: boolean;
  raw?: string;
  onValidity?: (valid: boolean) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    const host = ref.current!;
    const valid = paintFormula(host, source, display);
    if (!valid) host.textContent = raw;
    setInvalid(!valid);
    onValidity?.(valid);
  }, [source, display, raw, onValidity]);
  return (
    <span
      ref={ref}
      className="note-formula"
      data-display={display}
      data-invalid={invalid || undefined}
      aria-label={t("公式", "Formula")}
      title={
        invalid
          ? t(
              "公式无法显示，已保留源码。",
              "Formula unavailable. Source preserved.",
            )
          : undefined
      }
    />
  );
}

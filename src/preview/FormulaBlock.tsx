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
  problem?: (position:number|undefined)=>void,
) {
  problem?.(undefined);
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
  } catch (cause) {
    const position = (cause as {position?:number})?.position;
    if(typeof position==="number"&&Number.isFinite(position))problem?.(Math.max(0,Math.min(body.length,position)));
    host.replaceChildren();
    return false;
  }
}

export default function FormulaBlock({
  source,
  display = true,
  raw = source,
  onValidity,onProblem,
}: {
  source: string;
  display?: boolean;
  raw?: string;
  onProblem?: (position:number|undefined)=>void;
  onValidity?: (valid: boolean) => void;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    const host = ref.current!;
    const valid = paintFormula(host, source, display,onProblem);
    if (!valid) host.textContent = raw;
    setInvalid(!valid);
    onValidity?.(valid);
    // Focus only scrollable formulas. Keep the MathML subtree exposed to readers.
    function update() {
      if (host.scrollWidth > host.clientWidth + 1) {
        host.tabIndex = 0;
        host.setAttribute("role", "group");
        host.setAttribute(
          "aria-label",
          t("长公式，可左右滚动", "Long formula, scroll horizontally"),
        );
      } else {
        for (const key of ["tabindex", "role", "aria-label"])
          host.removeAttribute(key);
      }
    }
    update();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(update);
      observer.observe(host);
      if (host.firstElementChild) observer.observe(host.firstElementChild);
      return () => observer.disconnect();
    }
  }, [source, display, raw, onValidity,onProblem]);
  return (
    <span
      ref={ref}
      className="note-formula"
      data-display={display}
      data-invalid={invalid || undefined}
      onKeyDown={(event) => {
        if (
          event.currentTarget.tabIndex === 0 &&
          (event.key === "ArrowLeft" || event.key === "ArrowRight")
        ) {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.scrollLeft +=
            event.key === "ArrowLeft" ? -60 : 60;
        }
      }}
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

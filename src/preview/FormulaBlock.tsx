import { useLayoutEffect, useRef, useState } from "react";
import katex from "katex";
import { translate as t } from "../i18n";

// Native MathML keeps the expression selectable and needs no fonts or network.
export default function FormulaBlock({ source }: { source: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [invalid, setInvalid] = useState(false);
  useLayoutEffect(() => {
    const host = ref.current!;
    host.replaceChildren();
    try {
      if (source.length > 8192) throw Error();
      katex.render(source, host, {
        displayMode: true,
        output: "mathml",
        trust: false,
        maxSize: 15,
        maxExpand: 500,
        throwOnError: true,
      });
      setInvalid(false);
    } catch {
      setInvalid(true);
    }
  }, [source]);
  return (
    <>
      <div
        ref={ref}
        hidden={invalid}
        className="note-formula"
        aria-label={t("公式", "Formula")}
        style={{ overflow: "auto", padding: "18px", fontSize: "1.25em" }}
      />
      {invalid && (
        <>
          <p className="preview-help">
            {t(
              "公式无法显示，已保留源码。",
              "Formula unavailable. Source preserved.",
            )}
          </p>
          <pre>
            <code>{source}</code>
          </pre>
        </>
      )}
    </>
  );
}

import { Check, CircleAlert, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { msg, translate } from "./i18n";
import "./copy-text.css";

/** Copy the supplied text only, independent of the selection and rendered controls. */
export default function CopyTextButton({
  text,
  label,
  showText = false,
}: {
  text: string;
  label: string;
  showText?: boolean;
}) {
  const [result, setResult] = useState<"copied" | "failed">();
  useEffect(() => {
    if (!result) return;
    const timer = window.setTimeout(
      () => setResult(undefined),
      result === "copied" ? 1800 : 5000,
    );
    return () => window.clearTimeout(timer);
  }, [result]);

  async function copy() {
    setResult(undefined);
    try {
      await navigator.clipboard.writeText(text);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }

  const Icon = result === "copied" ? Check : result === "failed" ? CircleAlert : Copy;
  const feedback = result === "copied"
    ? msg("已复制")
    : result === "failed"
      ? translate("复制失败，请手动复制。", "Copy failed. Select and copy manually.")
      : "";
  return (
    <>
      <button
        className="copy-text-button"
        type="button"
        aria-label={label}
        title={feedback || label}
        data-result={result}
        disabled={!text}
        onClick={copy}
      >
        <Icon size={15} aria-hidden="true" />
        {showText && msg("复制")}
      </button>
      <span className="copy-text-feedback" aria-live="polite" aria-atomic="true">
        {feedback}
      </span>
    </>
  );
}

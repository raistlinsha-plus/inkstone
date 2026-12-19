import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

// WebKit shows title on hover only. Mirror the complete range on keyboard
// focus, outside the scroll container that clips bars at the window edge.
export default function PlanningHint({ selector }: { selector: string }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const focus = (e: FocusEvent) => {
      const el = e.target;
      setTarget(
        el instanceof HTMLElement &&
          el.matches(selector) &&
          el.matches(":focus-visible") &&
          el.title
          ? el
          : null,
      );
    };
    const clear = () => setTarget(null);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", clear);
    document.addEventListener("scroll", clear, true);
    window.addEventListener("resize", clear);
    return () => {
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", clear);
      document.removeEventListener("scroll", clear, true);
      window.removeEventListener("resize", clear);
    };
  }, [selector]);
  if (!target?.isConnected) return null;
  const rect = target.getBoundingClientRect();
  const width = Math.min(window.innerWidth - 24, 330);
  const left = Math.max(
    12,
    Math.min(
      window.innerWidth - 12 - width,
      rect.left + rect.width / 2 - width / 2,
    ),
  );
  const position =
    rect.top > 100
      ? { bottom: window.innerHeight - rect.top + 6 }
      : { top: rect.bottom + 6 };
  return createPortal(
    <div
      aria-hidden="true"
      className="planning-focus-hint"
      style={{ left, maxWidth: width, ...position }}
    >
      {target.title}
    </div>,
    document.body,
  );
}

import { useEffect, useRef, useState, type ReactNode } from "react";
import { BriefcaseBusiness, ChevronDown } from "lucide-react";
import { translate as t } from "../i18n";
import { isImeEvent } from "../platform/ime";
import { dismissOnOutside } from "../platform/menu";

export default function ComposerTools({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    return dismissOnOutside(
      (event) =>
        event
          .composedPath()
          .some(
            (node) =>
              node === group.current ||
              (node instanceof Element && !!node.closest('[role="dialog"]')),
          ),
      () => setOpen(false),
    );
  }, [open]);
  return (
    <div
      ref={group}
      className="composer-tools"
      data-open={open}
      onKeyDown={(e) => {
        if (
          e.key !== "Escape" ||
          !open ||
          isImeEvent(e.nativeEvent) ||
          !group.current?.contains(e.target as Node)
        )
          return;
        e.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <button
        type="button"
        ref={trigger}
        title={t("工具", "Tools")}
        aria-label={t("工具", "Tools")}
        className="composer-tools-trigger composer-add-source"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <BriefcaseBusiness size={15} />
        {t("工具", "Tools")}
        <ChevronDown size={12} />
      </button>
      <div className="composer-tools-actions" hidden={!open}>{children}</div>
    </div>
  );
}

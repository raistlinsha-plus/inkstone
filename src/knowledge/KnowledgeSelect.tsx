import type { ComponentPropsWithoutRef } from "react";
import { ChevronDown } from "lucide-react";
import "./knowledge-select.css";

// Keep native select behavior, including type-to-search and assistive labels.
// A separate icon gives WebKit and Chromium the same trailing inset.
export function KnowledgeSelect(props: ComponentPropsWithoutRef<"select">) {
  return (
    <span className="knowledge-select">
      <select {...props} />
      <ChevronDown size={16} strokeWidth={1.8} aria-hidden="true" />
    </span>
  );
}

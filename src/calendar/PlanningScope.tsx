import { ListFilter, Check } from "lucide-react";
import { useLocale } from "../i18n";
import type { CalendarDocument } from "../content/calendar";
import { dismissDetailsOnOutside } from "../platform/menu";
import "./planning-scope.css";

export const PERSONAL_CALENDAR = "personal-calendar";
export const GLOBAL_PLAN = "my-plan-v1";
export type PlanLayout = "list" | "board" | "gantt";
export function migratePlanView(previous?: string | null) {
  if (!previous) return;
  try {
    for (const prefix of [
      "inkstone.calendar.view.",
      "inkstone:task-view:",
      "inkstone:tree-order:",
    ]) {
      const value = localStorage.getItem(prefix + previous);
      if (value && !localStorage.getItem(prefix + GLOBAL_PLAN))
        localStorage.setItem(prefix + GLOBAL_PLAN, value);
    }
  } catch {
    /* Never block first use. */
  }
}
export function filterPlan(documents: CalendarDocument[], filter: string) {
  if (!filter) return documents;
  return documents.filter((doc) => {
    const personal = !!doc.personal || doc.documentId === PERSONAL_CALENDAR;
    if (filter === "personal") return personal;
    if (filter === "documents") return !personal;
    return doc.projectId === filter;
  });
}

export function PlanningScope({
  value,
  change,
  spaces,
  disabled,
}: {
  value: string;
  change: (id: string) => void;
  spaces: { id: string; title: string }[];
  disabled: boolean;
}) {
  const { t } = useLocale();
  const choices = [
    { id: "", title: t("全部来源", "All sources") },
    { id: "personal", title: t("仅看个人", "Personal only") },
    { id: "documents", title: t("来自文档", "From notes") },
    ...spaces,
  ];
  const label = t("筛选来源", "Filter sources");
  return (
    <details
      className="plan-source-filter"
      ref={dismissDetailsOnOutside}
      onKeyDown={(e) => {
        if (e.key === "Escape" && e.currentTarget.open) {
          e.stopPropagation();
          e.currentTarget.open = false;
          e.currentTarget.querySelector("summary")?.focus();
        }
      }}
    >
      <summary
        title={label}
        aria-label={label}
        className={value ? "active" : ""}
      >
        <ListFilter size={15} />
        <span>
          {value
            ? (choices.find((x) => x.id === value)?.title ??
              t("来源不可用", "Unavailable"))
            : t("来源", "Source")}
        </span>
      </summary>
      <div role="group" aria-label={label}>
        {choices.map((item, i) => (
          <button
            key={item.id}
            type="button"
            className={i === 3 ? "plan-space-first" : ""}
            aria-pressed={item.id === value}
            disabled={disabled}
            title={item.title}
            onClick={(e) => {
              const popup = e.currentTarget.closest("details");
              if (popup) {
                popup.open = false;
                popup.querySelector("summary")?.focus();
              }
              change(item.id);
            }}
          >
            <span>{item.title}</span>
            {item.id === value && <Check size={15} />}
          </button>
        ))}
      </div>
    </details>
  );
}

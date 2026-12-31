import { ListFilter, Check } from "lucide-react";
import { useLocale } from "../i18n";
import type { CalendarDocument, CalendarWarning } from "../content/calendar";
import type { PlanningSource } from "../tasks/project";
import { useSourceNotices } from "./SourceNotices";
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
  documents,
  warnings,
  openSource,
  singleDocument,
}: {
  value: string;
  change: (id: string) => void;
  spaces: { id: string; title: string }[];
  disabled: boolean;
  documents: CalendarDocument[];
  warnings: CalendarWarning[];
  openSource: (source: PlanningSource, hash: string) => void;
  singleDocument: boolean;
}) {
  const { t } = useLocale();
  const notices = useSourceNotices(documents, warnings, openSource, disabled);
  const badge = notices.count > 0 && (
    <small className="plan-notice-count" aria-hidden="true">
      {notices.count}
    </small>
  );
  const entry = notices.available && (
    <button
      type="button"
      className="plan-notice-entry"
      aria-haspopup="dialog"
      onClick={(e) => {
        const menu = e.currentTarget.closest<HTMLDetailsElement>(
          "details.plan-source-filter",
        );
        if (menu) {
          menu.open = false;
          menu.querySelector("summary")?.focus();
        }
        notices.open();
      }}
    >
      <span>{notices.label}</span>
      {badge}
    </button>
  );
  if (singleDocument)
    return (
      <>
        {entry}
        {notices.dialog}
      </>
    );
  const choices = [
    { id: "", title: t("全部来源", "All sources") },
    { id: "personal", title: t("仅看个人", "Personal only") },
    { id: "documents", title: t("来自文档", "From notes") },
    ...spaces,
  ];
  const label = t("筛选来源", "Filter sources");
  return (
    <>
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
          aria-label={
            notices.count
              ? `${label} · ${notices.label} ${notices.count}`
              : label
          }
          className={value ? "active" : ""}
        >
          <ListFilter size={15} />
          <span>
            {value
              ? (choices.find((x) => x.id === value)?.title ??
                t("来源不可用", "Unavailable"))
              : t("来源", "Source")}
          </span>
          {badge}
        </summary>
        <div role="group" aria-label={label}>
          {entry}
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
      {notices.dialog}
    </>
  );
}

import { useEffect, useRef } from "react";

export function useCalendarFocus() {
  const scope = useRef<HTMLElement>(null);
  const origin = useRef<HTMLElement | null>(null);
  const originDay = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancel = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => cancel, []);
  const remember = () => {
    cancel();
    const active = document.activeElement;
    // The overflow dialog lives in a portal, outside the calendar section.
    // Remember its day as well as its event in case a resize remounts either.
    const popup = active?.closest<HTMLElement>('[role="dialog"][data-date]');
    originDay.current = popup?.dataset.date;
    origin.current =
      active instanceof HTMLElement &&
      (scope.current?.contains(active) || popup)
        ? active
        : null;
  };
  const restore = () => {
    cancel();
    const target = origin.current;
    const day = originDay.current;
    timer.current = setTimeout(
      () => {
        timer.current = null;
        const root = scope.current;
        if (!root) return;
        if (target?.isConnected && !target.hasAttribute("disabled")) {
          target.focus();
          if (document.activeElement === target) return;
        }
        const cell =
          day &&
          Array.from(
            root.querySelectorAll<HTMLElement>('[role="cell"][data-date]'),
          ).find((el) => el.dataset.date === day);
        const key = target?.dataset.planningKey;
        const segment =
          key &&
          Array.from(
            root.querySelectorAll<HTMLElement>("[data-planning-key]"),
          ).find((el) => el.dataset.planningKey === key);
        const fallback =
          (cell &&
            cell.querySelector<HTMLElement>('[aria-haspopup="dialog"]')) ||
          segment ||
          (cell && cell.querySelector<HTMLElement>('[role="link"]')) ||
          root.querySelector<HTMLElement>(
            ".calendar-main-actions .calendar-primary:not(:disabled)",
          );
        fallback?.focus();
      },
      day ? 100 : 0,
    );
  };
  return { scope, remember, restore };
}

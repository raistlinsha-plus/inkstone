import { CalendarDays, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Temporal } from "temporal-polyfill";
import { dateInZone, validDate } from "../content/calendar";
import { isImeEvent } from "../platform/ime";
import { dismissOnOutside } from "../platform/menu";
import { useLocale } from "../i18n";
import "./date-field.css";

// The grid always starts on Monday. Compact labels must stay distinct
// even when Intl's narrow format reuses the same initial for two days.
const weekdays = {
  "zh-CN": ["一", "二", "三", "四", "五", "六", "日"],
  "zh-TW": ["一", "二", "三", "四", "五", "六", "日"],
  en: ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"],
  ja: ["月", "火", "水", "木", "金", "土", "日"],
  ko: ["월", "화", "수", "목", "금", "토", "일"],
  es: ["Lu", "Ma", "Mi", "Ju", "Vi", "Sá", "Do"],
  fr: ["Lu", "Ma", "Me", "Je", "Ve", "Sa", "Di"],
  de: ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"],
};
interface Props {
  value: string;
  onChange: (iso: string) => void;
  type?: "date" | "datetime-local";
  "aria-label"?: string;
  hint?: string;
  autoFocus?: boolean;
  disabled?: boolean;
  required?: boolean;
  min?: string;
  filter?: boolean;
  timeZone?: string;
  defaultTime?: string;
  rangeStart?: string;
  rangeEnd?: string;
}

const validTime = (s: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
const clamp = (n: number, max: number) => Math.max(10, Math.min(n, max - 10));
function fitPanel(input: HTMLInputElement, panel: HTMLElement) {
  const r = input.getBoundingClientRect(),
    { width: w, height: h } = panel.getBoundingClientRect();
  const vw = window.innerWidth,
    vh = window.innerHeight;
  let left = r.left,
    top = r.bottom + 6;
  if (top + h > vh - 10) {
    if (r.top >= h + 16) top = r.top - h - 6;
    else if (r.right + w + 16 <= vw || r.left >= w + 16) {
      // On short windows, put the panel beside the field instead of covering it.
      left = r.right + w + 16 <= vw ? r.right + 6 : r.left - w - 6;
      top = r.top + (r.height - h) / 2;
    } else if (r.top > vh - r.bottom) top = r.top - h - 6;
  }
  panel.style.left = clamp(left, vw - w) + "px";
  panel.style.top = clamp(top, vh - h) + "px";
}

/** A wall-clock field. Conversion to an instant stays in the event/task editor. */
export default function DateField(props: Props) {
  const {
    value,
    onChange,
    type = "date",
    hint,
    disabled,
    autoFocus,
    required,
    min,
  } = props;
  const { t } = useLocale();
  const timed = type === "datetime-local";
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const [anchor, setAnchor] = useState<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<string>();
  const keyboard = useRef(false);
  const invalid = draft !== undefined;
  const error = timed
    ? t(
        "请输入有效日期和时间，如 2026-12-25 09:30",
        "Enter a date and time, e.g. 2026-12-25 09:30",
      )
    : min
      ? t(
          "请选择不早于 " + min + " 的有效日期",
          "Choose a valid date on or after " + min,
        )
      : t(
          "请输入有效日期，如 2026-12-25",
          "Enter a valid date, e.g. 2026-12-25",
        );
  useLayoutEffect(() => {
    input.current?.setCustomValidity(invalid ? error : "");
  }, [invalid, error]);
  useLayoutEffect(() => {
    setDraft(undefined);
  }, [value, type]);
  const open = (fromKey: boolean) => {
    const el = input.current;
    if (!el || el.matches(":disabled")) return;
    keyboard.current = fromKey;
    if (anchor && fromKey)
      document
        .getElementById(id)
        ?.querySelector<HTMLElement>("[data-day][tabindex='0']")
        ?.focus();
    else setAnchor(el);
  };
  const close = (restore: boolean) => {
    setAnchor(null);
    if (restore) input.current?.focus({ preventScroll: true });
  };
  const accept = (s: string) => {
    setDraft(undefined);
    if (s !== value && !input.current?.matches(":disabled")) onChange(s);
  };
  const panel =
    anchor &&
    !disabled &&
    createPortal(
      <DatePanel
        {...props}
        key={value}
        id={id}
        anchor={anchor}
        keyboard={keyboard.current}
        close={close}
        onChange={(s) => {
          accept(s);
          close(true);
        }}
      />,
      // Stay inside the current modal/inert boundary and disclosure, but outside
      // its <label>, scrolling body and native form submission path.
      anchor.closest(".calendar-options-panel, [role=dialog]") ?? document.body,
    );
  return (
    <span className="date-field" data-clock={timed || undefined}>
      <input
        ref={input}
        type="text"
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        aria-label={props["aria-label"]}
        aria-haspopup="dialog"
        aria-expanded={!!panel}
        aria-controls={panel ? id : undefined}
        aria-invalid={invalid || undefined}
        required={required}
        disabled={disabled}
        placeholder={hint ?? (timed ? "YYYY-MM-DD HH:mm" : "YYYY-MM-DD")}
        title={invalid ? error : timed ? "YYYY-MM-DD HH:mm" : "YYYY-MM-DD"}
        value={draft ?? value.replace("T", " ")}
        onChange={(e) => {
          const raw = e.currentTarget.value;
          const s = raw.trim().replaceAll("/", "-").replace(" ", "T");
          const date = s.slice(0, 10);
          if (!s) {
            if (required) setDraft(raw);
            else accept("");
          } else if (
            validDate(date) &&
            (!min || date >= min) &&
            (timed ? s[10] === "T" && validTime(s.slice(11)) : s === date)
          )
            accept(s);
          else setDraft(raw);
        }}
        onClick={() => open(false)}
        onBlur={() => {
          if (props.filter) setDraft(undefined);
        }}
        onKeyDown={(e) => {
          if (isImeEvent(e.nativeEvent)) return;
          if (e.key === "ArrowDown" || e.key === "F4") {
            e.preventDefault();
            e.stopPropagation();
            open(true);
          } else if (e.key === "Escape" && invalid) {
            e.preventDefault();
            e.stopPropagation();
            setDraft(undefined);
          } else if (e.key === "Enter" && anchor) {
            e.preventDefault();
            e.stopPropagation();
            if (invalid) e.currentTarget.reportValidity();
            else close(true);
          }
        }}
      />
      <CalendarDays aria-hidden="true" size={16} />
      {panel}
    </span>
  );
}

function DatePanel({
  id,
  anchor,
  keyboard,
  close,
  value,
  onChange,
  min,
  rangeStart,
  rangeEnd,
  required,
  type,
  timeZone,
  defaultTime = "09:00",
}: Props & {
  id: string;
  anchor: HTMLInputElement;
  keyboard: boolean;
  close: (restore: boolean) => void;
}) {
  const { language, t } = useLocale();
  const timed = type === "datetime-local";
  const panel = useRef<HTMLDivElement>(null);
  const [today] = useState(() => {
    try {
      return dateInZone(new Date(), timeZone);
    } catch {
      return dateInZone();
    }
  });
  const selected = value.slice(0, 10);
  const [cursor, setCursor] = useState(() => {
    const day = validDate(selected)
      ? selected
      : validDate(rangeStart ?? "")
        ? rangeStart!
        : today;
    return min && day < min ? min : day;
  });
  const [clock, setClock] = useState(value.slice(11) || defaultTime);
  const [day, setDay] = useState(cursor);
  const focusDay = useRef(keyboard);
  const dt = Temporal.PlainDate.from(cursor);
  const first = dt.with({ day: 1 });
  const monday = first.subtract({ days: first.dayOfWeek - 1 });
  const heading = new Intl.DateTimeFormat(language, {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(cursor + "T12:00:00Z"));
  const tomorrow = Temporal.PlainDate.from(today).add({ days: 1 }).toString();
  const available = (d: string) =>
    d.length === 10 && d >= "0001-01-01" && (!min || d >= min);
  const move = (target: Temporal.PlainDate, focus: boolean) => {
    const d = target.toString();
    if (!available(d)) return;
    focusDay.current = focus;
    setCursor(d);
  };
  const select = (d: string) => {
    if (timed) {
      setDay(d);
      setCursor(d);
    } else onChange(d);
  };
  useLayoutEffect(() => {
    const el = panel.current!;
    // A top-layer popover avoids clipping even inside an overflowing sheet.
    if (typeof el.showPopover === "function" && !el.matches(":popover-open"))
      el.showPopover();
    const fit = () => fitPanel(anchor, el);
    fit();
    // Suppress the backdrop mousedown from this same pointer gesture so the
    // first click outside a picker never discards the entire enclosing draft.
    const backdrop = anchor.closest(".modal-backdrop");
    const protect = (e: PointerEvent) => {
      if (e.target === backdrop) e.preventDefault();
    };
    document.addEventListener("pointerdown", protect, true);
    const stop = dismissOnOutside(
      (e) => e.composedPath().includes(anchor) || e.composedPath().includes(el),
      () => close(false),
    );
    const keys = (e: KeyboardEvent) => {
      if (isImeEvent(e)) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        close(true);
      } else if (e.key === "Tab" && el.contains(e.target as Node)) {
        const items = Array.from(
          el.querySelectorAll<HTMLElement>(
            "button:not(:disabled):not([tabindex='-1']),input",
          ),
        );
        const index =
          items.indexOf(document.activeElement as HTMLElement) +
          (e.shiftKey ? -1 : 1);
        e.preventDefault();
        e.stopImmediatePropagation();
        if (items[index]) items[index].focus();
        else close(true);
      }
    };
    window.addEventListener("keydown", keys, true);
    window.addEventListener("resize", fit);
    window.addEventListener("scroll", fit, true);
    return () => {
      stop();
      document.removeEventListener("pointerdown", protect, true);
      window.removeEventListener("keydown", keys, true);
      window.removeEventListener("resize", fit);
      window.removeEventListener("scroll", fit, true);
    };
  }, [anchor]);
  useLayoutEffect(() => {
    if (focusDay.current) {
      panel.current
        ?.querySelector<HTMLButtonElement>("[data-day][tabindex='0']")
        ?.focus({ preventScroll: true });
      focusDay.current = false;
    }
  }, [cursor]);
  const previous = dt.subtract({ months: 1 }),
    next = dt.add({ months: 1 });
  const start =
    min && previous.toString() < min ? Temporal.PlainDate.from(min) : previous;
  return (
    <div
      ref={panel}
      id={id}
      className="date-panel"
      role="dialog"
      popover={typeof anchor.showPopover === "function" ? "manual" : undefined}
      aria-label={t("选择日期", "Choose date")}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="date-panel-heading">
        <strong aria-live="polite">{heading}</strong>
        <button
          type="button"
          aria-label={t("上个月", "Previous month")}
          disabled={previous.year < 1 || start.month === dt.month}
          onClick={() => move(start, false)}
        >
          <ChevronLeft size={17} />
        </button>
        <button
          type="button"
          aria-label={t("下个月", "Next month")}
          disabled={next.year > 9999}
          onClick={() => move(next, false)}
        >
          <ChevronRight size={17} />
        </button>
      </div>
      <div className="date-panel-week" aria-hidden="true">
        {weekdays[language].map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <div
        className="date-panel-grid"
        role="group"
        aria-label={heading}
        onKeyDown={(e) => {
          if (isImeEvent(e.nativeEvent)) return;
          const date = (e.target as HTMLElement).dataset.day;
          if (!date) return;
          const current = Temporal.PlainDate.from(date);
          const delta: Record<string, number> = {
            ArrowLeft: -1,
            ArrowRight: 1,
            ArrowUp: -7,
            ArrowDown: 7,
            Home: 1 - current.dayOfWeek,
            End: 7 - current.dayOfWeek,
          };
          if (Object.hasOwn(delta, e.key))
            move(current.add({ days: delta[e.key] }), true);
          else if (e.key === "PageUp" || e.key === "PageDown")
            move(
              current.add({
                months: (e.key === "PageUp" ? -1 : 1) * (e.shiftKey ? 12 : 1),
              }),
              true,
            );
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        {Array.from({ length: 42 }, (_, i) => {
          const date = monday.add({ days: i }),
            iso = date.toString();
          return (
            <button
              type="button"
              key={iso}
              data-day={iso}
              disabled={!available(iso)}
              data-neighbor={date.month !== dt.month || undefined}
              tabIndex={cursor === iso ? 0 : -1}
              aria-label={iso}
              aria-current={iso === today ? "date" : undefined}
              aria-pressed={iso === (timed ? day : selected)}
              data-range={
                (rangeStart &&
                  rangeEnd &&
                  iso >= rangeStart &&
                  iso <= rangeEnd) ||
                undefined
              }
              onClick={() => select(iso)}
            >
              {date.day}
            </button>
          );
        })}
      </div>
      {timed && (
        <div className="date-panel-time">
          <Clock3 size={16} />
          <span>{t("时间", "Time")}</span>
          <input
            type="text"
            aria-label={t("时间", "Time")}
            value={clock}
            aria-invalid={!validTime(clock) || undefined}
            placeholder="HH:mm"
            onFocus={(e) => e.currentTarget.select()}
            onChange={(e) => setClock(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeEvent(e.nativeEvent)) {
                e.preventDefault();
                if (validTime(clock)) onChange(day + "T" + clock);
              }
            }}
          />
        </div>
      )}
      <div className="date-panel-footer">
        {!required && (
          <button data-clear type="button" onClick={() => onChange("")}>
            {t("清除", "Clear")}
          </button>
        )}
        <button
          type="button"
          disabled={!available(today)}
          onClick={() => select(today)}
        >
          {t("今天", "Today")}
        </button>
        <button
          type="button"
          disabled={!available(tomorrow)}
          onClick={() => select(tomorrow)}
        >
          {t("明天", "Tomorrow")}
        </button>
        {timed && (
          <button
            className="confirm-time"
            type="button"
            disabled={!validTime(clock)}
            onClick={() => onChange(day + "T" + clock)}
          >
            {t("确定", "Apply")}
          </button>
        )}
      </div>
    </div>
  );
}

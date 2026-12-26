import { Temporal } from "temporal-polyfill";
import { translate as t } from "../i18n";
import { dateTimeInput, zonedInput } from "../content/calendar";

// 1 and 7 are the daily and weekly intervals stored by 2.x.
// Non-interval rules use separate codes to avoid interpreting months as day counts.
export const rules = [1, 7, 5, 31, 32];
export type Scope = "one" | "future" | "all";
export const scopeLabels = () => ({
  one: t("仅本次", "This time"),
  future: t("本次及以后", "This and later"),
  all: t("整个系列", "Whole series"),
});
export const ruleName = (n: number) =>
  ({
    0: t("不重复", "Never"),
    1: t("每天", "Daily"),
    7: t("每周", "Weekly"),
    5: t("周一到周五", "Weekdays"),
    31: t("每月同日", "Monthly"),
    32: t("每月末次同星期", "Last weekday of its kind"),
  })[n];

export const distance = (a: string, b: string) =>
  Temporal.PlainDate.from(a).until(b).days;
export function offset(day: string, rule: number, i: number) {
  if (!i) return 0;
  if (rule === 1 || rule === 7) return i * rule;
  const base = Temporal.PlainDate.from(day);
  if (rule === 5) {
    let d = base,
      n = i;
    do {
      d = d.add({ days: 1 });
      if (d.dayOfWeek <= 5) n--;
    } while (n > 0);
    return base.until(d).days;
  }
  let d = base.add({ months: i });
  if (rule === 32) {
    const last = d.with({ day: d.daysInMonth });
    d = last.subtract({ days: (last.dayOfWeek - base.dayOfWeek + 7) % 7 });
  }
  return base.until(d).days;
}
export function repeatHint(day: string, rule: number, count: number) {
  if (!day || !rule || !Number.isInteger(count) || count < 2 || count > 52)
    return "";
  try {
    const base = Temporal.PlainDate.from(day);
    const end = base.add({ days: offset(day, rule, count - 1) });
    const weekday = base.toLocaleString(t("zh-CN", "en-US"), {
      weekday: "long",
    });
    const text =
      rule === 32
        ? t(
            "从下月起，每月最后一个" + weekday,
            "From next month, the last " + weekday + " each month",
          )
        : rule === 31
          ? t("短月取月末", "Shorter months use their last day")
          : t("含本次", "Including this occurrence");
    const examples=Array.from({length:Math.min(count-1,3)},(_,i)=>base.add({days:offset(day,rule,i)}).toString());
    return text + " · " + count + t(" 次 · "," occurrences · ") + examples.join(" / ") + (count>4?" … ":" → ") + end.toString();
  } catch {
    return "";
  }
}
// Zoned arithmetic is deliberately in local wall time. A gap or an ambiguous
// hour aborts the entire preview, before any write is attempted.
export function movedInstant(at: string, zone: string, minutes: number) {
  if (minutes === 0) return at;
  return zonedInput(
    Temporal.PlainDateTime.from(dateTimeInput(at, zone))
      .add({ minutes })
      .toString(),
    zone,
  );
}
export function localMinutes(from: string, to: string, zone: string) {
  return Temporal.PlainDateTime.from(dateTimeInput(from, zone)).until(
    dateTimeInput(to, zone),
    { largestUnit: "minute" },
  ).minutes;
}

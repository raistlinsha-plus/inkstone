import {
  type CalendarEvent,
  addDays,
  dateTimeInput,
  parseCalendar,
  saveCalendarEvent,
} from "../content/calendar";
import {
  distance,
  localMinutes,
  movedInstant,
  offset,
  rules,
  type Scope,
} from "./repeatRules";
import { translate as t } from "../i18n";
type Series = {
  root: string;
  rule: number;
  index: number;
  count: number;
  exception?: boolean;
};
export function seriesOf(e?: CalendarEvent) {
  const s = e?.inkstoneSeries as Series | undefined;
  if (
    s &&
    typeof s.root === "string" &&
    /^[0-9a-f-]{36}$/i.test(s.root) &&
    rules.includes(s.rule) &&
    Number.isInteger(s.index) &&
    Number.isInteger(s.count) &&
    s.index >= 1 &&
    s.index <= s.count &&
    s.count <= 52
  )
    return s;
}
function shift(e: CalendarEvent, start: number, end: number) {
  const move = (v: string, n: number) =>
    e.allDay ? addDays(v, n) : movedInstant(v, e.timeZone, n);
  return { ...e, start: move(e.start, start), end: move(e.end, end) };
}
export function scheduleEvents(e: CalendarEvent, rule: number, count: number) {
  if (
    !rules.includes(rule) ||
    !Number.isInteger(count) ||
    count < 2 ||
    count > 52 ||
    e.status !== "planned"
  )
    throw Error(
      t(
        "请为待办日程设置 2 到 52 次重复。",
        "Choose 2–52 occurrences of a planned event.",
      ),
    );
  const day = e.allDay
    ? e.start
    : dateTimeInput(e.start, e.timeZone).slice(0, 10);
  return Array.from({ length: count }, (_, i) => {
    const n = offset(day, rule, i) * (e.allDay ? 1 : 1440);
    return {
      ...shift(e, n, n),
      id: i ? crypto.randomUUID() : e.id,
      inkstoneSeries: { root: e.id, index: i + 1, count, rule },
    };
  });
}
export function seriesTargets(rows:CalendarEvent[], base:CalendarEvent, scope:Scope){
  const meta=seriesOf(base);
  if(!meta || scope==="one")return [];
  return rows.filter(row=>{
    const s=seriesOf(row);
    return !!s && s.root===meta.root && !s.exception && s.count===meta.count &&
      s.rule===meta.rule && row.id!==base.id && row.status==="planned" &&
      row.allDay===base.allDay && row.timeZone===base.timeZone &&
      (scope!=="future" || s.index>=meta.index);
  });
}

export function saveEvents(
  source: string,
  e: CalendarEvent,
  copies: CalendarEvent[] = [],
  scope: Scope = "one",
) {
  const meta = seriesOf(e);
  if (!meta) return saveCalendarEvent(source, e);
  const rows = parseCalendar(source).events;
  const base = rows.find((row) => row.id === e.id);
  if (!base) return [e, ...copies].reduce(saveCalendarEvent, source);
  if (
    e.start === base.start &&
    e.end === base.end &&
    e.allDay === base.allDay &&
    e.timeZone === base.timeZone
  )
    return saveCalendarEvent(source, e);
  if (scope === "one")
    return saveCalendarEvent(source, {
      ...e,
      inkstoneSeries: { ...meta, exception: true },
    });
  if (base.allDay !== e.allDay || base.timeZone !== e.timeZone)
    throw Error(
      t(
        "切换全天或时区时，请仅修改本次。",
        "Change time zone or all-day mode for this event only.",
      ),
    );
  const diff = (a: string, b: string) =>
    base.allDay ? distance(a, b) : localMinutes(a, b, base.timeZone);
  const start = diff(base.start, e.start),
    end = diff(base.end, e.end);
  let next = saveCalendarEvent(source, e);
  for (const row of seriesTargets(rows,base,scope)) {
    next = saveCalendarEvent(next, shift(row, start, end));
  }
  return next;
}

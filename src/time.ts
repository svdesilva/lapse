/**
 * Days are whole calendar days counted from 1970-01-01. Every metric in lapse works on
 * days. A day is a date, not an instant: with a project `timezone`, a timestamp lands
 * on its local date, so days roll over at local midnight, and DST changes never split
 * or merge days.
 */

export const DAY_MS = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();

function format(timeZone: string): Intl.DateTimeFormat {
  let f = formats.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" });
    formats.set(timeZone, f);
  }
  return f;
}

/** True when `name` is an IANA time zone this runtime knows, such as `America/Lima`. */
export function isTimeZone(name: string): boolean {
  try {
    format(name);
    return true;
  } catch {
    return false;
  }
}

/** The day that contains a timestamp in milliseconds, in UTC or in `timeZone`. */
export function dayOf(ms: number, timeZone?: string): number {
  if (!timeZone || timeZone === "UTC") return Math.floor(ms / DAY_MS);
  const parts = format(timeZone).formatToParts(ms);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return Date.UTC(get("year"), get("month") - 1, get("day")) / DAY_MS;
}

/** The current day, in UTC or in `timeZone`. */
export function today(now: number = Date.now(), timeZone?: string): number {
  return dayOf(now, timeZone);
}

/** A day as `YYYY-MM-DD`. */
export function isoDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

/** A day as a short label such as `3 Dec`. */
export function shortDay(day: number): string {
  const d = new Date(day * DAY_MS);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]}`;
}

/** Parse `YYYY-MM-DD` into a day. */
export function parseDay(iso: string): number {
  const ms = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(ms)) throw new Error(`Not a date: ${iso}`);
  return dayOf(ms);
}

/** 0 for Sunday through 6 for Saturday. */
export function weekday(day: number): number {
  return new Date(day * DAY_MS).getUTCDay();
}

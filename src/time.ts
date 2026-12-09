/** Days are whole UTC days since the Unix epoch. Every metric in lapse works on days. */

export const DAY_MS = 86_400_000;

/** The UTC day that contains a timestamp in milliseconds. */
export function dayOf(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

/** The current UTC day. */
export function today(now: number = Date.now()): number {
  return dayOf(now);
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

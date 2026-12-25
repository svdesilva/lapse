/**
 * Daily metrics as rows, for spreadsheets and warehouses. One row per day with the
 * numbers behind the dashboard, computed from the same per-user-day activity.
 */

import type { Activity } from "./activity.js";
import { newUsers, stickinessAt } from "./metrics.js";
import { isoDay } from "./time.js";

export interface DailyRow {
  /** The day as `YYYY-MM-DD`. */
  day: string;
  /** Users active that day. */
  dau: number;
  /** Average daily actives over the 7 days ending that day. */
  avgDau: number;
  /** Users active in the 7 days ending that day. */
  wau: number;
  /** Users active in the 28 days ending that day. */
  mau: number;
  /** avgDau / mau. */
  stickiness: number;
  /** Users whose first day it was. */
  newUsers: number;
}

export const DEFAULT_EXPORT_DAYS = 90;
export const MAX_EXPORT_DAYS = 366;

/** Rows for the `days` days ending on `endDay`, oldest first. */
export function dailyRows(a: Activity, endDay: number, days = DEFAULT_EXPORT_DAYS): DailyRow[] {
  const out: DailyRow[] = [];
  for (let d = endDay - days + 1; d <= endDay; d++) {
    const p = stickinessAt(a, d);
    out.push({ day: isoDay(d), dau: a.activeOn(d).size, avgDau: p.avgDau, wau: p.wau, mau: p.mau, stickiness: p.stickiness, newUsers: newUsers(a, d, d) });
  }
  return out;
}

export const CSV_HEADER = "day,dau,avg_dau_7d,wau,mau,stickiness,new_users";

/** RFC 4180 lines with a header, `\n` endings and a trailing newline. Ratios keep four decimals. */
export function toCsv(rows: readonly DailyRow[]): string {
  const lines = rows.map((r) => [r.day, r.dau, trim(r.avgDau, 2), r.wau, r.mau, trim(r.stickiness, 4), r.newUsers].join(","));
  return [CSV_HEADER, ...lines].join("\n") + "\n";
}

/** Clamp a `?days=` value to a whole number of days lapse will compute. */
export function exportDays(raw: string | null | undefined): number {
  const n = raw ? Number(raw) : DEFAULT_EXPORT_DAYS;
  if (!Number.isFinite(n)) return DEFAULT_EXPORT_DAYS;
  return Math.min(MAX_EXPORT_DAYS, Math.max(1, Math.floor(n)));
}

/** A number with at most `places` decimals and no trailing zeros, so 0.5 stays `0.5` and 3 stays `3`. */
function trim(n: number, places: number): string {
  return String(Number(n.toFixed(places)));
}

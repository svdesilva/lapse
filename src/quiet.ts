/**
 * Quiet periods: date ranges, such as holidays or planned downtime, when low usage is
 * expected. No alert fires for a week that touches one, and their days are left out of
 * the baselines that later weeks are compared against.
 */

import { isoDay, parseDay } from "./time.js";

export interface QuietPeriod {
  /** First day, `YYYY-MM-DD`, in the project's time zone. */
  from: string;
  /** Last day, `YYYY-MM-DD`, inclusive. */
  to: string;
  /** Shown in logs, such as "Year-end holidays". */
  reason?: string | undefined;
}

/** The longest period accepted, so a typo in a year does not silence alerts for good. */
export const MAX_QUIET_DAYS = 62;

/** Validate a `quietPeriods` array from the config. */
export function parseQuietPeriods(value: unknown, where: string): QuietPeriod[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${where} must be an array of { "from", "to" } date ranges.`);
  return value.map((p, i) => {
    const at = `${where}[${i}]`;
    if (!p || typeof p !== "object") throw new Error(`${at} must be an object with "from" and "to".`);
    const { from, to, reason } = p as Record<string, unknown>;
    const day = (v: unknown, key: string) => {
      if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v) || isoDay(safeParse(v)) !== v) {
        throw new Error(`${at}.${key} must be a date like "2026-12-24".`);
      }
      return parseDay(v);
    };
    const start = day(from, "from");
    const end = day(to, "to");
    if (end < start) throw new Error(`${at}: "to" is before "from".`);
    if (end - start + 1 > MAX_QUIET_DAYS) throw new Error(`${at} is longer than ${MAX_QUIET_DAYS} days.`);
    if (reason !== undefined && typeof reason !== "string") throw new Error(`${at}.reason must be a string.`);
    return { from: from as string, to: to as string, ...(reason ? { reason } : {}) };
  });
}

function safeParse(iso: string): number {
  try {
    return parseDay(iso);
  } catch {
    return Number.NaN;
  }
}

/** Every day covered by any of the periods. */
export function quietDays(periods: readonly QuietPeriod[]): Set<number> {
  const out = new Set<number>();
  for (const p of periods) for (let d = parseDay(p.from); d <= parseDay(p.to); d++) out.add(d);
  return out;
}

/** True when any day in `[from, to]` is quiet. */
export function overlapsQuiet(quiet: ReadonlySet<number> | undefined, from: number, to: number): boolean {
  if (!quiet || quiet.size === 0) return false;
  for (let d = from; d <= to; d++) if (quiet.has(d)) return true;
  return false;
}

/** The first period that touches `[from, to]`, for saying why alerts were held back. */
export function quietPeriodIn(periods: readonly QuietPeriod[], from: number, to: number): QuietPeriod | undefined {
  return periods.find((p) => parseDay(p.from) <= to && parseDay(p.to) >= from);
}

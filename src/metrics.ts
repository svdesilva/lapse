/**
 * Stickiness metrics. Every function is pure: it reads an {@link Activity} and a day.
 *
 * Definitions (see docs/metrics.md for the reasoning):
 * - DAU: users active on a day.
 * - WAU: users active in the 7 days ending on a day.
 * - MAU: users active in the 28 days ending on a day. 28 rather than 30 so every
 *   window holds exactly four of each weekday.
 * - Stickiness: average DAU over the last 7 days divided by MAU. "On a typical day,
 *   what share of this month's users came back?"
 * - WAU/MAU: the weekly version of the same question, for products used weekly.
 */

import type { Activity } from "./activity.js";
import { overlapsQuiet } from "./quiet.js";

export interface StickinessPoint {
  day: number;
  /** Average daily actives over the 7 days ending on `day`. */
  avgDau: number;
  wau: number;
  mau: number;
  /** avgDau / mau, between 0 and 1. */
  stickiness: number;
  /** wau / mau, between 0 and 1: the share of this month's users who came in the last week. */
  wauMau: number;
}

/** Stickiness and its parts for the windows ending on `day`. */
export function stickinessAt(a: Activity, day: number): StickinessPoint {
  let dauSum = 0;
  for (let d = day - 6; d <= day; d++) dauSum += a.activeOn(d).size;
  const avgDau = dauSum / 7;
  const wau = a.activeBetween(day - 6, day).size;
  const mau = a.activeBetween(day - 27, day).size;
  return { day, avgDau, wau, mau, stickiness: mau === 0 ? 0 : avgDau / mau, wauMau: mau === 0 ? 0 : wau / mau };
}

/** One point per week, oldest first, the last one ending on `endDay`. */
export function weeklyStickiness(a: Activity, endDay: number, weeks: number): StickinessPoint[] {
  const out: StickinessPoint[] = [];
  for (let k = weeks - 1; k >= 0; k--) out.push(stickinessAt(a, endDay - 7 * k));
  return out;
}

/** One point per day, oldest first, the last one on `endDay`. */
export function dailyStickiness(a: Activity, endDay: number, days: number): StickinessPoint[] {
  const out: StickinessPoint[] = [];
  for (let d = endDay - days + 1; d <= endDay; d++) out.push(stickinessAt(a, d));
  return out;
}

export interface Cohort {
  /** First day of the cohort's signup week. */
  start: number;
  size: number;
  /**
   * `retention[k - 1]` is the share of the cohort active in their week k, counted from
   * each user's own first day. `null` while that week has not finished for everyone.
   */
  retention: (number | null)[];
}

/**
 * Weekly signup cohorts, oldest first. The newest cohort is the 7 days ending on
 * `endDay`. Retention is anchored on each user's first day, so a Sunday signup and a
 * Monday signup are measured over the same length of time.
 */
export function cohorts(a: Activity, endDay: number, weeks = 8, horizon = 6): Cohort[] {
  const out: Cohort[] = [];
  for (let i = 0; i < weeks; i++) {
    const start = endDay - 7 * weeks + 1 + 7 * i;
    const end = start + 6;
    const members: [string, number][] = [];
    for (const [userId, info] of a.users) {
      if (info.firstDay >= start && info.firstDay <= end) members.push([userId, info.firstDay]);
    }
    const retention: (number | null)[] = [];
    for (let k = 1; k <= horizon; k++) {
      if (end + 7 * k + 6 > endDay || members.length === 0) {
        retention.push(null);
        continue;
      }
      let kept = 0;
      for (const [userId, first] of members) {
        if (a.daysActive(userId, first + 7 * k, first + 7 * k + 6) > 0) kept++;
      }
      retention.push(kept / members.length);
    }
    out.push({ start, size: members.length, retention });
  }
  return out;
}

export interface RetentionCurve {
  /**
   * `average[k]` is the share of earlier signups active in week k, pooled across every
   * cohort that has finished week k (weighted by cohort size). Week 0 is 1 by definition.
   * `null` where no earlier cohort has finished that week.
   */
  average: (number | null)[];
  /** How many cohorts and users each average point pools. */
  pooled: { cohorts: number; users: number }[];
  /**
   * The newest cohort with a finished week 1, with its own curve (week 0 first), so it
   * can be read against the average. It is left out of the average.
   */
  latest?: { start: number; size: number; retention: (number | null)[] } | undefined;
}

/** The average retention curve across cohorts, with the newest measurable cohort apart. */
export function retentionCurve(list: readonly Cohort[]): RetentionCurve {
  const horizon = list[0]?.retention.length ?? 0;
  const latestIndex = list.findLastIndex((c) => c.size > 0 && c.retention[0] !== null && c.retention[0] !== undefined);
  const earlier = latestIndex === -1 ? [] : list.slice(0, latestIndex).filter((c) => c.size > 0);
  const average: (number | null)[] = [earlier.length ? 1 : null];
  const pooled = [{ cohorts: earlier.length, users: earlier.reduce((n, c) => n + c.size, 0) }];
  for (let k = 0; k < horizon; k++) {
    let kept = 0;
    let users = 0;
    let cohorts = 0;
    for (const c of earlier) {
      const r = c.retention[k];
      if (r === null || r === undefined) continue;
      kept += r * c.size;
      users += c.size;
      cohorts++;
    }
    average.push(users ? kept / users : null);
    pooled.push({ cohorts, users });
  }
  const latest = latestIndex === -1 ? undefined : list[latestIndex]!;
  return {
    average,
    pooled,
    latest: latest && { start: latest.start, size: latest.size, retention: [1, ...latest.retention] },
  };
}

export interface Habit {
  userId: string;
  /** Average active days per week over the four weeks before the last one. */
  habit: number;
  /** Active days in the last 7 days. */
  recent: number;
  lastSeen: number | undefined;
  accountId: string | undefined;
  plan: string | undefined;
}

/**
 * Each established user's usual rhythm against their last week. A user is established
 * once they have been around for the whole four-week baseline. Days in `quiet` are left
 * out of the baseline, and the habit is scaled to the days that remain.
 */
export function habits(a: Activity, endDay: number, quiet?: ReadonlySet<number>): Habit[] {
  const baseFrom = endDay - 34;
  const baseTo = endDay - 7;
  let baseDays = 28;
  if (quiet) for (let d = baseFrom; d <= baseTo; d++) if (quiet.has(d)) baseDays--;
  const out: Habit[] = [];
  if (baseDays < 7) return out;
  for (const [userId, info] of a.users) {
    if (info.firstDay > baseFrom) continue;
    let active = a.daysActive(userId, baseFrom, baseTo);
    if (baseDays < 28) for (const d of a.byUser.get(userId) ?? []) if (d >= baseFrom && d <= baseTo && quiet!.has(d)) active--;
    const habit = (active * 7) / baseDays;
    if (habit === 0) continue;
    out.push({
      userId,
      habit,
      recent: a.daysActive(userId, endDay - 6, endDay),
      lastSeen: a.lastSeen(userId, endDay),
      accountId: info.accountId,
      plan: info.plan,
    });
  }
  return out;
}

export interface Drift {
  /** Came at least `quietHabit` days a week, and not at all in the last 7 days. */
  goneQuiet: Habit[];
  /** Came at least `slipHabit` days a week, and at most half as often in the last 7 days. */
  slipping: Habit[];
}

export interface DriftOptions {
  quietHabit?: number;
  slipHabit?: number;
  /** Days left out of each user's baseline habit, such as holidays. */
  quiet?: ReadonlySet<number>;
}

/** Regular users whose last week broke their pattern, most regular first. */
export function drift(a: Activity, endDay: number, opts: DriftOptions = {}): Drift {
  const quietHabit = opts.quietHabit ?? 2;
  const slipHabit = opts.slipHabit ?? 3;
  const goneQuiet: Habit[] = [];
  const slipping: Habit[] = [];
  for (const h of habits(a, endDay, opts.quiet)) {
    if (h.habit >= quietHabit && h.recent === 0) goneQuiet.push(h);
    else if (h.habit >= slipHabit && h.recent > 0 && h.recent <= h.habit / 2) slipping.push(h);
  }
  const byHabit = (x: Habit, y: Habit) => y.habit - x.habit || x.userId.localeCompare(y.userId);
  return { goneQuiet: goneQuiet.sort(byHabit), slipping: slipping.sort(byHabit) };
}

export interface AccountHealth {
  accountId: string;
  /** Users active in the last 7 days. */
  current: number;
  /** Average weekly active users over the four weeks before. */
  baseline: number;
  /** current / baseline - 1, so -0.4 is a 40% drop. */
  change: number;
  seats: number;
}

/**
 * Weekly active users per account against that account's previous four weeks. Weeks
 * that touch a day in `quiet` are left out of the baseline.
 */
export function accountHealth(a: Activity, endDay: number, quiet?: ReadonlySet<number>): AccountHealth[] {
  const ks = [1, 2, 3, 4].filter((k) => !overlapsQuiet(quiet, endDay - 6 - 7 * k, endDay - 7 * k));
  if (ks.length === 0) return [];
  const weeks = [0, ...ks].map((k) => a.activeBetween(endDay - 6 - 7 * k, endDay - 7 * k));
  const members = new Map<string, string[]>();
  for (const [userId, info] of a.users) {
    if (!info.accountId) continue;
    const list = members.get(info.accountId);
    if (list) list.push(userId);
    else members.set(info.accountId, [userId]);
  }
  const out: AccountHealth[] = [];
  for (const [accountId, users] of members) {
    const counts = weeks.map((set) => users.filter((u) => set.has(u)).length);
    const current = counts[0] ?? 0;
    const baseline = counts.slice(1).reduce((s, n) => s + n, 0) / ks.length;
    if (baseline === 0) continue;
    out.push({ accountId, current, baseline, change: current / baseline - 1, seats: users.length });
  }
  return out.sort((x, y) => x.change - y.change || y.baseline - x.baseline);
}

export interface FeatureUsage {
  feature: string;
  /** Users who used the feature in the 28 days ending on the day. */
  users: number;
  /** users / MAU: the share of this month's active users who used it. */
  reach: number;
  /** Average daily users of the feature over the last 7 days. */
  avgDau: number;
  /** avgDau / users: on a typical day, the share of the feature's monthly users who used it. */
  stickiness: number;
}

/** Reach and stickiness per feature for the windows ending on `day`, widest reach first. */
export function featureUsage(a: Activity, day: number): FeatureUsage[] {
  const mau = a.activeBetween(day - 27, day).size;
  const out: FeatureUsage[] = [];
  for (const [feature, days] of a.features) {
    const monthly = new Set<string>();
    for (let d = day - 27; d <= day; d++) for (const u of days.get(d) ?? []) monthly.add(u);
    if (monthly.size === 0) continue;
    let dauSum = 0;
    for (let d = day - 6; d <= day; d++) dauSum += days.get(d)?.size ?? 0;
    const avgDau = dauSum / 7;
    out.push({ feature, users: monthly.size, reach: mau === 0 ? 0 : monthly.size / mau, avgDau, stickiness: avgDau / monthly.size });
  }
  return out.sort((x, y) => y.users - x.users || x.feature.localeCompare(y.feature));
}

/** Users seen for the first time in `[from, to]`. */
export function newUsers(a: Activity, from: number, to: number): number {
  let n = 0;
  for (const info of a.users.values()) if (info.firstDay >= from && info.firstDay <= to) n++;
  return n;
}

export function mean(xs: readonly number[]): number {
  return xs.length === 0 ? 0 : xs.reduce((s, x) => s + x, 0) / xs.length;
}

export function stdev(xs: readonly number[]): number {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
}

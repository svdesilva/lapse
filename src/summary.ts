/** A plain-language snapshot of one project, used by the dashboard, the digest and the API. */

import type { Activity } from "./activity.js";
import { pct, fmt } from "./detect.js";
import {
  type AccountHealth,
  type Cohort,
  type FeatureUsage,
  type Habit,
  type RetentionCurve,
  type StickinessPoint,
  accountHealth,
  cohorts,
  dailyStickiness,
  drift,
  featureUsage,
  newUsers,
  retentionCurve,
  stickinessAt,
  weeklyStickiness,
} from "./metrics.js";

export interface Summary {
  day: number;
  now: StickinessPoint;
  weekAgo: StickinessPoint;
  /** Twelve weekly points, oldest first. */
  weekly: StickinessPoint[];
  /** Ninety daily points, oldest first. */
  daily: StickinessPoint[];
  newUsersThisWeek: number;
  goneQuiet: Habit[];
  slipping: Habit[];
  accounts: AccountHealth[];
  cohorts: Cohort[];
  /** Average retention by week since signup, with the latest measurable cohort overlaid. */
  retentionCurve: RetentionCurve;
  /** Reach and stickiness per feature, widest reach first. Empty when no event names a feature. */
  features: FeatureUsage[];
  /** "On a typical day last week, 31% of this month's users came back." */
  headline: string;
  /** "Down 4.0 points on the week before." */
  change: string;
}

/** `segment` names a filtered population, e.g. "Pro", and appears in the headline. */
export function summarize(a: Activity, day: number, segment?: string): Summary {
  const now = stickinessAt(a, day);
  const weekAgo = stickinessAt(a, day - 7);
  const d = drift(a, day);
  const recent = cohorts(a, day, 8, 6);
  return {
    day,
    now,
    weekAgo,
    weekly: weeklyStickiness(a, day, 12),
    daily: dailyStickiness(a, day, 90),
    newUsersThisWeek: newUsers(a, day - 6, day),
    goneQuiet: d.goneQuiet,
    slipping: d.slipping,
    accounts: accountHealth(a, day),
    cohorts: recent,
    retentionCurve: retentionCurve(recent),
    features: featureUsage(a, day),
    headline: headline(now, segment),
    change: change(now, weekAgo),
  };
}

export function headline(now: StickinessPoint, segment?: string): string {
  if (now.mau === 0) return "No one has been counted yet. Add the snippet and lapse starts counting.";
  return `On a typical day last week, ${pct(now.stickiness)} of this month's ${fmt(now.mau)} ${segment ? `${segment} ` : ""}users came back.`;
}

export function change(now: StickinessPoint, before: StickinessPoint): string {
  if (now.mau === 0 || before.mau === 0) return "Not enough history yet to compare weeks.";
  const pts = (now.stickiness - before.stickiness) * 100;
  if (Math.abs(pts) < 0.5) return "Level with the week before.";
  return `${pts > 0 ? "Up" : "Down"} ${Math.abs(pts).toFixed(1)} points on the week before.`;
}

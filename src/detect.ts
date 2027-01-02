/**
 * Alert rules. Each rule compares this week with the same measure over the weeks
 * before, and fires only when the change is both large and unusual for this product.
 */

import type { Activity } from "./activity.js";
import { accountHealth, cohorts, drift, mean, stdev, stickinessAt, weeklyStickiness } from "./metrics.js";
import { overlapsQuiet } from "./quiet.js";
import { shortDay } from "./time.js";

export type Rule = "stickiness_drop" | "users_gone_quiet" | "users_slipping" | "account_drop" | "new_user_retention_drop";

/** Every rule, most general first; also the order findings of equal severity are reported in. */
export const RULES: readonly Rule[] = ["stickiness_drop", "users_gone_quiet", "users_slipping", "new_user_retention_drop", "account_drop"];
export type Severity = "warn" | "critical";

export interface Finding {
  rule: Rule;
  /** Identifies what the finding is about, so the same alert is not sent twice. */
  key: string;
  severity: Severity;
  /** One line, readable on a lock screen. */
  title: string;
  /** One to three sentences with the numbers behind the title. */
  detail: string;
  /** Up to ten users or accounts to look at first. */
  people?: { id: string; note: string }[];
  /** The numbers the rule compared and the thresholds they cleared. */
  evidence: Evidence;
}

/**
 * Why a rule fired, in numbers: what it measured, what it compared that with, how far
 * apart they are in standard deviations, and the thresholds (by config name) that had
 * to be cleared. Channels print it under the detail; the webhook carries it as JSON.
 */
export interface Evidence {
  /** `share` values are ratios (0.31 is 31%); `count` values are people. */
  unit: "share" | "count";
  observed: number;
  /** What `observed` covers: "this week" or "this cohort". */
  period: string;
  baseline: number;
  /** What `baseline` covers: "the previous 8 weeks", "the 3 cohorts before". */
  window: string;
  /** Standard deviations between them, signed, two decimals; null when the baseline has no spread. */
  z: number | null;
  /** Thresholds the finding cleared, by their `thresholds` config key. */
  thresholds: Partial<Record<keyof Thresholds, number>>;
}

export interface Thresholds {
  /** Skip stickiness alerts below this many monthly actives; the ratio is too noisy. */
  minMau: number;
  /** Stickiness must fall by at least this many percentage points... */
  stickinessDropPts: number;
  /** ...and sit at least this many standard deviations below the baseline. */
  stickinessZ: number;
  /** Weeks of history the stickiness baseline uses. */
  baselineWeeks: number;
  /** Fewest regular users going quiet in one week worth an alert. */
  quietMinUsers: number;
  /** How many times the usual weekly count of quiet users counts as unusual... */
  quietRatio: number;
  /** ...and how many Poisson standard deviations above the usual count it must be. */
  quietZ: number;
  /** Fewest regular users slipping in one week worth an alert. */
  slipMinUsers: number;
  /** How many times the usual weekly count of slipping users counts as unusual... */
  slipRatio: number;
  /** ...and how many Poisson standard deviations above the usual count it must be. */
  slipZ: number;
  /** Share drop in an account's weekly actives that counts as a drop (0.4 = 40%). */
  accountDrop: number;
  /** Ignore accounts that usually have fewer weekly actives than this. */
  accountMinBaseline: number;
  /** The fall in weekly actives must exceed this many Poisson standard deviations. */
  accountZ: number;
  /** Week-1 retention must fall this many points below the previous cohorts. */
  retentionDropPts: number;
  /** ...and be significant in a two-proportion test at this z (one-sided). */
  retentionZ: number;
  /** Ignore signup cohorts smaller than this. */
  cohortMinSize: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  minMau: 30,
  stickinessDropPts: 3,
  stickinessZ: 2,
  baselineWeeks: 8,
  quietMinUsers: 5,
  quietRatio: 1.5,
  quietZ: 3.5,
  slipMinUsers: 5,
  slipRatio: 1.5,
  slipZ: 4,
  accountDrop: 0.4,
  accountMinBaseline: 5,
  accountZ: 2,
  retentionDropPts: 8,
  retentionZ: 2.5,
  cohortMinSize: 20,
};

export interface DetectOptions {
  /**
   * Days of expected low usage (see `quietPeriods` in the config). A week that touches
   * one raises no alerts, and weeks that touch one are left out of every baseline.
   */
  quiet?: ReadonlySet<number>;
}

/** Run every rule for the week ending on `endDay`. Most severe first. */
export function detect(a: Activity, endDay: number, overrides: Partial<Thresholds> = {}, opts: DetectOptions = {}): Finding[] {
  const t = { ...DEFAULT_THRESHOLDS, ...overrides };
  const q = opts.quiet;
  if (overlapsQuiet(q, endDay - 6, endDay)) return [];
  const findings = [
    ...stickinessDrop(a, endDay, t, q),
    ...usersGoneQuiet(a, endDay, t, q),
    ...usersSlipping(a, endDay, t, q),
    ...newUserRetentionDrop(a, endDay, t, q),
    ...accountDrops(a, endDay, t, q),
  ];
  const rank = (f: Finding) => (f.severity === "critical" ? 0 : 10) + RULES.indexOf(f.rule);
  return findings.sort((x, y) => rank(x) - rank(y));
}

export function stickinessDrop(a: Activity, endDay: number, t: Thresholds, quiet?: ReadonlySet<number>): Finding[] {
  const now = stickinessAt(a, endDay);
  if (now.mau < t.minMau) return [];
  const base = weeklyStickiness(a, endDay - 7, t.baselineWeeks).filter(
    (p) => p.mau >= t.minMau && !overlapsQuiet(quiet, p.day - 6, p.day),
  );
  if (base.length < 4) return [];
  const values = base.map((p) => p.stickiness);
  const m = mean(values);
  const s = stdev(values);
  const dropPts = (m - now.stickiness) * 100;
  const z = s > 0 ? (now.stickiness - m) / s : dropPts > 0 ? -Infinity : 0;
  if (dropPts < t.stickinessDropPts || z > -t.stickinessZ) return [];

  const severity: Severity =
    (dropPts >= 2 * t.stickinessDropPts && z <= -3) || z <= -4 ? "critical" : "warn";
  const sigma =
    Number.isFinite(z) && z > -5
      ? `, ${Math.abs(z).toFixed(1)} standard deviations below normal`
      : ", far outside its usual range";
  let detail =
    `On a typical day last week ${pct(now.stickiness)} of this month's ${fmt(now.mau)} users came back, ` +
    `against ${pct(m)} on average over the previous ${base.length} weeks${sigma}.`;
  const worst = worstPlan(a, endDay, t);
  if (worst) detail += ` The biggest fall is on ${worst.plan}: ${pct(worst.before)} to ${pct(worst.after)}.`;

  return [
    {
      rule: "stickiness_drop",
      key: "all",
      severity,
      title: `Stickiness fell to ${pct(now.stickiness)} (−${dropPts.toFixed(1)} pts)`,
      detail,
      evidence: {
        unit: "share",
        observed: now.stickiness,
        period: "this week",
        baseline: m,
        window: `the previous ${base.length} weeks`,
        z: zOrNull(z),
        thresholds: { minMau: t.minMau, stickinessDropPts: t.stickinessDropPts, stickinessZ: t.stickinessZ },
      },
    },
  ];
}

function worstPlan(a: Activity, endDay: number, t: Thresholds) {
  const plans = new Set<string>();
  for (const info of a.users.values()) if (info.plan) plans.add(info.plan);
  if (plans.size < 2) return undefined;
  let worst: { plan: string; before: number; after: number; drop: number } | undefined;
  for (const plan of plans) {
    const sub = a.subset((_, info) => info.plan === plan);
    const now = stickinessAt(sub, endDay);
    if (now.mau < t.minMau / 2) continue;
    const before = mean(weeklyStickiness(sub, endDay - 7, t.baselineWeeks).map((p) => p.stickiness));
    const drop = before - now.stickiness;
    if (!worst || drop > worst.drop) worst = { plan, before, after: now.stickiness, drop };
  }
  return worst && worst.drop > 0 ? worst : undefined;
}

export function usersGoneQuiet(a: Activity, endDay: number, t: Thresholds, quietDays?: ReadonlySet<number>): Finding[] {
  const ks = baselineWeeks(endDay, quietDays);
  if (ks.length === 0) return [];
  const quiet = drift(a, endDay, { quiet: quietDays }).goneQuiet;
  const usual = mean(ks.map((k) => drift(a, endDay - 7 * k, { quiet: quietDays }).goneQuiet.length));
  const n = quiet.length;
  const z = (n - usual) / Math.sqrt(Math.max(usual, 1));
  if (n < t.quietMinUsers || n < usual * t.quietRatio || z < t.quietZ) return [];

  const severity: Severity = n >= 3 * Math.max(usual, 1) && n >= 2 * t.quietMinUsers ? "critical" : "warn";
  const avgHabit = mean(quiet.map((h) => h.habit));
  let detail =
    `They used to come ${avgHabit.toFixed(1)} days a week and have not been back in 7 days. ` +
    `Usually ${Math.round(usual)} a week go quiet.`;
  const plan = topShare(quiet.map((h) => h.plan));
  if (plan && plan.count >= Math.ceil(n / 2)) detail += ` ${plan.count} of them are on ${plan.value}.`;
  const account = topShare(quiet.map((h) => h.accountId));
  if (account && account.count >= 3) detail += ` ${account.count} are from ${account.value}.`;

  return [
    {
      rule: "users_gone_quiet",
      key: "all",
      severity,
      title: `${fmt(n)} regular ${n === 1 ? "user" : "users"} went quiet this week`,
      detail,
      evidence: {
        unit: "count",
        observed: n,
        period: "this week",
        baseline: usual,
        window: `the previous ${ks.length} ${ks.length === 1 ? "week" : "weeks"}`,
        z: zOrNull(z),
        thresholds: { quietMinUsers: t.quietMinUsers, quietRatio: t.quietRatio, quietZ: t.quietZ },
      },
      people: quiet.slice(0, 10).map((h) => ({
        id: h.userId,
        note: [
          `${h.habit.toFixed(1)} days a week`,
          h.lastSeen === undefined ? undefined : `last seen ${shortDay(h.lastSeen)}`,
          h.accountId,
          h.plan,
        ]
          .filter(Boolean)
          .join(", "),
      })),
    },
  ];
}

/**
 * Regular users (3+ days a week) who still come but at most half as often. They are
 * the ones a nudge can still bring back, so this rule fires earlier than users_gone_quiet.
 */
export function usersSlipping(a: Activity, endDay: number, t: Thresholds, quiet?: ReadonlySet<number>): Finding[] {
  const ks = baselineWeeks(endDay, quiet);
  if (ks.length === 0) return [];
  const slipping = drift(a, endDay, { quiet }).slipping;
  const usual = mean(ks.map((k) => drift(a, endDay - 7 * k, { quiet }).slipping.length));
  const n = slipping.length;
  const z = (n - usual) / Math.sqrt(Math.max(usual, 1));
  if (n < t.slipMinUsers || n < usual * t.slipRatio || z < t.slipZ) return [];

  const severity: Severity = n >= 3 * Math.max(usual, 1) && n >= 2 * t.slipMinUsers ? "critical" : "warn";
  const avgHabit = mean(slipping.map((h) => h.habit));
  const avgRecent = mean(slipping.map((h) => h.recent));
  let detail =
    `They used to come ${avgHabit.toFixed(1)} days a week and came ${avgRecent.toFixed(1)} in the last 7 days. ` +
    `Usually ${Math.round(usual)} a week slip like this.`;
  const plan = topShare(slipping.map((h) => h.plan));
  if (plan && plan.count >= Math.ceil(n / 2)) detail += ` ${plan.count} of them are on ${plan.value}.`;
  const account = topShare(slipping.map((h) => h.accountId));
  if (account && account.count >= 3) detail += ` ${account.count} are from ${account.value}.`;

  return [
    {
      rule: "users_slipping",
      key: "all",
      severity,
      title: `${fmt(n)} regular ${n === 1 ? "user is" : "users are"} slipping`,
      detail,
      evidence: {
        unit: "count",
        observed: n,
        period: "this week",
        baseline: usual,
        window: `the previous ${ks.length} ${ks.length === 1 ? "week" : "weeks"}`,
        z: zOrNull(z),
        thresholds: { slipMinUsers: t.slipMinUsers, slipRatio: t.slipRatio, slipZ: t.slipZ },
      },
      people: slipping.slice(0, 10).map((h) => ({
        id: h.userId,
        note: [`${h.recent} of usual ${h.habit.toFixed(1)} days`, h.accountId, h.plan].filter(Boolean).join(", "),
      })),
    },
  ];
}

export function newUserRetentionDrop(a: Activity, endDay: number, t: Thresholds, quiet?: ReadonlySet<number>): Finding[] {
  const all = cohorts(a, endDay, 8, 1).filter((c) => c.retention[0] !== null && c.retention[0] !== undefined);
  const latest = all.at(-1);
  if (!latest || latest.size < t.cohortMinSize) return [];
  if (overlapsQuiet(quiet, latest.start + 7, latest.start + 19)) return [];
  // A cohort's second week runs from 7 to 19 days after its first signup day.
  const before = all.slice(-5, -1).filter((c) => c.size >= t.cohortMinSize && !overlapsQuiet(quiet, c.start + 7, c.start + 19));
  if (before.length < 2) return [];
  const now = latest.retention[0] ?? 0;
  const usual = mean(before.map((c) => c.retention[0] ?? 0));
  const dropPts = (usual - now) * 100;
  // Two-proportion z-test of the latest cohort against the previous ones pooled, so a
  // small cohort's ordinary scatter does not page anyone.
  const prevSize = before.reduce((s, c) => s + c.size, 0);
  const pooled = (now * latest.size + usual * prevSize) / (latest.size + prevSize);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / latest.size + 1 / prevSize));
  const z = se > 0 ? (now - usual) / se : 0;
  if (dropPts < t.retentionDropPts || z > -t.retentionZ) return [];

  return [
    {
      rule: "new_user_retention_drop",
      // Cohort windows slide daily, so key on the rule: one retention alert per cooldown.
      key: "all",
      severity: dropPts >= 2 * t.retentionDropPts ? "critical" : "warn",
      title: `Week-1 retention for new users fell to ${pct(now)} (−${dropPts.toFixed(1)} pts)`,
      detail:
        `Of the ${fmt(latest.size)} people who started the week of ${shortDay(latest.start)}, ` +
        `${pct(now)} came back in their second week, against ${pct(usual)} for the ${before.length} cohorts before.`,
      evidence: {
        unit: "share",
        observed: now,
        period: "this cohort",
        baseline: usual,
        window: `the ${before.length} cohorts before`,
        z: zOrNull(z),
        thresholds: { cohortMinSize: t.cohortMinSize, retentionDropPts: t.retentionDropPts, retentionZ: t.retentionZ },
      },
    },
  ];
}

export function accountDrops(a: Activity, endDay: number, t: Thresholds, quiet?: ReadonlySet<number>): Finding[] {
  return accountHealth(a, endDay, quiet)
    // The last condition keeps small accounts' normal week-to-week wobble out: the fall
    // must exceed `accountZ` times the Poisson noise expected at that account's usual level.
    .filter(
      (h) =>
        h.baseline >= t.accountMinBaseline &&
        h.change <= -t.accountDrop &&
        h.baseline - h.current >= t.accountZ * Math.sqrt(h.baseline),
    )
    .slice(0, 10)
    .map((h) => ({
      rule: "account_drop" as const,
      key: h.accountId,
      severity: (h.change <= -0.7 ? "critical" : "warn") as Severity,
      title: `${h.accountId}: ${h.current} active ${h.current === 1 ? "user" : "users"} this week, usually ${Math.round(h.baseline)}`,
      detail:
        `Weekly active users at ${h.accountId} fell ${Math.round(-h.change * 100)}% ` +
        `against their four-week average, across ${h.seats} known ${h.seats === 1 ? "seat" : "seats"}.`,
      evidence: {
        unit: "count",
        observed: h.current,
        period: "this week",
        baseline: h.baseline,
        window: "their four-week average",
        z: zOrNull((h.current - h.baseline) / Math.sqrt(h.baseline)),
        thresholds: { accountMinBaseline: t.accountMinBaseline, accountDrop: t.accountDrop, accountZ: t.accountZ },
      } satisfies Evidence,
    }));
}

/** Which of the four weeks before `endDay` can serve as a baseline: those clear of quiet days. */
function baselineWeeks(endDay: number, quiet?: ReadonlySet<number>): number[] {
  return [1, 2, 3, 4].filter((k) => !overlapsQuiet(quiet, endDay - 7 * k - 6, endDay - 7 * k));
}

function topShare(values: (string | undefined)[]): { value: string; count: number } | undefined {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best: { value: string; count: number } | undefined;
  for (const [value, count] of counts) if (!best || count > best.count) best = { value, count };
  return best;
}

/** A z-score rounded to two decimals, or null when the baseline had no spread to measure against. */
function zOrNull(z: number): number | null {
  return Number.isFinite(z) ? Math.round(z * 100) / 100 : null;
}

export function pct(x: number): string {
  return `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
}

export function fmt(n: number): string {
  return n.toLocaleString("en-US");
}

/**
 * A synthetic product for demos and tests. Nothing here comes from a real company.
 *
 * Users arrive over time with a habit (how likely they are to show up on a weekday),
 * belong to accounts on a Free, Pro or Team plan, and slowly churn. With
 * `incident: true` the last week contains a regression that lapse should catch:
 * Pro users and two large accounts pull back, and an onboarding change three weeks
 * ago lowers week-1 retention for new users.
 */

import type { TrackInput } from "./store.js";

export interface SeedOptions {
  endDay: number;
  days?: number;
  users?: number;
  accounts?: number;
  seed?: number;
  incident?: boolean;
  /**
   * How hard the incident hits, from 0 (no effect) to 1 (the default, full strength).
   * Scales each of the incident's usage multipliers towards 1.
   */
  incidentScale?: number;
  /** Days `[from, to]` when most users stay away, like a holiday. Everyone comes back after. */
  holiday?: { from: number; to: number };
}

export interface SeedResult {
  inputs: TrackInput[];
  /** Accounts hit by the incident, for tests and the demo narrative. */
  incidentAccounts: string[];
}

const ACCOUNT_NAMES = [
  "northwind", "bluepine", "halcyon", "kestrel", "lumen", "meridian", "orchard", "quarry",
  "redwood", "saltmarsh", "tidewater", "umber", "vantage", "willow", "yarrow", "zephyr",
  "alder", "basalt", "cobalt", "driftwood", "ember", "fjord", "granite", "harbor",
];

export function seed(opts: SeedOptions): SeedResult {
  const rand = mulberry32(opts.seed ?? 7);
  const days = opts.days ?? 120;
  const userCount = opts.users ?? 1500;
  const accountCount = opts.accounts ?? 90;
  const start = opts.endDay - days + 1;
  const incidentStart = opts.endDay - 6;
  const onboardingChange = opts.endDay - 20;
  const scale = Math.min(1, Math.max(0, opts.incidentScale ?? 1));
  // At full strength use the exact constants, so default output never changes.
  const hit = (full: number, none = 1) => (scale === 1 ? full : none - (none - full) * scale);
  const proHit = hit(0.3);
  const accountHit = hit(0.08);
  // New users normally get a 1.1 boost while they find a habit; the onboarding change cuts it to 0.45.
  const onboardingHit = hit(0.45, 1.1);

  const accounts = Array.from({ length: accountCount }, (_, i) => {
    const base = ACCOUNT_NAMES[i % ACCOUNT_NAMES.length] ?? "acct";
    const r = rand();
    const plan = r < 0.55 ? "Free" : r < 0.88 ? "Pro" : "Team";
    return { id: i < ACCOUNT_NAMES.length ? base : `${base}-${Math.floor(i / ACCOUNT_NAMES.length) + 1}`, plan };
  });
  // A few large accounts, a long tail of small ones.
  const weights = accounts.map((_, i) => 1 / (i + 1) ** 0.9);
  const totalWeight = weights.reduce((s, w) => s + w, 0);
  const pickAccount = () => {
    let r = rand() * totalWeight;
    for (let i = 0; i < accounts.length; i++) {
      r -= weights[i] ?? 0;
      if (r <= 0) return accounts[i]!;
    }
    return accounts[accounts.length - 1]!;
  };
  const incidentAccounts = opts.incident ? [accounts[1]!.id, accounts[3]!.id] : [];

  const inputs: TrackInput[] = [];
  for (let u = 0; u < userCount; u++) {
    const account = pickAccount();
    const userId = `u_${(u + 1).toString().padStart(5, "0")}`;
    // A third of users already exist when the window opens; the rest arrive steadily.
    const firstDay = rand() < 0.33 ? start : start + Math.floor(rand() * days);
    const r = rand();
    let p = r < 0.1 ? 0.6 + rand() * 0.25 : r < 0.35 ? 0.3 + rand() * 0.2 : r < 0.75 ? 0.05 + rand() * 0.1 : 0.01;
    if (account.plan !== "Free") p = Math.min(0.9, p * 1.25);
    const churnHazard = 0.002 + rand() * 0.004;
    const onboardedAfterChange = opts.incident && firstDay >= onboardingChange && firstDay <= opts.endDay - 13;

    for (let day = firstDay; day <= opts.endDay; day++) {
      const age = day - firstDay;
      if (age > 0 && rand() < churnHazard) break;
      let q = age === 0 ? 1 : p;
      // New users either find a habit in their first weeks or drift off.
      if (age > 0 && age < 21) q = Math.min(1, q * (onboardedAfterChange ? onboardingHit : 1.1));
      const wd = new Date(day * 86_400_000).getUTCDay();
      if (age > 0 && (wd === 0 || wd === 6)) q *= 0.45;
      if (age > 0 && opts.holiday && day >= opts.holiday.from && day <= opts.holiday.to) q *= 0.15;
      if (opts.incident && day >= incidentStart) {
        if (account.plan === "Pro") q *= proHit;
        if (incidentAccounts.includes(account.id)) q *= accountHit;
      }
      if (rand() < q) inputs.push({ userId, day, accountId: account.id, plan: account.plan });
    }
  }
  return { inputs, incidentAccounts };
}

/** Small, fast, seedable PRNG so every demo and test run is identical. */
export function mulberry32(seedValue: number): () => number {
  let s = seedValue >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

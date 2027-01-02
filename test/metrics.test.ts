import { describe, expect, it } from "vitest";
import { accountHealth, type Cohort, cohorts, drift, featureUsage, habits, newUsers, retentionCurve, stickinessAt, weeklyStickiness } from "../src/metrics.js";
import { activity, range } from "./helpers.js";

const END = 1000;

describe("stickinessAt", () => {
  it("divides average daily actives over 7 days by 28-day actives", () => {
    // a: every day; b: one day in the window; c: active 20 days ago only.
    const a = activity({ a: range(END - 27, END), b: [END - 3], c: [END - 20] });
    const p = stickinessAt(a, END);
    expect(p.mau).toBe(3);
    expect(p.wau).toBe(2);
    expect(p.avgDau).toBeCloseTo(8 / 7);
    expect(p.stickiness).toBeCloseTo(8 / 7 / 3);
    expect(p.wauMau).toBeCloseTo(2 / 3);
  });

  it("is zero with no users rather than NaN", () => {
    const p = stickinessAt(activity({}), END);
    expect(p.stickiness).toBe(0);
    expect(p.wauMau).toBe(0);
  });

  it("puts WAU/MAU at 1 when everyone this month came this week", () => {
    expect(stickinessAt(activity({ a: [END], b: [END - 6, END - 20] }), END).wauMau).toBe(1);
  });

  it("returns weekly points oldest first ending on the given day", () => {
    const pts = weeklyStickiness(activity({ a: [END] }), END, 3);
    expect(pts.map((p) => p.day)).toEqual([END - 14, END - 7, END]);
  });
});

describe("cohorts", () => {
  it("anchors retention on each user's first day and hides unfinished weeks", () => {
    // Cohort window for the oldest of 4 weekly cohorts ending at END: [END-27, END-21].
    const a = activity({
      kept: [END - 27, END - 20], // back in week 1
      gone: [END - 25], // never back
      late: [END - 22, END - 8], // back in week 2 only
    });
    const [first] = cohorts(a, END, 4, 3);
    expect(first!.start).toBe(END - 27);
    expect(first!.size).toBe(3);
    expect(first!.retention[0]).toBeCloseTo(1 / 3);
    expect(first!.retention[1]).toBeCloseTo(1 / 3);
    // Week 3 for the cohort ends after END for someone, so it is not reported yet.
    expect(first!.retention[2]).toBeNull();
  });

  it("counts new users in a range", () => {
    expect(newUsers(activity({ a: [END - 10], b: [END - 2, END] }), END - 6, END)).toBe(1);
  });
});

describe("retentionCurve", () => {
  const c = (start: number, size: number, retention: (number | null)[]): Cohort => ({ start, size, retention });

  it("pools earlier cohorts by size and keeps the newest measurable one apart", () => {
    const curve = retentionCurve([
      c(1, 100, [0.5, 0.4, 0.3]),
      c(8, 300, [0.3, 0.2, null]),
      c(15, 50, [0.1, null, null]), // newest with a finished week 1
      c(22, 80, [null, null, null]), // too new to measure
    ]);
    expect(curve.average[0]).toBe(1);
    expect(curve.average[1]).toBeCloseTo((0.5 * 100 + 0.3 * 300) / 400);
    expect(curve.average[2]).toBeCloseTo((0.4 * 100 + 0.2 * 300) / 400);
    expect(curve.average[3]).toBeCloseTo(0.3); // only the oldest has finished week 3
    expect(curve.pooled.map((p) => p.cohorts)).toEqual([2, 2, 2, 1]);
    expect(curve.pooled[3]!.users).toBe(100);
    expect(curve.latest).toEqual({ start: 15, size: 50, retention: [1, 0.1, null, null] });
  });

  it("skips empty cohorts and has no average without an earlier cohort", () => {
    expect(retentionCurve([c(1, 0, [null]), c(8, 20, [0.4])])).toEqual({
      average: [null, null],
      pooled: [
        { cohorts: 0, users: 0 },
        { cohorts: 0, users: 0 },
      ],
      latest: { start: 8, size: 20, retention: [1, 0.4] },
    });
    expect(retentionCurve([c(1, 20, [null])]).latest).toBeUndefined();
    expect(retentionCurve([]).average).toEqual([null]);
  });

  it("works on real cohorts", () => {
    const a = activity({
      old1: [END - 55, END - 48], // oldest of 8 cohorts, back in week 1
      old2: [END - 54],
      newer: [END - 20, END - 13], // newest cohort with a finished week 1
    });
    const curve = retentionCurve(cohorts(a, END, 8, 6));
    expect(curve.latest?.size).toBe(1);
    expect(curve.latest?.retention[1]).toBe(1);
    expect(curve.average[1]).toBeCloseTo(0.5);
  });
});

describe("habits and drift", () => {
  const regular = range(END - 34, END - 7).filter((d) => d % 7 < 3); // 3 days a week
  const a = activity(
    {
      steady: [...regular, END - 5, END - 3, END - 1],
      quiet: [...regular],
      slipping: [...range(END - 34, END - 7).filter((d) => d % 7 < 4), END - 2],
      newbie: [END - 10, END],
    },
    { quiet: { accountId: "acme", plan: "Pro" } },
  );

  it("skips users who joined during the baseline", () => {
    expect(habits(a, END).map((h) => h.userId).sort()).toEqual(["quiet", "slipping", "steady"]);
  });

  it("finds regulars who went quiet and regulars who are slipping", () => {
    const d = drift(a, END);
    expect(d.goneQuiet.map((h) => h.userId)).toEqual(["quiet"]);
    expect(d.goneQuiet[0]).toMatchObject({ habit: 3, recent: 0, accountId: "acme", plan: "Pro", lastSeen: END - 8 - ((END - 8) % 7) + 2 });
    expect(d.slipping.map((h) => h.userId)).toEqual(["slipping"]);
  });
});

describe("accountHealth", () => {
  it("compares this week's active users with the previous four weeks", () => {
    const every = range(END - 34, END);
    const before = range(END - 34, END - 7);
    const a = activity(
      { a1: every, a2: before, a3: before, a4: before, b1: every },
      { a1: { accountId: "acme" }, a2: { accountId: "acme" }, a3: { accountId: "acme" }, a4: { accountId: "acme" }, b1: { accountId: "beta" } },
    );
    const [worst, other] = accountHealth(a, END);
    expect(worst).toMatchObject({ accountId: "acme", current: 1, baseline: 4, change: -0.75, seats: 4 });
    expect(other).toMatchObject({ accountId: "beta", change: 0 });
  });
});

describe("featureUsage", () => {
  it("gives reach against monthly actives and stickiness against the feature's own monthly users", () => {
    // Four monthly actives. "export" is used by two of them, one every day of the last week.
    const a = activity({ u1: range(73, 100), u2: [80], u3: [99], u4: [60, 90] });
    for (const d of range(94, 100)) a.addFeature("u1", "export", d);
    a.addFeature("u2", "export", 80);
    a.addFeature("u3", "search", 99);
    a.addFeature("u4", "search", 60); // outside the 28-day window
    const usage = featureUsage(a, 100);
    expect(usage.map((f) => f.feature)).toEqual(["export", "search"]);
    expect(usage[0]).toMatchObject({ users: 2, reach: 2 / 4, avgDau: 1, stickiness: 1 / 2 });
    expect(usage[1]).toMatchObject({ users: 1, reach: 1 / 4, stickiness: 1 / 7 });
  });

  it("drops features with no use in the window and is empty without features", () => {
    const a = activity({ u1: [10, 100] });
    expect(featureUsage(a, 100)).toEqual([]);
    a.addFeature("u1", "old", 10);
    expect(featureUsage(a, 100)).toEqual([]);
  });

  it("follows a subset of users", () => {
    const a = activity({ u1: [100], u2: [100] }, { u1: { plan: "Pro" }, u2: { plan: "Free" } });
    a.addFeature("u1", "export", 100);
    a.addFeature("u2", "export", 100);
    const pro = a.subset((_, info) => info.plan === "Pro");
    expect(featureUsage(pro, 100)).toEqual([expect.objectContaining({ feature: "export", users: 1, reach: 1 })]);
  });
});

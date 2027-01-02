import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, detect, usersSlipping } from "../src/detect.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";
import { activity, range } from "./helpers.js";

const END = 20_000;

function product(opts: { seed?: number; incident?: boolean } = {}) {
  const store = new Store();
  const result = seed({ endDay: END, ...opts });
  store.track("p", result.inputs);
  return { a: store.activity("p"), result };
}

describe("detect on a healthy product", () => {
  it.each([1, 2, 3, 7])("stays quiet for seed %i", (s) => {
    const { a } = product({ seed: s });
    expect(detect(a, END)).toEqual([]);
  });
});

describe("detect on a product with a regression", () => {
  const { a, result } = product({ incident: true });
  const findings = detect(a, END);
  const rules = new Set(findings.map((f) => f.rule));

  it("fires every rule", () => {
    expect(rules).toEqual(new Set(["stickiness_drop", "users_gone_quiet", "users_slipping", "new_user_retention_drop", "account_drop"]));
  });

  it("names the plan that fell furthest", () => {
    const f = findings.find((x) => x.rule === "stickiness_drop")!;
    expect(f.detail).toContain("The biggest fall is on Pro");
  });

  it("flags exactly the accounts hit by the incident as critical", () => {
    const critical = findings.filter((f) => f.rule === "account_drop" && f.severity === "critical").map((f) => f.key);
    expect(critical.sort()).toEqual([...result.incidentAccounts].sort());
  });

  it("lists who to call first", () => {
    const f = findings.find((x) => x.rule === "users_gone_quiet")!;
    expect(f.people!.length).toBe(10);
    expect(f.people![0]!.note).toMatch(/days a week, last seen/);
  });

  it("lists regulars who are slipping, separately from those gone quiet", () => {
    const slip = findings.find((x) => x.rule === "users_slipping")!;
    const quiet = findings.find((x) => x.rule === "users_gone_quiet")!;
    expect(slip.title).toMatch(/regular users are slipping$/);
    expect(slip.detail).toMatch(/of them are on Pro/);
    expect(slip.people![0]!.note).toMatch(/^\d of usual \d\.\d days/);
    const quietIds = new Set(quiet.people!.map((p) => p.id));
    expect(slip.people!.some((p) => quietIds.has(p.id))).toBe(false);
  });

  it("puts the most severe and most general finding first", () => {
    expect(findings[0]!.rule).toBe("stickiness_drop");
    expect(findings[0]!.severity).toBe("critical");
  });

  it("respects thresholds", () => {
    expect(detect(a, END, { stickinessDropPts: 50 }).some((f) => f.rule === "stickiness_drop")).toBe(false);
  });

  it("carries the numbers behind every finding, with the thresholds it cleared by config name", () => {
    for (const f of findings) {
      const e = f.evidence;
      expect(["share", "count"]).toContain(e.unit);
      expect(Number.isFinite(e.observed) && Number.isFinite(e.baseline)).toBe(true);
      expect(e.window).toMatch(/^the (previous \d+ weeks?|\d+ cohorts before)$|^their four-week average$/);
      for (const [name, value] of Object.entries(e.thresholds)) {
        expect(DEFAULT_THRESHOLDS).toHaveProperty(name);
        expect(value).toBe(DEFAULT_THRESHOLDS[name as keyof typeof DEFAULT_THRESHOLDS]);
      }
    }
    const stick = findings.find((x) => x.rule === "stickiness_drop")!.evidence;
    expect(stick).toMatchObject({ unit: "share", period: "this week", window: "the previous 8 weeks" });
    expect(stick.observed).toBeLessThan(stick.baseline);
    expect(stick.z).toBeLessThanOrEqual(-DEFAULT_THRESHOLDS.stickinessZ);
    expect((stick.baseline - stick.observed) * 100).toBeGreaterThanOrEqual(DEFAULT_THRESHOLDS.stickinessDropPts);
    expect(Object.keys(stick.thresholds)).toEqual(["minMau", "stickinessDropPts", "stickinessZ"]);

    const quiet = findings.find((x) => x.rule === "users_gone_quiet")!.evidence;
    expect(quiet).toMatchObject({ unit: "count", period: "this week", window: "the previous 4 weeks" });
    expect(quiet.observed).toBeGreaterThanOrEqual(quiet.baseline * DEFAULT_THRESHOLDS.quietRatio);
    expect(quiet.z).toBeGreaterThanOrEqual(DEFAULT_THRESHOLDS.quietZ);

    const retention = findings.find((x) => x.rule === "new_user_retention_drop")!.evidence;
    expect(retention).toMatchObject({ unit: "share", period: "this cohort" });
    expect(retention.window).toMatch(/^the [234] cohorts before$/);
    expect(retention.z).toBeLessThanOrEqual(-DEFAULT_THRESHOLDS.retentionZ);

    const account = findings.find((x) => x.rule === "account_drop")!.evidence;
    expect(account).toMatchObject({ unit: "count", window: "their four-week average" });
    expect(account.baseline - account.observed).toBeGreaterThanOrEqual(DEFAULT_THRESHOLDS.accountZ * Math.sqrt(account.baseline));
    expect(account.z).toBeLessThanOrEqual(-DEFAULT_THRESHOLDS.accountZ);
  });
});

describe("detect with little data", () => {
  it("does nothing below the minimum audience", () => {
    const { a } = product({ incident: true });
    const tiny = a.subset((id) => id < "u_00040");
    expect(detect(tiny, END).filter((f) => f.rule === "stickiness_drop")).toEqual([]);
  });
});

describe("usersSlipping", () => {
  const END2 = 7 * 3000 + 6;
  // Regulars on weekdays 0-3 of each week; `slippers` of them come once in the last week.
  function product(slippers: number) {
    const spec: Record<string, number[]> = {};
    for (let i = 0; i < 40; i++) {
      const days = range(END2 - 62, END2).filter((d) => d % 7 < 4);
      spec[i < slippers ? `s${i}` : `u${i}`] = i < slippers ? [...days.filter((d) => d <= END2 - 7), END2 - 2] : days;
    }
    return activity(spec);
  }

  it("fires when many more regulars slip than usual", () => {
    const [f] = usersSlipping(product(12), END2, DEFAULT_THRESHOLDS);
    expect(f).toMatchObject({ rule: "users_slipping", key: "all", severity: "critical" });
    expect(f!.title).toBe("12 regular users are slipping");
    expect(f!.people).toHaveLength(10);
  });

  it("stays quiet below the minimum count", () => {
    expect(usersSlipping(product(4), END2, DEFAULT_THRESHOLDS)).toEqual([]);
  });

  it("respects its thresholds", () => {
    expect(usersSlipping(product(12), END2, { ...DEFAULT_THRESHOLDS, slipMinUsers: 13 })).toEqual([]);
    expect(detect(product(12), END2, { slipZ: 99 }).some((f) => f.rule === "users_slipping")).toBe(false);
  });
});

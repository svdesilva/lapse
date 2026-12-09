import { describe, expect, it } from "vitest";
import { detect } from "../src/detect.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";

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
    expect(rules).toEqual(new Set(["stickiness_drop", "users_gone_quiet", "new_user_retention_drop", "account_drop"]));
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

  it("puts the most severe and most general finding first", () => {
    expect(findings[0]!.rule).toBe("stickiness_drop");
    expect(findings[0]!.severity).toBe("critical");
  });

  it("respects thresholds", () => {
    expect(detect(a, END, { stickinessDropPts: 50 }).some((f) => f.rule === "stickiness_drop")).toBe(false);
  });
});

describe("detect with little data", () => {
  it("does nothing below the minimum audience", () => {
    const { a } = product({ incident: true });
    const tiny = a.subset((id) => id < "u_00040");
    expect(detect(tiny, END).filter((f) => f.rule === "stickiness_drop")).toEqual([]);
  });
});

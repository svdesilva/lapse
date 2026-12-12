import { describe, expect, it } from "vitest";
import type { Channel } from "../src/alerts/channels.js";
import type { Message } from "../src/alerts/message.js";
import { checkProject } from "../src/check.js";
import { parseConfig } from "../src/config.js";
import { detect } from "../src/detect.js";
import { accountHealth, habits } from "../src/metrics.js";
import { overlapsQuiet, parseQuietPeriods, quietDays, quietPeriodIn } from "../src/quiet.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";
import { DAY_MS, isoDay, parseDay } from "../src/time.js";
import { activity, range } from "./helpers.js";

const END = 20_000;
const HOLIDAY = { from: END - 13, to: END - 7 };
const QUIET = quietDays([{ from: isoDay(HOLIDAY.from), to: isoDay(HOLIDAY.to) }]);

function product(opts: { seed?: number; incident?: boolean } = {}) {
  const store = new Store();
  store.track("p", seed({ endDay: END, holiday: HOLIDAY, ...opts }).inputs);
  return store.activity("p");
}

describe("quiet period config", () => {
  it("parses ranges and expands them to days", () => {
    const periods = parseQuietPeriods([{ from: "2026-12-24", to: "2026-12-26", reason: "Holidays" }], "quietPeriods");
    expect(periods).toEqual([{ from: "2026-12-24", to: "2026-12-26", reason: "Holidays" }]);
    const days = quietDays(periods);
    expect([...days]).toEqual([parseDay("2026-12-24"), parseDay("2026-12-25"), parseDay("2026-12-26")]);
    expect(overlapsQuiet(days, parseDay("2026-12-20"), parseDay("2026-12-24"))).toBe(true);
    expect(overlapsQuiet(days, parseDay("2026-12-27"), parseDay("2027-01-02"))).toBe(false);
    expect(quietPeriodIn(periods, parseDay("2026-12-26"), parseDay("2027-01-01"))?.reason).toBe("Holidays");
  });

  it("rejects bad dates, reversed and overlong ranges", () => {
    expect(() => parseQuietPeriods({}, "quietPeriods")).toThrow(/array/);
    expect(() => parseQuietPeriods([{ from: "2026-02-30", to: "2026-03-01" }], "quietPeriods")).toThrow(/from must be a date/);
    expect(() => parseQuietPeriods([{ from: "2026-12-26", to: "2026-12-24" }], "quietPeriods")).toThrow(/before/);
    expect(() => parseQuietPeriods([{ from: "2026-01-01", to: "2027-01-01" }], "quietPeriods")).toThrow(/longer than 62 days/);
  });

  it("gives each project the top-level periods plus its own", () => {
    const config = parseConfig({
      quietPeriods: [{ from: "2026-12-24", to: "2026-12-26" }],
      projects: [
        { id: "a", writeKey: "wk_aaaaaaaa", quietPeriods: [{ from: "2026-11-03", to: "2026-11-03", reason: "Migration" }] },
        { id: "b", writeKey: "wk_bbbbbbbb" },
      ],
    });
    expect(config.projects[0]!.quietPeriods!.map((p) => p.from)).toEqual(["2026-12-24", "2026-11-03"]);
    expect(config.projects[1]!.quietPeriods!.map((p) => p.from)).toEqual(["2026-12-24"]);
    expect(() => parseConfig({ projects: [{ id: "a", writeKey: "wk_aaaaaaaa", quietPeriods: [{ from: "soon" }] }] })).toThrow(
      /projects\[0\]\.quietPeriods\[0\]\.from/,
    );
  });
});

describe("detect with quiet periods", () => {
  it("raises nothing for a week that touches a quiet period", () => {
    const a = product();
    expect(detect(a, END - 7).length).toBeGreaterThan(0);
    expect(detect(a, END - 7, {}, { quiet: QUIET })).toEqual([]);
    expect(detect(a, END - 4, {}, { quiet: QUIET })).toEqual([]);
  });

  it("leaves the quiet week out of baselines, so a regression right after is still caught", () => {
    const a = product({ incident: true });
    expect(detect(a, END).some((f) => f.rule === "stickiness_drop")).toBe(false);
    const rules = new Set(detect(a, END, {}, { quiet: QUIET }).map((f) => f.rule));
    expect(rules.has("stickiness_drop")).toBe(true);
    expect(rules.has("account_drop")).toBe(true);
  });

  it("changes nothing without quiet periods", () => {
    const store = new Store();
    store.track("p", seed({ endDay: END, incident: true }).inputs);
    const a = store.activity("p");
    expect(detect(a, END, {}, { quiet: new Set() })).toEqual(detect(a, END));
  });

  it("scales habits to the baseline days that are not quiet", () => {
    // Active every weekday of the four-week baseline, then a quiet week with no visits.
    const days = range(END - 34, END - 7).filter((d) => !QUIET.has(d) && new Date(d * DAY_MS).getUTCDay() % 6 !== 0);
    const a = activity({ u: [END - 40, ...days, END] });
    expect(habits(a, END)[0]!.habit).toBeCloseTo(days.length / 4);
    expect(habits(a, END, QUIET)[0]!.habit).toBeCloseTo((days.length * 7) / 21);
  });

  it("leaves quiet weeks out of account baselines", () => {
    const users = Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`u${i}`, range(END - 34, END).filter((d) => !QUIET.has(d) || i < 2)]),
    );
    const traits = Object.fromEntries(Object.keys(users).map((u) => [u, { accountId: "acme" }]));
    const a = activity(users, traits);
    expect(accountHealth(a, END)[0]!.baseline).toBe((8 + 8 + 8 + 2) / 4);
    expect(accountHealth(a, END, QUIET)[0]!.baseline).toBe(8);
  });
});

describe("checkProject with a quiet period", () => {
  it("holds alerts and says why, but still sends the digest", async () => {
    const store = new Store();
    store.track("p", seed({ endDay: END, incident: true }).inputs);
    const config = parseConfig({
      projects: [{ id: "p", writeKey: "wk_test_123" }],
      quietPeriods: [{ from: isoDay(END - 2), to: isoDay(END + 3), reason: "Planned downtime" }],
      schedule: { digestWeekday: null },
    });
    const sent: Message[] = [];
    const channel: Channel = { name: "memory", send: async (m) => void sent.push(m) };
    const now = (END + 1) * DAY_MS + 15 * 3_600_000;
    const r = await checkProject(store, config, config.projects[0]!, [channel], { now });
    expect(r.findings).toEqual([]);
    expect(r.quiet?.reason).toBe("Planned downtime");
    expect(sent).toEqual([]);

    const digest = await checkProject(store, config, config.projects[0]!, [channel], { now, forceDigest: true });
    expect(digest.findings).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.summary).toBeDefined();
  });
});

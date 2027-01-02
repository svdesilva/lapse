import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/cli.js";
import { parseConfig } from "../src/config.js";
import { parseDay } from "../src/time.js";

const project = { id: "app", name: "App", writeKey: "wk_12345678" };

describe("parseConfig", () => {
  it("reads secrets from the environment", () => {
    const c = parseConfig({ projects: [project], channels: { slack: { webhookUrl: "$HOOK" } } }, { HOOK: "https://h" });
    expect(c.channels.slack?.webhookUrl).toBe("https://h");
    expect(c.schedule).toEqual({ hourUtc: 14, digestWeekday: 1, cooldownDays: 7 });
  });

  it("names the missing variable", () => {
    expect(() => parseConfig({ projects: [project], adminToken: "$NOPE" }, {})).toThrow("config.adminToken refers to $NOPE");
  });

  it("listens on PORT when LAPSE_PORT is not set, as hosts expect", () => {
    expect(parseConfig({ projects: [project], port: 9000 }, {}).port).toBe(9000);
    expect(parseConfig({ projects: [project], port: 9000 }, { PORT: "10000" }).port).toBe(10000);
    expect(parseConfig({ projects: [project] }, { PORT: "10000", LAPSE_PORT: "8787" }).port).toBe(8787);
  });

  it("rejects bad projects", () => {
    expect(() => parseConfig({ projects: [] })).toThrow(/at least one project/);
    expect(() => parseConfig({ projects: [{ ...project, id: "Bad Id" }] })).toThrow(/lowercase/);
    expect(() => parseConfig({ projects: [project, { ...project, id: "b" }] })).toThrow(/share a write key/);
    expect(() => parseConfig({ projects: [project], schedule: { hourUtc: 24 } })).toThrow(/hourUtc/);
  });
});

describe("parseCsv", () => {
  it("reads rows with or without a header", () => {
    const rows = parseCsv("user_id,date,account_id,plan\nu1,2026-11-02,acme,Pro\nu2,2026-11-03T10:00:00Z,,\n");
    expect(rows).toEqual([
      { userId: "u1", day: parseDay("2026-11-02"), accountId: "acme", plan: "Pro" },
      { userId: "u2", day: parseDay("2026-11-03"), accountId: undefined, plan: undefined },
    ]);
  });

  it("points at the broken line", () => {
    expect(() => parseCsv("u1,2026-11-02\nu2\n")).toThrow("Line 2");
  });
});

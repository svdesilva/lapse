import { describe, expect, it } from "vitest";
import type { Channel } from "../src/alerts/channels.js";
import type { Message } from "../src/alerts/message.js";
import { checkProject } from "../src/check.js";
import { parseConfig } from "../src/config.js";
import { seed } from "../src/seed.js";
import { createApp, parseEvent } from "../src/server.js";
import { Store } from "../src/store.js";
import { DAY_MS, dayOf, isoDay, isTimeZone, parseDay, today } from "../src/time.js";

const at = (iso: string) => Date.parse(iso);
const local = (iso: string, tz?: string) => isoDay(dayOf(at(iso), tz));

describe("dayOf with a time zone", () => {
  it("is UTC without one, as before", () => {
    expect(local("2026-12-09T23:59:59Z")).toBe("2026-12-09");
    expect(local("2026-12-09T23:59:59Z", "UTC")).toBe("2026-12-09");
    expect(dayOf(at("2026-12-10T00:00:00Z"))).toBe(parseDay("2026-12-10"));
  });

  it("rolls over at local midnight east and west of UTC", () => {
    expect(local("2026-12-10T04:59:59Z", "America/Lima")).toBe("2026-12-09");
    expect(local("2026-12-10T05:00:00Z", "America/Lima")).toBe("2026-12-10");
    expect(local("2026-12-09T18:29:59Z", "Asia/Kolkata")).toBe("2026-12-09");
    expect(local("2026-12-09T18:30:00Z", "Asia/Kolkata")).toBe("2026-12-10");
  });

  it("gives the spring-forward day 23 hours and no gap (New York, 8 March 2026)", () => {
    expect(local("2026-03-08T04:59:59Z", "America/New_York")).toBe("2026-03-07");
    expect(local("2026-03-08T05:00:00Z", "America/New_York")).toBe("2026-03-08"); // 00:00 EST
    expect(local("2026-03-08T07:00:00Z", "America/New_York")).toBe("2026-03-08"); // 03:00 EDT, just after the jump
    expect(local("2026-03-09T03:59:59Z", "America/New_York")).toBe("2026-03-08"); // 23:59 EDT
    expect(local("2026-03-09T04:00:00Z", "America/New_York")).toBe("2026-03-09");
  });

  it("gives the fall-back day 25 hours and no repeat (New York, 1 November 2026)", () => {
    expect(local("2026-11-01T03:59:59Z", "America/New_York")).toBe("2026-10-31");
    expect(local("2026-11-01T04:00:00Z", "America/New_York")).toBe("2026-11-01"); // 00:00 EDT
    expect(local("2026-11-01T05:30:00Z", "America/New_York")).toBe("2026-11-01"); // 01:30 EDT
    expect(local("2026-11-01T06:30:00Z", "America/New_York")).toBe("2026-11-01"); // 01:30 EST, the repeated hour
    expect(local("2026-11-02T04:59:59Z", "America/New_York")).toBe("2026-11-01"); // 23:59 EST
    expect(local("2026-11-02T05:00:00Z", "America/New_York")).toBe("2026-11-02");
  });

  it("counts every hour across a DST change into exactly one day", () => {
    const seen = new Map<number, number>();
    for (let ms = at("2026-03-07T05:00:00Z"); ms < at("2026-03-10T04:00:00Z"); ms += 3_600_000) {
      const d = dayOf(ms, "America/New_York");
      seen.set(d, (seen.get(d) ?? 0) + 1);
    }
    expect([...seen].map(([d, n]) => `${isoDay(d)} ${n}h`)).toEqual(["2026-03-07 24h", "2026-03-08 23h", "2026-03-09 24h"]);
  });

  it("handles a southern-hemisphere change (Sydney, 5 April 2026)", () => {
    expect(local("2026-04-04T12:59:59Z", "Australia/Sydney")).toBe("2026-04-04"); // 23:59 AEDT
    expect(local("2026-04-04T13:00:00Z", "Australia/Sydney")).toBe("2026-04-05");
    expect(local("2026-04-05T13:59:59Z", "Australia/Sydney")).toBe("2026-04-05"); // 23:59 AEST
    expect(local("2026-04-05T14:00:00Z", "Australia/Sydney")).toBe("2026-04-06");
  });

  it("knows real zone names", () => {
    expect(isTimeZone("Europe/Berlin")).toBe(true);
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
    expect(today(at("2026-12-10T03:00:00Z"), "America/Lima")).toBe(parseDay("2026-12-09"));
  });
});

describe("project timezone", () => {
  const project = { id: "p", name: "P", writeKey: "wk_test_123" };

  it("is validated in config", () => {
    expect(parseConfig({ projects: [{ ...project, timezone: "America/Lima" }] }).projects[0]!.timezone).toBe("America/Lima");
    expect(parseConfig({ projects: [project] }).projects[0]).not.toHaveProperty("timezone");
    expect(() => parseConfig({ projects: [{ ...project, timezone: "Lima" }] })).toThrow(/projects\[0\]\.timezone must be an IANA time zone/);
    expect(() => parseConfig({ projects: [{ ...project, timezone: 5 }] })).toThrow(/timezone/);
  });

  it("puts ingested events on the local day", async () => {
    const now = at("2026-12-10T03:00:00Z"); // 22:00 on 9 December in Lima
    expect(parseEvent({ userId: "u" }, now, "America/Lima")).toMatchObject({ day: parseDay("2026-12-09") });
    expect(parseEvent({ userId: "u" }, now)).toMatchObject({ day: parseDay("2026-12-10") });

    const store = new Store();
    const config = parseConfig({ projects: [{ ...project, timezone: "America/Lima" }] });
    const handle = createApp(store, config, { now: () => now });
    const res = await handle(
      new Request("http://lapse.test/v1/track", { method: "POST", body: JSON.stringify({ key: "wk_test_123", userId: "u" }) }),
    );
    expect(res.status).toBe(202);
    const a = store.activity("p");
    expect(a.activeOn(parseDay("2026-12-09")).has("u")).toBe(true);
    expect(a.activeOn(parseDay("2026-12-10")).has("u")).toBe(false);
  });

  it("checks the last complete local day", async () => {
    const END = 20_000;
    const now = (END + 1) * DAY_MS + 15 * 3_600_000; // 15:00 UTC, already the next day at UTC+14
    const run = async (timezone?: string) => {
      const store = new Store();
      store.track("p", seed({ endDay: END + 1, incident: true }).inputs);
      const config = parseConfig({ projects: [{ ...project, ...(timezone ? { timezone } : {}) }], schedule: { digestWeekday: null } });
      const sent: Message[] = [];
      const channel: Channel = { name: "memory", send: async (m) => void sent.push(m) };
      await checkProject(store, config, config.projects[0]!, [channel], { now });
      return sent[0]?.day;
    };
    expect(await run()).toBe(END);
    expect(await run("Pacific/Kiritimati")).toBe(END + 1);
  });
});

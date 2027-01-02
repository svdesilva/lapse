import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { Channel } from "../src/alerts/channels.js";
import type { Message } from "../src/alerts/message.js";
import { checkProject, snoozeFor } from "../src/check.js";
import { main } from "../src/cli.js";
import { parseConfig } from "../src/config.js";
import { createApp } from "../src/server.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";
import { DAY_MS, dayOf, isoDay, today } from "../src/time.js";

const END = 20_000;
const NOW = (END + 1) * DAY_MS + 15 * 3_600_000;

function setup() {
  const store = new Store();
  store.track("p", seed({ endDay: END, incident: true }).inputs);
  const config = parseConfig({ projects: [{ id: "p", name: "Product", writeKey: "wk_test_123" }], schedule: { digestWeekday: null } });
  const sent: Message[] = [];
  const channel: Channel = { name: "memory", send: async (m) => void sent.push(m) };
  return { store, config, project: config.projects[0]!, sent, channel };
}

describe("Store snoozes", () => {
  it("keeps one snooze per rule and key, lists those in force, and lifts them", () => {
    const store = new Store();
    store.snooze("p", "users_gone_quiet", "*", 110, "Migration");
    store.snooze("p", "account_drop", "kestrel", 105);
    store.snooze("p", "account_drop", "kestrel", 120, "Renewal talks"); // replaces
    store.snooze("q", "stickiness_drop", "*", 200);
    expect(store.snoozes("p", 100)).toEqual([
      { project: "p", rule: "users_gone_quiet", key: "*", until: 110, reason: "Migration" },
      { project: "p", rule: "account_drop", key: "kestrel", until: 120, reason: "Renewal talks" },
    ]);
    expect(store.snoozes("p", 111)).toHaveLength(1);
    expect(store.snoozes("p", 121)).toEqual([]);
    expect(store.unsnooze("p", "account_drop", "kestrel")).toBe(true);
    expect(store.unsnooze("p", "account_drop", "kestrel")).toBe(false);
    expect(store.snoozes("p", 100).map((s) => s.rule)).toEqual(["users_gone_quiet"]);
  });

  it("matches a finding by exact key first, then by the rule's wildcard", () => {
    const all = { project: "p", rule: "account_drop" as const, key: "*", until: 9 };
    const one = { project: "p", rule: "account_drop" as const, key: "kestrel", until: 5 };
    expect(snoozeFor([all, one], { rule: "account_drop", key: "kestrel" })).toBe(one);
    expect(snoozeFor([all, one], { rule: "account_drop", key: "other" })).toBe(all);
    expect(snoozeFor([one], { rule: "account_drop", key: "other" })).toBeUndefined();
    expect(snoozeFor([all], { rule: "stickiness_drop", key: "all" })).toBeUndefined();
  });
});

describe("checkProject with snoozes", () => {
  it("holds snoozed findings back, reports them, and does not record them as sent", async () => {
    const { store, config, project, sent, channel } = setup();
    store.snooze("p", "users_gone_quiet", "*", END + 3, "Migration");
    store.snooze("p", "account_drop", "*", END + 3);
    const r = await checkProject(store, config, project, [channel], { now: NOW });
    expect(r.findings.some((f) => f.rule === "users_gone_quiet")).toBe(true);
    expect(r.snoozed.map((s) => s.finding.rule)).toContain("users_gone_quiet");
    expect(r.snoozed.every((s) => s.snooze.until === END + 3)).toBe(true);
    expect(r.sent.some((f) => f.rule === "users_gone_quiet" || f.rule === "account_drop")).toBe(false);
    expect(r.sent.some((f) => f.rule === "stickiness_drop")).toBe(true);
    expect(sent[0]!.findings.map((f) => f.rule)).not.toContain("users_gone_quiet");
    expect(store.lastAlert("p", "users_gone_quiet", "all")).toBeUndefined();

    // Once the snooze ends, the held finding goes out as new, not as a repeat.
    const later = await checkProject(store, config, project, [channel], { now: NOW + 4 * DAY_MS });
    expect(later.snoozed).toEqual([]);
    expect(later.sent.map((f) => f.rule)).toContain("users_gone_quiet");
  });

  it("can snooze one account and leave the others alone", async () => {
    const { store, config, project, channel } = setup();
    const first = await checkProject(store, config, project, [channel], { now: NOW, dryRun: true });
    const accounts = first.findings.filter((f) => f.rule === "account_drop").map((f) => f.key);
    expect(accounts.length).toBeGreaterThan(1);
    store.snooze("p", "account_drop", accounts[0]!, END + 30);
    const r = await checkProject(store, config, project, [channel], { now: NOW });
    expect(r.snoozed.map((s) => s.finding.key)).toEqual([accounts[0]]);
    expect(r.sent.filter((f) => f.rule === "account_drop").map((f) => f.key)).toEqual(accounts.slice(1));
  });
});

describe("dashboard", () => {
  it("shows the snoozes in force", async () => {
    const store = new Store();
    const config = parseConfig({ projects: [{ id: "web", name: "Web app", writeKey: "wk_web_123456" }] });
    const handle = createApp(store, config, { now: () => NOW });
    store.track("web", seed({ endDay: END, users: 300, accounts: 20 }).inputs);
    store.snooze("web", "users_gone_quiet", "*", END + 10, "Migration <week>");
    store.snooze("web", "account_drop", "kestrel", END - 5);
    const page = await (await handle(new Request("http://lapse.test/p/web"))).text();
    expect(page).toContain('<h2 id="snoozes-h">Snoozed</h2>');
    expect(page).toContain(`<strong>users_gone_quiet</strong>\n        <span>until ${isoDay(END + 10)} · Migration &lt;week&gt;</span>`);
    expect(page).not.toContain("kestrel");
  });
});

describe("lapse snooze and unsnooze", () => {
  const logs: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((s: string) => void logs.push(s));
  afterAll(() => log.mockRestore());

  const dir = mkdtempSync(join(tmpdir(), "lapse-snooze-"));
  const config = join(dir, "lapse.config.json");
  writeFileSync(config, JSON.stringify({ projects: [{ id: "p", writeKey: "wk_testtest" }], database: join(dir, "lapse.db") }));
  const soon = isoDay(today() + 7);

  it("sets, lists and lifts a snooze, and checks its arguments", async () => {
    expect(await main(["snooze", "-c", config])).toBe(0);
    expect(logs.at(-1)).toBe("No snoozes in force for p.");

    await expect(main(["snooze", "users_gone_quiet", "-c", config])).rejects.toThrow(/Say until when/);
    await expect(main(["snooze", "nope", "--until", soon, "-c", config])).rejects.toThrow(/Unknown rule nope\. Rules: stickiness_drop, users_gone_quiet/);
    await expect(main(["snooze", "users_gone_quiet", "--until", "next week", "-c", config])).rejects.toThrow(/must be a date like/);
    await expect(main(["snooze", "users_gone_quiet", "--until", "2027-02-30", "-c", config])).rejects.toThrow(/not a real date/);
    await expect(main(["snooze", "users_gone_quiet", "--until", "2020-01-01", "-c", config])).rejects.toThrow(/in the past/);
    await expect(main(["snooze", "users_gone_quiet", "--until", isoDay(today() + 91), "-c", config])).rejects.toThrow(/at most 90 days/);

    expect(await main(["snooze", "users_gone_quiet", "--until", soon, "--reason", "Migration", "-c", config])).toBe(0);
    expect(logs.at(-1)).toBe(`Snoozed users_gone_quiet in p until ${soon}.`);
    expect(await main(["snooze", "account_drop", "--key", "kestrel", "--until", soon, "-c", config])).toBe(0);
    expect(logs.at(-1)).toBe(`Snoozed account_drop for kestrel in p until ${soon}.`);

    logs.splice(0);
    expect(await main(["snooze", "-c", config])).toBe(0);
    expect(logs).toEqual([`account_drop kestrel  until ${soon}`, `users_gone_quiet  until ${soon}  Migration`]);

    expect(await main(["unsnooze", "account_drop", "--key", "kestrel", "-c", config])).toBe(0);
    expect(logs.at(-1)).toBe("Lifted the snooze on account_drop for kestrel in p.");
    expect(await main(["unsnooze", "account_drop", "--key", "kestrel", "-c", config])).toBe(0);
    expect(logs.at(-1)).toBe("No snooze on account_drop for kestrel in p.");
    expect(new Store(join(dir, "lapse.db")).snoozes("p", dayOf(Date.now())).map((s) => s.rule)).toEqual(["users_gone_quiet"]);
  });
});

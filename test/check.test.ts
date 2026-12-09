import { describe, expect, it } from "vitest";
import type { Channel } from "../src/alerts/channels.js";
import type { Message } from "../src/alerts/message.js";
import { checkProject } from "../src/check.js";
import { parseConfig } from "../src/config.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";
import { DAY_MS } from "../src/time.js";

const END = 20_000; // a Thursday; the check covers the week ending the day before "now"
const NOW = (END + 1) * DAY_MS + 15 * 3_600_000;

function setup(digestWeekday: number | null = null) {
  const store = new Store();
  store.track("p", seed({ endDay: END, incident: true }).inputs);
  const config = parseConfig({
    projects: [{ id: "p", name: "Product", writeKey: "wk_test_123" }],
    publicUrl: "https://lapse.test",
    schedule: { digestWeekday },
  });
  const sent: Message[] = [];
  const channel: Channel = { name: "memory", send: async (m) => void sent.push(m) };
  return { store, config, project: config.projects[0]!, sent, channel };
}

describe("checkProject", () => {
  it("sends findings once, with a dashboard link", async () => {
    const { store, config, project, sent, channel } = setup();
    const r = await checkProject(store, config, project, [channel], { now: NOW });
    expect(r.sent.length).toBeGreaterThan(3);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe("https://lapse.test/p/p");

    const again = await checkProject(store, config, project, [channel], { now: NOW + DAY_MS });
    expect(again.sent).toEqual([]);
    expect(sent).toHaveLength(1);
  });

  it("sends again after the cooldown", async () => {
    const { store, config, project, channel } = setup();
    await checkProject(store, config, project, [channel], { now: NOW });
    store.track("p", seed({ endDay: END + 8, incident: true, seed: 3 }).inputs.filter((i) => i.day > END));
    const later = await checkProject(store, config, project, [channel], { now: NOW + 8 * DAY_MS });
    expect(later.findings.length).toBeGreaterThan(0);
  });

  it("re-sends a warning that became critical", async () => {
    const { store, config, project, channel } = setup();
    const r = await checkProject(store, config, project, [channel], { now: NOW });
    const f = r.sent[0]!;
    store.db.prepare("UPDATE alerts SET severity = 'warn' WHERE rule = ? AND key = ?").run(f.rule, f.key);
    const again = await checkProject(store, config, project, [channel], { now: NOW });
    expect(again.sent.map((x) => x.rule)).toEqual([f.rule]);
  });

  it("does not send or record on a dry run", async () => {
    const { store, config, project, sent, channel } = setup();
    const r = await checkProject(store, config, project, [channel], { now: NOW, dryRun: true });
    expect(r.findings.length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    expect(store.recentAlerts("p")).toEqual([]);
  });

  it("reports a failing channel and still records what others delivered", async () => {
    const { store, config, project, sent, channel } = setup();
    const broken: Channel = { name: "broken", send: async () => { throw new Error("boom"); } };
    const r = await checkProject(store, config, project, [broken, channel], { now: NOW });
    expect(r.errors).toEqual([{ channel: "broken", error: "boom" }]);
    expect(sent).toHaveLength(1);
    expect(store.recentAlerts("p").length).toBe(r.sent.length);
  });

  it("attaches the summary on the digest weekday", async () => {
    const weekday = new Date((END + 1) * DAY_MS).getUTCDay();
    const { store, config, project, sent, channel } = setup(weekday);
    const r = await checkProject(store, config, project, [channel], { now: NOW });
    expect(r.digest).toBe(true);
    expect(sent[0]!.summary?.headline).toMatch(/^On a typical day last week/);
  });
});

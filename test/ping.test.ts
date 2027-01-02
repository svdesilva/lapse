import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { consoleChannel, discord, email, slack, sms, teams, webhook, type Channel } from "../src/alerts/channels.js";
import { toDiscord, toEmailHtml, toSlack, toSms, toTeams, toText } from "../src/alerts/message.js";
import { parseConfig } from "../src/config.js";
import { ping, sampleMessage } from "../src/ping.js";
import { DAY_MS } from "../src/time.js";

const config = parseConfig({ projects: [{ id: "web", name: "Web app", writeKey: "wk_web_123456", timezone: "Europe/Berlin" }], publicUrl: "https://lapse.test" });
const NOW = 20_000 * DAY_MS + 23 * 3_600_000 + 30 * 60_000; // 23:30 UTC, already the next day in Berlin

describe("sampleMessage", () => {
  it("is labelled as a test everywhere a channel would show it", () => {
    const m = sampleMessage(config, config.projects[0]!, NOW);
    expect(m.name).toBe("Web app (test)");
    expect(m.url).toBe("https://lapse.test/p/web");
    expect(m.day).toBe(20_000); // yesterday in the project's time zone, where it is already the 1st
    expect(m.findings.map((f) => f.severity)).toEqual(["critical", "warn"]);
    for (const f of m.findings) expect(f.title).toMatch(/^Test alert from lapse ping/);
    expect(toText(m)).toContain("sent by `lapse ping`");
    expect(toSms(m)).toMatch(/^Web app \(test\): Test alert from lapse ping/);
    expect(JSON.stringify(toSlack(m))).toContain(":red_circle:");
    expect(JSON.stringify(toTeams(m))).toContain("Open the dashboard");
    expect(toDiscord(m).embeds).toHaveLength(2);
    expect(toEmailHtml(m)).toContain("Web app (test)");
  });

  it("has no dashboard link without a public URL", () => {
    const local = parseConfig({ projects: [{ id: "web", writeKey: "wk_web_123456" }] });
    expect(sampleMessage(local, local.projects[0]!, NOW).url).toBeUndefined();
  });
});

describe("ping", () => {
  const m = sampleMessage(config, config.projects[0]!, NOW);
  const fetchReturning = (statusFor: (url: string) => number) =>
    (async (url: string) => new Response(statusFor(url) === 200 ? "{}" : "bad key", { status: statusFor(url) })) as unknown as typeof fetch;

  it("sends to every channel, reporting each one's result without stopping at a failure", async () => {
    const f = fetchReturning((url) => (url.includes("resend") ? 401 : 200));
    const written: string[] = [];
    const channels: Channel[] = [
      slack({ webhookUrl: "https://hooks.slack.test/x" }, f),
      email({ apiKey: "re_bad", from: "a@b.c", to: ["me@b.c"] }, f),
      teams({ webhookUrl: "https://teams.test/x" }, f),
      discord({ webhookUrl: "https://discord.test/x" }, f),
      sms({ accountSid: "AC1", authToken: "t", from: "+1", to: ["+2"] }, f),
      webhook({ url: "https://hooks.test/x" }, f),
      consoleChannel((s) => void written.push(s)),
    ];
    const results = await ping(channels, m);
    expect(results).toEqual([
      { channel: "slack", ok: true },
      { channel: "email", ok: false, error: "POST api.resend.com failed with 401: bad key" },
      { channel: "teams", ok: true },
      { channel: "discord", ok: true },
      { channel: "sms", ok: true },
      { channel: "webhook", ok: true },
      { channel: "console", ok: true },
    ]);
    expect(written.join("")).toContain("Test alert from lapse ping");
  });
});

describe("lapse ping", () => {
  afterEach(() => vi.restoreAllMocks());

  async function run(argv: string[]) {
    let out = "";
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => ((out += String(chunk)), true));
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => void (out += args.join(" ") + "\n"));
    const code = await main(argv);
    return { code, out };
  }

  it("sends the sample to the configured channels and names one that is not configured", async () => {
    const dir = await mkdtemp(join(tmpdir(), "lapse-ping-"));
    const cfg = join(dir, "lapse.config.json");
    await writeFile(cfg, JSON.stringify({ projects: [{ id: "web", name: "Web app", writeKey: "wk_web_123456" }], database: join(dir, "lapse.db"), channels: { console: true } }));
    const r = await run(["ping", "-c", cfg]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Web app (test): Test alert from lapse ping: stickiness fell to 17% (−5.9 pts) (+1 more)");
    expect(r.out).toContain("console: ok");
    await expect(run(["ping", "-c", cfg, "--channel", "slack"])).rejects.toThrow("No channel slack is configured; configured: console.");
  });
});

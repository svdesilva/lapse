import { describe, expect, it } from "vitest";
import { discord, email, slack, sms, teams, webhook } from "../src/alerts/channels.js";
import { type Message, toDiscord, toSms, toTeams, toText } from "../src/alerts/message.js";
import { channelsFor } from "../src/check.js";
import { parseConfig } from "../src/config.js";
import type { Finding } from "../src/detect.js";

const finding = (severity: Finding["severity"], title = "Stickiness fell to 17% (−6.0 pts)"): Finding => ({
  rule: "stickiness_drop",
  key: "all",
  severity,
  title,
  detail: "On a typical day last week 17% of this month's 900 users came back.",
  people: [{ id: "u_1", note: "4.0 days a week" }],
});
const message = (findings: Finding[]): Message => ({ project: "p", name: "Product", day: 20_000, findings, url: "https://lapse.test/p/p" });

function recorder(status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(status === 200 ? "{}" : "nope", { status });
  }) as unknown as typeof fetch;
  return { calls, f };
}

describe("channels", () => {
  it("posts Block Kit to a Slack webhook", async () => {
    const { calls, f } = recorder();
    await slack({ webhookUrl: "https://hooks.slack.test/x" }, f).send(message([finding("critical")]));
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.text).toBe("Product: Stickiness fell to 17% (−6.0 pts)");
    expect(JSON.stringify(body.blocks)).toContain(":red_circle:");
    expect(JSON.stringify(body.blocks)).toContain("Open the dashboard");
  });

  it("sends HTML and text email through Resend", async () => {
    const { calls, f } = recorder();
    await email({ apiKey: "re_123", from: "lapse <a@b.c>", to: ["me@b.c"] }, f).send(message([finding("warn")]));
    expect(calls[0]!.url).toBe("https://api.resend.com/emails");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer re_123");
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.html).toContain("<h2");
    expect(body.text).toContain("[warn]");
  });

  it("texts every number through Twilio, only for critical findings by default", async () => {
    const { calls, f } = recorder();
    const channel = sms({ accountSid: "AC1", authToken: "tok", from: "+1555", to: ["+1666", "+1777"] }, f);
    await channel.send(message([finding("warn")]));
    expect(calls).toHaveLength(0);
    await channel.send(message([finding("critical")]));
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain("/Accounts/AC1/Messages.json");
    expect(new URLSearchParams(calls[1]!.init.body as string).get("To")).toBe("+1777");
  });

  it("signs generic webhooks", async () => {
    const { calls, f } = recorder();
    await webhook({ url: "https://hook.test", secret: "s" }, f).send(message([finding("warn")]));
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer s");
    expect(JSON.parse(calls[0]!.init.body as string).findings).toHaveLength(1);
  });

  it("posts an Adaptive Card to a Teams workflow webhook", async () => {
    const { calls, f } = recorder();
    await teams({ webhookUrl: "https://example.webhook.office.test/x" }, f).send(message([finding("critical")]));
    expect(calls[0]!.url).toBe("https://example.webhook.office.test/x");
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.type).toBe("message");
    const att = body.attachments[0];
    expect(att.contentType).toBe("application/vnd.microsoft.card.adaptive");
    expect(att.content.type).toBe("AdaptiveCard");
    expect(att.content.version).toBe("1.4");
    expect(att.content.body[0].text).toBe("Product: Stickiness fell to 17% (−6.0 pts)");
    const container = att.content.body[1];
    expect(container.items[0].color).toBe("Attention");
    expect(container.items[2]).toEqual({ type: "FactSet", facts: [{ title: "u_1", value: "4.0 days a week" }] });
    expect(att.content.actions).toEqual([{ type: "Action.OpenUrl", title: "Open the dashboard", url: "https://lapse.test/p/p" }]);
  });

  it("posts embeds to a Discord webhook without pinging anyone", async () => {
    const { calls, f } = recorder();
    await discord({ webhookUrl: "https://discord.test/api/webhooks/1/t", username: "lapse" }, f).send(
      message([finding("critical"), finding("warn", "Regular users gone quiet")]),
    );
    const body = JSON.parse(calls[0]!.init.body as string);
    expect(body.username).toBe("lapse");
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toBe("Product: Stickiness fell to 17% (−6.0 pts) (+1 more)");
    expect(body.embeds).toHaveLength(2);
    expect(body.embeds[0].color).toBe(0xb3261e);
    expect(body.embeds[1].color).toBe(0xe8a317);
    expect(body.embeds[0].url).toBe("https://lapse.test/p/p");
    expect(body.embeds[0].description).toContain("- `u_1` 4.0 days a week");
    expect(body.embeds[1].footer.text).toMatch(/^lapse · \d{4}-\d{2}-\d{2}$/);
  });

  it("builds Teams and Discord channels from config", () => {
    const config = parseConfig({
      projects: [{ id: "p", writeKey: "wk_12345678" }],
      channels: { teams: { webhookUrl: "https://t.test" }, discord: { webhookUrl: "https://d.test" } },
    });
    expect(channelsFor(config).map((c) => c.name)).toEqual(["teams", "discord"]);
  });

  it("raises when the provider refuses", async () => {
    const { f } = recorder(500);
    await expect(slack({ webhookUrl: "https://hooks.slack.test/x" }, f).send(message([finding("warn")]))).rejects.toThrow(/500/);
  });
});

describe("message text", () => {
  it("keeps SMS short", () => {
    const long = finding("critical", "x".repeat(400));
    expect(toSms(message([long])).length).toBeLessThanOrEqual(300);
    expect(toSms(message([finding("critical"), finding("warn")]))).toContain("1 more alerts");
  });

  it("keeps Discord payloads inside its embed limits", () => {
    const many = Array.from({ length: 14 }, (_, i) => finding("warn", `Alert ${i} ${"y".repeat(300)}`));
    const out = toDiscord({ ...message(many), findings: many.map((f) => ({ ...f, detail: "z".repeat(900) })) });
    expect(out.embeds.length).toBeLessThanOrEqual(10);
    const chars = (out.embeds as { title: string; description: string; footer?: { text: string } }[]).reduce(
      (n, e) => n + e.title.length + e.description.length + (e.footer?.text.length ?? 0),
      0,
    );
    expect(chars).toBeLessThanOrEqual(6000);
    for (const e of out.embeds as { title: string }[]) expect(e.title.length).toBeLessThanOrEqual(256);
    const footer = (out.embeds.at(-1) as { footer: { text: string } }).footer.text;
    expect(footer).toMatch(/\d+ more not shown$/);
  });

  it("escapes Discord markdown in finding text", () => {
    const f = { ...finding("warn"), detail: "Users on *pro_plan* fell" };
    expect((toDiscord(message([f])).embeds[0] as { description: string }).description).toContain("\\*pro\\_plan\\*");
  });

  it("renders the digest as a Teams card without findings", () => {
    const card = toTeams({ ...message([]), url: undefined }).attachments[0] as { content: { body: { text?: string }[]; actions?: unknown } };
    expect(card.content.body[0]!.text).toBe("Product: weekly stickiness digest");
    expect(card.content.actions).toBeUndefined();
  });

  it("lists people in plain text", () => {
    expect(toText(message([finding("critical")]))).toContain("  - u_1 (4.0 days a week)");
  });
});

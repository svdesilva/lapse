import { describe, expect, it } from "vitest";
import { email, slack, sms, webhook } from "../src/alerts/channels.js";
import { type Message, toSms, toText } from "../src/alerts/message.js";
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

  it("lists people in plain text", () => {
    expect(toText(message([finding("critical")]))).toContain("  - u_1 (4.0 days a week)");
  });
});

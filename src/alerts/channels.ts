/**
 * Delivery. Each channel is a small object with `send`. All network calls go through
 * an injectable `fetch`, so tests never touch the network.
 */

import { type Message, subject, toDiscord, toEmailHtml, toSlack, toSms, toTeams, toText } from "./message.js";

export type Fetch = typeof fetch;

export interface Channel {
  readonly name: string;
  send(m: Message): Promise<void>;
}

export interface SlackConfig {
  webhookUrl: string;
}

export interface TeamsConfig {
  /** Workflows webhook URL from the Teams channel ("Post to a channel when a webhook request is received"). */
  webhookUrl: string;
}

export interface DiscordConfig {
  /** Channel webhook URL from Server Settings → Integrations → Webhooks. */
  webhookUrl: string;
  /** Overrides the webhook's display name. */
  username?: string;
}

export interface EmailConfig {
  /** Resend (https://resend.com) API key. */
  apiKey: string;
  from: string;
  to: string[];
}

export interface SmsConfig {
  /** Twilio account SID, auth token and sending number. */
  accountSid: string;
  authToken: string;
  from: string;
  to: string[];
  /** Only text for critical findings. Defaults to true. */
  criticalOnly?: boolean;
}

export interface WebhookConfig {
  url: string;
  /** Sent as `Authorization: Bearer <secret>` when set. */
  secret?: string;
}

export function slack(cfg: SlackConfig, f: Fetch = fetch): Channel {
  return {
    name: "slack",
    async send(m) {
      await post(f, cfg.webhookUrl, { "content-type": "application/json" }, JSON.stringify(toSlack(m)));
    },
  };
}

export function teams(cfg: TeamsConfig, f: Fetch = fetch): Channel {
  return {
    name: "teams",
    async send(m) {
      await post(f, cfg.webhookUrl, { "content-type": "application/json" }, JSON.stringify(toTeams(m)));
    },
  };
}

export function discord(cfg: DiscordConfig, f: Fetch = fetch): Channel {
  return {
    name: "discord",
    async send(m) {
      const payload = { ...toDiscord(m), ...(cfg.username ? { username: cfg.username } : {}) };
      await post(f, cfg.webhookUrl, { "content-type": "application/json" }, JSON.stringify(payload));
    },
  };
}

export function email(cfg: EmailConfig, f: Fetch = fetch): Channel {
  return {
    name: "email",
    async send(m) {
      await post(
        f,
        "https://api.resend.com/emails",
        { "content-type": "application/json", authorization: `Bearer ${cfg.apiKey}` },
        JSON.stringify({ from: cfg.from, to: cfg.to, subject: subject(m), html: toEmailHtml(m), text: toText(m) }),
      );
    },
  };
}

export function sms(cfg: SmsConfig, f: Fetch = fetch): Channel {
  return {
    name: "sms",
    async send(m) {
      const criticalOnly = cfg.criticalOnly ?? true;
      if (criticalOnly && !m.findings.some((x) => x.severity === "critical")) return;
      const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.accountSid)}/Messages.json`;
      const auth = Buffer.from(`${cfg.accountSid}:${cfg.authToken}`).toString("base64");
      for (const to of cfg.to) {
        const body = new URLSearchParams({ From: cfg.from, To: to, Body: toSms(m) }).toString();
        await post(f, url, { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${auth}` }, body);
      }
    },
  };
}

export function webhook(cfg: WebhookConfig, f: Fetch = fetch): Channel {
  return {
    name: "webhook",
    async send(m) {
      const headers: Record<string, string> = { "content-type": "application/json" };
      if (cfg.secret) headers.authorization = `Bearer ${cfg.secret}`;
      const { summary, ...rest } = m;
      await post(f, cfg.url, headers, JSON.stringify({ ...rest, headline: summary?.headline, subject: subject(m) }));
    },
  };
}

export function consoleChannel(write: (s: string) => void = (s) => process.stdout.write(s)): Channel {
  return {
    name: "console",
    async send(m) {
      write(`\n${toText(m)}`);
    },
  };
}

async function post(f: Fetch, url: string, headers: Record<string, string>, body: string): Promise<void> {
  const res = await f(url, { method: "POST", headers, body });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`POST ${new URL(url).host} failed with ${res.status}: ${text.slice(0, 200)}`);
  }
}

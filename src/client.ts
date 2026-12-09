/**
 * Server-side client (no dependencies; copy this file if you prefer), for apps that know who is active on the backend (APIs, mobile
 * backends, CLIs). Calls are cheap: lapse keeps one row per user per day.
 *
 * ```ts
 * import { createClient } from "@svdesilva/lapse/client";
 * const lapse = createClient({ host: "https://lapse.example.com", key: process.env.LAPSE_WRITE_KEY! });
 * await lapse.active("user_123", { account: "acme", plan: "Pro" });
 * ```
 */

export interface ClientOptions {
  host: string;
  key: string;
  fetch?: typeof fetch;
}

export interface ActiveOptions {
  account?: string;
  plan?: string;
  /** When the user was active. Defaults to now. Must be within the last 7 days. */
  at?: Date;
}

export function createClient(opts: ClientOptions) {
  const f = opts.fetch ?? fetch;
  const url = `${opts.host.replace(/\/$/, "")}/v1/track`;
  return {
    /** Record that a user was active. Resolves with how many events were accepted. */
    async active(userId: string, o: ActiveOptions = {}): Promise<number> {
      return this.batch([{ userId, ...o }]);
    },
    async batch(events: ({ userId: string } & ActiveOptions)[]): Promise<number> {
      const res = await f(url, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${opts.key}` },
        body: JSON.stringify({
          events: events.map((e) => ({
            userId: e.userId,
            accountId: e.account,
            plan: e.plan,
            timestamp: e.at?.toISOString(),
          })),
        }),
      });
      if (!res.ok) throw new Error(`lapse: ${res.status} ${await res.text().catch(() => "")}`);
      const json = (await res.json()) as { accepted: number };
      return json.accepted;
    },
  };
}

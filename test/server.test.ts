import { describe, expect, it } from "vitest";
import { parseConfig } from "../src/config.js";
import { createApp, parseEvent } from "../src/server.js";
import { seed } from "../src/seed.js";
import { Store } from "../src/store.js";
import { DAY_MS, dayOf } from "../src/time.js";

const NOW = 20_001 * DAY_MS + 3_600_000;

function app(adminToken?: string, extra: Record<string, unknown> = {}, clock: () => number = () => NOW) {
  const store = new Store();
  const config = parseConfig({
    ...extra,
    projects: [
      { id: "web", name: "Web app", writeKey: "wk_web_123456" },
      { id: "ios", name: "iOS", writeKey: "wk_ios_123456" },
    ],
    adminToken,
  });
  return { store, handle: createApp(store, config, { now: clock }) };
}

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("http://lapse.test/v1/track", { method: "POST", body: JSON.stringify(body), headers });

describe("POST /v1/track", () => {
  it("accepts a batch keyed in the body, as sendBeacon sends it", async () => {
    const { store, handle } = app();
    const res = await handle(post({ key: "wk_web_123456", events: [{ userId: "u1", accountId: "acme", plan: "Pro" }, { userId: 42 }] }));
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: 2, rejected: [] });
    const a = store.activity("web");
    expect([...a.activeOn(dayOf(NOW))].sort()).toEqual(["42", "u1"]);
    expect(a.users.get("u1")).toMatchObject({ accountId: "acme", plan: "Pro" });
    expect(store.activity("ios").users.size).toBe(0);
  });

  it("accepts a bearer key and a single event", async () => {
    const { handle } = app();
    const res = await handle(post({ userId: "u1" }, { authorization: "Bearer wk_ios_123456" }));
    expect(await res.json()).toEqual({ accepted: 1, rejected: [] });
  });

  it("counts a user once per day however often they call", async () => {
    const { store, handle } = app();
    for (let i = 0; i < 3; i++) await handle(post({ key: "wk_web_123456", userId: "u1" }));
    expect(store.activity("web").byUser.get("u1")!.size).toBe(1);
  });

  it("rejects unknown keys, bad JSON and bad events", async () => {
    const { handle } = app();
    expect((await handle(post({ key: "nope", userId: "u1" }))).status).toBe(401);
    const bad = new Request("http://lapse.test/v1/track", { method: "POST", body: "{" });
    expect((await handle(bad)).status).toBe(400);
    const res = await handle(post({ key: "wk_web_123456", events: [{ userId: "" }, { userId: "ok" }] }));
    expect(await res.json()).toEqual({ accepted: 1, rejected: [{ index: 0, reason: "userId must be 1 to 200 characters" }] });
  });

  it("answers CORS preflight", async () => {
    const { handle } = app();
    const res = await handle(new Request("http://lapse.test/v1/track", { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("parseEvent", () => {
  it("keeps timestamps within the last week and refuses older ones", () => {
    expect(parseEvent({ userId: "u", timestamp: new Date(NOW - 2 * DAY_MS).toISOString() }, NOW)).toMatchObject({ day: dayOf(NOW) - 2 });
    expect(parseEvent({ userId: "u", timestamp: NOW - 30 * DAY_MS }, NOW)).toMatch(/last 7 days/);
    expect(parseEvent({ userId: "u", timestamp: "soon" }, NOW)).toMatch(/ISO 8601/);
    expect(parseEvent({ userId: "u", plan: "x".repeat(61) }, NOW)).toMatch(/plan/);
  });
});

describe("reading data", () => {
  it("requires the admin token when one is set", async () => {
    const { handle } = app("s3cret-token");
    expect((await handle(new Request("http://lapse.test/p/web"))).status).toBe(401);
    const basic = "Basic " + Buffer.from("me:s3cret-token").toString("base64");
    expect((await handle(new Request("http://lapse.test/p/web", { headers: { authorization: basic } }))).status).toBe(200);
    const wrong = "Basic " + Buffer.from("me:guess").toString("base64");
    expect((await handle(new Request("http://lapse.test/p/web", { headers: { authorization: wrong } }))).status).toBe(401);
  });

  it("still accepts writes without the admin token", async () => {
    const { handle } = app("s3cret-token");
    expect((await handle(post({ key: "wk_web_123456", userId: "u" }))).status).toBe(202);
  });

  it("renders the dashboard and the summary API", async () => {
    const { store, handle } = app();
    store.track("web", seed({ endDay: dayOf(NOW) - 1, incident: true, users: 600, accounts: 40 }).inputs);
    const page = await (await handle(new Request("http://lapse.test/p/web"))).text();
    expect(page).toContain("On a typical day last week");
    expect(page).toContain("Regular users who went quiet");
    expect(page).toContain("Regular users who are slipping");
    expect(page).toMatch(/<h2 id="slip-h">[\s\S]*?<th>Last 7 days<\/th>/);
    expect(page).toMatch(/<figure class="curve">[\s\S]*?class="line latest"[\s\S]*?Week of /);
    expect(page).toContain("Retention by week since signup. Average of");
    expect(page).toMatch(/<dl class="stats">[\s\S]*?<dt>Weekly actives<\/dt><dd>[\d,]+<span>[\d,]+ the week before<\/span><\/dd>[\s\S]*?<dt>Weekly ÷ monthly<\/dt><dd>\d+(\.\d)?%<span>/);
    expect(page).toContain("<th>Weekly ÷ 28-day</th>");
    const summary = (await (await handle(new Request("http://lapse.test/v1/projects/web/summary"))).json()) as Record<string, unknown>;
    expect(summary.project).toBe("web");
    const now = summary.now as { wau: number; mau: number; wauMau: number };
    expect(now.wauMau).toBeCloseTo(now.wau / now.mau);
    expect(now.wauMau).toBeGreaterThan(0);
    expect(summary).toHaveProperty("cohorts");
    expect(summary).toHaveProperty("retentionCurve.latest.retention");
    expect(summary).not.toHaveProperty("daily");
  });

  it("shows the install snippet for a project with no data", async () => {
    const { handle } = app();
    const page = await (await handle(new Request("http://lapse.test/p/ios"))).text();
    expect(page).toContain("No one has been counted yet");
    expect(page).toContain("wk_ios_123456");
  });

  it("escapes user-supplied ids in the dashboard", async () => {
    const { store, handle } = app();
    const day = dayOf(NOW) - 1;
    const inputs = [];
    for (let d = day - 60; d <= day - 8; d++) inputs.push({ userId: "<img src=x onerror=alert(1)>", day: d });
    store.track("web", inputs);
    const page = await (await handle(new Request("http://lapse.test/p/web"))).text();
    expect(page).not.toContain("<img src=x");
    expect(page).toContain("&lt;img src=x");
  });

  it("serves the browser snippet and a health check", async () => {
    const { handle } = app("s3cret-token");
    const js = await handle(new Request("http://lapse.test/lapse.js"));
    expect(js.headers.get("content-type")).toContain("javascript");
    expect(await js.text()).toContain("sendBeacon");
    expect(await (await handle(new Request("http://lapse.test/healthz"))).text()).toBe("ok");
  });
});

describe("forgetting a user", () => {
  it("deletes every row for that user and nobody else, behind the admin token", async () => {
    const { store, handle } = app("s3cret-token");
    const auth = { authorization: "Bearer s3cret-token" };
    await handle(post({ key: "wk_web_123456", events: [{ userId: "gone@example.com", plan: "Pro", feature: "export" }, { userId: "stays", feature: "export" }] }));
    const url = "http://lapse.test/v1/projects/web/users/" + encodeURIComponent("gone@example.com");
    expect((await handle(new Request(url, { method: "DELETE" }))).status).toBe(401);
    const res = await handle(new Request(url, { method: "DELETE", headers: auth }));
    expect(await res.json()).toEqual({ project: "web", userId: "gone@example.com", removed: true, rows: { days: 1, users: 1, features: 1 } });
    const a = store.activity("web");
    expect([...a.users.keys()]).toEqual(["stays"]);
    expect([...a.features.get("export")!.get(dayOf(NOW))!]).toEqual(["stays"]);
    const again = await handle(new Request(url, { method: "DELETE", headers: auth }));
    expect(((await again.json()) as { removed: boolean }).removed).toBe(false);
  });
});

describe("features", () => {
  it("stores the feature with the active day and reports reach on the summary and dashboard", async () => {
    const { store, handle } = app();
    const yesterday = NOW - DAY_MS;
    await handle(
      post({
        key: "wk_web_123456",
        events: [
          { userId: "u1", plan: "Pro", feature: "export", timestamp: yesterday },
          { userId: "u1", plan: "Pro", feature: "export", timestamp: yesterday },
          { userId: "u2", plan: "Free", feature: "search", timestamp: yesterday },
          { userId: "u3", plan: "Free", timestamp: yesterday },
          { userId: "u4", feature: "x".repeat(61) },
        ],
      }),
    ).then(async (res) => expect(await res.json()).toEqual({ accepted: 4, rejected: [{ index: 4, reason: "feature must be a string up to 60 characters" }] }));

    const a = store.activity("web");
    expect(a.byUser.get("u1")!.size).toBe(1);
    expect([...a.features.get("export")!.get(dayOf(yesterday))!]).toEqual(["u1"]);

    const summary = (await (await handle(new Request("http://lapse.test/v1/projects/web/summary"))).json()) as { features: { feature: string; users: number; reach: number }[] };
    expect(summary.features.map((f) => [f.feature, f.users, +f.reach.toFixed(3)])).toEqual([
      ["export", 1, 0.333],
      ["search", 1, 0.333],
    ]);
    const free = (await (await handle(new Request("http://lapse.test/v1/projects/web/summary?plan=Free"))).json()) as { features: { feature: string; reach: number }[] };
    expect(free.features).toEqual([expect.objectContaining({ feature: "search", reach: 0.5 })]);

    const page = await (await handle(new Request("http://lapse.test/p/web"))).text();
    expect(page).toContain("Which features people use");
    expect(page).toContain("<td class=\"id\">export</td><td>33%</td>");
  });

  it("leaves the features section out when no event names one", async () => {
    const { handle } = app();
    await handle(post({ key: "wk_web_123456", userId: "u1", timestamp: NOW - DAY_MS }));
    expect(await (await handle(new Request("http://lapse.test/p/web"))).text()).not.toContain("Which features people use");
  });
});

describe("filtering by plan", () => {
  it("narrows the dashboard and summary to one plan and ignores unknown plans", async () => {
    const { store, handle } = app();
    store.track("web", seed({ endDay: dayOf(NOW) - 1, users: 600, accounts: 40 }).inputs);
    const all = (await (await handle(new Request("http://lapse.test/v1/projects/web/summary"))).json()) as { plan: null; now: { mau: number } };
    const pro = (await (await handle(new Request("http://lapse.test/v1/projects/web/summary?plan=Pro"))).json()) as { plan: string; now: { mau: number } };
    expect(all.plan).toBeNull();
    expect(pro.plan).toBe("Pro");
    expect(pro.now.mau).toBeGreaterThan(0);
    expect(pro.now.mau).toBeLessThan(all.now.mau);
    const bogus = (await (await handle(new Request("http://lapse.test/v1/projects/web/summary?plan=Nope"))).json()) as { plan: null };
    expect(bogus.plan).toBeNull();
    const page = await (await handle(new Request("http://lapse.test/p/web?plan=Pro"))).text();
    expect(page).toContain('aria-label="Filter by plan"');
    expect(page).toMatch(/of this month&#39;s [\d,]+ Pro users came back/);
    expect(page).toContain('href="/p/web?plan=Pro" aria-current="page"');
  });
});

describe("ingest rate limit", () => {
  it("allows a burst up to the limit per key, then answers 429 until the bucket refills", async () => {
    let t = NOW;
    const { handle } = app(undefined, { ingestPerMinute: 3 }, () => t);
    const send = (key: string) => handle(post({ key, userId: "u" }));
    for (let i = 0; i < 3; i++) expect((await send("wk_web_123456")).status).toBe(202);
    const limited = await send("wk_web_123456");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBe("20");
    expect((await send("wk_ios_123456")).status).toBe(202);
    t += 20_000;
    expect((await send("wk_web_123456")).status).toBe(202);
  });

  it("can be turned off", async () => {
    const { handle } = app(undefined, { ingestPerMinute: 0 });
    for (let i = 0; i < 5; i++) expect((await handle(post({ key: "wk_web_123456", userId: "u" }))).status).toBe(202);
  });
});

describe("GET /v1/projects/:id/export.csv", () => {
  it("needs the admin token and returns one CSV row per day", async () => {
    const { store, handle } = app("s3cret-token");
    const day = dayOf(NOW) - 1;
    store.track("web", [
      { userId: "a", day: day - 1 },
      { userId: "a", day, plan: "Pro" },
      { userId: "b", day, plan: "Free" },
    ]);
    const url = "http://lapse.test/v1/projects/web/export.csv?days=3";
    expect((await handle(new Request(url))).status).toBe(401);
    const res = await handle(new Request(url, { headers: { authorization: "Bearer s3cret-token" } }));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe('attachment; filename="web-daily.csv"');
    const lines = (await res.text()).trimEnd().split("\n");
    expect(lines[0]).toBe("day,dau,avg_dau_7d,wau,mau,stickiness,new_users");
    expect(lines).toHaveLength(4);
    expect(lines[2]).toBe(`${new Date((day - 1) * DAY_MS).toISOString().slice(0, 10)},1,0.14,1,1,0.1429,1`);
    expect(lines[3]).toBe(`${new Date(day * DAY_MS).toISOString().slice(0, 10)},2,0.43,2,2,0.2143,1`);
  });

  it("narrows to a plan, names the file after it, and clamps days", async () => {
    const { store, handle } = app();
    const day = dayOf(NOW) - 1;
    store.track("web", [{ userId: "a", day, plan: "Pro" }, { userId: "b", day, plan: "Free" }]);
    const pro = await handle(new Request("http://lapse.test/v1/projects/web/export.csv?days=1&plan=Pro"));
    expect(pro.headers.get("content-disposition")).toBe('attachment; filename="web-pro-daily.csv"');
    expect((await pro.text()).split("\n")[1]).toMatch(/^\d{4}-\d{2}-\d{2},1,0\.14,1,1,0\.1429,1$/);
    const big = await handle(new Request("http://lapse.test/v1/projects/web/export.csv?days=9999"));
    expect((await big.text()).trimEnd().split("\n")).toHaveLength(367);
    expect((await handle(new Request("http://lapse.test/v1/projects/nope/export.csv"))).status).toBe(404);
  });

  it("looks back far enough that the first row has a full 28-day window", async () => {
    const { store, handle } = app();
    const day = dayOf(NOW) - 1;
    const first = day - 9;
    store.track("web", [{ userId: "a", day: first - 27 }, { userId: "b", day: first - 28 }]);
    const res = await handle(new Request("http://lapse.test/v1/projects/web/export.csv?days=10"));
    const row = (await res.text()).split("\n")[1]!.split(",");
    expect(row[4]).toBe("1"); // a is inside the first row's 28-day window, b just outside
  });
});

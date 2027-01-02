/**
 * HTTP API and dashboard on node:http. The app itself is a plain
 * `(Request) => Promise<Response>` function, so tests call it directly.
 */

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { fileURLToPath } from "node:url";
import type { Config, ProjectConfig } from "./config.js";
import { renderDashboard, renderIndex } from "./dashboard.js";
import { dailyRows, exportDays, toCsv } from "./export.js";
import type { Store, TrackInput } from "./store.js";
import { summarize } from "./summary.js";
import { dayOf, today } from "./time.js";

const MAX_BODY = 512 * 1024;
const MAX_EVENTS = 500;
const SNIPPET = readFileSync(fileURLToPath(new URL("../public/lapse.js", import.meta.url)), "utf8");

export interface AppOptions {
  /** Clock, for tests. */
  now?: () => number;
}

export function createApp(store: Store, config: Config, opts: AppOptions = {}) {
  const now = opts.now ?? Date.now;
  const byKey = new Map(config.projects.map((p) => [p.writeKey, p]));
  const byId = new Map(config.projects.map((p) => [p.id, p]));
  const buckets = new Map<string, { tokens: number; at: number }>();

  /** Token bucket per write key: `ingestPerMinute` capacity, refilled evenly. Returns seconds to wait, or 0. */
  function throttle(key: string): number {
    const rate = config.ingestPerMinute;
    if (rate <= 0) return 0;
    const t = now();
    const b = buckets.get(key) ?? { tokens: rate, at: t };
    b.tokens = Math.min(rate, b.tokens + ((t - b.at) / 60_000) * rate);
    b.at = t;
    buckets.set(key, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      return 0;
    }
    return Math.ceil(((1 - b.tokens) / rate) * 60);
  }

  return async function handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
      if (path === "/healthz") return text("ok");
      if (path === "/lapse.js") {
        return new Response(SNIPPET, {
          headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "public, max-age=3600", ...CORS },
        });
      }
      if (path === "/v1/track" && req.method === "POST") return await track(req);

      // Everything below reads data and needs the admin token.
      if (!authorized(req, config.adminToken)) {
        return new Response("Sign in with the admin token as the password.", {
          status: 401,
          headers: { "www-authenticate": 'Basic realm="lapse", charset="UTF-8"' },
        });
      }
      if (path === "/" && req.method === "GET") {
        if (config.projects.length === 1) return redirect(`/p/${config.projects[0]!.id}`);
        return html(renderIndex(config.projects));
      }
      const dash = path.match(/^\/p\/([a-z0-9_-]+)$/);
      if (dash && req.method === "GET") {
        const project = byId.get(dash[1]!);
        if (!project) return notFound();
        return html(dashboard(project, url.origin, url.searchParams.get("plan")));
      }
      const forget = path.match(/^\/v1\/projects\/([a-z0-9_-]+)\/users\/([^/]+)$/);
      if (forget && req.method === "DELETE") {
        const project = byId.get(forget[1]!);
        if (!project) return notFound();
        const userId = decodeURIComponent(forget[2]!);
        const removed = store.forget(project.id, userId);
        return json({ project: project.id, userId, removed: removed.days + removed.users > 0, rows: removed });
      }
      const csv = path.match(/^\/v1\/projects\/([a-z0-9_-]+)\/export\.csv$/);
      if (csv && req.method === "GET") {
        const project = byId.get(csv[1]!);
        if (!project) return notFound();
        const day = today(now(), project.timezone) - 1;
        const days = exportDays(url.searchParams.get("days"));
        // Each row looks back 28 days, so load that much before the first one.
        const { activity, plan } = scoped(project, day, url.searchParams.get("plan"), day - days - 27);
        const name = `${project.id}${plan ? `-${plan.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : ""}-daily.csv`;
        return new Response(toCsv(dailyRows(activity, day, days)), {
          headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, ...SECURITY },
        });
      }
      const api = path.match(/^\/v1\/projects\/([a-z0-9_-]+)\/summary$/);
      if (api && req.method === "GET") {
        const project = byId.get(api[1]!);
        if (!project) return notFound();
        const day = today(now(), project.timezone) - 1;
        const { activity, plan } = scoped(project, day, url.searchParams.get("plan"));
        const s = summarize(activity, day, plan);
        const { daily: _daily, ...rest } = s;
        return json({ project: project.id, plan: plan ?? null, ...rest });
      }
      return notFound();
    } catch (err) {
      console.error(err);
      return json({ error: "internal error" }, 500);
    }
  };

  /** The project's activity from `fromDay`, narrowed to one plan when `plan` names a known one. */
  function scoped(project: ProjectConfig, day: number, plan: string | null, fromDay = day - 140) {
    const all = store.activity(project.id, fromDay);
    const plans = [...new Set([...all.users.values()].map((u) => u.plan).filter((p): p is string => !!p))].sort();
    if (!plan || !plans.includes(plan)) return { activity: all, plans, plan: undefined };
    return { activity: all.subset((_, info) => info.plan === plan), plans, plan };
  }

  function dashboard(project: ProjectConfig, origin: string, planParam: string | null): string {
    const day = today(now(), project.timezone) - 1;
    const { activity, plans, plan } = scoped(project, day, planParam);
    const summary = summarize(activity, day, plan);
    return renderDashboard({
      project,
      summary,
      plans,
      plan,
      alerts: store.recentAlerts(project.id),
      snoozes: store.snoozes(project.id, day),
      origin: config.publicUrl ?? origin,
      writeKey: project.writeKey,
      projects: config.projects,
    });
  }

  async function track(req: Request): Promise<Response> {
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json({ error: "body too large" }, 413);
    let body: Record<string, unknown>;
    try {
      body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return json({ error: "body must be JSON" }, 400);
    }
    const bearer = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    const key = bearer || (typeof body.key === "string" ? body.key : "");
    const project = byKey.get(key);
    if (!project) return json({ error: "unknown write key" }, 401);
    const wait = throttle(key);
    if (wait > 0) {
      const res = json({ error: "too many requests", retryAfterSeconds: wait }, 429);
      res.headers.set("retry-after", String(wait));
      return res;
    }

    const events = Array.isArray(body.events) ? body.events : [body];
    if (events.length > MAX_EVENTS) return json({ error: `at most ${MAX_EVENTS} events per request` }, 413);
    const t = now();
    const accepted: TrackInput[] = [];
    const rejected: { index: number; reason: string }[] = [];
    events.forEach((e: unknown, index) => {
      const parsed = parseEvent(e, t, project.timezone);
      if (typeof parsed === "string") rejected.push({ index, reason: parsed });
      else accepted.push(parsed);
    });
    if (accepted.length) store.track(project.id, accepted);
    return json({ accepted: accepted.length, rejected }, 202);
  }
}

/** Validate one event. Returns the input to store, or why it was rejected. Days are local to `timeZone`. */
export function parseEvent(e: unknown, nowMs: number, timeZone?: string): TrackInput | string {
  if (!e || typeof e !== "object") return "event must be an object";
  const { userId, accountId, plan, feature, timestamp } = e as Record<string, unknown>;
  if (typeof userId !== "string" && typeof userId !== "number") return "userId is required";
  const id = String(userId);
  if (id.length === 0 || id.length > 200) return "userId must be 1 to 200 characters";
  if (accountId !== undefined && accountId !== null && (typeof accountId !== "string" || accountId.length > 200)) {
    return "accountId must be a string up to 200 characters";
  }
  if (plan !== undefined && plan !== null && (typeof plan !== "string" || plan.length > 60)) {
    return "plan must be a string up to 60 characters";
  }
  if (feature !== undefined && feature !== null && (typeof feature !== "string" || feature.length > 60)) {
    return "feature must be a string up to 60 characters";
  }
  let ms = nowMs;
  if (timestamp !== undefined && timestamp !== null) {
    ms = typeof timestamp === "number" ? timestamp : Date.parse(String(timestamp));
    if (!Number.isFinite(ms)) return "timestamp must be ISO 8601 or epoch milliseconds";
    if (ms > nowMs + 86_400_000 || ms < nowMs - 7 * 86_400_000) {
      return "timestamp must be within the last 7 days; use `lapse import` for history";
    }
  }
  return {
    userId: id,
    day: dayOf(ms, timeZone),
    accountId: (accountId as string | undefined) || undefined,
    plan: (plan as string | undefined) || undefined,
    feature: (feature as string | undefined) || undefined,
  };
}

function authorized(req: Request, token: string | undefined): boolean {
  if (!token) return true;
  const header = req.headers.get("authorization") ?? "";
  let given = "";
  if (/^Bearer\s+/i.test(header)) given = header.replace(/^Bearer\s+/i, "");
  else if (/^Basic\s+/i.test(header)) {
    const decoded = Buffer.from(header.replace(/^Basic\s+/i, ""), "base64").toString("utf8");
    given = decoded.slice(decoded.indexOf(":") + 1);
  }
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
};

const SECURITY = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
};

function json(value: unknown, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...CORS, ...SECURITY },
  });
}
function html(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/html; charset=utf-8", ...SECURITY } });
}
function text(body: string): Response {
  return new Response(body, { headers: { "content-type": "text/plain" } });
}
function redirect(to: string): Response {
  return new Response(null, { status: 302, headers: { location: to } });
}
function notFound(): Response {
  return json({ error: "not found" }, 404);
}

/** Serve the app on node:http. */
export function listen(handle: (req: Request) => Promise<Response>, port: number, host: string): Promise<Server> {
  const server = createServer(async (req, res) => {
    try {
      const request = await toRequest(req, `http://${req.headers.host ?? `${host}:${port}`}`);
      const response = await handle(request);
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (err) {
      const status = (err as { status?: number }).status ?? 500;
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: status === 413 ? "body too large" : "internal error" }));
    }
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

async function toRequest(req: IncomingMessage, base: string): Promise<Request> {
  const chunks: Buffer[] = [];
  let size = 0;
  if (req.method !== "GET" && req.method !== "HEAD") {
    for await (const chunk of req as AsyncIterable<Buffer>) {
      size += chunk.length;
      if (size > MAX_BODY) throw Object.assign(new Error("body too large"), { status: 413 });
      chunks.push(chunk);
    }
  }
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === "string") headers.set(k, v);
  return new Request(new URL(req.url ?? "/", base), {
    method: req.method,
    headers,
    body: chunks.length ? Buffer.concat(chunks) : undefined,
  });
}

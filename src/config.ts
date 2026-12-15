/**
 * Configuration lives in one JSON file. Any string that starts with `$` is read from
 * the environment, so secrets never sit in the file.
 */

import { readFileSync } from "node:fs";
import type { DiscordConfig, EmailConfig, SlackConfig, SmsConfig, TeamsConfig, WebhookConfig } from "./alerts/channels.js";
import type { Thresholds } from "./detect.js";
import { parseQuietPeriods, type QuietPeriod } from "./quiet.js";
import { isTimeZone } from "./time.js";

export interface ProjectConfig {
  id: string;
  name: string;
  /** Public key the snippet sends with events. It can only write activity. */
  writeKey: string;
  /** IANA time zone, such as `Europe/Berlin`, so days roll over at local midnight. Defaults to UTC. */
  timezone?: string | undefined;
  /** Holidays and planned downtime: no alerts, and left out of baselines. Includes the top-level periods. */
  quietPeriods?: QuietPeriod[] | undefined;
}

export interface Config {
  projects: ProjectConfig[];
  /** SQLite file. Defaults to `lapse.db`. */
  database: string;
  /** Where the dashboard is reachable, used for links in alerts. */
  publicUrl?: string | undefined;
  /** Protects the dashboard and read API. Required unless the server only listens on localhost. */
  adminToken?: string | undefined;
  port: number;
  host: string;
  /** Ingest requests allowed per write key per minute, as a token bucket. 0 turns it off. */
  ingestPerMinute: number;
  schedule: {
    /** UTC hour of the daily check. */
    hourUtc: number;
    /** Day of the weekly digest, 0 = Sunday. `null` turns the digest off. */
    digestWeekday: number | null;
    /** Do not repeat the same alert within this many days unless it gets worse. */
    cooldownDays: number;
  };
  thresholds: Partial<Thresholds>;
  /** Date ranges for every project, such as company holidays. Projects can add their own. */
  quietPeriods: QuietPeriod[];
  channels: {
    slack?: SlackConfig;
    teams?: TeamsConfig;
    discord?: DiscordConfig;
    email?: EmailConfig;
    sms?: SmsConfig;
    webhook?: WebhookConfig;
    console?: boolean;
  };
}

export const DEFAULTS = {
  database: "lapse.db",
  port: 8787,
  host: "127.0.0.1",
  schedule: { hourUtc: 14, digestWeekday: 1, cooldownDays: 7 },
};

export function loadConfig(path: string, env: NodeJS.ProcessEnv = process.env): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new Error(`Could not read ${path}: ${(err as Error).message}. Run \`lapse init\` to create one.`);
  }
  return parseConfig(raw, env);
}

export function parseConfig(raw: unknown, env: NodeJS.ProcessEnv = process.env): Config {
  const c = resolveEnv(raw, env, "config") as Record<string, unknown>;
  if (!c || typeof c !== "object") throw new Error("Config must be a JSON object.");
  const projects = c.projects;
  if (!Array.isArray(projects) || projects.length === 0) throw new Error("Config needs at least one project.");
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const [i, p] of projects.entries()) {
    const where = `projects[${i}]`;
    if (!p || typeof p !== "object") throw new Error(`${where} must be an object.`);
    const { id, name, writeKey, timezone, quietPeriods } = p as Record<string, unknown>;
    if (typeof id !== "string" || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(id)) {
      throw new Error(`${where}.id must be lowercase letters, digits, - or _.`);
    }
    if (typeof writeKey !== "string" || writeKey.length < 8) throw new Error(`${where}.writeKey must be at least 8 characters.`);
    if (ids.has(id)) throw new Error(`Duplicate project id ${id}.`);
    if (keys.has(writeKey)) throw new Error(`Two projects share a write key.`);
    ids.add(id);
    keys.add(writeKey);
    if (name !== undefined && typeof name !== "string") throw new Error(`${where}.name must be a string.`);
    if (timezone !== undefined && (typeof timezone !== "string" || !isTimeZone(timezone))) {
      throw new Error(`${where}.timezone must be an IANA time zone such as "America/New_York".`);
    }
    parseQuietPeriods(quietPeriods, `${where}.quietPeriods`);
  }
  const globalQuiet = parseQuietPeriods(c.quietPeriods, "quietPeriods");
  const schedule = { ...DEFAULTS.schedule, ...(c.schedule as object | undefined) };
  if (!Number.isInteger(schedule.hourUtc) || schedule.hourUtc < 0 || schedule.hourUtc > 23) {
    throw new Error("schedule.hourUtc must be an hour from 0 to 23.");
  }
  return {
    projects: (projects as ProjectConfig[]).map((p, i) => {
      const quiet = [...globalQuiet, ...parseQuietPeriods(p.quietPeriods, `projects[${i}].quietPeriods`)];
      return {
        id: p.id,
        name: p.name ?? p.id,
        writeKey: p.writeKey,
        ...(p.timezone ? { timezone: p.timezone } : {}),
        ...(quiet.length ? { quietPeriods: quiet } : {}),
      };
    }),
    database: env.LAPSE_DATABASE || (typeof c.database === "string" ? c.database : DEFAULTS.database),
    publicUrl: typeof c.publicUrl === "string" ? c.publicUrl.replace(/\/$/, "") : undefined,
    adminToken: typeof c.adminToken === "string" && c.adminToken ? c.adminToken : undefined,
    // PORT is what Render, Railway and most hosts inject; LAPSE_PORT still wins.
    port: env.LAPSE_PORT ? Number(env.LAPSE_PORT) : env.PORT ? Number(env.PORT) : typeof c.port === "number" ? c.port : DEFAULTS.port,
    host: env.LAPSE_HOST || (typeof c.host === "string" ? c.host : DEFAULTS.host),
    schedule,
    ingestPerMinute: typeof c.ingestPerMinute === "number" && c.ingestPerMinute >= 0 ? c.ingestPerMinute : 600,
    thresholds: (c.thresholds as Partial<Thresholds> | undefined) ?? {},
    quietPeriods: globalQuiet,
    channels: (c.channels as Config["channels"] | undefined) ?? {},
  };
}

function resolveEnv(value: unknown, env: NodeJS.ProcessEnv, path: string): unknown {
  if (typeof value === "string" && value.startsWith("$")) {
    const name = value.slice(1);
    const found = env[name];
    if (found === undefined || found === "") throw new Error(`${path} refers to $${name}, which is not set.`);
    return found;
  }
  if (Array.isArray(value)) return value.map((v, i) => resolveEnv(v, env, `${path}[${i}]`));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, resolveEnv(v, env, `${path}.${k}`)]));
  }
  return value;
}

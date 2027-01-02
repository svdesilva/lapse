/** lapse command line: init, serve, check, import, report, demo. */

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { channelsFor, checkAll } from "./check.js";
import { quietDays } from "./quiet.js";
import { type Config, loadConfig, parseConfig } from "./config.js";
import { detect, RULES, type Rule } from "./detect.js";
import { dailyRows, exportDays, toCsv } from "./export.js";
import { toText } from "./alerts/message.js";
import { ping, sampleMessage } from "./ping.js";
import { seed } from "./seed.js";
import { listen, createApp } from "./server.js";
import { type RowCounts, Store, type TrackInput } from "./store.js";
import { summarize } from "./summary.js";
import { isoDay, parseDay, today } from "./time.js";

const HELP = `lapse: know when people stop coming back.

Usage
  lapse init                 Write lapse.config.json with a new project and write key
  lapse serve                Run the API, dashboard and daily check
  lapse check [--dry-run]    Run the check now and send alerts [--digest to include the summary]
  lapse ping [--channel x]   Send a labelled sample alert to every configured channel, or to one
  lapse import <file.csv>    Load history: user_id,date[,account_id,plan] (date as YYYY-MM-DD)
  lapse report               Print this week's summary and findings
  lapse export [--days 90]   Print daily metrics as CSV: dau, 7-day average, wau, mau, stickiness, new users
  lapse forget <user_id>     Delete everything stored about one user
  lapse backup <file>        Write a consistent snapshot of the database, safe while serving
  lapse restore <file>       Replace the database with a snapshot [--replace when it holds data]
  lapse snooze <rule> --until <YYYY-MM-DD> [--key <key>] [--reason <text>]
                             Hold one rule back until that day; no rule lists the snoozes in force
  lapse unsnooze <rule> [--key <key>]
  lapse demo                 Seed a synthetic product with an incident and open its dashboard

Options
  -c, --config <path>        Config file (default lapse.config.json)
  -p, --project <id>         Project for import, report, export and ping (default: the first one)
      --plan <name>          Narrow export to one plan
      --days <n>             Days of history for export (default 90, at most 366)
      --channel <name>       Only ping one channel: slack, teams, discord, email, sms, webhook or console
      --port <n>             Port for serve and demo
`;

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      config: { type: "string", short: "c", default: "lapse.config.json" },
      project: { type: "string", short: "p" },
      port: { type: "string" },
      plan: { type: "string" },
      days: { type: "string" },
      channel: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      replace: { type: "boolean", default: false },
      until: { type: "string" },
      key: { type: "string", default: "*" },
      reason: { type: "string" },
      digest: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  const [command, ...rest] = positionals;
  if (values.version) {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    console.log(pkg.version);
    return 0;
  }
  if (values.help || !command) {
    console.log(HELP);
    return command || values.help ? 0 : 1;
  }

  switch (command) {
    case "init":
      return init(values.config!);
    case "serve":
      return serve(loadConfig(values.config!), values.port);
    case "check": {
      const config = loadConfig(values.config!);
      const store = new Store(config.database);
      const results = await checkAll(store, config, channelsFor(config), {
        dryRun: values["dry-run"],
        forceDigest: values.digest,
      });
      for (const r of results) {
        const held = r.quiet ? `, alerts held for quiet period ${r.quiet.from} to ${r.quiet.to}${r.quiet.reason ? ` (${r.quiet.reason})` : ""}` : "";
        const snoozed = r.snoozed.length ? `, ${r.snoozed.length} snoozed` : "";
        console.log(`${r.project}: ${r.findings.length} findings, ${r.sent.length} new${snoozed}${held}${values["dry-run"] ? " (dry run, nothing sent)" : ""}`);
        for (const f of values["dry-run"] ? r.findings : r.sent) {
          const s = r.snoozed.find((x) => x.finding === f)?.snooze;
          console.log(`  [${f.severity}] ${f.title}${s ? `  (snoozed until ${isoDay(s.until)}${s.reason ? `: ${s.reason}` : ""})` : ""}`);
        }
        for (const e of r.errors) console.error(`  ${e.channel} failed: ${e.error}`);
      }
      return results.some((r) => r.errors.length) ? 1 : 0;
    }
    case "ping": {
      const config = loadConfig(values.config!);
      const project = config.projects.find((p) => p.id === pickProject(config, values.project))!;
      const all = channelsFor(config);
      const channels = values.channel ? all.filter((c) => c.name === values.channel) : all;
      if (channels.length === 0) {
        throw new Error(`No channel ${values.channel} is configured; configured: ${all.map((c) => c.name).join(", ")}.`);
      }
      const results = await ping(channels, sampleMessage(config, project));
      for (const r of results) console.log(r.ok ? `${r.channel}: ok` : `${r.channel}: failed: ${r.error}`);
      return results.every((r) => r.ok) ? 0 : 1;
    }
    case "import": {
      const file = rest[0];
      if (!file) throw new Error("Give a CSV file: lapse import activity.csv");
      const config = loadConfig(values.config!);
      const project = pickProject(config, values.project);
      const inputs = parseCsv(readFileSync(file, "utf8"));
      new Store(config.database).track(project, inputs);
      console.log(`Imported ${inputs.length} active days into ${project}.`);
      return 0;
    }
    case "report": {
      const config = loadConfig(values.config!);
      const project = pickProject(config, values.project);
      const store = new Store(config.database);
      const cfg = config.projects.find((p) => p.id === project);
      const day = today(Date.now(), cfg?.timezone) - 1;
      const a = store.activity(project, day - 140);
      const s = summarize(a, day);
      const name = cfg?.name ?? project;
      process.stdout.write(toText({ project, name, day, findings: detect(a, day, config.thresholds, { quiet: quietDays(cfg?.quietPeriods ?? []) }), summary: s }));
      return 0;
    }
    case "export": {
      const config = loadConfig(values.config!);
      const project = pickProject(config, values.project);
      const cfg = config.projects.find((p) => p.id === project);
      const day = today(Date.now(), cfg?.timezone) - 1;
      const days = exportDays(values.days);
      let a = new Store(config.database).activity(project, day - days - 27);
      if (values.plan) a = a.subset((_, info) => info.plan === values.plan);
      process.stdout.write(toCsv(dailyRows(a, day, days)));
      return 0;
    }
    case "forget": {
      const userId = rest[0];
      if (!userId) throw new Error("Give a user id: lapse forget user_123");
      const config = loadConfig(values.config!);
      const project = pickProject(config, values.project);
      const { days, users } = new Store(config.database).forget(project, userId);
      console.log(days + users === 0 ? `No data for ${userId} in ${project}.` : `Deleted ${userId} from ${project}: ${days} active days.`);
      return 0;
    }
    case "backup": {
      const file = rest[0];
      if (!file) throw new Error("Give a file to write: lapse backup lapse-2026-12-25.db");
      const config = loadConfig(values.config!);
      const n = new Store(config.database).backup(file);
      console.log(`Wrote ${file}: ${rowSummary(n)}.`);
      return 0;
    }
    case "restore": {
      const file = rest[0];
      if (!file) throw new Error("Give a backup to restore: lapse restore lapse-2026-12-25.db");
      const config = loadConfig(values.config!);
      const store = new Store(config.database);
      const have = store.counts();
      if (have.userDays + have.users + have.featureDays + have.alerts + have.snoozes > 0 && !values.replace) {
        throw new Error(`${config.database} holds ${rowSummary(have, " and ")}; pass --replace to overwrite them.`);
      }
      const n = store.restore(file);
      console.log(`Restored ${file} into ${config.database}: ${rowSummary(n)}.`);
      return 0;
    }
    case "snooze": {
      const config = loadConfig(values.config!);
      const project = pickProject(config, values.project);
      const store = new Store(config.database);
      const day = today(Date.now(), config.projects.find((p) => p.id === project)?.timezone);
      const rule = rest[0];
      if (!rule) {
        const active = store.snoozes(project, day);
        if (active.length === 0) console.log(`No snoozes in force for ${project}.`);
        for (const s of active) console.log(`${s.rule}${s.key === "*" ? "" : ` ${s.key}`}  until ${isoDay(s.until)}${s.reason ? `  ${s.reason}` : ""}`);
        return 0;
      }
      if (!values.until) throw new Error("Say until when: lapse snooze users_gone_quiet --until 2027-01-05");
      const until = parseIsoDay(values.until, "--until");
      if (until < day) throw new Error(`--until ${values.until} is in the past.`);
      if (until - day > MAX_SNOOZE_DAYS) throw new Error(`A snooze can last at most ${MAX_SNOOZE_DAYS} days; this one would last ${until - day}.`);
      store.snooze(project, checkRule(rule), values.key!, until, values.reason);
      console.log(`Snoozed ${rule}${values.key === "*" ? "" : ` for ${values.key}`} in ${project} until ${values.until}.`);
      return 0;
    }
    case "unsnooze": {
      const rule = rest[0];
      if (!rule) throw new Error("Give a rule: lapse unsnooze users_gone_quiet");
      const config = loadConfig(values.config!);
      const project = pickProject(config, values.project);
      const lifted = new Store(config.database).unsnooze(project, checkRule(rule), values.key!);
      const what = `${rule}${values.key === "*" ? "" : ` for ${values.key}`} in ${project}`;
      console.log(lifted ? `Lifted the snooze on ${what}.` : `No snooze on ${what}.`);
      return 0;
    }
    case "demo":
      return demo(values.port);
    default:
      console.error(`Unknown command: ${command}\n\n${HELP}`);
      return 1;
  }
}

function init(path: string): number {
  if (existsSync(path)) {
    console.error(`${path} already exists.`);
    return 1;
  }
  const config = {
    projects: [{ id: "my-app", name: "My app", writeKey: `wk_${randomBytes(12).toString("hex")}` }],
    database: "lapse.db",
    publicUrl: "http://localhost:8787",
    adminToken: "$LAPSE_ADMIN_TOKEN",
    schedule: { hourUtc: 14, digestWeekday: 1, cooldownDays: 7 },
    channels: {
      slack: { webhookUrl: "$SLACK_WEBHOOK_URL" },
    },
  };
  writeFileSync(path, JSON.stringify(config, null, 2) + "\n");
  console.log(`Wrote ${path}.
Next:
  export LAPSE_ADMIN_TOKEN=$(openssl rand -hex 16)
  export SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
  lapse serve`);
  return 0;
}

async function serve(config: Config, portArg?: string): Promise<number> {
  const loopback = ["127.0.0.1", "localhost", "::1"].includes(config.host);
  if (!loopback && !config.adminToken) {
    throw new Error(`Set adminToken before listening on ${config.host}; the dashboard shows user ids.`);
  }
  const store = new Store(config.database);
  const port = portArg ? Number(portArg) : config.port;
  await listen(createApp(store, config), port, config.host);
  console.log(`lapse listening on http://${config.host}:${port}`);

  const channels = channelsFor(config);
  let lastRun = -1;
  const tick = async () => {
    const now = new Date();
    if (now.getUTCHours() !== config.schedule.hourUtc || lastRun === today()) return;
    lastRun = today();
    for (const r of await checkAll(store, config, channels)) {
      console.log(`[check] ${r.project}: ${r.sent.length} sent${r.digest ? " with digest" : ""}`);
      for (const e of r.errors) console.error(`[check] ${r.project} ${e.channel}: ${e.error}`);
    }
  };
  setInterval(() => void tick().catch((err) => console.error("[check]", err)), 60_000).unref?.();
  void tick();
  return new Promise(() => {});
}

async function demo(portArg?: string): Promise<number> {
  const config = parseConfig({
    projects: [{ id: "demo", name: "Fieldnotes (synthetic)", writeKey: "wk_demo_public" }],
    database: ":memory:",
    channels: { console: true },
  });
  const store = new Store(":memory:");
  const endDay = today() - 1;
  const { inputs } = seed({ endDay, incident: true });
  store.track("demo", inputs);
  console.log(`Seeded ${inputs.length} active days for 1,500 synthetic users across 90 accounts.`);
  console.log("The last week contains a regression on the Pro plan and in two large accounts.");
  await checkAll(store, config, channelsFor(config), { forceDigest: true, now: Date.now() });
  const port = portArg ? Number(portArg) : 8787;
  await listen(createApp(store, config), port, "127.0.0.1");
  console.log(`\nDashboard: http://127.0.0.1:${port}/p/demo  (Ctrl-C to stop)`);
  return new Promise(() => {});
}

/** "4 active days, 3 users, 2 feature days, 1 alerts, 1 snoozes"; feature days and snoozes only when there are any. */
function rowSummary(n: RowCounts, last = ", "): string {
  const parts = [`${n.userDays} active days`, `${n.users} users`];
  if (n.featureDays > 0) parts.push(`${n.featureDays} feature days`);
  parts.push(`${n.alerts} alerts`);
  if (n.snoozes > 0) parts.push(`${n.snoozes} snoozes`);
  return parts.slice(0, -1).join(", ") + last + parts.at(-1);
}

/** Long enough for a migration or a launch, short enough that a forgotten snooze does not silence a rule for good. */
const MAX_SNOOZE_DAYS = 90;

function checkRule(name: string): Rule {
  if (!(RULES as readonly string[]).includes(name)) throw new Error(`Unknown rule ${name}. Rules: ${RULES.join(", ")}.`);
  return name as Rule;
}

function parseIsoDay(value: string, flag: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${flag} must be a date like 2027-01-05.`);
  const day = parseDay(value);
  if (isoDay(day) !== value) throw new Error(`${flag} ${value} is not a real date.`);
  return day;
}

function pickProject(config: Config, id: string | undefined): string {
  const project = id ? config.projects.find((p) => p.id === id) : config.projects[0];
  if (!project) throw new Error(`No project ${id} in the config.`);
  return project.id;
}

/** Parse `user_id,date[,account_id,plan]` with an optional header row. */
export function parseCsv(text: string): TrackInput[] {
  const out: TrackInput[] = [];
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    const [userId, date, accountId, plan] = line.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    if (i === 0 && date && !/^\d{4}-\d{2}-\d{2}/.test(date)) continue;
    if (!userId || !date) throw new Error(`Line ${i + 1}: expected user_id,date`);
    out.push({ userId, day: parseDay(date.slice(0, 10)), accountId: accountId || undefined, plan: plan || undefined });
  }
  return out;
}

/** Run the CLI with this process's arguments. */
export function run(): void {
  main(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (err: Error) => {
      console.error(`lapse: ${err.message}`);
      process.exitCode = 1;
    },
  );
}

export { main };

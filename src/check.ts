/** The daily job: detect, drop repeats, send, remember. */

import { type Channel, consoleChannel, discord, email, type Fetch, slack, sms, teams, webhook } from "./alerts/channels.js";
import type { Message } from "./alerts/message.js";
import type { Config, ProjectConfig } from "./config.js";
import { detect, type Finding } from "./detect.js";
import { type QuietPeriod, quietDays, quietPeriodIn } from "./quiet.js";
import type { Store } from "./store.js";
import { summarize } from "./summary.js";
import { today, weekday } from "./time.js";

export function channelsFor(config: Config, f: Fetch = fetch): Channel[] {
  const c = config.channels;
  const out: Channel[] = [];
  if (c.slack) out.push(slack(c.slack, f));
  if (c.teams) out.push(teams(c.teams, f));
  if (c.discord) out.push(discord(c.discord, f));
  if (c.email) out.push(email(c.email, f));
  if (c.sms) out.push(sms(c.sms, f));
  if (c.webhook) out.push(webhook(c.webhook, f));
  if (c.console || out.length === 0) out.push(consoleChannel());
  return out;
}

export interface CheckResult {
  project: string;
  findings: Finding[];
  /** Findings actually sent after removing repeats. */
  sent: Finding[];
  digest: boolean;
  /** Set when the week touches a quiet period, so no alerts were raised. */
  quiet?: QuietPeriod;
  errors: { channel: string; error: string }[];
}

export interface CheckOptions {
  /** Defaults to now. The check covers the week ending yesterday, the last full day. */
  now?: number;
  /** Send the weekly digest regardless of the weekday. */
  forceDigest?: boolean;
  /** Detect and report without sending or recording anything. */
  dryRun?: boolean;
}

export async function checkProject(
  store: Store,
  config: Config,
  project: ProjectConfig,
  channels: Channel[],
  opts: CheckOptions = {},
): Promise<CheckResult> {
  const endDay = today(opts.now, project.timezone) - 1;
  const activity = store.activity(project.id, endDay - 140);
  const periods = project.quietPeriods ?? [];
  const findings = detect(activity, endDay, config.thresholds, { quiet: quietDays(periods) });
  const quiet = quietPeriodIn(periods, endDay - 6, endDay);
  const sent = findings.filter((f) => isNew(store, project.id, f, endDay, config.schedule.cooldownDays));
  const digest =
    opts.forceDigest === true ||
    (config.schedule.digestWeekday !== null && weekday(endDay + 1) === config.schedule.digestWeekday);
  const result: CheckResult = { project: project.id, findings, sent, digest, errors: [], ...(quiet ? { quiet } : {}) };
  if (sent.length === 0 && !digest) return result;

  const message: Message = {
    project: project.id,
    name: project.name,
    day: endDay,
    findings: sent,
    summary: digest ? summarize(activity, endDay) : undefined,
    url: config.publicUrl ? `${config.publicUrl}/p/${project.id}` : undefined,
  };
  if (opts.dryRun) return result;

  for (const channel of channels) {
    try {
      await channel.send(message);
    } catch (err) {
      result.errors.push({ channel: channel.name, error: (err as Error).message });
    }
  }
  // Remember what went out even if one channel failed, so a broken webhook does not
  // turn into a daily flood on the channels that work.
  if (result.errors.length < channels.length) for (const f of sent) store.recordAlert(project.id, f, endDay);
  return result;
}

function isNew(store: Store, project: string, f: Finding, day: number, cooldownDays: number): boolean {
  const last = store.lastAlert(project, f.rule, f.key);
  if (!last) return true;
  if (day - last.day >= cooldownDays) return true;
  return last.severity === "warn" && f.severity === "critical";
}

export async function checkAll(store: Store, config: Config, channels: Channel[], opts: CheckOptions = {}) {
  const results: CheckResult[] = [];
  for (const project of config.projects) results.push(await checkProject(store, config, project, channels, opts));
  return results;
}

/**
 * `lapse ping`: send a clearly labelled sample alert to every configured channel, so
 * a webhook or API key is proved before the first real alert needs it.
 */

import type { Channel } from "./alerts/channels.js";
import type { Message } from "./alerts/message.js";
import type { Config, ProjectConfig } from "./config.js";
import { today } from "./time.js";

/** A message that exercises every part of a channel's layout: both severities, people, a link. */
export function sampleMessage(config: Config, project: ProjectConfig, now: number = Date.now()): Message {
  return {
    project: project.id,
    name: `${project.name} (test)`,
    day: today(now, project.timezone) - 1,
    findings: [
      {
        rule: "stickiness_drop",
        key: "ping",
        severity: "critical",
        title: "Test alert from lapse ping: stickiness fell to 17% (−5.9 pts)",
        detail:
          "This is a sample sent by `lapse ping` to check this channel; nothing happened. A real alert reads like this: on a typical day last week 17% of this month's 939 users came back, against 23% on average over the previous 8 weeks.",
        people: [
          { id: "u_01255", note: "5.8 days a week, last seen 1 Dec, kestrel, Pro" },
          { id: "u_00001", note: "5.5 days a week, last seen 1 Dec, kestrel, Pro" },
        ],
        evidence: {
          unit: "share",
          observed: 0.17,
          period: "this week",
          baseline: 0.23,
          window: "the previous 8 weeks",
          z: -3.1,
          thresholds: { minMau: 30, stickinessDropPts: 3, stickinessZ: 2 },
        },
      },
      {
        rule: "users_gone_quiet",
        key: "ping",
        severity: "warn",
        title: "Test alert from lapse ping: 12 regular users went quiet this week",
        detail: "Also a sample. Warnings look like this; critical findings are marked in red where the channel can show it.",
        evidence: {
          unit: "count",
          observed: 12,
          period: "this week",
          baseline: 4,
          window: "the previous 8 weeks",
          z: 3.8,
          thresholds: { quietMinUsers: 5, quietRatio: 1.5, quietZ: 3.5 },
        },
      },
    ],
    url: config.publicUrl ? `${config.publicUrl}/p/${project.id}` : undefined,
  };
}

export interface PingResult {
  channel: string;
  ok: boolean;
  error?: string;
}

/** Send `message` to each channel in turn. Nothing is recorded; a failure on one channel does not stop the rest. */
export async function ping(channels: readonly Channel[], message: Message): Promise<PingResult[]> {
  const out: PingResult[] = [];
  for (const channel of channels) {
    try {
      await channel.send(message);
      out.push({ channel: channel.name, ok: true });
    } catch (err) {
      out.push({ channel: channel.name, ok: false, error: (err as Error).message });
    }
  }
  return out;
}

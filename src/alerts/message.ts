/** Turning findings into words for each channel. Every renderer is a pure function. */

import type { Evidence, Finding } from "../detect.js";
import type { Summary } from "../summary.js";
import { pct, fmt } from "../detect.js";
import { isoDay } from "../time.js";

export interface Message {
  project: string;
  /** Project display name. */
  name: string;
  day: number;
  findings: Finding[];
  /** Present for the weekly digest. */
  summary?: Summary | undefined;
  /** Link to the dashboard, when lapse knows its public URL. */
  url?: string | undefined;
}

/**
 * The evidence in one line: `31% this week, 36% over the previous 8 weeks, z −2.3;
 * thresholds minMau 30, stickinessDropPts 3, stickinessZ 2`. The names are the
 * `thresholds` config keys, so tuning starts from the alert itself.
 */
export function evidenceLine(e: Evidence): string {
  const value = (n: number) => (e.unit === "share" ? pct(n) : Number.isInteger(n) ? fmt(n) : n.toFixed(1));
  const z = e.z === null ? "" : `, z ${e.z < 0 ? "−" : ""}${Math.abs(e.z).toFixed(1)}`;
  const thresholds = Object.entries(e.thresholds)
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
  return `${value(e.observed)} ${e.period}, ${value(e.baseline)} over ${e.window}${z}; thresholds ${thresholds}`;
}

export function subject(m: Message): string {
  if (m.findings.length === 0) return `${m.name}: weekly stickiness digest`;
  const first = m.findings[0]!;
  const more = m.findings.length > 1 ? ` (+${m.findings.length - 1} more)` : "";
  return `${m.name}: ${first.title}${more}`;
}

/** Plain text for email bodies, logs and the console channel. */
export function toText(m: Message): string {
  const lines: string[] = [subject(m), ""];
  if (m.summary) lines.push(`${m.summary.headline} ${m.summary.change}`, "");
  for (const f of m.findings) {
    lines.push(`${f.severity === "critical" ? "[critical]" : "[warn]"} ${f.title}`, f.detail, `Evidence: ${evidenceLine(f.evidence)}`);
    for (const p of f.people ?? []) lines.push(`  - ${p.id} (${p.note})`);
    lines.push("");
  }
  if (m.summary && m.findings.length === 0) lines.push(...digestLines(m.summary), "");
  if (m.url) lines.push(m.url);
  return lines.join("\n").trimEnd() + "\n";
}

/** At most one SMS segment pair: the top finding and a count of the rest. */
export function toSms(m: Message): string {
  const first = m.findings[0];
  const body = first
    ? `${m.name}: ${first.title}.${m.findings.length > 1 ? ` ${m.findings.length - 1} more alerts.` : ""}`
    : `${m.name}: ${m.summary?.headline ?? "weekly digest ready."}`;
  const withLink = m.url ? `${body} ${m.url}` : body;
  return withLink.length <= 300 ? withLink : `${withLink.slice(0, 297)}...`;
}

/** Slack Block Kit payload for an incoming webhook. */
export function toSlack(m: Message): { text: string; blocks: unknown[] } {
  const blocks: unknown[] = [
    { type: "header", text: { type: "plain_text", text: subject(m).slice(0, 150) } },
  ];
  if (m.summary) {
    blocks.push(section(`${m.summary.headline} ${m.summary.change}`));
  }
  for (const f of m.findings) {
    const mark = f.severity === "critical" ? ":red_circle:" : ":large_orange_circle:";
    let text = `${mark} *${escapeSlack(f.title)}*\n${escapeSlack(f.detail)}`;
    if (f.people?.length) {
      text += "\n" + f.people.slice(0, 5).map((p) => `• \`${escapeSlack(p.id)}\` ${escapeSlack(p.note)}`).join("\n");
    }
    text += `\n_${escapeSlack(evidenceLine(f.evidence))}_`;
    blocks.push(section(text));
  }
  if (m.summary && m.findings.length === 0) blocks.push(section(digestLines(m.summary).join("\n")));
  if (m.url) {
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: `<${m.url}|Open the dashboard> · ${isoDay(m.day)}` }],
    });
  }
  return { text: subject(m), blocks };
}

/** Microsoft Teams: an Adaptive Card (schema 1.4) wrapped in a Workflows webhook message. */
export function toTeams(m: Message): { type: "message"; attachments: unknown[] } {
  const body: unknown[] = [
    { type: "TextBlock", text: subject(m), weight: "Bolder", size: "Medium", wrap: true },
  ];
  if (m.summary) body.push(textBlock(`${m.summary.headline} ${m.summary.change}`));
  for (const f of m.findings) {
    const items: unknown[] = [
      {
        type: "TextBlock",
        text: `${f.severity === "critical" ? "Critical" : "Warning"}: ${f.title}`,
        weight: "Bolder",
        color: f.severity === "critical" ? "Attention" : "Warning",
        wrap: true,
      },
      textBlock(f.detail),
    ];
    if (f.people?.length) {
      items.push({ type: "FactSet", facts: f.people.slice(0, 5).map((p) => ({ title: p.id, value: p.note })) });
    }
    items.push({ type: "TextBlock", text: evidenceLine(f.evidence), isSubtle: true, size: "Small", wrap: true });
    body.push({ type: "Container", separator: true, spacing: "Medium", items });
  }
  if (m.summary && m.findings.length === 0) body.push(textBlock(digestLines(m.summary).map((l) => `- ${l}`).join("\n")));
  body.push({ type: "TextBlock", text: `lapse · ${isoDay(m.day)}`, isSubtle: true, size: "Small", wrap: true });
  const content: Record<string, unknown> = {
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    type: "AdaptiveCard",
    version: "1.4",
    body,
  };
  if (m.url) content.actions = [{ type: "Action.OpenUrl", title: "Open the dashboard", url: m.url }];
  return {
    type: "message",
    attachments: [{ contentType: "application/vnd.microsoft.card.adaptive", contentUrl: null, content }],
  };
}

/** Discord: one embed per finding (red for critical, amber for warnings), within Discord's limits. */
export function toDiscord(m: Message): { content: string; embeds: unknown[]; allowed_mentions: { parse: string[] } } {
  const embeds: Record<string, unknown>[] = [];
  const link = m.url ? { url: m.url } : {};
  if (m.summary) {
    const lines = [`${m.summary.headline} ${m.summary.change}`];
    if (m.findings.length === 0) lines.push("", ...digestLines(m.summary).map((l) => `- ${l}`));
    embeds.push({ title: clip(`${m.name}: weekly stickiness digest`, 256), description: clip(lines.join("\n"), 4096), color: DISCORD_NEUTRAL, ...link });
  }
  for (const f of m.findings) {
    let description = escapeDiscord(f.detail);
    if (f.people?.length) {
      description += "\n" + f.people.slice(0, 5).map((p) => `- \`${p.id.replace(/`/g, "'")}\` ${escapeDiscord(p.note)}`).join("\n");
    }
    description += `\n-# ${escapeDiscord(evidenceLine(f.evidence))}`;
    embeds.push({
      title: clip(f.title, 256),
      description: clip(description, 4096),
      color: f.severity === "critical" ? DISCORD_CRITICAL : DISCORD_WARN,
      ...link,
    });
  }
  // Discord takes at most 10 embeds and 6000 characters across them; say how many were left out.
  let kept = embeds.slice(0, 10);
  while (kept.length > 1 && embedChars(kept) > 5800) kept = kept.slice(0, -1);
  const dropped = embeds.length - kept.length;
  const last = kept[kept.length - 1];
  if (last) last.footer = { text: `lapse · ${isoDay(m.day)}${dropped ? ` · ${dropped} more not shown` : ""}` };
  return { content: clip(subject(m), 2000), embeds: kept, allowed_mentions: { parse: [] } };
}

const DISCORD_CRITICAL = 0xb3261e;
const DISCORD_WARN = 0xe8a317;
const DISCORD_NEUTRAL = 0x2f7d6d;

function embedChars(embeds: Record<string, unknown>[]): number {
  let n = 0;
  for (const e of embeds) n += String(e.title ?? "").length + String(e.description ?? "").length + 80;
  return n;
}

function textBlock(text: string) {
  return { type: "TextBlock", text, wrap: true };
}

function clip(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

function escapeDiscord(s: string): string {
  return s.replace(/([\\*_~`|>])/g, "\\$1");
}

/** A small, self-contained HTML email. */
export function toEmailHtml(m: Message): string {
  const parts: string[] = [];
  if (m.summary) parts.push(`<p style="font-size:18px;line-height:1.4;margin:0 0 16px">${esc(m.summary.headline)} ${esc(m.summary.change)}</p>`);
  for (const f of m.findings) {
    const color = f.severity === "critical" ? "#B3261E" : "#8A5A00";
    parts.push(
      `<h2 style="font-size:16px;margin:20px 0 4px;color:${color}">${esc(f.title)}</h2>`,
      `<p style="margin:0 0 8px;line-height:1.5">${esc(f.detail)}</p>`,
    );
    if (f.people?.length) {
      parts.push(
        `<ul style="margin:0 0 8px;padding-left:20px;line-height:1.5">${f.people
          .map((p) => `<li><code>${esc(p.id)}</code> ${esc(p.note)}</li>`)
          .join("")}</ul>`,
      );
    }
    parts.push(`<p style="margin:0 0 8px;color:#6b7672;font-size:12px;line-height:1.5">${esc(evidenceLine(f.evidence))}</p>`);
  }
  if (m.summary && m.findings.length === 0) {
    parts.push(`<ul style="padding-left:20px;line-height:1.6">${digestLines(m.summary).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`);
  }
  if (m.url) parts.push(`<p style="margin-top:24px"><a href="${esc(m.url)}">Open the dashboard</a></p>`);
  return `<!doctype html><html><body style="font-family:-apple-system,Segoe UI,sans-serif;color:#1d2522;max-width:560px;margin:0 auto;padding:24px">${parts.join("")}<p style="color:#6b7672;font-size:12px;margin-top:32px">Sent by lapse for ${esc(m.name)} on ${isoDay(m.day)}.</p></body></html>`;
}

function digestLines(s: Summary): string[] {
  const lines = [
    `Monthly actives: ${fmt(s.now.mau)} (week before: ${fmt(s.weekAgo.mau)})`,
    `New users this week: ${fmt(s.newUsersThisWeek)}`,
    `Regular users gone quiet: ${fmt(s.goneQuiet.length)}; slipping: ${fmt(s.slipping.length)}`,
  ];
  const latest = [...s.cohorts].reverse().find((c) => c.retention[0] !== null && c.retention[0] !== undefined);
  if (latest) lines.push(`Week-1 retention, latest cohort: ${pct(latest.retention[0] ?? 0)} of ${fmt(latest.size)}`);
  return lines;
}

function section(text: string) {
  return { type: "section", text: { type: "mrkdwn", text: text.slice(0, 2900) } };
}

function escapeSlack(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

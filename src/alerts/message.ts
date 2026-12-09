/** Turning findings into words for each channel. Every renderer is a pure function. */

import type { Finding } from "../detect.js";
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
    lines.push(`${f.severity === "critical" ? "[critical]" : "[warn]"} ${f.title}`, f.detail);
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

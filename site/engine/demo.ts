/**
 * The in-browser demo: the real lapse modules (seed, metrics, detect, summary, quiet and
 * the alert renderers), bundled by esbuild into site/lapse-demo.js. Nothing here
 * re-implements a rule; it only picks inputs and shapes the output for the page.
 */

import { Activity } from "../../src/activity.js";
import { type Message, subject, toEmailHtml, toSlack, toSms, toText } from "../../src/alerts/message.js";
import { DEFAULT_THRESHOLDS, detect, type Finding, type Rule, type Thresholds } from "../../src/detect.js";
import { mean, stickinessAt, weeklyStickiness } from "../../src/metrics.js";
import { quietDays } from "../../src/quiet.js";
import { seed } from "../../src/seed.js";
import type { TrackInput } from "../../src/store.js";
import { summarize, type Summary } from "../../src/summary.js";
import { isoDay, parseDay, shortDay } from "../../src/time.js";

export { DEFAULT_THRESHOLDS, isoDay, shortDay };
export { fmt, pct } from "../../src/detect.js";
export type { Finding, Summary, Thresholds };

export type ScenarioId = "healthy" | "release" | "slipping" | "holiday";

export interface Scenario {
  id: ScenarioId;
  label: string;
  blurb: string;
  /** Whether the "size of the drop" control applies. */
  drop: boolean;
  /** Whether the "mark as a quiet period" control applies. */
  quiet: boolean;
  /** Default size of the drop, 0 to 1. */
  defaultDrop: number;
}

export const SCENARIOS: Scenario[] = [
  {
    id: "healthy",
    label: "A steady week",
    blurb: "An ordinary week. Usage wobbles, people churn at the usual rate, and lapse should stay quiet.",
    drop: false,
    quiet: false,
    defaultDrop: 0,
  },
  {
    id: "release",
    label: "Regression after a release",
    blurb:
      "Last week's release hurt Pro users, two large accounts pulled back, and an onboarding change three weeks ago stopped new users returning.",
    drop: true,
    quiet: false,
    defaultDrop: 1,
  },
  {
    id: "slipping",
    label: "Regulars slipping",
    blurb:
      "The same release, but milder: regular users still show up, just less often. This is the week to nudge them, before they go quiet.",
    drop: true,
    quiet: false,
    defaultDrop: 0.45,
  },
  {
    id: "holiday",
    label: "A holiday week",
    blurb:
      "Most people took last week off. Unmarked, it looks like a collapse. Marked as a quiet period, lapse holds its alerts and keeps the week out of later baselines.",
    drop: false,
    quiet: true,
    defaultDrop: 0,
  },
];

/** The demo's "yesterday": the last full day of data. */
export const END_DAY = parseDay("2026-11-29");
export const PROJECT_NAME = "Fieldnotes";

export interface DemoOptions {
  scenario: ScenarioId;
  /** Synthetic users, 200 to 5,000. */
  users?: number;
  /** Size of the drop for the release scenarios, 0 to 1. Defaults to the scenario's. */
  drop?: number;
  /** PRNG seed; change it for another sample of the same product. */
  seed?: number;
  /** For the holiday scenario: tell lapse about the holiday. */
  markQuiet?: boolean;
  thresholds?: Partial<Thresholds>;
}

export interface PlanRow {
  plan: string;
  mau: number;
  now: number;
  before: number;
}

export interface RuleRow {
  rule: Rule;
  label: string;
  fired: Finding["severity"] | null;
}

export interface DemoResult {
  scenario: Scenario;
  endDay: number;
  through: string;
  summary: Summary;
  findings: Finding[];
  rules: RuleRow[];
  plans: PlanRow[];
  /** Set when the week touches a quiet period, so lapse held its alerts. */
  quiet: { from: string; to: string } | null;
  holiday: { from: number; to: number } | null;
  /** Nothing fired, so this is the Monday digest rather than an alert. */
  digest: boolean;
  message: { subject: string; slack: ReturnType<typeof toSlack>; email: string; sms: string; text: string };
  chart: Chart;
  users: number;
  activeDays: number;
}

const RULE_LABELS: Record<Rule, string> = {
  stickiness_drop: "Stickiness fell",
  users_gone_quiet: "Regular users went quiet",
  users_slipping: "Regular users are slipping",
  new_user_retention_drop: "New users stopped returning",
  account_drop: "An account pulled back",
};

/** The synthetic activity for a scenario, exactly as `lapse demo` would seed it. */
export function scenarioInputs(opts: DemoOptions): { inputs: TrackInput[]; holiday: { from: number; to: number } | null } {
  const sc = scenarioById(opts.scenario);
  const holiday = sc.id === "holiday" ? { from: END_DAY - 6, to: END_DAY } : null;
  const incident = sc.drop;
  const { inputs } = seed({
    endDay: END_DAY,
    seed: opts.seed ?? 7,
    users: clamp(Math.round(opts.users ?? 1500), 200, 5000),
    ...(incident ? { incident: true, incidentScale: clamp(opts.drop ?? sc.defaultDrop, 0, 1) } : {}),
    ...(holiday ? { holiday } : {}),
  });
  return { inputs, holiday };
}

/** Load inputs the way the SQLite store does: active days, then traits. */
export function toActivity(inputs: readonly TrackInput[]): Activity {
  const a = new Activity();
  for (const i of inputs) a.add(i.userId, i.day);
  for (const i of inputs) a.setTraits(i.userId, { accountId: i.accountId ?? null, plan: i.plan ?? null });
  return a;
}

export function runDemo(opts: DemoOptions): DemoResult {
  const sc = scenarioById(opts.scenario);
  const { inputs, holiday } = scenarioInputs(opts);
  const a = toActivity(inputs);
  const thresholds = { ...DEFAULT_THRESHOLDS, ...(opts.thresholds ?? {}) };
  const periods = holiday && opts.markQuiet !== false ? [{ from: isoDay(holiday.from), to: isoDay(holiday.to) }] : [];
  const findings = detect(a, END_DAY, thresholds, { quiet: quietDays(periods) });
  const summary = summarize(a, END_DAY);
  const digest = findings.length === 0;
  const message: Message = {
    project: "fieldnotes",
    name: PROJECT_NAME,
    day: END_DAY,
    findings,
    summary: digest ? summary : undefined,
    url: "https://lapse.example.com/p/fieldnotes",
  };
  const fired = new Map<Rule, Finding["severity"]>();
  for (const f of findings) if (!fired.has(f.rule)) fired.set(f.rule, f.severity);
  return {
    scenario: sc,
    endDay: END_DAY,
    through: shortDay(END_DAY),
    summary,
    findings,
    rules: (Object.keys(RULE_LABELS) as Rule[]).map((rule) => ({ rule, label: RULE_LABELS[rule], fired: fired.get(rule) ?? null })),
    plans: planBreakdown(a, END_DAY, thresholds),
    quiet: periods[0] ?? null,
    holiday,
    digest,
    message: { subject: subject(message), slack: toSlack(message), email: toEmailHtml(message), sms: toSms(message), text: toText(message) },
    chart: chart(summary, holiday),
    users: a.users.size,
    activeDays: inputs.length,
  };
}

/** Stickiness per plan now against its own baseline, steepest fall first. */
export function planBreakdown(a: Activity, endDay: number, t: Thresholds = DEFAULT_THRESHOLDS): PlanRow[] {
  const plans = new Set<string>();
  for (const info of a.users.values()) if (info.plan) plans.add(info.plan);
  const rows: PlanRow[] = [];
  for (const plan of plans) {
    const sub = a.subset((_, info) => info.plan === plan);
    const now = stickinessAt(sub, endDay);
    const before = mean(weeklyStickiness(sub, endDay - 7, t.baselineWeeks).map((p) => p.stickiness));
    rows.push({ plan, mau: now.mau, now: now.stickiness, before });
  }
  return rows.sort((x, y) => x.now - x.before - (y.now - y.before) || x.plan.localeCompare(y.plan));
}

export function scenarioById(id: string): Scenario {
  return SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0]!;
}

function clamp(x: number, lo: number, hi: number): number {
  return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : lo;
}

/* ---------- Chart geometry (the page draws it as SVG) ---------- */

export interface Chart {
  width: number;
  height: number;
  pad: { l: number; r: number; t: number; b: number };
  path: string;
  area: string;
  avg: number;
  avgY: number;
  yTicks: { y: number; label: string }[];
  xTicks: { x: number; label: string }[];
  /** This week, shaded. */
  week: { x: number; w: number };
  /** The holiday, if any, shaded. */
  holiday: { x: number; w: number } | null;
  points: { x: number; y: number; day: string; stickiness: number; avgDau: number; mau: number }[];
  last: { x: number; y: number };
  label: string;
}

export function chart(s: Summary, holiday: { from: number; to: number } | null = null): Chart {
  const width = 880;
  const height = 260;
  const pad = { l: 44, r: 16, t: 18, b: 30 };
  const pts = s.daily;
  const max = Math.max(0.05, ...pts.map((p) => p.stickiness)) * 1.15;
  const step = niceStep(max);
  const yMax = Math.ceil(max / step) * step;
  const n = Math.max(1, pts.length - 1);
  const x = (i: number) => pad.l + (i / n) * (width - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / yMax) * (height - pad.t - pad.b);
  const r = (v: number) => Math.round(v * 10) / 10;
  const path = pts.map((p, i) => `${i ? "L" : "M"}${r(x(i))} ${r(y(p.stickiness))}`).join("");
  const area = pts.length ? `${path}L${r(x(pts.length - 1))} ${r(y(0))}L${r(x(0))} ${r(y(0))}Z` : "";
  const base = s.weekly.slice(-9, -1).map((p) => p.stickiness);
  const avg = mean(base);
  const yTicks: Chart["yTicks"] = [];
  for (let v = 0; v <= yMax + 1e-9; v += step) yTicks.push({ y: r(y(v)), label: `${Math.round(v * 100)}%` });
  const xTicks: Chart["xTicks"] = [];
  for (let i = pts.length - 1; i >= 0; i -= 14) xTicks.push({ x: r(x(i)), label: shortDay(pts[i]!.day) });
  const first = pts[0]?.day ?? 0;
  const span = (from: number, to: number) => {
    const a = Math.max(0, from - first);
    const b = Math.min(pts.length - 1, to - first);
    return { x: r(x(a) - 3), w: r(x(b) - x(a) + 6) };
  };
  const lastPoint = pts.at(-1);
  return {
    width,
    height,
    pad,
    path,
    area,
    avg,
    avgY: r(y(avg)),
    yTicks,
    xTicks,
    week: span(s.day - 6, s.day),
    holiday: holiday ? span(holiday.from, holiday.to) : null,
    points: pts.map((p, i) => ({ x: r(x(i)), y: r(y(p.stickiness)), day: shortDay(p.day), stickiness: p.stickiness, avgDau: Math.round(p.avgDau), mau: p.mau })),
    last: { x: r(x(pts.length - 1)), y: r(y(lastPoint?.stickiness ?? 0)) },
    label: `Daily stickiness over 90 days, now ${pctLabel(lastPoint?.stickiness ?? 0)}, 8-week average ${pctLabel(avg)}`,
  };
}

function niceStep(max: number): number {
  for (const s of [0.02, 0.05, 0.1, 0.2, 0.25]) if (max / s <= 5) return s;
  return 0.25;
}

function pctLabel(x: number): string {
  return `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`;
}

/* ---------- Slack mrkdwn, as Slack would show it ---------- */

const EMOJI: Record<string, string> = {
  red_circle: '<span class="sev critical" aria-label="Critical"></span>',
  large_orange_circle: '<span class="sev warn" aria-label="Warning"></span>',
};

/**
 * Slack's mrkdwn (already escaped for &, < and > by lapse) to HTML: *bold*, `code`,
 * <url|label> links, the two severity emoji, and line breaks. Anything else stays text.
 */
export function mrkdwnToHtml(text: string): string {
  // Links are the only raw angle brackets lapse sends; set them aside, then neutralise
  // anything else that could be markup.
  const links: string[] = [];
  const safe = text
    .replace(/<(https?:\/\/[^|>\s"]+)\|([^>]*)>/g, (_, url: string, label: string) => {
      links.push(`<a href="${url}" rel="noopener">${label.replace(/</g, "&lt;")}</a>`);
      return `\u0000${links.length - 1}\u0000`;
    })
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return safe
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,:;!?])/gm, "$1<strong>$2</strong>")
    .replace(/:([a-z_]+):/g, (m, name: string) => EMOJI[name] ?? m)
    .replace(/\n/g, "<br>")
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => links[Number(i)] ?? "");
}

/** Block Kit blocks from lapse's Slack payload, as HTML for the preview. */
export function slackToHtml(payload: { blocks: unknown[] }): string {
  const out: string[] = [];
  for (const raw of payload.blocks) {
    const b = raw as { type: string; text?: { type: string; text: string }; elements?: { type: string; text: string }[] };
    if (b.type === "header" && b.text) out.push(`<p class="sl-header">${escapeHtml(b.text.text)}</p>`);
    else if (b.type === "section" && b.text) out.push(`<div class="sl-section">${mrkdwnToHtml(b.text.text)}</div>`);
    else if (b.type === "context" && b.elements) {
      out.push(`<p class="sl-context">${b.elements.map((e) => mrkdwnToHtml(e.text)).join(" ")}</p>`);
    }
  }
  return out.join("");
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/**
 * The dashboard: one server-rendered page per project. No build step, no client
 * framework; a few lines of script add the chart tooltip.
 */

import { esc } from "./alerts/message.js";
import { pct, fmt } from "./detect.js";
import type { SentAlert, Snooze } from "./store.js";
import type { Summary } from "./summary.js";
import { isoDay, shortDay } from "./time.js";

export interface DashboardInput {
  project: { id: string; name: string };
  summary: Summary;
  alerts: SentAlert[];
  /** Rules held back on purpose, shown so nobody wonders why an alert did not come. */
  snoozes?: Snooze[] | undefined;
  /** Base URL the snippet should send to. */
  origin: string;
  writeKey?: string | undefined;
  /** Other projects, for the switcher. */
  projects: { id: string; name: string }[];
  /** Plans seen in this project, for the segment filter. */
  plans?: string[];
  /** The plan the page is filtered to, if any. */
  plan?: string | undefined;
}

export function renderDashboard(d: DashboardInput): string {
  const s = d.summary;
  const empty = s.now.mau === 0;
  const body = empty ? emptyState(d) : filled(d);
  const switcher =
    d.projects.length > 1
      ? `<nav class="switch" aria-label="Projects">${d.projects
          .map((p) => `<a href="/p/${esc(p.id)}"${p.id === d.project.id ? ' aria-current="page"' : ""}>${esc(p.name)}</a>`)
          .join("")}</nav>`
      : "";
  const plans = d.plans ?? [];
  const segments =
    plans.length > 1
      ? `<nav class="switch segments" aria-label="Filter by plan">${[undefined, ...plans]
          .map((p) => {
            const href = p ? `/p/${esc(d.project.id)}?plan=${encodeURIComponent(p)}` : `/p/${esc(d.project.id)}`;
            return `<a href="${href}"${p === d.plan ? ' aria-current="page"' : ""}>${esc(p ?? "All plans")}</a>`;
          })
          .join("")}</nav>`
      : "";
  return page(
    `${d.project.name}${d.plan ? ` (${d.plan})` : ""} · lapse`,
    `<header class="top">
      <span class="brand">lapse</span>
      <span class="proj">${esc(d.project.name)}</span>
      <span class="through">Through ${esc(shortDay(s.day))}</span>
    </header>
    ${switcher}
    ${segments}
    <main>${body}</main>
    <footer>Stickiness is the average daily actives over the last 7 days divided by the actives over the last 28; weekly ÷ monthly is the same with the week's actives. Regular users come at least 2 days a week. <a href="https://github.com/svdesilva/lapse/blob/main/docs/metrics.md">How lapse measures</a></footer>`,
  );
}

function filled(d: DashboardInput): string {
  const s = d.summary;
  const recent = d.alerts.filter((a) => a.day >= s.day - 7);
  return `
  <section class="lede">
    <h1>${esc(s.headline)}</h1>
    <p class="change">${esc(s.change)} ${fmt(s.newUsersThisWeek)} new ${s.newUsersThisWeek === 1 ? "user" : "users"} this week.</p>
    ${statStrip(s)}
  </section>
  ${recent.length ? alertList(recent) : ""}
  ${d.snoozes?.length ? snoozeList(d.snoozes) : ""}
  <section aria-labelledby="trend-h">
    <h2 id="trend-h">Stickiness, last 90 days</h2>
    ${trendChart(s)}
    <details class="table-view"><summary>Show as table</summary>${trendTable(s)}</details>
  </section>
  <div class="pair">
    <section aria-labelledby="quiet-h">
      <h2 id="quiet-h">Regular users who went quiet</h2>
      <p class="note">Came at least 2 days a week for the past month, not at all in the last 7 days.</p>
      ${quietTable(s)}
    </section>
    <section aria-labelledby="acct-h">
      <h2 id="acct-h">Accounts using it less</h2>
      <p class="note">Weekly active users against each account's previous four weeks.</p>
      ${accountTable(s)}
    </section>
  </div>
  <section aria-labelledby="slip-h">
    <h2 id="slip-h">Regular users who are slipping</h2>
    <p class="note">Came at least 3 days a week for the past month, at most half as often in the last 7 days. Still reachable.</p>
    ${slippingTable(s)}
  </section>
  <section aria-labelledby="cohort-h">
    <h2 id="cohort-h">Do new users come back?</h2>
    <p class="note">Share of each signup week active in their 1st to 6th week after joining.</p>
    ${retentionChart(s)}
    ${cohortTable(s)}
  </section>
  ${s.features.length ? featureSection(s) : ""}`;
}

function featureSection(s: Summary): string {
  const shown = s.features.slice(0, 15);
  const rows = shown
    .map((f) => `<tr><td class="id">${esc(f.feature)}</td><td>${pct(f.reach)}</td><td>${fmt(f.users)}</td><td>${pct(f.stickiness)}</td></tr>`)
    .join("");
  const more = s.features.length > shown.length ? `<p class="more">and ${fmt(s.features.length - shown.length)} more</p>` : "";
  return `<section aria-labelledby="feature-h">
    <h2 id="feature-h">Which features people use</h2>
    <p class="note">Reach is the share of this month's ${fmt(s.now.mau)} active users who used a feature in the last 28 days. Stickiness is its average daily users over the last 7 days divided by its 28-day users.</p>
    <table><thead><tr><th>Feature</th><th>Reach</th><th>28-day users</th><th>Stickiness</th></tr></thead><tbody>${rows}</tbody></table>${more}
  </section>`;
}

/** The four numbers behind the headline, each with the week before for scale. */
function statStrip(s: Summary): string {
  const stat = (label: string, now: string, before: string) =>
    `<div><dt>${label}</dt><dd>${now}<span>${before} the week before</span></dd></div>`;
  return `<dl class="stats">
      ${stat("Daily average", fmt(Math.round(s.now.avgDau)), fmt(Math.round(s.weekAgo.avgDau)))}
      ${stat("Weekly actives", fmt(s.now.wau), fmt(s.weekAgo.wau))}
      ${stat("Monthly actives", fmt(s.now.mau), fmt(s.weekAgo.mau))}
      ${stat("Weekly ÷ monthly", pct(s.now.wauMau), pct(s.weekAgo.wauMau))}
    </dl>`;
}

function alertList(alerts: SentAlert[]): string {
  return `<section class="alerts" aria-labelledby="alerts-h">
    <h2 id="alerts-h">Sent this week</h2>
    <ul>${alerts
      .map(
        (a) => `<li class="${a.severity}">
        <strong>${esc(a.title)}</strong>
        <span>${esc(a.detail)}</span>
      </li>`,
      )
      .join("")}</ul>
  </section>`;
}

function snoozeList(snoozes: Snooze[]): string {
  return `<section class="snoozes" aria-labelledby="snoozes-h">
    <h2 id="snoozes-h">Snoozed</h2>
    <ul>${snoozes
      .map(
        (s) => `<li>
        <strong>${esc(s.rule)}${s.key === "*" ? "" : ` · ${esc(s.key)}`}</strong>
        <span>until ${esc(isoDay(s.until))}${s.reason ? ` · ${esc(s.reason)}` : ""}</span>
      </li>`,
      )
      .join("")}</ul>
    <p class="note">Held back with <code>lapse snooze</code>; the rule still runs and shows on this page.</p>
  </section>`;
}

function trendChart(s: Summary): string {
  const W = 880;
  const H = 240;
  const pad = { l: 44, r: 16, t: 16, b: 28 };
  const pts = s.daily;
  const max = Math.max(0.05, ...pts.map((p) => p.stickiness)) * 1.15;
  const step = niceStep(max);
  const yMax = Math.ceil(max / step) * step;
  const x = (i: number) => pad.l + (i / Math.max(1, pts.length - 1)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v / yMax) * (H - pad.t - pad.b);
  const path = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(p.stickiness).toFixed(1)}`).join("");
  const base = s.weekly.slice(-9, -1).map((p) => p.stickiness);
  const avg = base.length ? base.reduce((a, b) => a + b, 0) / base.length : 0;
  const ticks: string[] = [];
  for (let v = 0; v <= yMax + 1e-9; v += step) {
    ticks.push(
      `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>` +
        `<text x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end" class="tick">${Math.round(v * 100)}%</text>`,
    );
  }
  const xLabels: string[] = [];
  for (let i = pts.length - 1; i >= 0; i -= 14) {
    xLabels.push(`<text x="${x(i)}" y="${H - 8}" text-anchor="middle" class="tick">${esc(shortDay(pts[i]!.day))}</text>`);
  }
  const last = pts.at(-1)!;
  const data = JSON.stringify(pts.map((p) => [shortDay(p.day), +(p.stickiness * 100).toFixed(1), Math.round(p.avgDau), p.mau]));
  return `<figure class="chart">
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily stickiness over 90 days, now ${pct(last.stickiness)}, 8-week average ${pct(avg)}">
    ${ticks.join("")}
    ${avg > 0 ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(avg)}" y2="${y(avg)}" class="avg"/><text x="${W - pad.r}" y="${y(avg) - 6}" text-anchor="end" class="avg-label">8-week average ${pct(avg)}</text>` : ""}
    <path d="${path}" class="line"/>
    <circle cx="${x(pts.length - 1)}" cy="${y(last.stickiness)}" r="4.5" class="dot"/>
    ${xLabels.join("")}
    <line class="cursor" y1="${pad.t}" y2="${H - pad.b}" x1="-10" x2="-10"/>
    <rect class="hit" x="${pad.l}" y="${pad.t}" width="${W - pad.l - pad.r}" height="${H - pad.t - pad.b}" data-left="${pad.l}" data-width="${W - pad.l - pad.r}"/>
  </svg>
  <div class="tip" role="status" hidden></div>
  <script type="application/json" class="series">${data}</script>
</figure>`;
}

function trendTable(s: Summary): string {
  const rows = s.weekly
    .map(
      (p) =>
        `<tr><td>${esc(isoDay(p.day))}</td><td>${pct(p.stickiness)}</td><td>${fmt(Math.round(p.avgDau))}</td><td>${fmt(p.wau)}</td><td>${fmt(p.mau)}</td><td>${pct(p.wauMau)}</td></tr>`,
    )
    .join("");
  return `<table><thead><tr><th>Week ending</th><th>Stickiness</th><th>Avg daily</th><th>Weekly</th><th>28-day</th><th>Weekly ÷ 28-day</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function quietTable(s: Summary): string {
  if (s.goneQuiet.length === 0) return `<p class="none">No regular users went quiet this week.</p>`;
  const shown = s.goneQuiet.slice(0, 12);
  const rows = shown
    .map(
      (h) =>
        `<tr><td class="id">${esc(h.userId)}</td><td>${h.habit.toFixed(1)}/wk</td><td>${h.lastSeen === undefined ? "" : esc(shortDay(h.lastSeen))}</td><td>${esc(h.accountId ?? "")}</td><td>${esc(h.plan ?? "")}</td></tr>`,
    )
    .join("");
  const more = s.goneQuiet.length > shown.length ? `<p class="more">and ${fmt(s.goneQuiet.length - shown.length)} more</p>` : "";
  return `<table><thead><tr><th>User</th><th>Usually</th><th>Last seen</th><th>Account</th><th>Plan</th></tr></thead><tbody>${rows}</tbody></table>${more}`;
}

function slippingTable(s: Summary): string {
  if (s.slipping.length === 0) return `<p class="none">No regular users are slipping this week.</p>`;
  const shown = s.slipping.slice(0, 12);
  const rows = shown
    .map(
      (h) =>
        `<tr><td class="id">${esc(h.userId)}</td><td>${h.habit.toFixed(1)}/wk</td><td>${h.recent}</td><td>${esc(h.accountId ?? "")}</td><td>${esc(h.plan ?? "")}</td></tr>`,
    )
    .join("");
  const more = s.slipping.length > shown.length ? `<p class="more">and ${fmt(s.slipping.length - shown.length)} more</p>` : "";
  return `<table><thead><tr><th>User</th><th>Usually</th><th>Last 7 days</th><th>Account</th><th>Plan</th></tr></thead><tbody>${rows}</tbody></table>${more}`;
}

function accountTable(s: Summary): string {
  const falling = s.accounts.filter((a) => a.change <= -0.25 && a.baseline >= 5).slice(0, 10);
  if (falling.length === 0) return `<p class="none">No account fell by a quarter or more this week.</p>`;
  const rows = falling
    .map(
      (a) =>
        `<tr><td class="id">${esc(a.accountId)}</td><td>${a.current}</td><td>${Math.round(a.baseline)}</td><td class="neg">${Math.round(a.change * 100)}%</td></tr>`,
    )
    .join("");
  return `<table><thead><tr><th>Account</th><th>This week</th><th>Usually</th><th>Change</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** Average retention by week since signup, with the newest measurable cohort drawn over it. */
function retentionChart(s: Summary): string {
  const { average, pooled, latest } = s.retentionCurve;
  if (!latest || average.every((v) => v === null)) return "";
  const W = 880;
  const H = 220;
  const pad = { l: 44, r: 150, t: 16, b: 28 };
  const weeks = average.length - 1;
  const x = (k: number) => pad.l + (k / Math.max(1, weeks)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - v) * (H - pad.t - pad.b);
  const line = (vals: (number | null)[]) => {
    const pts = vals.map((v, k) => (v === null ? null : `${x(k).toFixed(1)} ${y(v).toFixed(1)}`)).filter((p): p is string => p !== null);
    return pts.length > 1 ? `M${pts.join("L")}` : "";
  };
  const ticks: string[] = [];
  for (let v = 0; v <= 1 + 1e-9; v += 0.25) {
    ticks.push(
      `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(v)}" y2="${y(v)}" class="grid"/>` +
        `<text x="${pad.l - 8}" y="${y(v) + 4}" text-anchor="end" class="tick">${Math.round(v * 100)}%</text>`,
    );
  }
  const xLabels = average.map((_, k) => `<text x="${x(k)}" y="${H - 8}" text-anchor="middle" class="tick">${k === 0 ? "Signup" : `Week ${k}`}</text>`);
  const lastOf = (vals: (number | null)[]) => {
    const k = vals.findLastIndex((v) => v !== null);
    return k === -1 ? undefined : { k, v: vals[k]! };
  };
  const avgEnd = lastOf(average);
  const latestEnd = lastOf(latest.retention);
  const earlier = pooled[0]!;
  const label = (end: { k: number; v: number } | undefined, text: string, cls: string, dy: number) =>
    end ? `<text x="${x(end.k) + 10}" y="${y(end.v) + 4 + dy}" class="${cls}">${esc(text)}</text>` : "";
  // Keep the two end labels from overlapping when the curves end close together.
  const close = avgEnd && latestEnd && Math.abs(y(avgEnd.v) - y(latestEnd.v)) < 16 && avgEnd.k === latestEnd.k;
  const above = close && latestEnd!.v >= avgEnd!.v;
  const w1 = latest.retention[1];
  const a1 = average[1];
  const aria = `Retention by week since signup. Average of ${fmt(earlier.users)} earlier signups${a1 != null ? `: ${pct(a1)} in week 1` : ""}. Week of ${shortDay(latest.start)}, ${fmt(latest.size)} users${w1 != null ? `: ${pct(w1)} in week 1` : ""}.`;
  return `<figure class="curve">
  <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(aria)}">
    ${ticks.join("")}
    <path d="${line(average)}" class="line"/>
    <path d="${line(latest.retention)}" class="line latest"/>
    ${latestEnd ? `<circle cx="${x(latestEnd.k)}" cy="${y(latestEnd.v)}" r="4.5" class="dot latest"/>` : ""}
    ${label(avgEnd, "Average", "series-label", close ? (above ? 10 : -10) : 0)}
    ${label(latestEnd, `Week of ${shortDay(latest.start)}`, "series-label latest", close ? (above ? -10 : 10) : 0)}
    ${xLabels.join("")}
  </svg>
  <figcaption class="note">Average across the ${fmt(earlier.cohorts)} signup ${earlier.cohorts === 1 ? "week" : "weeks"} before it (${fmt(earlier.users)} users), weighted by size; later weeks pool fewer signups. The newest signup week with a finished first week (${fmt(latest.size)} users) is drawn on top.</figcaption>
</figure>`;
}

function cohortTable(s: Summary): string {
  const horizon = s.cohorts[0]?.retention.length ?? 6;
  const head = Array.from({ length: horizon }, (_, i) => `<th>Week ${i + 1}</th>`).join("");
  const rows = s.cohorts
    .map((c) => {
      const cells = c.retention
        .map((r) =>
          r === null
            ? `<td class="pending"></td>`
            : `<td style="--v:${r.toFixed(3)}" class="heat${r > 0.5 ? " dark" : ""}">${pct(r)}</td>`,
        )
        .join("");
      return `<tr><th scope="row">${esc(shortDay(c.start))}<span>${fmt(c.size)}</span></th>${cells}</tr>`;
    })
    .join("");
  return `<div class="scroll"><table class="cohorts"><thead><tr><th>Signed up</th>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

function emptyState(d: DashboardInput): string {
  const key = d.writeKey ?? "YOUR_WRITE_KEY";
  return `<section class="lede">
    <h1>${esc(d.summary.headline)}</h1>
    <p class="change">Paste this before the closing body tag of your app, then call <code>lapse.identify</code> once you know who is signed in.</p>
  </section>
  <pre class="snippet"><code>${esc(`<script src="${d.origin}/lapse.js" data-key="${key}" defer></script>
<script>
  // once you know the signed-in user
  window.lapse = window.lapse || [];
  lapse.push(["identify", user.id, { account: user.teamId, plan: user.plan }]);
</script>`)}</code></pre>`;
}

export function renderIndex(projects: { id: string; name: string }[]): string {
  return page(
    "lapse",
    `<header class="top"><span class="brand">lapse</span></header>
     <main><section class="lede"><h1>Projects</h1></section>
     <ul class="plist">${projects.map((p) => `<li><a href="/p/${esc(p.id)}">${esc(p.name)}</a></li>`).join("")}</ul></main>`,
  );
}

function niceStep(max: number): number {
  for (const s of [0.02, 0.05, 0.1, 0.2, 0.25]) if (max / s <= 5) return s;
  return 0.25;
}

function page(title: string, content: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>${CSS}</style>
</head>
<body>
${content}
<script>${SCRIPT}</script>
</body>
</html>`;
}

const CSS = `
:root{
  --paper:#f4f6f3;--ink:#1d2522;--muted:#66716d;--rule:#d8deda;--teal:#0e5c55;--teal-soft:#d3e6e2;
  --crit:#b3261e;--warn:#8a5a00;--heat:14,92,85;
  font-family:"Schibsted Grotesk",ui-sans-serif,system-ui,sans-serif;color:var(--ink);background:var(--paper);
  font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased;
}
@media (prefers-color-scheme:dark){:root{
  --paper:#111816;--ink:#e3eae7;--muted:#97a39e;--rule:#2b3632;--teal:#62c3b6;--teal-soft:#1d3531;
  --crit:#f08a80;--warn:#e2b45c;--heat:98,195,182;
}}
*{box-sizing:border-box}
body{margin:0;padding:28px 24px 64px}
.top,main,footer,.switch{max-width:920px;margin:0 auto}
.top{display:flex;gap:16px;align-items:baseline;padding-bottom:14px;border-bottom:1px solid var(--rule)}
.brand{font-weight:700;letter-spacing:-.02em;color:var(--teal)}
.proj{font-weight:600}
.through{margin-left:auto;color:var(--muted);font-size:14px}
.switch{display:flex;gap:14px;padding-top:10px;font-size:14px}
.switch a{color:var(--muted);text-decoration:none}.segments{padding-top:6px}.segments a{padding:2px 10px;border:1px solid var(--rule);border-radius:999px}.segments a[aria-current]{border-color:var(--teal);color:var(--teal)}.switch a[aria-current]{color:var(--ink);font-weight:600}
.lede{padding:56px 0 28px}
h1{font-size:clamp(28px,4.6vw,46px);line-height:1.12;letter-spacing:-.025em;font-weight:600;margin:0;max-width:22ch;text-wrap:balance}
.change{font-size:19px;color:var(--muted);margin:14px 0 0;max-width:60ch}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:18px 24px;margin:32px 0 0;padding:0}
.stats div{min-width:0}
.stats dt{font-size:13px;color:var(--muted);margin:0 0 2px}
.stats dd{margin:0;font-size:26px;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums;line-height:1.15}
.stats dd span{display:block;font-size:13px;font-weight:400;letter-spacing:0;color:var(--muted);margin-top:2px}
@media (max-width:760px){.stats{grid-template-columns:1fr 1fr;gap:16px}.stats dd{font-size:22px}}
h2{font-size:17px;font-weight:600;margin:0 0 4px;letter-spacing:-.01em}
section{margin-top:44px}
.lede{margin-top:0}
.note{color:var(--muted);font-size:14px;margin:0 0 14px}
.alerts ul{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:10px}
.alerts li{padding:2px 0 2px 14px;border-left:3px solid var(--warn);display:grid;gap:2px}
.alerts li.critical{border-left-color:var(--crit)}
.alerts span{color:var(--muted);font-size:15px}
.snoozes ul{list-style:none;margin:10px 0 0;padding:0;display:grid;gap:8px}
.snoozes li{padding:2px 0 2px 14px;border-left:3px solid var(--muted);display:grid;gap:2px}
.snoozes span{color:var(--muted);font-size:15px}
.chart{margin:14px 0 0;position:relative}
.chart svg{width:100%;height:auto;display:block;overflow:visible}
.grid{stroke:var(--rule);stroke-width:1}
.tick{fill:var(--muted);font-size:12px;font-variant-numeric:tabular-nums}
.line{fill:none;stroke:var(--teal);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.avg{stroke:var(--muted);stroke-width:1;stroke-dasharray:4 4}
.avg-label{fill:var(--muted);font-size:12px}
.dot{fill:var(--teal);stroke:var(--paper);stroke-width:2}
.line.latest{stroke:var(--warn);stroke-dasharray:6 4}.dot.latest{fill:var(--warn)}
.series-label{fill:var(--teal);font-size:12px;font-weight:600}.series-label.latest{fill:var(--warn)}
.curve{margin:14px 0 18px}.curve svg{width:100%;height:auto;display:block;overflow:visible}.curve figcaption{margin:8px 0 0}
.cursor{stroke:var(--muted);stroke-width:1;opacity:0}.chart.on .cursor{opacity:1}
.hit{fill:transparent;cursor:crosshair}
.tip{position:absolute;top:0;pointer-events:none;background:var(--ink);color:var(--paper);font-size:13px;padding:6px 9px;border-radius:6px;white-space:nowrap;font-variant-numeric:tabular-nums;transform:translateX(-50%)}
.table-view{margin-top:10px;font-size:14px;color:var(--muted)}
.table-view summary{cursor:pointer}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:40px}
@media (max-width:760px){.pair{grid-template-columns:1fr;gap:0}.lede{padding:36px 0 8px}body{padding:20px 18px 48px}}
table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}
th{text-align:left;font-weight:500;color:var(--muted);padding:6px 8px 6px 0;border-bottom:1px solid var(--rule)}
td{padding:7px 8px 7px 0;border-bottom:1px solid var(--rule)}
td.id{font-weight:500}
td.neg{color:var(--crit)}
.more,.none{color:var(--muted);font-size:14px;margin:10px 0 0}
.scroll{overflow-x:auto}
.cohorts th[scope=row]{color:var(--ink);font-weight:500;white-space:nowrap}
.cohorts th[scope=row] span{color:var(--muted);font-weight:400;margin-left:8px}
.cohorts td{text-align:center;border:2px solid var(--paper);padding:8px 4px;min-width:64px}
.heat{background:rgba(var(--heat),calc(.08 + var(--v) * .92))}
.heat.dark{color:#fff}
@media (prefers-color-scheme:dark){.heat.dark{color:#0b1210}}
.pending{background:transparent}
.snippet{background:var(--ink);color:var(--paper);padding:18px 20px;border-radius:8px;overflow-x:auto;font-size:13px;line-height:1.6}
.plist{font-size:20px;line-height:2}
code{font-size:.92em}
a{color:var(--teal)}
a:focus-visible,summary:focus-visible{outline:2px solid var(--teal);outline-offset:3px;border-radius:2px}
footer{margin-top:64px;padding-top:14px;border-top:1px solid var(--rule);color:var(--muted);font-size:13px;max-width:920px}
@media (prefers-reduced-motion:no-preference){.lede h1{animation:rise .5s ease-out both}@keyframes rise{from{opacity:0;transform:translateY(6px)}}}
`;

const SCRIPT = `
document.querySelectorAll(".chart").forEach(function(fig){
  var data=JSON.parse(fig.querySelector(".series").textContent);
  var svg=fig.querySelector("svg"),hit=fig.querySelector(".hit"),cur=fig.querySelector(".cursor"),tip=fig.querySelector(".tip");
  var left=+hit.dataset.left,width=+hit.dataset.width,vb=svg.viewBox.baseVal;
  function show(e){
    var r=svg.getBoundingClientRect(),sx=(e.clientX-r.left)*vb.width/r.width;
    var i=Math.max(0,Math.min(data.length-1,Math.round((sx-left)/width*(data.length-1))));
    var x=left+i/(data.length-1)*width,d=data[i];
    fig.classList.add("on");cur.setAttribute("x1",x);cur.setAttribute("x2",x);
    tip.hidden=false;tip.textContent=d[0]+"  "+d[1]+"%  ·  "+d[2]+" a day of "+d[3];
    tip.style.left=(x*r.width/vb.width)+"px";
  }
  hit.addEventListener("mousemove",show);
  hit.addEventListener("mouseleave",function(){tip.hidden=true;fig.classList.remove("on")});
});`;

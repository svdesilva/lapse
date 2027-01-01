// The lapse demo page. All numbers come from lapse-demo.js, the real lapse modules
// bundled for the browser; this file only draws them.
import { SCENARIOS, DEFAULT_THRESHOLDS, runDemo, scenarioById, slackToHtml, escapeHtml as esc, pct, fmt, shortDay, isoDay } from "./lapse-demo.js";

const $ = (id) => document.getElementById(id);
const TH_KEYS = ["stickinessDropPts", "quietMinUsers", "accountDrop", "retentionDropPts"];
const state = { scenario: "release", users: 1500, drop: null, seed: 7, markQuiet: true, thresholds: {}, channel: "slack" };
let last = null;


/* ---------- theme ---------- */
function setupTheme() {
  const btn = $("theme");
  const sync = () => {
    const dark = document.documentElement.dataset.theme !== "light";
    btn.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = dark ? "#0d0c0b" : "#f4f2ec";
  };
  btn.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("lapse-theme", next); } catch {}
    sync();
  });
  sync();
}

/* ---------- controls ---------- */
function setupControls() {
  $("chips").innerHTML = SCENARIOS.map(
    (s) => `<button type="button" class="chip" data-scenario="${s.id}" aria-pressed="${s.id === state.scenario}">${esc(s.label)}</button>`,
  ).join("");
  $("chips").addEventListener("click", (e) => {
    const b = e.target.closest("[data-scenario]");
    if (!b) return;
    state.scenario = b.dataset.scenario;
    state.drop = null;
    for (const c of $("chips").children) c.setAttribute("aria-pressed", String(c === b));
    syncControls();
    run();
  });

  $("users").addEventListener("input", (e) => { state.users = +e.target.value; outputs(); schedule(); });
  $("drop").addEventListener("input", (e) => { state.drop = +e.target.value / 100; outputs(); schedule(); });
  $("mark-quiet").addEventListener("change", (e) => { state.markQuiet = e.target.checked; run(); });
  $("resample").addEventListener("click", () => { state.seed = (state.seed % 20) + 1; outputs(); run(); });
  for (const k of TH_KEYS) {
    $(k).addEventListener("input", (e) => { state.thresholds[k] = +e.target.value; outputs(); schedule(); });
  }
  $("reset").addEventListener("click", () => { state.thresholds = {}; syncControls(); run(); });

  // Tabs: arrow keys move between channels.
  const tabs = [...document.querySelectorAll("[data-channel]")];
  const select = (tab) => {
    state.channel = tab.dataset.channel;
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
    }
    $("preview").setAttribute("aria-labelledby", tab.id);
    if (last) renderPreview(last);
  };
  for (const t of tabs) {
    t.addEventListener("click", () => select(t));
    t.addEventListener("keydown", (e) => {
      const i = tabs.indexOf(t);
      const j = e.key === "ArrowRight" ? (i + 1) % tabs.length : e.key === "ArrowLeft" ? (i + tabs.length - 1) % tabs.length : -1;
      if (j < 0) return;
      e.preventDefault();
      tabs[j].focus();
      select(tabs[j]);
    });
  }
  syncControls();
}

function syncControls() {
  const sc = scenarioById(state.scenario);
  $("drop-row").hidden = !sc.drop;
  $("quiet-row").hidden = !sc.quiet;
  $("drop").value = String(Math.round((state.drop ?? sc.defaultDrop) * 100));
  $("users").value = String(state.users);
  $("mark-quiet").checked = state.markQuiet;
  for (const k of TH_KEYS) $(k).value = String(state.thresholds[k] ?? DEFAULT_THRESHOLDS[k]);
  $("blurb").textContent = sc.blurb;
  outputs();
}

function outputs() {
  const sc = scenarioById(state.scenario);
  const t = { ...DEFAULT_THRESHOLDS, ...state.thresholds };
  $("users-out").textContent = fmt(state.users);
  $("drop-out").textContent = `${Math.round((state.drop ?? sc.defaultDrop) * 100)}%`;
  $("seed-out").textContent = `#${state.seed}`;
  $("stickinessDropPts-out").textContent = `${t.stickinessDropPts} pts`;
  $("quietMinUsers-out").textContent = `${t.quietMinUsers} users`;
  $("accountDrop-out").textContent = `${Math.round(t.accountDrop * 100)}%`;
  $("retentionDropPts-out").textContent = `${t.retentionDropPts} pts`;
}

let timer = 0;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(run, 120);
}

/* ---------- run and render ---------- */
function run() {
  const r = runDemo({
    scenario: state.scenario,
    users: state.users,
    drop: state.drop ?? undefined,
    seed: state.seed,
    markQuiet: state.markQuiet,
    thresholds: state.thresholds,
  });
  last = r;
  render(r);
  $("result").setAttribute("aria-busy", "false");
}

function render(r) {
  const s = r.summary;
  const n = r.findings.length;
  const critical = r.findings.some((f) => f.severity === "critical");
  const st = r.quiet && r.holiday ? "held" : n === 0 ? "calm" : critical ? "critical" : "warn";
  document.body.dataset.state = st;
  // Severity is data, so it gets a functional colour; everything else stays ink, grey and magenta.
  $("status").className = `status pill ${{ held: "info", calm: "good", critical: "bad", warn: "warn" }[st]}`;
  $("through").textContent = r.through;
  $("status").textContent = r.quiet ? "Quiet period · alerts held" : n === 0 ? "No alert" : `${n} ${n === 1 ? "alert" : "alerts"}`;
  $("headline").textContent = s.headline;
  $("change").textContent = `${s.change} ${fmt(s.newUsersThisWeek)} new ${s.newUsersThisWeek === 1 ? "user" : "users"} this week.`;
  $("stats").innerHTML = [
    ["Stickiness", pct(s.now.stickiness)],
    ["Monthly actives", fmt(s.now.mau)],
    ["Gone quiet", fmt(s.goneQuiet.length)],
    ["Slipping", fmt(s.slipping.length)],
  ]
    .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`)
    .join("");
  $("data-line").textContent = `${fmt(r.users)} users, ${fmt(r.activeDays)} active user-days, sample #${state.seed}.`;
  renderChart(r.chart);
  renderTrendTable(s);
  renderRules(r);
  renderPreview(r);
  renderWho(r);
}

function renderChart(c) {
  const svg = $("chart");
  svg.setAttribute("viewBox", `0 0 ${c.width} ${c.height}`);
  svg.setAttribute("aria-label", c.label);
  const L = c.pad.l, R = c.width - c.pad.r, T = c.pad.t, B = c.height - c.pad.b;
  const parts = [
    `<defs><linearGradient id="area-grad" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="stop-a"/><stop offset="1" class="stop-b"/></linearGradient><clipPath id="week-clip"><rect x="${c.week.x}" y="0" width="${c.week.w}" height="${c.height}"/></clipPath></defs>`,
  ];
  if (c.holiday) parts.push(`<rect class="holiday" x="${c.holiday.x}" y="${T}" width="${c.holiday.w}" height="${B - T}" rx="6"/><text class="lab" x="${c.holiday.x + c.holiday.w / 2}" y="${T - 4}" text-anchor="middle">holiday</text>`);
  parts.push(`<rect class="week" x="${c.week.x}" y="${T}" width="${c.week.w}" height="${B - T}" rx="6"/>`);
  for (const t of c.yTicks) parts.push(`<line class="grid" x1="${L}" x2="${R}" y1="${t.y}" y2="${t.y}"/><text class="tick" x="${L - 8}" y="${t.y + 4}" text-anchor="end">${t.label}</text>`);
  for (const t of c.xTicks) parts.push(`<text class="tick" x="${t.x}" y="${c.height - 8}" text-anchor="middle">${esc(t.label)}</text>`);
  parts.push(`<path class="area" d="${c.area}"/>`);
  if (c.avg > 0) parts.push(`<line class="avg" x1="${L}" x2="${R}" y1="${c.avgY}" y2="${c.avgY}"/><text class="lab avg-lab" x="${L + 6}" y="${c.avgY - 7}">8-week average ${pct(c.avg)}</text>`);
  parts.push(`<path class="line" d="${c.path}"/>`);
  parts.push(`<path class="line hot" d="${c.path}" clip-path="url(#week-clip)"/>`); // this week, in magenta
  parts.push(`<line class="cursor" x1="-10" x2="-10" y1="${T}" y2="${B}"/>`);
  parts.push(`<circle class="dot" cx="${c.last.x}" cy="${c.last.y}" r="5"/>`);
  parts.push(`<rect class="hit" x="${L}" y="${T}" width="${R - L}" height="${B - T}"/>`);
  svg.innerHTML = parts.join("");
  const cursor = svg.querySelector(".cursor");
  const tip = $("tip");
  const hit = svg.querySelector(".hit");
  const show = (e) => {
    const box = svg.getBoundingClientRect();
    const sx = ((e.clientX - box.left) * c.width) / box.width;
    const i = Math.max(0, Math.min(c.points.length - 1, Math.round(((sx - L) / (R - L)) * (c.points.length - 1))));
    const p = c.points[i];
    cursor.setAttribute("x1", p.x);
    cursor.setAttribute("x2", p.x);
    svg.classList.add("on");
    tip.hidden = false;
    tip.textContent = `${p.day} · ${pct(p.stickiness)} · ${fmt(p.avgDau)} a day of ${fmt(p.mau)}`;
    tip.style.left = `${(p.x * box.width) / c.width}px`;
    tip.style.top = `${(p.y * box.height) / c.height}px`;
  };
  hit.addEventListener("pointermove", show);
  hit.addEventListener("pointerleave", () => { tip.hidden = true; svg.classList.remove("on"); });
}

function renderTrendTable(s) {
  const rows = s.weekly
    .map((p) => `<tr><td>${esc(isoDay(p.day))}</td><td>${pct(p.stickiness)}</td><td>${fmt(Math.round(p.avgDau))}</td><td>${fmt(p.wau)}</td><td>${fmt(p.mau)}</td></tr>`)
    .join("");
  $("trend-table").innerHTML = `<table><thead><tr><th scope="col">Week ending</th><th scope="col">Stickiness</th><th scope="col">Avg daily</th><th scope="col">Weekly</th><th scope="col">28-day</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderRules(r) {
  const held = Boolean(r.quiet);
  $("rules").innerHTML = r.rules
    .map((x) => {
      const cls = held ? "held" : x.fired ?? "ok";
      const tag = held ? "Held" : x.fired === "critical" ? "Critical" : x.fired === "warn" ? "Warning" : "No alert";
      const pill = { held: "info", critical: "bad", warn: "warn", ok: "quiet" }[cls];
      return `<li class="${cls}"><span class="rn">${esc(x.label)}</span><span class="pill ${pill}">${tag}</span></li>`;
    })
    .join("");
  $("send-sub").textContent = held
    ? `Last week touches the quiet period ${r.quiet.from} to ${r.quiet.to}, so lapse raises no alert. The Monday digest still goes out.`
    : r.digest
      ? "No rule fired, so lapse sends nothing today. This is the Monday digest it sends every week."
      : `${r.findings.length} ${r.findings.length === 1 ? "finding" : "findings"}, grouped into one message per channel. Repeats are held back for 7 days unless a warning turns critical.`;
}

function renderPreview(r) {
  const box = $("preview");
  const m = r.message;
  if (state.channel === "slack") {
    box.className = "preview slack";
    box.innerHTML = `<div class="sl-msg"><span class="sl-avatar" aria-hidden="true"></span><div class="sl-body"><p class="sl-name">lapse <span class="sl-app">APP</span> <span class="sl-time">9:00 AM</span></p>${slackToHtml(m.slack)}</div></div>`;
  } else if (state.channel === "email") {
    box.className = "preview email";
    box.innerHTML = `<div class="mail-head"><p><span>From</span> lapse &lt;alerts@lapse.example.com&gt;</p><p><span>Subject</span> <strong>${esc(m.subject)}</strong></p></div><iframe title="Email preview" sandbox="allow-same-origin" referrerpolicy="no-referrer"></iframe>`;
    const frame = box.querySelector("iframe");
    frame.addEventListener("load", () => {
      try { frame.style.height = `${frame.contentDocument.documentElement.scrollHeight + 8}px`; } catch {}
    });
    frame.srcdoc = m.email;
  } else {
    box.className = "preview sms";
    box.innerHTML = `<div class="phone"><p class="sms-from">lapse</p><p class="bubble">${esc(m.sms)}</p><p class="sms-meta">${m.sms.length} characters · one message with a link</p></div>`;
  }
}

function renderWho(r) {
  const s = r.summary;
  $("quiet").innerHTML = peopleTable(s.goneQuiet, "No regular users went quiet this week.", (h) => [
    `${h.habit.toFixed(1)}/wk`,
    h.lastSeen === undefined ? "" : shortDay(h.lastSeen),
  ], ["Usually", "Last seen"]);
  $("slipping").innerHTML = peopleTable(s.slipping, "No regular users are slipping this week.", (h) => [
    `${h.habit.toFixed(1)}/wk`,
    String(h.recent),
  ], ["Usually", "Last 7 days"]);
  const falling = s.accounts.filter((a) => a.change <= -0.25 && a.baseline >= 5).slice(0, 6);
  $("accounts").innerHTML = falling.length
    ? `<table><thead><tr><th scope="col">Account</th><th scope="col">This week</th><th scope="col">Usually</th><th scope="col">Change</th></tr></thead><tbody>${falling
        .map((a) => `<tr><td class="id">${esc(a.accountId)}</td><td>${a.current}</td><td>${Math.round(a.baseline)}</td><td class="neg">${Math.round(a.change * 100)}%</td></tr>`)
        .join("")}</tbody></table>`
    : `<p class="none">No account fell by a quarter or more this week.</p>`;
  const max = Math.max(0.05, ...r.plans.flatMap((p) => [p.now, p.before]));
  $("plans").innerHTML = `<ul class="plans">${r.plans
    .map((p) => {
      const d = (p.now - p.before) * 100;
      const cls = d <= -3 ? "down" : d >= 3 ? "up" : "flat";
      return `<li><span class="pn">${esc(p.plan)}<small>${fmt(p.mau)} users</small></span>
        <span class="pbars" aria-hidden="true"><span class="pb before" style="width:${((p.before / max) * 100).toFixed(1)}%"></span><span class="pb now ${cls}" style="width:${((p.now / max) * 100).toFixed(1)}%"></span></span>
        <span class="pv ${cls}">${pct(p.now)} <small>from ${pct(p.before)}</small></span></li>`;
    })
    .join("")}</ul>`;
}

function peopleTable(list, empty, cells, heads) {
  if (list.length === 0) return `<p class="none">${empty}</p>`;
  const shown = list.slice(0, 6);
  const rows = shown
    .map((h) => `<tr><td class="id">${esc(h.userId)}</td>${cells(h).map((c) => `<td>${esc(c)}</td>`).join("")}<td>${esc(h.accountId ?? "")}</td><td>${esc(h.plan ?? "")}</td></tr>`)
    .join("");
  const more = list.length > shown.length ? `<p class="more">and ${fmt(list.length - shown.length)} more</p>` : "";
  return `<div class="scroll"><table><thead><tr><th scope="col">User</th>${heads.map((h) => `<th scope="col">${h}</th>`).join("")}<th scope="col">Account</th><th scope="col">Plan</th></tr></thead><tbody>${rows}</tbody></table></div>${more}`;
}

setupTheme();
setupControls();
run();

// The browser bundle (site/lapse-demo.js) against the library build (dist/). Run with
// `npm run site:test`, which builds both first.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as lib from "../../dist/index.js";
import * as demo from "../lapse-demo.js";

const json = (x) => JSON.parse(JSON.stringify(x));

// The library path, as `lapse demo` and the daily check run it: seed into SQLite, load, detect, summarize.
function viaLibrary(seedOpts, quiet = new Set(), thresholds = {}) {
  const store = new lib.Store();
  store.track("p", lib.seed({ endDay: demo.END_DAY, ...seedOpts }).inputs);
  const a = store.activity("p");
  const findings = lib.detect(a, demo.END_DAY, thresholds, { quiet });
  const summary = lib.summarize(a, demo.END_DAY);
  store.close();
  return { findings, summary };
}

test("the regression scenario matches the library exactly", () => {
  const r = demo.runDemo({ scenario: "release" });
  const l = viaLibrary({ seed: 7, users: 1500, incident: true, incidentScale: 1 });
  assert.ok(r.findings.length > 0);
  assert.deepEqual(json(r.findings), json(l.findings));
  assert.deepEqual(json(r.summary), json(l.summary));
  const message = { project: "fieldnotes", name: demo.PROJECT_NAME, day: demo.END_DAY, findings: l.findings, url: "https://lapse.example.com/p/fieldnotes" };
  assert.deepEqual(r.message.slack, json(lib.toSlack(message)));
  assert.equal(r.message.email, lib.toEmailHtml(message));
  assert.equal(r.message.sms, lib.toSms(message));
});

test("the holiday scenario matches the library, with and without the quiet period", () => {
  const holiday = { from: demo.END_DAY - 6, to: demo.END_DAY };
  const quiet = lib.quietDays([{ from: lib.isoDay(holiday.from), to: lib.isoDay(holiday.to) }]);
  const marked = demo.runDemo({ scenario: "holiday", markQuiet: true });
  const unmarked = demo.runDemo({ scenario: "holiday", markQuiet: false });
  assert.deepEqual(json(marked.findings), json(viaLibrary({ seed: 7, users: 1500, holiday }, quiet).findings));
  assert.deepEqual(json(unmarked.findings), json(viaLibrary({ seed: 7, users: 1500, holiday }).findings));
  assert.equal(marked.findings.length, 0);
  assert.ok(marked.quiet);
  assert.ok(unmarked.findings.some((f) => f.rule === "stickiness_drop"));
});

test("thresholds reach the real rules", () => {
  const thresholds = { stickinessDropPts: 10, accountDrop: 0.9 };
  const r = demo.runDemo({ scenario: "release", users: 900, seed: 3, thresholds });
  const l = viaLibrary({ seed: 3, users: 900, incident: true, incidentScale: 1 }, new Set(), thresholds);
  assert.deepEqual(json(r.findings), json(l.findings));
  assert.ok(!r.findings.some((f) => f.rule === "stickiness_drop"));
});

test("a steady week sends only the digest", () => {
  const r = demo.runDemo({ scenario: "healthy" });
  assert.equal(r.findings.length, 0);
  assert.equal(r.digest, true);
  assert.match(r.message.subject, /weekly stickiness digest/);
  assert.ok(r.rules.every((x) => x.fired === null));
});

test("a bigger drop fires more rules", () => {
  const rules = (drop) => new Set(demo.runDemo({ scenario: "release", drop }).findings.map((f) => f.rule)).size;
  assert.equal(rules(0), 0);
  assert.ok(rules(1) > rules(0.5));
  assert.ok(rules(0.5) > 0);
});

test("the slipping scenario flags regulars who are slipping", () => {
  const r = demo.runDemo({ scenario: "slipping" });
  assert.ok(r.findings.some((f) => f.rule === "users_slipping"));
});

test("inputs are clamped", () => {
  assert.equal(demo.runDemo({ scenario: "healthy", users: 10 }).users <= 200, true);
  assert.equal(demo.scenarioById("nope").id, "healthy");
});

test("plan breakdown puts the steepest fall first", () => {
  const r = demo.runDemo({ scenario: "release" });
  assert.equal(r.plans[0].plan, "Pro");
  assert.ok(r.plans[0].now < r.plans[0].before);
});

test("chart geometry stays inside the frame", () => {
  const c = demo.runDemo({ scenario: "release" }).chart;
  assert.equal(c.points.length, 90);
  for (const p of c.points) {
    assert.ok(p.x >= c.pad.l && p.x <= c.width - c.pad.r);
    assert.ok(p.y >= c.pad.t && p.y <= c.height - c.pad.b);
  }
  assert.match(c.path, /^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+){89}$/);
});

test("Slack mrkdwn renders bold, code, links and severity without letting markup through", () => {
  const html = demo.mrkdwnToHtml(":red_circle: *Title &lt;b&gt;*\n• `u_1` note <script>x</script>\n<https://a.example/p|Open> · 2026");
  assert.match(html, /<span class="sev critical"/);
  assert.match(html, /<strong>Title &lt;b&gt;<\/strong>/);
  assert.match(html, /<code>u_1<\/code>/);
  assert.match(html, /<a href="https:\/\/a.example\/p" rel="noopener">Open<\/a>/);
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /<br>/);
});

test("the Slack preview covers every block lapse sends", () => {
  const r = demo.runDemo({ scenario: "release" });
  const html = demo.slackToHtml(r.message.slack);
  assert.equal((html.match(/class="sl-section"/g) ?? []).length, r.findings.length);
  assert.match(html, /class="sl-header"/);
  assert.match(html, /class="sl-context"/);
});

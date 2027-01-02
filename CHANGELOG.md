# Changelog

## [Unreleased]

### Added
- `lapse forget <user_id>` and `DELETE /v1/projects/:id/users/:userId` (admin) remove every row stored for a user, for deletion requests.
- Filter the dashboard and `GET /v1/projects/:id/summary` by plan with `?plan=Pro`; the dashboard shows a plan switcher when a project has more than one plan.
- Optional project `timezone` (IANA name) so days roll over at local midnight for ingest, the daily check, the dashboard and `lapse report`; DST changes give 23- or 25-hour days, never split ones. Without it, days stay UTC.
- `users_slipping` alert: regular users (3+ days a week) who came at most half as often last week but have not stopped, with its own thresholds (`slipMinUsers` 5, `slipRatio` 1.5, `slipZ` 4), a benchmark row (0 of 120 false alarms, 19 of 20 caught) and a "Regular users who are slipping" dashboard section.
- `quietPeriods` in the config (top level or per project): date ranges such as holidays or planned downtime. No alert fires for a week that touches one (`lapse check` says why; the digest still goes out), and those weeks and days are left out of every baseline. Benchmark: a holiday week alerts 0 of 20 products instead of 20 of 20, and a regression the week after is caught 20 of 20 times instead of 0. `detect()` takes the days as `{ quiet }`.
- Per-write-key rate limit on `POST /v1/track` (token bucket, `ingestPerMinute`, default 600; 0 turns it off). Over the limit, lapse answers 429 with `retry-after`.
- A website with a live demo in `site/`, deployed by Netlify from `netlify.toml`: the real seed, metrics, detection and alert renderers bundled for the browser (`npm run site:build`), with scenarios, data and threshold controls, Slack/email/text previews and a parity test against the library (`npm run site:test`, run in CI).
- `seed({ incidentScale })` sets how hard the synthetic incident hits, from 0 (none) to 1 (the default; output unchanged).
- Microsoft Teams (`channels.teams`, an Adaptive Card through a Workflows webhook) and Discord (`channels.discord`, colour-coded embeds with no mentions, within Discord's embed limits) alert channels.
- Deploy guides and config files for Fly.io (`fly.toml`), Render (`render.yaml`) and Railway (`railway.json`) in `docs/deploy/`. The Docker image now ships a default config, `deploy/lapse.config.json`, that reads the project, keys, public URL and Slack webhook from environment variables, so a host needs no mounted file. `scripts/deploy-smoke.sh` runs the image as each host does and CI runs it.
- Optional `feature` on events (`lapse.push(["feature", name])` in the browser, `{ feature }` in the client): per-feature reach (share of monthly actives) and stickiness in the summary API (`features`) and a "Which features people use" dashboard section. Stored as one row per user per feature per day; `forget` removes these rows too.
- Dashboard retention curve: the average share of signups active in each week after joining (pooled across earlier cohorts, weighted by size), with the newest cohort that has a finished first week drawn over it. The summary API returns it as `retentionCurve`, and `retentionCurve()` is exported.
- `lapse export [--days 90] [--plan Pro]` and `GET /v1/projects/:id/export.csv?days=&plan=` (admin) give daily metrics as CSV: `day`, `dau`, `avg_dau_7d`, `wau`, `mau`, `stickiness`, `new_users`, computed from the same per-user-day rows as the dashboard. `dailyRows()` and `toCsv()` are exported.
- Release workflow: pushing a `v*` tag publishes `@svdesilva/lapse` to npm with trusted publishing (OIDC, no stored token) and provenance, once the `NPM_PUBLISH` repository variable is `true`. `scripts/release-check.ts` refuses a tag that disagrees with `package.json` or `CHANGELOG.md`, or a package with runtime dependencies; the type check, tests, build and a CLI smoke test run before publishing. Setup in `docs/releasing.md`.
- Weekly ÷ monthly actives (WAU/MAU) as `wauMau` on every stickiness point in the API, and a row of the four numbers behind the headline on the dashboard (daily average, weekly and monthly actives, weekly ÷ monthly), each with the week before for scale. Computed from the same per-user-day rows; no rule uses it.
- `lapse ping [--channel x] [-p project]` sends a labelled sample alert (both severities, people, dashboard link) to every configured channel, or one, and reports which worked, so a webhook or API key is proved before the first real alert. `ping()` and `sampleMessage()` are exported.
- Every finding carries `evidence`: what the rule measured, the baseline and its window, the z-score and the thresholds it cleared by config name. Alerts show it in one line under the detail on every channel but SMS (`Evidence: 31% this week, 36% over the previous 8 weeks, z −2.6; thresholds minMau 30, stickinessDropPts 3, stickinessZ 2`); the webhook carries it as JSON. `evidenceLine()` is exported.
- `lapse backup <file>` writes a consistent snapshot of the database with `VACUUM INTO`, safe while `serve` is running; `lapse restore <file>` replaces the database with a snapshot in one transaction after checking it is a lapse database, and asks for `--replace` when the database already holds data. `Store.backup()`, `Store.restore()` and `Store.counts()` for programmatic use.
- `lapse snooze <rule> --until <date> [--key <key>] [--reason <text>]` holds one rule (or one account under it) back until a day, at most 90 days out; `lapse snooze` lists the snoozes in force and `lapse unsnooze` lifts one. Held findings are reported by `lapse check`, listed on the dashboard, and never recorded as sent, so they go out as new when the snooze ends. `Store.snooze()`, `unsnooze()`, `snoozes()`, `snoozeFor()` and `RULES` are exported.

### Changed
- lapse listens on `PORT` when `LAPSE_PORT` is not set, as Render and Railway expect.
- The Docker image starts as root only to make a root-owned `/data` volume (as Fly.io, Render and Railway mount them) writable, then runs lapse as `node`. Before, lapse could not open its database on those volumes.
- Site: a bold ultraviolet hue of its own for the page, glass, accent and the field of light, so it stands apart from the other SdS sites. The shared `sds-field.js` now takes its colours from `--field-base` and `--field-rose`.

## [0.1.0] - 2026-12-09

### Added
- Ingest API (`POST /v1/track`), browser snippet (`/lapse.js`) and a dependency-free server client.
- Stickiness (7-day average DAU / 28-day actives), weekly cohorts anchored on each user's first day, per-user habits, and per-account weekly actives.
- Four alert rules with size and significance guards: stickiness drop, regular users gone quiet, new-user week-1 retention drop, account pull-back.
- Delivery to Slack (Block Kit), email (Resend), SMS (Twilio), generic webhooks and the console, with a 7-day cooldown and escalation.
- Server-rendered dashboard with light and dark themes, a table view for the chart, and an install snippet for empty projects.
- CLI: `init`, `serve`, `check`, `import`, `report`, `demo`; Docker image; accuracy benchmark on synthetic products.

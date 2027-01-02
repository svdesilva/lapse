# lapse

**Know when people stop coming back.** lapse watches the stickiness of an app you launched and sends a short Slack, email or text message when it changes: stickiness falls, regular users go quiet, a big account pulls back, or new signups stop returning.

It is self-hosted, has no runtime dependencies beyond Node 22, and stores one row per user per active day. No clickstream, no session replay.

**Try it in your browser:** [trylapse.netlify.app](https://trylapse.netlify.app/) runs lapse's own detection code on a synthetic product. Pick a week (a regression, regulars slipping, a holiday), change the data or the thresholds, and see the Slack, email and text alerts it would send. (Suggested Netlify site name; the live URL may differ.)

![The lapse dashboard for a synthetic product during a regression](docs/img/dashboard-light.png)

## Why

Product analytics suites record everything and leave you to find the signal. After a launch most teams need one answer, every morning: *are the people who tried it still using it?* By the time a weekly metrics review notices a drop, the users who left have been gone for a fortnight.

lapse does one job:

- It measures **stickiness**: on a typical day, what share of this month's users came back (average daily actives over 7 days ÷ actives over 28 days).
- It compares this week with your own history, not with industry benchmarks, and stays quiet unless a change is both large and unusual.
- When something moves, it tells you **who**: the regular users who went quiet, the accounts that pulled back, the plan where the fall is steepest.

## What an alert looks like

```text
Fieldnotes: Stickiness fell to 17% (−5.9 pts) (+4 more)

[critical] Stickiness fell to 17% (−5.9 pts)
On a typical day last week 17% of this month's 939 users came back, against 23% on average
over the previous 8 weeks, far outside its usual range. The biggest fall is on Pro: 27% to 6.7%.

[critical] 57 regular users went quiet this week
They used to come 3.3 days a week and have not been back in 7 days. Usually 17 a week go
quiet. 29 of them are on Pro. 19 are from bluepine.
  - u_01255 (5.8 days a week, last seen 1 Dec, kestrel, Pro)
  - u_00001 (5.5 days a week, last seen 1 Dec, kestrel, Pro)
  ...

[critical] Week-1 retention for new users fell to 37% (−20.5 pts)
Of the 70 people who started the week of 18 Nov, 37% came back in their second week,
against 58% for the 4 cohorts before.

[critical] kestrel: 2 active users this week, usually 36
Weekly active users at kestrel fell 94% against their four-week average, across 77 known seats.
```

The same message goes to Slack as Block Kit, to Microsoft Teams as an Adaptive Card, to Discord as embeds, to email as HTML and text, and by SMS as one line with a link. All data above is synthetic.

## Try it in one minute

```bash
git clone https://github.com/svdesilva/lapse && cd lapse
npm install
npm run demo
```

The demo seeds a synthetic product (1,500 users, 90 accounts, 120 days) with a regression in the last week, prints the alert it would send, and serves the dashboard at http://127.0.0.1:8787/p/demo.

## Add it to your app

In the browser, after sign-in. The snippet sends one small request per user per day, the first time they open the app:

```html
<script src="https://lapse.example.com/lapse.js" data-key="wk_your_write_key" defer></script>
<script>
  window.lapse = window.lapse || [];
  lapse.push(["identify", user.id, { account: user.teamId, plan: user.plan }]);
</script>
```

From a backend, an API, a mobile app's server or a CLI:

```ts
import { createClient } from "@svdesilva/lapse/client"; // or copy src/client.ts, it has no dependencies

const lapse = createClient({ host: "https://lapse.example.com", key: process.env.LAPSE_WRITE_KEY! });
await lapse.active("user_123", { account: "acme", plan: "Pro" });
```

Or plain HTTP: `POST /v1/track` with `Authorization: Bearer <write key>` and `{"events": [{"userId": "user_123", "accountId": "acme", "plan": "Pro"}]}`.

To see which features people actually use, name the feature: `lapse.push(["feature", "export"])` in the browser (once per feature per day), `lapse.active("user_123", { feature: "export" })` from a backend, or `"feature": "export"` on an event. Each one also counts as an active day. The dashboard then shows each feature's **reach** (share of this month's active users who used it) and **stickiness**; see [docs/metrics.md](docs/metrics.md#features).

Already have history in a warehouse? Export `user_id,date,account_id,plan` and run `lapse import activity.csv`; alerts work from the first day.

Going the other way, for a spreadsheet or a board deck: `lapse export --days 180 > daily.csv`, or `GET /v1/projects/<project>/export.csv?days=180` with the admin token, gives one row per day with `dau`, the 7-day average, `wau`, `mau`, `stickiness` and `new_users`. Add `--plan Pro` or `&plan=Pro` to narrow it to one plan.

## Run it

```bash
npx tsc -p tsconfig.build.json        # or use the Docker image below
node dist/bin.js init                 # writes lapse.config.json with a project and write key
export LAPSE_ADMIN_TOKEN=$(openssl rand -hex 16)
export SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
node dist/bin.js serve
```

`serve` runs the ingest API, the dashboard (sign in with any user name and the admin token) and the daily check at `schedule.hourUtc`. Prefer cron? Run `lapse check` instead. Before the first real alert, `lapse ping` sends a clearly labelled sample to every configured channel and reports which ones worked.

```bash
docker build -t lapse .
docker run -p 8787:8787 -v lapse-data:/data -v "$PWD/lapse.config.json:/app/lapse.config.json:ro" \
  -e LAPSE_ADMIN_TOKEN -e SLACK_WEBHOOK_URL lapse
```

### Deploy to a host

One-page guides, with config files at the repository root: [Fly.io](docs/deploy/fly.md) (`fly.toml`), [Render](docs/deploy/render.md) (`render.yaml`) and [Railway](docs/deploy/railway.md) (`railway.json`). Without a mounted config file, the image uses [`deploy/lapse.config.json`](deploy/lapse.config.json), which reads `LAPSE_PROJECT_ID`, `LAPSE_WRITE_KEY`, `LAPSE_ADMIN_TOKEN`, `LAPSE_PUBLIC_URL` and `SLACK_WEBHOOK_URL` from the environment and keeps the database in `/data`. lapse listens on `LAPSE_PORT`, else `PORT`, else the config's `port`. `scripts/deploy-smoke.sh` runs the image the way each host does (its port, a root-owned volume, a restart) and CI runs it on every change.

Configuration is one JSON file; any value starting with `$` is read from the environment. Days are UTC unless a project sets `"timezone": "America/New_York"` (any IANA name), so a day rolls over at your users' local midnight; see [docs/metrics.md](docs/metrics.md#activity). See [docs/alerts.md](docs/alerts.md) for Slack, Microsoft Teams, Discord, email (Resend), SMS (Twilio) and webhook setup. For holidays and planned downtime, add `"quietPeriods": [{ "from": "2026-12-24", "to": "2027-01-01", "reason": "Holidays" }]` at the top level or on a project: no alert fires for a week that touches one, and those weeks are left out of later baselines; see [docs/alerts.md](docs/alerts.md#quiet-periods). For an alert you have read and are acting on, `lapse snooze account_drop --key kestrel --until 2027-01-15` holds that one back and shows the snooze on the dashboard; see [docs/alerts.md](docs/alerts.md#snoozing-a-rule).

### Back up and restore

The database is one SQLite file. `lapse backup lapse-$(date +%F).db` writes a consistent snapshot of it with SQLite's `VACUUM INTO`, which is safe while `serve` is running and ingesting; copying the file by hand while it is open is not, since activity sits in the write-ahead log until a checkpoint. `lapse restore <file>` replaces everything in the configured database with the snapshot in one transaction, after checking that the file is a SQLite database with lapse's tables. When the database already holds data, `restore` refuses unless you pass `--replace`. Put `backup` in cron next to `check`; a snapshot of a year of a 10,000-user product is a few megabytes.

## What it watches

| Alert | Fires when | Default |
|---|---|---|
| Stickiness fell | This week's stickiness is ≥ 3 points below the 8-week average **and** ≥ 2 standard deviations below it | needs ≥ 30 monthly actives |
| Regular users went quiet | More users who came ≥ 2 days a week stopped entirely than usual: ≥ 1.5× the 4-week norm and ≥ 3.5 Poisson SDs above it | ≥ 5 users |
| Regular users are slipping | More users than usual who came ≥ 3 days a week came at most half as often, without stopping: ≥ 1.5× the 4-week norm and ≥ 4 Poisson SDs above it | ≥ 5 users |
| New users stopped returning | Week-1 retention of the latest full signup cohort is ≥ 8 points below the 4 before it, significant at z ≤ −2.5 | cohorts ≥ 20 |
| An account pulled back | An account's weekly actives fell ≥ 40% against its 4-week average, by more than 2 Poisson SDs | ≥ 5 weekly actives |

Alerts are not repeated for 7 days unless a warning becomes critical. Every threshold is configurable. Definitions and reasoning: [docs/metrics.md](docs/metrics.md).

## How often is it wrong?

`npm run bench` runs the rules on 20 synthetic products, 6 healthy weeks each, and on the same products with an injected regression:

| Rule | False alarms on healthy weeks | Caught when the incident is present |
|---|---|---|
| `stickiness_drop` | 0 of 120 (0.0%) | 20 of 20 |
| `users_gone_quiet` | 2 of 120 (1.7%) | 20 of 20 |
| `users_slipping` | 0 of 120 (0.0%) | 19 of 20 |
| `new_user_retention_drop` | 1 of 120 (0.8%) | 14 of 20 |
| `account_drop` | 2 of 120 (1.7%) | 20 of 20 |

115 of 120 healthy weeks sent nothing at all. The retention rule misses 6 of 20 because a 70-person cohort is small: lapse would rather say nothing than page you on noise. Synthetic data flatters any detector; [docs/accuracy.md](docs/accuracy.md) covers what this benchmark does and does not show.

## What lapse stores

For each user: an id you choose, the days they were active, and optionally an account, a plan and the names of features used on each day. Nothing else. No page views, no properties, no IP addresses, no cookies set by lapse. Use an opaque id if you would rather not store emails. To honour a deletion request, run `lapse forget <user_id>` or call `DELETE /v1/projects/<project>/users/<user_id>` with the admin token; every row for that user is removed.

## Not in scope

Funnels, session replay, heatmaps, feature flags, experiments. Use PostHog or FullStory for those; lapse is the morning message that tells you to go look.

## Development

```bash
npm install
npm test            # vitest
npm run typecheck
npm run bench       # accuracy on synthetic products
```

Releases are published to npm from `v*` tags; see [docs/releasing.md](docs/releasing.md).

The code is small on purpose: [`metrics.ts`](src/metrics.ts) (pure functions), [`detect.ts`](src/detect.ts) (rules), [`check.ts`](src/check.ts) (dedupe and delivery), [`server.ts`](src/server.ts) (HTTP on `node:http`), [`dashboard.ts`](src/dashboard.ts) (server-rendered HTML). Planned work is in [`.github/BACKLOG.md`](.github/BACKLOG.md).

## Website

The landing page and live demo live in [`site/`](site/). The demo bundles the real modules from `src/` (seed, metrics, detect, summary, quiet periods and the alert renderers) into `site/lapse-demo.js` with esbuild, a dev dependency only, so nothing is re-implemented for the browser.

```bash
npm run site:build    # bundle src/ into site/lapse-demo.js
npm run site:serve    # build, then serve site/ at http://localhost:8080
npm run site:test     # check the bundle gives the same findings, summary and messages as the library
```

Netlify deploys it from [`netlify.toml`](netlify.toml): base directory empty (repo root), build command `npm ci && npm run site:build`, publish directory `site`. Builds are skipped when nothing under `site/`, `src/` or the package files changed. The page makes no third-party requests; fonts are self-hosted.

## License

MIT

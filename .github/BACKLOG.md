# Backlog

One pull request per item, in order. Each one ships with tests, docs and a CHANGELOG entry, and keeps runtime dependencies at zero. Changes to rules include the `npm run bench` table before and after.

## v0.2.0: Trust and reach

- [x] 01 privacy/delete-user: `DELETE /v1/projects/:id/users/:userId` (admin) and `lapse forget <userId>`, removing every row for that user; document it in the README privacy section.
- [x] 02 time/timezone: optional project `timezone` (IANA name) so days roll over at local midnight; tests across a DST change.
- [x] 03 rules/slipping: an alert for regular users who are slipping but not gone, with its own bench row; dashboard section.
- [x] 04 rules/quiet-periods: `quietPeriods` in config (date ranges) that suppress alerts and are excluded from baselines, for holidays and planned downtime.
- [x] 05 channels/teams-discord: Microsoft Teams and Discord webhook presets with their native card formats.
- [x] 06 ingest/rate-limit: per-write-key token bucket on `/v1/track` with a 429 and `retry-after`.
- [x] 07 dashboard/segments: filter the dashboard by plan; the URL keeps the filter.
- [x] 08 metrics/features: optional `feature` field on events; per-feature reach (share of monthly actives) and stickiness on the dashboard.
- [x] 09 deploy/guides: one-page deploy guides and config files for Fly.io, Render and Railway, each tested end to end.
- [x] 10 dashboard/retention-curve: average retention curve across cohorts with the latest cohort overlaid.
- [x] 11 ci/npm-publish: release workflow that publishes `@svdesilva/lapse` with npm trusted publishing on `v*` tags, gated on a repository variable.
- [ ] 12 release/v0.2.0: version bump, CHANGELOG, release notes in docs/releases/v0.2.0.md.

## Extras

Shipped beyond the numbered items, same rules: tests, docs, a CHANGELOG entry and zero runtime dependencies.

- [x] export/csv: `lapse export` and `GET /v1/projects/:id/export.csv` (admin) with one row per day of `dau`, `avg_dau_7d`, `wau`, `mau`, `stickiness` and `new_users`, narrowable by plan.
- [x] dashboard/wau-mau: WAU/MAU (`wauMau`) on every stickiness point in the API and a stat row under the dashboard headline with daily average, weekly and monthly actives and weekly ÷ monthly, each against the week before.
- [x] cli/ping: `lapse ping [--channel x]` sends a labelled sample alert to every configured channel and reports which ones worked, without recording anything.
Shipped beyond the numbered items, same rules: tests, docs, a CHANGELOG entry and zero runtime dependencies each.

- [x] alerts/evidence: every finding carries the observed value, baseline and window, z-score and the thresholds it cleared by config name; rendered under the detail on each channel and as JSON on the webhook.
- [x] ops/backup-restore: `lapse backup <file>` (a `VACUUM INTO` snapshot, safe while serving) and `lapse restore <file>` (one transaction, file checked first, `--replace` to overwrite data).
- [x] alerts/snooze: `lapse snooze <rule> --until <date> [--key <key>]` and `unsnooze`; held findings reported by `check`, shown on the dashboard, and sent as new when the snooze ends.

# Alert channels

Configure channels in `lapse.config.json`. Values that start with `$` come from the environment. With no channel configured, lapse prints alerts to the console.

```json
{
  "projects": [{ "id": "my-app", "name": "My app", "writeKey": "wk_...", "timezone": "Europe/Berlin" }],
  "publicUrl": "https://lapse.example.com",
  "adminToken": "$LAPSE_ADMIN_TOKEN",
  "schedule": { "hourUtc": 14, "digestWeekday": 1, "cooldownDays": 7 },
  "thresholds": { "stickinessDropPts": 3 },
  "quietPeriods": [{ "from": "2026-12-24", "to": "2027-01-01", "reason": "Holidays" }],
  "ingestPerMinute": 600,
  "channels": {
    "slack":   { "webhookUrl": "$SLACK_WEBHOOK_URL" },
    "teams":   { "webhookUrl": "$TEAMS_WEBHOOK_URL" },
    "discord": { "webhookUrl": "$DISCORD_WEBHOOK_URL", "username": "lapse" },
    "email":   { "apiKey": "$RESEND_API_KEY", "from": "lapse <alerts@example.com>", "to": ["you@example.com"] },
    "sms":     { "accountSid": "$TWILIO_ACCOUNT_SID", "authToken": "$TWILIO_AUTH_TOKEN", "from": "+15550001111", "to": ["+15552223333"] },
    "webhook": { "url": "https://example.com/hooks/lapse", "secret": "$LAPSE_WEBHOOK_SECRET" }
  }
}
```

## Slack

Create an app at api.slack.com/apps, turn on **Incoming Webhooks**, add one to the channel you want, and put the URL in `SLACK_WEBHOOK_URL`. Messages use Block Kit with the top five people per finding and a link to the dashboard.

## Microsoft Teams

In the Teams channel, open **Workflows** and add the template **Post to a channel when a webhook request is received**, then put the URL it gives you in `TEAMS_WEBHOOK_URL`. lapse posts an [Adaptive Card](https://adaptivecards.io) (version 1.4): the subject, one block per finding coloured by severity, the top five people as a fact list, and an **Open the dashboard** button when `publicUrl` is set.

## Discord

In **Server Settings → Integrations → Webhooks**, create a webhook for the channel and put its URL in `DISCORD_WEBHOOK_URL`. `username` is optional and overrides the webhook's display name. lapse posts one embed per finding (red for critical, amber for warnings) with the top five people and a link to the dashboard, never pings anyone (`allowed_mentions` is empty), and stays within Discord's limits of 10 embeds and 6000 characters, noting in the footer how many findings were left out.

## Email

lapse sends through [Resend](https://resend.com)'s HTTP API, so there is no SMTP server to run. Verify a sending domain there, create an API key and set `RESEND_API_KEY`. Each message carries an HTML and a plain-text part.

## SMS

lapse sends through Twilio's Messages API. By default it only texts when at least one finding is **critical**; set `"criticalOnly": false` to text every alert. Each text is one line, at most 300 characters, with the dashboard link.

## Webhook

lapse POSTs JSON with `project`, `name`, `day`, `subject`, `headline`, `findings` and `url`, with `Authorization: Bearer <secret>` when `secret` is set. Use it for PagerDuty or your own automation; Teams and Discord have their own presets above.

## Check a channel before you need it

```console
$ lapse ping
slack: ok
email: failed: POST api.resend.com failed with 401: {"message":"API key is invalid"}
```

`lapse ping` sends one sample message, titled "Test alert from lapse ping" and carrying both a critical and a warning finding, a list of people and the dashboard link, to every configured channel, then exits 1 if any of them failed. Nothing is recorded, so it never affects cooldowns. `--channel slack` pings one channel; `-p <id>` picks the project whose name and time zone the sample uses. SMS gets the sample too, since the critical finding passes `criticalOnly`.

## What every alert carries

Under its detail, each finding shows the evidence the rule fired on, in one line:

```
[critical] Stickiness fell to 31% (−5.2 pts)
On a typical day last week 31% of this month's 1,240 users came back, against 36% on average over the previous 8 weeks, 2.6 standard deviations below normal.
Evidence: 31% this week, 36% over the previous 8 weeks, z −2.6; thresholds minMau 30, stickinessDropPts 3, stickinessZ 2
```

That is what was measured, what it was compared with and over what window, the distance between them in standard deviations, and the thresholds the finding had to clear, named by their `thresholds` config key so tuning starts from the alert itself. Slack, Teams and Discord show the line in small type; email in grey; SMS leaves it out. The webhook carries the same as JSON on each finding:

```json
"evidence": {
  "unit": "share", "observed": 0.31, "period": "this week",
  "baseline": 0.36, "window": "the previous 8 weeks", "z": -2.6,
  "thresholds": { "minMau": 30, "stickinessDropPts": 3, "stickinessZ": 2 }
}
```

`unit` is `share` for ratios (0.31 is 31%) and `count` for people. `z` is signed (negative for a fall, positive for more people than usual) and `null` when the baseline had no spread to measure against. The windows are the ones in [metrics](metrics.md): 8 weeks for stickiness, the previous 4 weeks for users gone quiet or slipping (fewer when some touch a quiet period), the cohorts before for retention, and each account's four-week average.

## When messages go out

- Every day at `schedule.hourUtc`, lapse checks the week ending yesterday (in the project's `timezone`, UTC by default) and sends **new** findings. The same rule and key is not repeated for `cooldownDays` unless a warning becomes critical.
- On `schedule.digestWeekday` (default Monday; `null` turns it off) the message also carries the weekly summary, even when there are no findings.
- If one channel fails, the others still deliver and the failure is logged; the finding is recorded as sent so a broken webhook does not cause a daily flood elsewhere.

## Quiet periods

Holidays, planned downtime and launches you expect to dip usage would otherwise read as a regression, and then make the weeks after look normal by comparison. List them as `quietPeriods`, date ranges in the project's time zone (`from` and `to` inclusive, at most 62 days each). Top-level periods apply to every project; a project can add its own under `projects[].quietPeriods`.

- **No alerts** for a week that touches a quiet period. `lapse check` says which period held them back. The weekly digest still goes out.
- **Left out of baselines.** Weeks that touch a quiet period are skipped when later weeks are compared with "usual": the stickiness baseline, the usual count of users going quiet or slipping, each account's four-week average and the cohorts behind the retention rule. Quiet days are also left out of each user's habit, which is scaled to the days that remain.

Users who stopped coming during a quiet period show up as gone quiet in the first week after it, so expect that rule to be a little more eager then. `npm run bench` measures the effect of a holiday week; see [accuracy](accuracy.md#quiet-periods).

## Snoozing a rule

Quiet periods are for days you know in advance will be slow. A snooze is for an alert you have already read and are acting on: the account whose renewal you are negotiating, the week a migration pushes regulars off the product. It holds one rule back until a day you name, without touching the baselines.

```console
$ lapse snooze account_drop --key kestrel --until 2027-01-15 --reason "Renewal talks"
Snoozed account_drop for kestrel in my-app until 2027-01-15.
$ lapse snooze users_gone_quiet --until 2027-01-05 --reason Migration
$ lapse snooze
account_drop kestrel  until 2027-01-15  Renewal talks
users_gone_quiet  until 2027-01-05  Migration
$ lapse unsnooze account_drop --key kestrel
```

- `--key` names one finding, such as an account id for `account_drop`; without it the snooze covers every key of the rule. Rules: `stickiness_drop`, `users_gone_quiet`, `users_slipping`, `new_user_retention_drop`, `account_drop`. `-p` picks the project.
- A snooze lasts at most 90 days, so a forgotten one cannot silence a rule for good. Snoozing the same rule and key again replaces the earlier snooze.
- The rule still runs. `lapse check` reports held findings (`5 findings, 3 new, 2 snoozed`) and `--dry-run` marks each with its snooze; the dashboard lists the snoozes in force under the alerts. Nothing held is recorded as sent, so when the snooze ends the finding goes out as new rather than waiting for the cooldown.

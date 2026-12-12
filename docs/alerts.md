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
    "email":   { "apiKey": "$RESEND_API_KEY", "from": "lapse <alerts@example.com>", "to": ["you@example.com"] },
    "sms":     { "accountSid": "$TWILIO_ACCOUNT_SID", "authToken": "$TWILIO_AUTH_TOKEN", "from": "+15550001111", "to": ["+15552223333"] },
    "webhook": { "url": "https://example.com/hooks/lapse", "secret": "$LAPSE_WEBHOOK_SECRET" }
  }
}
```

## Slack

Create an app at api.slack.com/apps, turn on **Incoming Webhooks**, add one to the channel you want, and put the URL in `SLACK_WEBHOOK_URL`. Messages use Block Kit with the top five people per finding and a link to the dashboard.

## Email

lapse sends through [Resend](https://resend.com)'s HTTP API, so there is no SMTP server to run. Verify a sending domain there, create an API key and set `RESEND_API_KEY`. Each message carries an HTML and a plain-text part.

## SMS

lapse sends through Twilio's Messages API. By default it only texts when at least one finding is **critical**; set `"criticalOnly": false` to text every alert. Each text is one line, at most 300 characters, with the dashboard link.

## Webhook

lapse POSTs JSON with `project`, `name`, `day`, `subject`, `headline`, `findings` and `url`, with `Authorization: Bearer <secret>` when `secret` is set. Use it for PagerDuty, Discord, Teams or your own automation.

## When messages go out

- Every day at `schedule.hourUtc`, lapse checks the week ending yesterday (in the project's `timezone`, UTC by default) and sends **new** findings. The same rule and key is not repeated for `cooldownDays` unless a warning becomes critical.
- On `schedule.digestWeekday` (default Monday; `null` turns it off) the message also carries the weekly summary, even when there are no findings.
- If one channel fails, the others still deliver and the failure is logged; the finding is recorded as sent so a broken webhook does not cause a daily flood elsewhere.

## Quiet periods

Holidays, planned downtime and launches you expect to dip usage would otherwise read as a regression, and then make the weeks after look normal by comparison. List them as `quietPeriods`, date ranges in the project's time zone (`from` and `to` inclusive, at most 62 days each). Top-level periods apply to every project; a project can add its own under `projects[].quietPeriods`.

- **No alerts** for a week that touches a quiet period. `lapse check` says which period held them back. The weekly digest still goes out.
- **Left out of baselines.** Weeks that touch a quiet period are skipped when later weeks are compared with "usual": the stickiness baseline, the usual count of users going quiet or slipping, each account's four-week average and the cohorts behind the retention rule. Quiet days are also left out of each user's habit, which is scaled to the days that remain.

Users who stopped coming during a quiet period show up as gone quiet in the first week after it, so expect that rule to be a little more eager then. `npm run bench` measures the effect of a holiday week; see [accuracy](accuracy.md#quiet-periods).

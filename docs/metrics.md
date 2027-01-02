# How lapse measures

Everything lapse reports comes from one fact per user per day: were they active? This page defines each number and explains the choices behind it.

## Activity

A user is **active** on a day if lapse received at least one event for them that day. Days are UTC unless the project sets `timezone` to an IANA name such as `America/Lima`; then an event lands on its local date, days roll over at local midnight, and a DST change makes one day 23 or 25 hours long rather than splitting or merging days. The daily check still runs at `schedule.hourUtc` and covers the last complete local day.

Days are stored as dates, so changing `timezone` applies to new events only; days already recorded keep the date they were given. `lapse import` takes dates as written in the CSV. The browser snippet sends one event per signed-in user per day; the API accepts as many as you like and keeps one row. lapse does not know what users did, only that they showed up.

All checks cover the week ending **yesterday**, the last complete day.

The numbers below are available per day as CSV, through `lapse export --days 90` or `GET /v1/projects/<project>/export.csv?days=90` (admin token, `plan=` to narrow): `day`, `dau`, `avg_dau_7d`, `wau`, `mau`, `stickiness` and `new_users` (users whose first day it was). Each row is computed from the same per-user-day rows as the dashboard, with a full 28-day window behind it, so a spreadsheet and the dashboard never disagree.

## Stickiness

```
stickiness = (average daily actives over the last 7 days) / (users active in the last 28 days)
```

Read it as: *on a typical day last week, what share of this month's users came back?*

- **28 days, not 30 or a calendar month.** Every 28-day window holds four of each weekday, so weekend dips do not move the ratio when a month has five Saturdays.
- **Average DAU over 7 days, not yesterday's DAU.** A single day is noisy and depends on the weekday.
- A product people use daily sits near 50%+. Weekly-habit tools often sit between 15% and 30%. The level matters less than the change; lapse alerts on change.

**Weekly ÷ monthly** (WAU/MAU) is the same question asked of a week: of this month's users, what share came at least once in the last 7 days? For a tool people open weekly, such as a reporting or payroll app, daily stickiness is low by nature and this is the number to watch. The dashboard shows daily average, weekly and monthly actives and the weekly ÷ monthly ratio under the headline, each with the week before for scale; the API returns it as `wauMau` on every stickiness point. It is informational: no alert rule uses it.

## Regular users and drift

Each user who has been around for at least five weeks has a **habit**: the average number of active days per week over the four weeks before the last one. Their **recent** count is active days in the last 7.

- **Gone quiet:** habit ≥ 2 days a week, recent = 0.
- **Slipping:** habit ≥ 3 days a week, recent ≤ half the habit, but not zero.

Some users go quiet every week (holidays, churn that would have happened anyway), so lapse compares this week's count with the average of the previous four weeks. Both groups have their own alert (`users_gone_quiet` and `users_slipping`) with the same shape of test: at least a minimum count, at least `ratio` times the usual count, and at least `z` Poisson standard deviations above it.

Slipping users are worth a separate alert because they are still showing up: a nudge, a fix or a call can still reach them, where gone-quiet users have already left.

## Accounts

If you pass `accountId`, lapse counts each account's weekly active users and compares the latest week with the average of the previous four. Small accounts wobble, so a fall only counts when it is larger than `accountZ` × √baseline users, the Poisson noise you would expect at that size.

## New-user retention

Users are grouped by the week they first appeared. **Week-k retention** is the share of the cohort active in days `[first + 7k, first + 7k + 6]`, counted from each user's own first day so Sunday and Monday signups are measured the same way. A week is only reported once it has finished for every member.

The alert compares week-1 retention of the latest complete cohort with the previous four, using a two-proportion z-test against the pooled earlier cohorts.

The dashboard draws the **average retention curve**: for each week k, the share of earlier signups active in week k, pooled across every cohort that has finished that week and weighted by cohort size, starting from 100% at signup. The newest cohort with a finished week 1 is drawn over it and left out of the average, so you can see at a glance whether the latest signups are holding up. Later points pool fewer cohorts (week 6 often only one), so read the tail with care. `GET /v1/projects/:id/summary` returns the same numbers as `retentionCurve`.

## Features

Events can name a `feature` (up to 60 characters). lapse keeps one row per user per feature per day, alongside the active day, and reports for each feature:

- **Reach:** users who used the feature in the last 28 days divided by MAU. "What share of this month's users touched it?" A feature with low reach is unknown or unneeded; a filter by plan shows whether that holds across plans.
- **Stickiness:** the feature's average daily users over the last 7 days divided by its 28-day users, the same shape as product stickiness. High reach with low stickiness is something people try once; low reach with high stickiness is a habit for a few.

Features are listed widest reach first on the dashboard and in `GET /v1/projects/:id/summary` (`features`). No alert reads them yet. Keep names to a stable, small set (`export`, `invite`, `search`), not ids or free text.

## Why these statistics

Each rule asks two questions: is the change **big enough to matter** (a floor in points or users) and is it **unusual for this product** (a standard-deviation or significance test against its own history)? Both must be true. The first stops alerts on statistically real but trivial shifts in large products; the second stops alerts on noise in small ones.

Known limitations:

- Weekly stickiness values overlap (each uses 28 days), so they are autocorrelated and the standard deviation is optimistic. The points floor guards against this.
- Counts of quiet users are overdispersed relative to Poisson, which is why the default `quietZ` is 3.5 rather than 2. Slipping counts scatter more again (a user can slip and recover in alternate weeks), so the default `slipZ` is 4: at 3.5 the benchmark showed 2 false alarms in 120 healthy weeks, at 4 none, with the same detection.
- Seasonality longer than a week (end of quarter, holidays) will trigger alerts. Raise thresholds or set `cooldownDays` around known breaks.

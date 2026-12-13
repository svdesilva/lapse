# Accuracy

`npm run bench` measures two things on synthetic products:

1. **False alarms:** run every rule on 6 consecutive healthy weeks of 20 products (120 product-weeks) and count alerts.
2. **Detection:** inject the demo incident into the same 20 products and count which rules fire.

The incident is a regression in the last 7 days: Pro-plan users show up 70% less often, two large accounts almost stop, and signups from three weeks ago got a worse onboarding that halves their early engagement.

## Results (default thresholds)

| Rule | False alarms on healthy weeks | Caught when the incident is present |
|---|---|---|
| `stickiness_drop` | 0 of 120 (0.0%) | 20 of 20 |
| `users_gone_quiet` | 2 of 120 (1.7%) | 20 of 20 |
| `users_slipping` | 0 of 120 (0.0%) | 19 of 20 |
| `new_user_retention_drop` | 1 of 120 (0.8%) | 14 of 20 |
| `account_drop` | 2 of 120 (1.7%) | 20 of 20 |

115 of 120 healthy weeks sent no alert at all: about one false alarm every five months for a weekly reader.

## What this does and does not show

- The generator is simple: independent users, fixed weekly rhythm, constant churn. Real products have holidays, launches, marketing bursts and correlated behaviour inside accounts, all of which raise false alarms. Treat these numbers as an upper bound on quality.
- The incident is large. Smaller regressions will be caught later or not at all, which is the intended trade: lapse is tuned to be trusted when it speaks.
- The retention rule needs bigger cohorts. With ~70 signups a week, a 20-point drop is detected about two times in three.

## Quiet periods

The benchmark also gives the same 20 products a holiday week, the week before last, with usage at 15% of normal, and runs detection with and without that week listed in `quietPeriods`:

| | Without `quietPeriods` | With the holiday as a quiet period |
|---|---|---|
| Products alerted during the holiday week | 20 of 20 | 0 of 20 |
| Products alerted the healthy week after | 11 of 20 | 2 of 20 |
| Incident the week after caught by `stickiness_drop` | 0 of 20 | 20 of 20 |

Without it, every product alerts during the holiday, and the holiday then drags the baselines down so far that a real regression the week after goes unnoticed. The two alerts the week after with quiet periods are `users_gone_quiet`: people who stopped during the holiday and did not come back.

When you change a threshold, run the benchmark before and after and paste both tables in the pull request.

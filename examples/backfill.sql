-- Export the last 120 days of activity from your warehouse for `lapse import`.
-- Columns: user_id, date, account_id, plan. One row per user per active day.
SELECT
  user_id,
  CAST(event_time AS DATE) AS date,
  MAX(account_id) AS account_id,
  MAX(plan) AS plan
FROM events
WHERE event_time >= CURRENT_DATE - INTERVAL '120 days'
GROUP BY user_id, CAST(event_time AS DATE)
ORDER BY date;

# Deploy lapse on Railway

[`railway.json`](../../railway.json) tells Railway to build the repository's `Dockerfile`, run one replica, check `/healthz` and restart on failure. You add a volume and the variables. You need a Railway account and the [Railway CLI](https://docs.railway.com/guides/cli), or the dashboard.

## 1. Create the service

```bash
railway init                     # new project
railway up --detach              # first build; it fails to start until the variables exist
```

Or in the dashboard: **New project > Deploy from GitHub repo** and pick your fork.

## 2. Add a volume

In the service's settings, add a volume mounted at `/data` (with the CLI: `railway volume add --mount-path /data`). The database lives there; without it, every deploy starts empty.

## 3. Set the variables

```bash
railway variables \
  --set "LAPSE_PROJECT_ID=app" \
  --set "LAPSE_WRITE_KEY=wk_$(openssl rand -hex 12)" \
  --set "LAPSE_ADMIN_TOKEN=$(openssl rand -hex 16)" \
  --set "SLACK_WEBHOOK_URL=https://hooks.slack.com/services/..."
railway domain                   # prints the public domain, e.g. lapse-production.up.railway.app
railway variables --set "LAPSE_PUBLIC_URL=https://lapse-production.up.railway.app"
```

Railway injects `PORT`; lapse listens on it. Keep the admin token: it is the dashboard password.

## 4. Check it

```bash
railway up --detach
curl https://lapse-production.up.railway.app/healthz    # ok
```

Open the domain, sign in with any user name and the admin token, and copy the install snippet into your app.

## Notes

- **One replica.** SQLite on a volume cannot be shared, so keep `numReplicas` at 1.
- **Other alert channels.** Edit `deploy/lapse.config.json` (see [alerts](../alerts.md)), set the variables it names, and redeploy.
- **Backups.** Railway can back up volumes on a schedule from the volume's settings.

# Deploy lapse on Fly.io

One machine, one volume for the SQLite database, about five minutes. You need [`flyctl`](https://fly.io/docs/flyctl/install/) and a Fly.io account.

## 1. Configure

From a clone of this repository, pick an app name and set it in [`fly.toml`](../../fly.toml):

```toml
app = "lapse-yourteam"
```

The file builds the repository's `Dockerfile`, mounts the volume at `/data`, routes HTTPS to port 8787, checks `/healthz`, and keeps one machine running so the daily check fires. The image reads its configuration from environment variables through [`deploy/lapse.config.json`](../../deploy/lapse.config.json); `LAPSE_PROJECT_ID` is set to `app` in `fly.toml`, the rest are secrets.

## 2. Create the app, volume and secrets

```bash
fly launch --no-deploy --copy-config
fly volumes create lapse_data --size 1 --region iad    # same region as primary_region
fly secrets set \
  LAPSE_WRITE_KEY="wk_$(openssl rand -hex 12)" \
  LAPSE_ADMIN_TOKEN="$(openssl rand -hex 16)" \
  LAPSE_PUBLIC_URL="https://lapse-yourteam.fly.dev" \
  SLACK_WEBHOOK_URL="https://hooks.slack.com/services/..."
```

Keep the admin token: it is the dashboard password.

## 3. Deploy

```bash
fly deploy --ha=false
curl https://lapse-yourteam.fly.dev/healthz            # ok
```

`--ha=false` keeps it to one machine; SQLite on a volume cannot be shared between machines. Open `https://lapse-yourteam.fly.dev`, sign in with any user name and the admin token, and copy the install snippet into your app.

## Notes

- **Other alert channels.** Edit `deploy/lapse.config.json` (see [alerts](../alerts.md)) and add the secrets it names, then `fly deploy`.
- **Backups.** Fly takes daily volume snapshots; `fly volumes snapshots list` shows them.
- **Upgrades.** Pull this repository and `fly deploy`. The database stays on the volume.

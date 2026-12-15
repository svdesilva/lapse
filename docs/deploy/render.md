# Deploy lapse on Render

A Blueprint creates the web service, its disk and its secrets from [`render.yaml`](../../render.yaml). You need a Render account and a fork of this repository on GitHub or GitLab.

## 1. Create the Blueprint

In the Render dashboard choose **New > Blueprint**, connect your fork and confirm. Render reads `render.yaml`, which:

- builds the repository's `Dockerfile` as a web service with one instance on the `starter` plan (persistent disks need a paid instance type),
- attaches a 1 GB disk at `/data` for the SQLite database,
- sets `PORT=8787` and `LAPSE_PROJECT_ID=app`,
- generates `LAPSE_WRITE_KEY` and `LAPSE_ADMIN_TOKEN`,
- asks you for `LAPSE_PUBLIC_URL` and `SLACK_WEBHOOK_URL`,
- uses `/healthz` as the health check.

For `LAPSE_PUBLIC_URL`, enter the service URL Render shows, such as `https://lapse-xxxx.onrender.com`, or your custom domain. If you do not know it yet, enter a placeholder and correct it under **Environment** after the first deploy.

## 2. Check it

```bash
curl https://lapse-xxxx.onrender.com/healthz            # ok
```

Find the generated admin token under **Environment**, open the service URL, sign in with any user name and that token, and copy the install snippet into your app.

## Notes

- **One instance.** A service with a disk runs one instance, and Render stops the old instance before starting the new one, so a deploy has a few seconds of downtime.
- **Other alert channels.** Edit `deploy/lapse.config.json` (see [alerts](../alerts.md)), add the variables it names under **Environment**, and push.
- **Backups.** Render snapshots disks daily; restore them from the service's **Disks** page.

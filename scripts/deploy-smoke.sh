#!/usr/bin/env bash
# End-to-end check of the Docker image the way Fly.io, Render and Railway run it:
# the default config filled from environment variables, the port each host uses
# (Render: PORT from render.yaml; Railway: a PORT it injects; Fly: internal_port),
# and a /data volume owned by root, as hosted volumes are. For each host it waits for
# /healthz, sends an event with the write key, opens the dashboard with the admin
# token, restarts the container and confirms the event survived on the volume.
#
#   scripts/deploy-smoke.sh            # builds the image first
#   IMAGE=lapse scripts/deploy-smoke.sh
set -euo pipefail

IMAGE="${IMAGE:-lapse-deploy-smoke}"
[ "${IMAGE}" = "lapse-deploy-smoke" ] && docker build -q -t "$IMAGE" . >/dev/null

WRITE_KEY="wk_smoke_$(date +%s)"
ADMIN_TOKEN="smoke-admin-token"
pass=0
fail() { echo "FAIL  $1: $2" >&2; docker logs "$3" 2>&1 | tail -20 >&2; exit 1; }

wait_healthy() { # url container
  for _ in $(seq 1 40); do
    curl -fsS "$1/healthz" >/dev/null 2>&1 && return 0
    sleep 0.5
  done
  return 1
}

run_host() { # name container-port extra-env...
  local name="$1" cport="$2"; shift 2
  local data; data="$(mktemp -d)"
  chmod 755 "$data" # owned by the user running this script (root in CI), not by node
  [ "$(id -u)" = "0" ] || sudo chown root:root "$data"
  local c="lapse-smoke-$name"
  docker rm -f "$c" >/dev/null 2>&1 || true
  docker run -d --name "$c" -p "127.0.0.1::$cport" -v "$data:/data" \
    -e LAPSE_PROJECT_ID=app -e LAPSE_WRITE_KEY="$WRITE_KEY" -e LAPSE_ADMIN_TOKEN="$ADMIN_TOKEN" \
    -e LAPSE_PUBLIC_URL="https://lapse-$name.example.com" -e SLACK_WEBHOOK_URL="https://hooks.example.com/smoke" \
    "$@" "$IMAGE" >/dev/null
  local url="http://$(docker port "$c" "$cport/tcp" | head -1)"
  wait_healthy "$url" || fail "$name" "never became healthy on $cport" "$c"

  local tracked
  tracked="$(curl -fsS -X POST "$url/v1/track" -H "authorization: Bearer $WRITE_KEY" -H 'content-type: application/json' \
    -d '{"events":[{"userId":"u_smoke","accountId":"acme","plan":"Pro"}]}')" || fail "$name" "track failed" "$c"
  local unauth; unauth="$(curl -s -o /dev/null -w '%{http_code}' "$url/p/app")"
  [ "$unauth" = "401" ] || fail "$name" "dashboard without a token answered $unauth" "$c"
  curl -fsS -u "admin:$ADMIN_TOKEN" "$url/p/app" | grep -q "https://lapse-$name.example.com" || fail "$name" "dashboard did not render with publicUrl" "$c"

  docker restart "$c" >/dev/null
  url="http://$(docker port "$c" "$cport/tcp" | head -1)"
  wait_healthy "$url" || fail "$name" "not healthy after restart" "$c"
  curl -fsS -u "admin:$ADMIN_TOKEN" -X DELETE "$url/v1/projects/app/users/u_smoke" | grep -q '"removed":true' \
    || fail "$name" "the tracked user did not survive a restart" "$c"
  ps_user="$(docker exec "$c" sh -c 'stat -c %U /proc/1')"
  [ "$ps_user" = "node" ] || fail "$name" "lapse runs as $ps_user, not node" "$c"

  docker rm -f "$c" >/dev/null
  rm -rf "$data" 2>/dev/null || sudo rm -rf "$data"
  echo "pass  $name: healthy on $cport, ingest ($tracked), dashboard, data kept across a restart, runs as node"
  pass=$((pass + 1))
}

run_host fly 8787                       # fly.toml: internal_port 8787, no PORT
run_host render 8787 -e PORT=8787       # render.yaml sets PORT
run_host railway 7311 -e PORT=7311      # Railway injects its own PORT
echo "$pass of 3 hosts passed"

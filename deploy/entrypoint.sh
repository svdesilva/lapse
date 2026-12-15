#!/bin/sh
# Hosted volumes (Fly.io volumes, Render disks, Railway volumes) are mounted owned by
# root, so the unprivileged node user could not create the database. When started as
# root, make the database directory writable for node, then drop privileges.
set -e
if [ "$(id -u)" = "0" ]; then
  dir=$(dirname "${LAPSE_DATABASE:-/data/lapse.db}")
  mkdir -p "$dir"
  chown node:node "$dir"
  exec setpriv --reuid=node --regid=node --init-groups -- "$@"
fi
exec "$@"

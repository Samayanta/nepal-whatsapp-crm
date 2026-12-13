#!/usr/bin/env bash
# Upgrade the CRM to the latest commit (P6-05).
#
# What it does, in order:
#   1. git pull (ff-only — refuses to clobber local changes)
#   2. npm ci
#   3. supabase db push (applies any NEW migrations, idempotent)
#   4. docker compose build + restart (or prints the non-Docker path)
#
# The Baileys session lives in the database (whatsapp_session_creds),
# so a normal upgrade keeps the number paired — no re-scan.
#
# USAGE:
#   ./scripts/ops/upgrade.sh              # Docker install
#   ./scripts/ops/upgrade.sh --no-docker  # manual PM2/systemd install
set -euo pipefail

cd "$(dirname "$0")/../.."

echo "→ pulling latest (ff-only)"
git pull --ff-only

echo "→ installing dependencies"
npm ci

echo "→ applying new migrations (idempotent)"
if [[ -n "${SUPABASE_DB_URL:-}" ]]; then
  supabase db push --db-url "$SUPABASE_DB_URL"
else
  supabase db push
fi

if [[ "${1:-}" == "--no-docker" ]]; then
  echo "→ rebuild + restart the app and worker yourself, e.g.:"
  echo "    npm run build && pm2 restart crm-app crm-worker"
  exit 0
fi

echo "→ rebuilding and restarting containers"
docker compose --env-file .env.local up -d --build

echo "✓ upgrade complete. Verify:"
echo "  docker compose --env-file .env.local ps   # both services healthy"
echo "  curl http://localhost:3000/api/health"

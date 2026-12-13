#!/usr/bin/env bash
# Restore the CRM database from a backup made by backup.sh (P6-05).
#
# ⚠ DESTRUCTIVE: this REPLACES the current database contents. The
# app must be stopped first (docker compose down, or stop app+worker),
# and you must have a backup you verified you can lose the current
# state. There is no undo.
#
# PREREQS: psql (client only) and SUPABASE_DB_URL.
#
# USAGE:
#   docker compose --env-file .env.local down
#   SUPABASE_DB_URL="postgres://..." ./scripts/ops/restore.sh backups/db-20260101-000000.sql.gz
set -euo pipefail

cd "$(dirname "$0")/../.."

DUMP="${1:-}"
[[ -n "$DUMP" ]] || { echo "usage: $0 <backup-file.sql[.gz]>" >&2; exit 1; }
[[ -f "$DUMP" ]] || { echo "backup file not found: $DUMP" >&2; exit 1; }
[[ -n "${SUPABASE_DB_URL:-}" ]] || {
  echo "SUPABASE_DB_URL is required (Supabase → Project Settings → Database → URI)" >&2
  exit 1
}

echo "⚠ restoring $DUMP into the database — current data will be lost."
read -r -p "Type RESTORE to continue: " CONFIRM
[[ "$CONFIRM" == "RESTORE" ]] || { echo "aborted."; exit 1; }

case "$DUMP" in
  *.gz) gunzip -c "$DUMP" | psql "$SUPABASE_DB_URL" ;;
  *)    psql "$SUPABASE_DB_URL" -f "$DUMP" ;;
esac

echo "✓ restore complete. Restart the stack:"
echo "  docker compose --env-file .env.local up -d"

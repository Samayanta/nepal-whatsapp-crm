#!/usr/bin/env bash
# Backup the CRM database (P6-05).
#
# WHAT this captures: a full logical dump of the Supabase Postgres
# database — schema AND data (accounts, contacts, conversations,
# messages, pipelines, automations, audit logs, …).
#
# WHAT it does NOT capture: the Supabase storage bucket (mirrored
# WhatsApp media). For that, use Supabase Dashboard → Storage →
# export, or sync the bucket with rclone/aw-cli against the
# project's S3-compatible endpoint. Set a reminder — media is not
# recoverable from the DB dump.
#
# PREREQS: supabase CLI (https://supabase.com/docs/guides/cli) and
# either a logged-in session linked to the project, or SUPABASE_DB_URL
# set (Project Settings → Database → Connection string → URI).
#
# USAGE:
#   ./scripts/ops/backup.sh                    # dumps to ./backups/
#   SUPABASE_DB_URL="postgres://..." ./scripts/ops/backup.sh
set -euo pipefail

cd "$(dirname "$0")/../.."
mkdir -p backups

STAMP="$(date -u +%Y%m%d-%H%M%S)"
OUT="backups/db-${STAMP}.sql"

if [[ -n "${SUPABASE_DB_URL:-}" ]]; then
  echo "→ dumping database (SUPABASE_DB_URL) to ${OUT}"
  supabase db dump --db-url "$SUPABASE_DB_URL" -f "$OUT"
else
  # Falls back to the linked project (supabase link --project-ref …).
  echo "→ dumping database (linked project) to ${OUT}"
  supabase db dump -f "$OUT"
fi

gzip -f "$OUT"
echo "✓ backup complete: ${OUT}.gz"
echo "  Media bucket is NOT included — see the header comment."

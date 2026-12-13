# Admin guide (Owners & Admins)

## WhatsApp engine

Settings → WhatsApp is the engine control room:

- **Connect via QR code** — starts pairing (the QR lives ~60 s;
  click refresh and scan again if it expires).
- **Mirror inbound media** — copy WhatsApp media into your Supabase
  bucket (recommended: keeps message history self-contained).
- **Log out** — unlinks the device on the phone AND clears the
  session. **Reset** clears the session but keeps the phone's link —
  reset first when troubleshooting.
- The state card (connected / reconnects / last error) is written by
  the worker every ~30 s.

Security-relevant WhatsApp actions (pairing, logout, reset) are
recorded in `audit_logs` (migration 073), readable by Owners/Admins.

## Members

Settings → Members: create invitations (Owner/Admin), change roles,
remove members, transfer ownership (Owner). Every member shares one
account; agents never see other accounts.

## Account

Settings → Account renames the workspace (also offered as the first
onboarding step on the dashboard).

## API keys

Settings → API keys creates scoppable keys for the public REST API
(`/api/v1/*`). Keys are stored hashed — show the secret once.

## Operations

- Upgrade: `./scripts/ops/upgrade.sh`
- Backup/restore: `./scripts/ops/backup.sh` / `restore.sh`
- Logs: `docker compose logs -f app whatsapp-worker`
- The worker must be running for WhatsApp to work — check
  `docker compose ps` first when messages stall.

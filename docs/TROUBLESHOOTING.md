# Troubleshooting

## "WhatsApp is not connected" banner in the inbox

The worker writes the connection state every ~30 s. Work down:

1. Is the worker running? `docker compose ps` (or your PM2/systemd
   unit). The worker is a separate process — the app alone cannot
   send or receive.
2. Worker logs: `docker compose logs -f whatsapp-worker`. Look for
   `engine:start`, `status:state`, `connection.update`.
3. State stuck `error`? Settings → WhatsApp → **Reset**, then
   re-pair.
4. Still nothing: `WORKER_DEBUG=true` and reproduce (verbose Baileys
   protocol logging).

## QR code expired / "QR refs attempts ended"

The QR lives ~60 s and WhatsApp closes the pairing window after
~2 minutes. Click refresh and scan immediately. If the engine keeps
issuing QRs that never register, check the phone's internet and that
the number isn't already at its linked-device limit (remove old
devices: WhatsApp → Settings → Linked Devices).

## Messages send from the phone but never appear in the inbox

- The worker must be running (it owns the socket).
- Mirror-inbound-media on + a broken bucket? Media fetch failures
  log `mirror:failed` — check the bucket policy (migration 069).
- Was the number logged out remotely? Settings → WhatsApp shows the
  last state; re-pair if needed.

## Reconnect loop (state flapping connected/disconnected)

The phone must stay online — WhatsApp Web links drop when the phone
loses connectivity for long periods. If the phone is fine, collect
worker logs around a flap and check for ban indicators (401/403
closures). **Treat an actual ban as final for that number** — pair a
new one after Reset.

## `supabase db push` fails mid-migration

Migrations are idempotent — fix the cause (usually a
permission/extension issue printed by Postgres), re-run the push.

## After a restore, messages stopped

Restores replace the DB — including the `whatsapp_session_creds`
from the backup. If the phone side was unlinked since, re-pair
(Settings → WhatsApp → Reset, then Connect).

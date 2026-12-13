# Security notes

## Model

- **Auth**: Supabase Auth (email/password). Sessions are Supabase JWTs.
- **Tenancy**: one account per owner; every query is RLS-scoped on
  `account_id` via the caller's profile. The service-role key exists
  only in server-side code paths.
- **Worker isolation**: the WhatsApp worker's HTTP API (port 4000) is
  internal-only in Docker (never host-published) and requires the
  shared `WORKER_API_SECRET` bearer token on every call.
- **Rate limits**: every send/broadcast/react/public-API/admin route
  has a per-user (sometimes per-account/IP) budget — see
  `src/lib/rate-limit-core.ts` RATE_LIMITS.
- **Audit logs**: `audit_logs` (migration 073) is append-only — no
  INSERT/UPDATE/DELETE policy exists for authenticated users; inserts
  happen exclusively via the service role. Owners/Admins can read
  their account's trail.
- **API keys**: hashed (never stored plaintext), scoppable,
  revocable.
- **Secrets at rest**: WhatsApp session credentials are AES-256-GCM
  encrypted (`ENCRYPTION_KEY`); key rotation without re-pairing is
  supported (`.env.example` → ENCRYPTION_KEYS).

## The unofficial-integration risk (read this)

The WhatsApp connection uses the WhatsApp Web protocol. This means:

- it violates WhatsApp's ToS and the number can be banned;
- automation patterns (bulk sends to cold numbers) raise the risk
  sharply — warm up, message people who expect you;
- no SLA: if the protocol changes, an update is needed.

## Dependency posture

`npm audit --omit=dev` is clean at release. Baileys is MIT-licensed
open source — review it like any dependency that holds a session
credential.

## Reporting

Private repo — open an issue or contact the maintainer directly.

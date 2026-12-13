# Changelog

## 1.0.0 — 2026-12-13

First release of this fork (upstream: wacrm 0.8.0, MIT).

### The big change: WhatsApp Web engine

- **Removed**: the Meta Cloud API transport entirely (webhook, app
  secret verification, token storage, template sync, Meta send path).
- **Added**: a standalone **WhatsApp worker** (`npm run worker`) —
  Baileys WhatsApp Web engine with QR pairing, DB-persisted
  (encrypted) sessions, automatic reconnection, inbound mapping
  (contacts/conversations/messages/reactions/status), inbound media
  mirroring, and a bearer-guarded internal HTTP API (port 4000,
  never public).
- The app and worker share one Supabase and one alias vocabulary;
  the app calls the worker via the messaging adapter
  (`MESSAGING_PROVIDER=worker`).

### Onboarding & UX

- Setup checklist gains a **business-name step** with inline rename
  (P4-07); the inbox "not connected" banner links straight to
  WhatsApp settings.
- README rewritten with the mandatory unofficial-integration
  disclosure; the same warning ships inside the WhatsApp settings UI.

### Security

- `audit_logs` (migration 073): append-only trail of WhatsApp
  lifecycle, rename, membership and API-key actions; admin-readable,
  unforgeable from any user session.
- Rate limiting split into a Next-free core so the worker's inbound
  AI/flows path shares the same budgets.
- `npm audit --omit=dev`: 0 vulnerabilities at release.

### Operations

- Docker Stage W + `whatsapp-worker` compose service (internal-only,
  bearer-guarded healthcheck).
- `scripts/ops/backup.sh`, `restore.sh`, `upgrade.sh`.
- `npm run qr` — standalone pairing tool for a quick engine check
  without Supabase.
- INSTALLATION.md + docs set (user/admin/security/troubleshooting).

### Tests

1695+ unit/contract tests, engine fake-socket lifecycle coverage,
real-loopback worker HTTP contract tests; full gates green
(tsc, vitest, eslint, production build).

### Known limitations

- Unofficial protocol: ban risk, no SLA (see README disclosure).
- Single number per account (by design).
- Real-device acceptance (TEST G) is pending a live pairing on the
  production deployment.
- Playwright E2E suite not shipped; the test strategy is
  unit/contract + manual QA.

# Final release report — Nepal WhatsApp CRM 1.0.0

**Repo:** github.com/Samayanta/nepal-whatsapp-crm (private) ·
**Release:** 1.0.0, 2026-12-13 · **Upstream:** wacrm 0.8.0 (MIT)

## What was built (implemented and unit/contract-tested)

The fork replaces the Meta Cloud API transport with a self-run
**WhatsApp Web engine**:

- **Worker** (`worker/`): Baileys engine with QR pairing,
  encrypted DB-persisted sessions (`whatsapp_session_creds`),
  exponential-backoff reconnection, inbound mapping
  (contacts/conversations/messages/reactions/status), inbound-media
  mirroring to Supabase storage, per-account connection-state writer
  (heartbeat), and a bearer-guarded internal HTTP API on :4000.
- **App changes**: provider-neutral messaging adapter with
  `MESSAGING_PROVIDER=worker` default; all send paths (inbox,
  broadcasts, flows, automations, AI, public API, MCP) route through
  it. Meta webhook/token/template code deleted.
- **Onboarding** (P4-07): the dashboard setup checklist gained a
  business-name step with inline rename (PATCH /api/account was
  previously UI-orphaned); the inbox "not connected" banner links
  straight to WhatsApp settings.
- **Security** (P5): append-only `audit_logs` (migration 073) wired
  into pairing/logout/reset/rename; rate-limit core split Next-free
  so worker and app share budgets; worker isolated on the internal
  compose network; secret scan clean; `npm audit --omit=dev` = 0.
- **Ops** (P6): Docker Stage W + `whatsapp-worker` service,
  backup/restore/upgrade scripts, refreshed `.env.example` (dead
  META_APP_SECRET removed), INSTALLATION.md + docs set.
- **Disclosure** (P8-04): README section + in-product warning on the
  pairing card, both i18n'd across en/ko/pt/es.

## Automated verification (all green at release)

| Gate                | Result                                  |
| ------------------- | --------------------------------------- |
| `npx tsc --noEmit`  | clean                                   |
| `npm test` (vitest) | **160 files, 1705/1705 passed**         |
| `npm run lint`      | 0 errors (51 warnings)                  |
| `npm run build`     | exit 0 (with env, as Docker/CI provide) |

Coverage highlights: engine lifecycle over a fake socket, real
loopback HTTP contract tests against the worker's server, migration
invariant tests (incl. audit_logs), message-catalogue parity across
4 locales, rate-limit and audit unit tests, checklist static-markup
tests.

## Tested with a LIVE WhatsApp connection

The engine was run live from the development sandbox: full WhatsApp
Web websocket handshake, **six rotating QR codes issued by WhatsApp's
servers** (20 s apart), clean timeout close. This proves connectivity
and pairing UX end-to-end up to (but not including) a phone scan.

## Not tested (needs the operator)

- **Real-device pairing + message round-trip (TEST G)** — pending on
  the production deployment; the sandbox window for scanning
  expired. Run INSTALLATION.md steps 1-5 and pair.
- **Docker install** — the sandbox has no Docker daemon; Stage W and
  the compose file are syntax-reviewed, not built. First
  `docker compose --env-file .env.local up --build` on the VPS is
  the real test (documented in docs/docker.md).
- **Clean install → upgrade → session recovery** (TEST F) — use
  `scripts/ops/upgrade.sh` after the first pairing; sessions persist
  in the DB by design.

## Known limitations

1. **Unofficial protocol, ban risk** — the README disclosure is the
   contract with the user; no SLA exists.
2. Single WhatsApp number per account (by design).
3. Rate limiting is per-process (single-instance); a multi-instance
   deploy needs the Redis swap described in rate-limit-core.ts.
4. Playwright E2E not shipped; QA strategy = 1705 unit/contract
   tests + manual checklists in docs/.
5. Branding (product name/logo) is forked code, not env-configurable;
   locale defaults ARE configurable (`NEXT_PUBLIC_APP_LOCALE`).

## Blockers

None for the intended use (single-company self-hosted CRM).

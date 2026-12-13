# PROJECT_STATE — Nepal WhatsApp CRM

**Read this file first every session, then TASKS.md, DECISIONS.md, HANDOFF.md, TEST_RESULTS.md.**

---

## Current phase

**ALL PHASES 1-8 COMPLETE FOR RELEASE 1.0.0 (session 9) — remaining items are OPERATOR-side (Docker install, real-device pairing TEST G), tracked as unchecked in TASKS.md with NEEDS OPERATOR/PENDING notes.** Sessions 2–3
built the adapter seam (P2-01…P2-05); session 5 finished the phase:
P2-06 (transport-dead feature removal — template lifecycle, WABA
pairing, registration, phone health; templates are now LOCAL content
created APPROVED via POST /api/whatsapp/templates), P2-07 (config +
health read whatsapp_connection_state, mirror_inbound_media is the
only setting saved), P2-08 (ALL engine send paths — automations,
flows, broadcasts, public-API broadcast core — flow through
getMessagingAdapter), P2-09/P2-10 (env + i18n + docs purge).
All Phase 2 gates green; pushed as `14cf9d6`. Phase 3 session 5 landed
the worker core: pinned baileys@7.2.1 + qrcode, worker/ (second
entrypoint via node --experimental-strip-types + alias loader), DB-backed
encrypted AuthState, engine lifecycle (QR/backoff/terminal states),
connection-state writer, event→pipeline mapper (groups, media,
reactions, receipts), send adapter with dedup, internal HTTP API,
scheduler, graceful shutdown. Gates green (tsc clean, 174 files 1929/1929, lint 0 errors, build
exit 0). Session 6 added: quote/reply in the send adapter, engine
integration + server contract + app route tests (45 worker-side tests
total), the live QR pairing UI (scan screen + polling + logout/reset,
pair route mints the PNG data URL), the eslint src→worker import
guard and WORKER_* env documentation. Session 7 (this one) executed the full Phase 3 exit: MESSAGING_
PROVIDER default flipped to 'worker', the entire Meta transport
deleted (meta-api, MetaAdapter, webhook route, WABA/registration
helpers, typing indicator, CDN media proxy), migration 072 dropped
whatsapp_config + template Meta columns with the mirror setting
moved to whatsapp_connection_state, and every send path fail-fasts
on the worker-owned state row. Gates: tsc clean, 158 files
1695/1695, lint 0 errors, build green, grep gate clean.
**Next: PHASE 4** per TASKS.md P4-xx (CRM integration polish).

Milestone: every WhatsApp send in the product (composer, automations,
flows, broadcasts, public API, MCP) now goes through the
MessagingAdapter seam; the Meta transport is chosen by
MESSAGING_PROVIDER (default 'meta') and is the only remaining Meta
consumer besides the webhook inbound route, the media CDN proxy and
the AI typing indicator. Phase 3 replaces those with the Baileys
worker and deletes them at exit.

## Repository facts

- Upstream: https://github.com/ArnasDon/wacrm · MIT · Copyright (c) 2026 Arnas Donauskas
- Upstream HEAD imported: `a0b36ad` (main), version 0.8.0 (changelog 0.8.1 dated 2026-07-10)
- Our repo: `Samayanta/nepal-whatsapp-crm` (private) — local path `/home/z/my-project/nepal-whatsapp-crm`
- Remotes: `origin` = our private repo (push), `upstream` = ArnasDon/wacrm (fetch only, NEVER push)

## Completed (Phase 1 — session 2)

- docs/MESSAGING_ARCHITECTURE.md written and approved for implementation:
  adapter interface (no sendTemplate — templates resolve pre-adapter),
  normalized inbound events, worker topology (second entrypoint of the same
  package, D-018), DB-backed encrypted Baileys AuthState (D-019), media via
  storage refs with no public URLs (D-020), whatsapp_connection_state model
  (D-021), Meta feature fate table, file-level Phase 2/3/4 work lists,
  test strategy, risk register.
- Key re-sequencing decision D-017: decouple Meta behind the adapter first;
  delete Meta at Phase 3 exit after Baileys is proven (grep gates).
- Baileys candidate pin verified on npm registry: 7.2.1 (MIT).
- TASKS.md Phase 2/3 re-sequenced accordingly; DECISIONS D-017…D-021 added.
- No application code changed in Phase 1 (planning phase) — baseline
  verification from session 1 still stands.

## Completed (Phase 0)

- Workspace + tooling verified (git 2.47.3, Node 24.23.0, npm 11.21.3, rg; docker ABSENT in sandbox — see DECISIONS D-013)
- Upstream cloned; MIT license verified; no secrets tracked in git
- Architecture audited: Next.js 16.4.6 + React 19 + TS + Tailwind 4 + Supabase (auth/Postgres/realtime/storage), Vitest, MCP server, i18n (en/es/pt/ko), public API v1, Dockerfile + app-only compose
- Meta Cloud API dependency inventory complete (audit §5): ~80 files in src/lib/whatsapp (15.2k lines), 12 API routes under /api/whatsapp, 4 env vars, config UI, template machinery, automations meta-send, DB whatsapp_config/message_templates Meta columns
- CRM feature inventory complete (audit §6): all required features present incl. owner/admin/agent/viewer roles
- DB inventory complete (audit §7): 38 tables, 67 migrations, 5 storage buckets, RLS everywhere
- Baseline verification ALL GREEN: npm ci, lint (0 errors/39 warnings), typecheck, vitest 1996/1996, production build, npm audit 0 vulnerabilities
- Project memory files created (TASKS/DECISIONS/HANDOFF/TEST_RESULTS/CHANGELOG + this file)
- docs/PHASE0_BASELINE_AUDIT.md written
- Private repo created + baseline pushed

## Current status

- Application: Phase 2 complete — messaging seam live end-to-end,
  transport-dead Meta features removed, templates are local content.
- Working tree: clean after the Phase 2 close-out commit
- Branch: `main`
- All Phase 2 exit criteria met (lint 0 errors, typecheck clean,
  1892/1892 tests, production build green)

## Blockers

- **GitHub token exposure** — the token was pasted in chat; owner must rotate it after this session. Next session needs a fresh token to push.
- **Docker absent in sandbox** — deployment tests (TEST F) must run on a real VPS or a Docker-enabled environment in Phase 6.
- **Real WhatsApp account** — TEST G (real-device acceptance) is PENDING until one is available (policy D-012; do not fabricate).
- None of these block Phase 2.

## Next action

Start **PHASE 3** per TASKS.md P3-01…P3-14 and HANDOFF.md "Session 6
instructions". First task: P3-01 — pin `@whiskeysockets/baileys`
(candidate 7.2.1, verified on npm) + add `qrcode`; then the worker
skeleton (P3-02) as a second entrypoint of this same package.

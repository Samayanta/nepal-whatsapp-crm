# PROJECT_STATE — Nepal WhatsApp CRM

**Read this file first every session, then TASKS.md, DECISIONS.md, HANDOFF.md, TEST_RESULTS.md.**

---

## Current phase

**PHASE 5 — CRM integration above the frozen worker contract** (P5-01…P5-09).

**PHASE 4 IS COMPLETE AND VERIFIED (2026-12-17, session 13):** every
P4 task (01…14) executed with green gates at each step — final state
171 test files / 1872 tests, tsc 0, lint 0 errors (72 warnings), build
exit 0, grep gate 0 Meta source hits, scratch-DB fresh-install replay
verified, live smokes: real WhatsApp QR pairing flow end-to-end, the
app's send path riding the worker's HTTP /send (typed not_connected
when unpaired), and the mirror-toggle round-trip on its new home.

**Truth status (reconciled 2026-12-17, D-030):** Phase 0–4 genuinely
complete and verified. Partial Phase 6 work (P6-02 outbound budget,
P6-03 audit logs, partial P6-04 body validation) is in the tree, green,
and live in the DB (001–005 migrations applied, admin seeded).
**Phases 5, the rest of 6, then 7, 8, 9 are NOT done.**

The worker contract is FROZEN: src/lib/messaging/{types,adapter,
worker-client}.ts + the internal HTTP wire format documented in
worker-client.ts header. Phase 4 built the worker to that contract;
Phases 5+ build CRM features on top without modifying it.

Milestone: the restored tree is verified green again (npm ci / typecheck /
lint 0 errors 47 warnings / vitest 170 files 1871/1871 / build) — identical
to the recorded Phase 2 exit state.

Milestone: every outbound path (manual send core, automations,
flows, AI auto-reply, broadcasts + resume) and the inbound webhook
pipeline now run behind the MessagingAdapter seam; the UI reports
honest connection state from whatsapp_connection_state (empty until
Phase 3 pairs a worker). No Meta credentials can be created anymore
— the interim MetaAdapter serves existing rows until Phase 3 exit
deletes it (D-017).

## Repository facts

- Upstream: https://github.com/ArnasDon/wacrm · MIT · Copyright (c) 2026 Arnas Donauskas
- Upstream HEAD imported: `a0b36ad` (main), version 0.8.0 (changelog 0.8.1 dated 2026-07-10)
- Our repo: `Samayanta/nepal-whatsapp-crm` (private) — local path `/home/z/my-project/nepal-whatsapp-crm`
- Local stack runtime (sandbox): portable Postgres 17 + pgvector at `infra/postgres` (start with `bash scripts/start-postgres.sh` — idempotent; empty data-dir subdirs must be re-created after a sandbox recycle, see HANDOFF), app `.env` with `DATABASE_URL=postgres://crm@127.0.0.1:5432/crm`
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

- Phase 4 exit gate (2026-12-17): lint 0 errors / 72 warnings, tsc 0,
  vitest 171 files 1872/1872, build exit 0, grep gate 0 Meta hits,
  live smokes green (QR pairing, worker send, mirror toggle, P5-01
  real-DB inbound loop 12/12)
- P5-01 COMPLETE (2026-12-17, session 14): live-DB verification 12/12
  (scripts/p5-01-smoke.mts) + the webhook invariants re-covered on the
  worker path (39 tests, src/lib/messaging/inbound/pipeline.test.ts)
- Gates at P5-01 exit: tsc 0, lint 0 errors/98 warnings, 172 files
  1911/1911, build exit 0
- 20 transport-dead files deleted, ~700 i18n keys purged per locale,
  template lifecycle is local-only, health/config read connection state
- All Phase 2 exit criteria met

## Blockers

- **GitHub push pending** — the original token was exposed in chat; the
  owner confirmed it still works for this work and will rotate AFTER
  completion ("You can use the old github token. havent refreshed.").
  Push via the GitHub MCP tools (or export the token in the same bash
  call) once the local work is at a phase boundary; never store it.
- **Git history lost to sandbox recycles** — repo .git was wiped twice;
  history re-inited locally (the OUTER /home/z/my-project repo is the
  VCS of record — the nested nepal-whatsapp-crm/.git no longer exists;
  commit from the repo root).
- **Docker absent in sandbox** — deployment tests (TEST F) must run on a real VPS or a Docker-enabled environment in Phase 7.
- **Local PG available in sandbox** — portable Postgres 17 at infra/postgres;
  migrations 001–005 applied live, admin seeded.
- **Real WhatsApp account** — TEST G (real-device acceptance) is PENDING until one is available (policy D-012; do not fabricate).
- None of these block Phase 5.

## Next action

**P5-02** — outbound surfacing: the composer, flows, automations and AI
auto-reply all already send through MessagingAdapter; verify each
against the real worker (drive /api/whatsapp/send with the worker
booted; typed not_connected was proven at P4-11 — now exercise the
happy paths the unit suites mock). Then P5-03 (QR settings UI already
shipped at P4-10 — re-verify + polish), P5-04 (composer media
attach), P5-05 (broadcasts), P5-06 (public API + MCP compatibility),
P5-07 (onboarding), P5-08 (full CRM regression matrix), P5-09
(commit). Exit state at hand-off: 172 files / 1911 tests green, tsc
0, lint 0 errors, build exit 0. Cron-driven continuation sessions
follow TASKS.md in order; see HANDOFF.md "Session 14 record".

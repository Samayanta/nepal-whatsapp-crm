# PROJECT_STATE — Nepal WhatsApp CRM

**Read this file first every session, then TASKS.md, DECISIONS.md, HANDOFF.md, TEST_RESULTS.md.**

---

## Current phase

**PHASE 2 — IN PROGRESS, 5 of 12 tasks done** (sessions 2–3, 2026-12-12).
Done: P2-01 (adapter seam), P2-02/P2-03 (inbound pipeline extracted;
webhook route is now a thin Meta translation layer), P2-04 (send core
rewired through MessagingAdapter with interim MetaAdapter), P2-05
(migrations 070/071). Next: **P2-06/P2-07 — transport-dead feature
removal** per HANDOFF.md "Session 5 instructions".

Milestone: the two provider seams are now LIVE — both outbound
(send core → adapter) and inbound (webhook → pipeline) flow through
src/lib/messaging, with Meta still working behind them. Phase 3's
Baileys worker plugs into exactly these seams.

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

- Application: **untouched upstream code** — first code change happens in Phase 2
- Working tree: only new docs/memory files (committed)
- Branch: `main`
- All Phase 0 exit criteria met

## Blockers

- **GitHub token exposure** — the token was pasted in chat; owner must rotate it after this session. Next session needs a fresh token to push.
- **Docker absent in sandbox** — deployment tests (TEST F) must run on a real VPS or a Docker-enabled environment in Phase 6.
- **Real WhatsApp account** — TEST G (real-device acceptance) is PENDING until one is available (policy D-012; do not fabricate).
- None of these block Phase 2.

## Next action

Start **PHASE 2** per TASKS.md P2-01…P2-12 and HANDOFF.md "Session 3 instructions".
First task: P2-01 — create `src/lib/messaging/{types,adapter,worker-client}.ts`
(+ NoopAdapter) with unit tests, per MESSAGING_ARCHITECTURE.md §4–§5.

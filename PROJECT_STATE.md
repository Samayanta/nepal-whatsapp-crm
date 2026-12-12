# PROJECT_STATE — Nepal WhatsApp CRM

**Read this file first every session, then TASKS.md, DECISIONS.md, HANDOFF.md, TEST_RESULTS.md.**

---

## Current phase

**PHASE 0 — COMPLETE** (session 1, 2026-12-12). Next: **PHASE 1 — Architecture & implementation plan.**

## Repository facts

- Upstream: https://github.com/ArnasDon/wacrm · MIT · Copyright (c) 2026 Arnas Donauskas
- Upstream HEAD imported: `a0b36ad` (main), version 0.8.0 (changelog 0.8.1 dated 2026-07-10)
- Our repo: `Samayanta/nepal-whatsapp-crm` (private) — local path `/home/z/my-project/nepal-whatsapp-crm`
- Remotes: `origin` = our private repo (push), `upstream` = ArnasDon/wacrm (fetch only, NEVER push)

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
- None of these block Phase 1.

## Next action

Start **PHASE 1** per TASKS.md P1-01…P1-09 and HANDOFF.md "Session 2 instructions".

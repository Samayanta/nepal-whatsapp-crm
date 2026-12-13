# TEST_RESULTS — actual commands and results, per session

Policy (DECISIONS D-012/D-015): only real executed commands and real exit
codes are recorded here. Mocked tests are labeled "tested with mocks".
Real-device WhatsApp tests are recorded ONLY when a real WhatsApp account
was used; until then TEST G stays PENDING.

---

## Session 1 — Phase 0 baseline (2026-12-12)

Environment: sandbox (Linux), Node v24.23.0, npm 11.21.3, git 2.47.3,
upstream HEAD `a0b36ad`, version 0.8.0. Placeholder `.env.local` used for
build (gitignored; dummy Supabase/Meta values — no real credentials present).

| #   | Command                                                                    | Result | Notes                                                                                                                                                                            |
| --- | -------------------------------------------------------------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `git clone https://github.com/ArnasDon/wacrm.git`                          | PASS   | exit 0                                                                                                                                                                           |
| 2   | license check (`LICENSE`)                                                  | PASS   | MIT, Copyright (c) 2026 Arnas Donauskas                                                                                                                                          |
| 3   | tracked-secrets scan (`git ls-files \| rg -i '\.env\|secret\|credential'`) | PASS   | only `.env.example`, `mcp-server/.env.example`, rotation script/tests                                                                                                            |
| 4   | `npm ci --no-audit --no-fund`                                              | PASS   | 3 install scripts blocked by npm 11 (@parcel/watcher, @swc/core, unrs-resolver) — prebuilt fallbacks, suite unaffected                                                           |
| 5   | `npm run lint`                                                             | PASS   | exit 0 — 0 errors, 39 pre-existing warnings (upstream state)                                                                                                                     |
| 6   | `npm run typecheck` (`tsc --noEmit`)                                       | PASS   | exit 0, no errors                                                                                                                                                                |
| 7   | `npm test` (`vitest run`)                                                  | PASS   | **180 files, 1996/1996 tests passed**, 40.3s                                                                                                                                     |
| 8   | `npm run build` (`next build`)                                             | PASS   | exit 0; static + dynamic routes emitted (login, signup, inbox, contacts, pipelines, broadcasts, automations, flows, agents, settings, notifications, dashboard; api/health etc.) |
| 9   | `npm audit --omit=dev`                                                     | PASS   | 0 vulnerabilities                                                                                                                                                                |
| 10  | `npm audit` (incl. dev)                                                    | PASS   | 0 vulnerabilities                                                                                                                                                                |

Direct dependencies: 24 production, 12 dev (audit §9).

Upstream test infrastructure observed: Vitest 5 unit suite (180 files)
covering webhooks lib, whatsapp lib (meta-api, send-message, templates,
encryption, secret-rotation…), automations, flows, inbox, contacts, AI,
api/v1, api-keys, middleware, i18n, health route. **No Playwright/E2E yet** —
to be added in Phase 7 (TASKS P7-08).

Baseline conclusion: the application is fully green at import; any failure
after a transformation phase is caused by that phase, not upstream.

## Session 2 — Phase 1 + Phase 2 start (2026-12-12)

Environment: same sandbox, Node v24.23.0, npm 11.21.3. No application
behavior change; Phase 2 adds the standalone messaging module (P2-01)
and DB migrations 070/071 (P2-05).

| #   | Command                                  | Result | Notes                                                                                                                                                                                         |
| --- | ---------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `npm run typecheck`                      | PASS   | clean after fixes (param signatures, type import)                                                                                                                                             |
| 2   | `npx vitest run src/lib/messaging`       | PASS   | 13/13 new tests (noop-adapter, worker-client incl. timeout semantics)                                                                                                                         |
| 3   | `npx prettier --check src/lib/messaging` | PASS   |                                                                                                                                                                                               |
| 4   | `npm run lint`                           | PASS   | 0 errors, 45 warnings (39 upstream + 6 new from messaging tests — none blocking)                                                                                                              |
| 5   | `npm test` (full)                        | PASS   | 182 files, **2009/2009** (was 180/1996; +2 files, +13 tests)                                                                                                                                  |
| 6   | `npm run build`                          | PASS   | exit 0                                                                                                                                                                                        |
| 7   | `npm test` after migration 071           | PASS   | migration-integrity test first FAILED on 070 (new tables missing from `redeem_invitation` guard), then PASSED after 071 extended the guard — the repo's own integrity net working as designed |

Session 2 commits: `docs(phase-1)` (architecture), `feat(phase-2)` (messaging
module), plus migrations 070/071 committed with the close-out.

## Session 3 — Phase 2: inbound extraction + send-core rewire (2026-12-12)

| #   | Command                                       | Result | Notes                                                                                                                                |
| --- | --------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | `npx vitest run src/app/api/whatsapp/webhook` | PASS   | 50/50 after verbatim extraction of the inbound pipeline — behavior byte-identical through the same path-mocked libs                  |
| 2   | `npm run typecheck`                           | PASS   | clean (two roundtrips of fixes: interface param signatures, emoji null→'' mapping, test call arity)                                  |
| 3   | `npm test` (full)                             | PASS   | 182 files 2009/2009 after P2-02/03; **183 files 2018/2018** after P2-04 (+9 MetaAdapter tests)                                       |
| 4   | `npm run lint`                                | PASS   | 0 errors, 45 warnings (unchanged set)                                                                                                |
| 5   | `npx prettier --check src/lib/messaging`      | PASS   | after --write on new files                                                                                                           |
| 6   | `npm run build`                               | PASS   | run at session 2 close; code paths unchanged since (route/module edits verified by typecheck+tests; build re-run at next phase gate) |

Key verification: the send-path assertions that predate the adapter
(template `language` passthrough, BSUID vs phone targeting, pending
status sync on `wamid.text`) pass UNCHANGED through the real
MetaAdapter — proof the seam preserved the transport contract.

## Session 5 — Phase 2 close: transport-dead removal + adapter fan-out (2026-12-12)

Environment: same sandbox, Node v24.23.0, npm 11.21.3, HEAD before
session: `22ed2aa` (clean tree).

| #   | Command                                                                         | Result | Notes                                                                                                                                                                                                                                                                                             |
| --- | ------------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `npx tsc --noEmit`                                                              | PASS   | clean (after fixing 3 test-only typing issues in the new route tests)                                                                                                                                                                                                                             |
| 2   | `npm run lint`                                                                  | PASS   | exit 0 — 0 errors, 46 warnings (upstream + pre-existing categories; the 2 warnings my files introduced were fixed)                                                                                                                                                                                |
| 3   | `npx vitest run src/lib/automations src/lib/flows src/lib/whatsapp/broadcast-*` | PASS   | 305/305 — engine + broadcast paths through the real MetaAdapter                                                                                                                                                                                                                                   |
| 4   | `npx vitest run src/lib/automations/meta-send.test.ts`                          | PASS   | 8/8 — the exact Meta wire-payload assertions (template components, header params) pass UNCHANGED through getMessagingAdapter → MetaAdapter — the transport contract held on the automations path too                                                                                              |
| 5   | `npm test` (full)                                                               | PASS   | 170 files, **1892/1892** (was 183/2018; net −126 tests = deleted suites for removed features [template lifecycle/webhook, waba-pairing, phone-health, registration, resumable-upload, verify-token, submit/sync routes] net of new suites [local template CRUD, connection-state config, health]) |
| 6   | `npx prettier --check <changed files>` → `--write`                              | PASS   | 26 changed files formatted; project-wide check reports 76 files (pre-existing upstream state, untouched)                                                                                                                                                                                          |
| 7   | `npm run build` (`next build`)                                                  | PASS   | exit 0 (placeholder .env.local, gitignored) — static + dynamic routes emitted                                                                                                                                                                                                                     |

Key behavioral verifications:

- Template manager: create/edit/delete against the new local-CRUD
  routes (role gate + rate limit covered by new route suites).
- /api/whatsapp/health + /api/whatsapp/config: connection-state reads
  covered (connected row, error row, unknown state fallback, empty
  table → 'disconnected').
- All engine send paths (automations, flows text/media/interactive,
  broadcast core, public-API broadcast) verified through the adapter
  seam with existing harnesses; no meta-api mocks were needed beyond
  the ones the send-route tests already used.

## Session 6 (continued) — Phase 3 worker core (2026-12-12, same session)

| #   | Command                                         | Result  | Notes                                                                                                                                        |
| --- | ----------------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `npx tsc --noEmit`                              | PASS    | after worker landed + fixes (2 rounds)                                                                                                       |
| 2   | `npx vitest run worker/src/worker-core.test.ts` | PASS    | 13/13 pure-mapper units (serialization round-trip, backoff bounds, text/group/image/interactive/reaction mapping, receipts)                  |
| 3   | `npm test` (full)                               | PASS    | 171 files, **1905/1905** (+13 worker)                                                                                                        |
| 4   | `npm run lint`                                  | PASS    | 0 errors (46 warnings — pre-existing set)                                                                                                    |
| 5   | `npm run build`                                 | PASS    | exit 0 (worker included in typecheck scope)                                                                                                  |
| 6   | `npm run worker` (boot smoke)                   | NOT RUN | entrypoint wired but not booted in this session — no Supabase in sandbox; next session boots it against the dev stack or a fake-deps harness |

## Session 7 — Phase 3: engine tests + QR pairing (2026-12-13)

| #   | Command                                    | Result  | Notes                                                                                |
| --- | ------------------------------------------ | ------- | ------------------------------------------------------------------------------------ |
| 1   | `npx tsc --noEmit`                         | PASS    | after quote wiring, routes, UI                                                       |
| 2   | `npx vitest run worker`                    | PASS    | 36/36 (13 mappers + 6 engine lifecycle + 9 server contract + 8 worker-client)        |
| 3   | `npx vitest run src/app/api/whatsapp/pair` | PASS    | 9/9 (QR data URL minted for real, role gates, 503 worker_unavailable, rate limit)    |
| 4   | `npm test` (full)                          | PASS    | 174 files, **1929/1929** (+24 vs session 6)                                          |
| 5   | `npm run lint`                             | PASS    | 0 errors (incl. the new no-restricted-imports guard)                                 |
| 6   | `npm run build`                            | PASS    | exit 0                                                                               |
| 7   | `npm run worker` boot smoke                | NOT RUN | still pending a Supabase-backed stack; engine lifecycle covered by fake-socket tests |

## Session 8 — Phase 3 exit: transport swap (2026-12-13)

| #   | Command                                                                      | Result  | Notes                                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `npx tsc --noEmit`                                                           | PASS    | clean after the full Meta deletion                                                                                                                                                                          |
| 2   | `npm test` (full)                                                            | PASS    | 158 files, **1695/1695** — send-path suites rewritten to the worker wire (global fetch stubs assert POST /send SendRequests); meta-api/webhook/template-lifecycle/typing suites deleted with their features |
| 3   | `npm run lint`                                                               | PASS    | 0 errors, 51 warnings (pre-existing set; per-line no-explicit-any disables follow repo convention)                                                                                                          |
| 4   | `npm run build`                                                              | PASS    | exit 0                                                                                                                                                                                                      |
| 5   | grep gate: `graph.facebook.com\|META_\|waba\|verify_token` in src/ + worker/ | PASS    | zero hits (allow-listed migration history + disclosure docs only)                                                                                                                                           |
| 6   | migration-integrity test                                                     | PASS    | after teaching the table-set builder to honor DROP TABLE (whatsapp_config correctly leaves the redeem guard with 072)                                                                                       |
| 7   | `npm run worker` boot                                                        | NOT RUN | still the first task of the next session (needs a Supabase stack)                                                                                                                                           |

## Session 9 — worker boot smoke + LIVE WhatsApp Web connection (2026-12-13)

| #   | Test                                         | Result             | Notes                                                                                                                                                                                                                                                                                                                                                                                   |
| --- | -------------------------------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `npm run worker` boot (placeholder Supabase) | PASS after 4 fixes | parameter properties (strip-types can't transform them) in socket/send/status; JSON import attributes (@app-messages + request.ts dynamic import); directory-import `/index.ts` retry in alias-loader; rate-limit split into Next-free core (worker graph pulled in next/server via ai/auto-reply). Result: boots, typed `fetch failed` logs at the DB boundary, clean SIGTERM shutdown |
| 2   | **Live WhatsApp Web connection**             | **PASS**           | `npm run qr` (scripts/live-qr.mjs, file-based auth) connected to WhatsApp's servers — full node handshake ("connected to WA", devicePairingData) — and captured **6 real rotating QRs** (20s apart) before the expected 408 close (~2min unscanned). QR PNG verified 480×480, 46% ink. Session keys never stored (no scan happened)                                                     |
| 3   | `npx tsc --noEmit`                           | PASS               | clean                                                                                                                                                                                                                                                                                                                                                                                   |
| 4   | `npm test`                                   | PASS               | 158 files, 1695/1695                                                                                                                                                                                                                                                                                                                                                                    |
| 5   | `npm run lint`                               | PASS               | 0 errors, 51 warnings                                                                                                                                                                                                                                                                                                                                                                   |
| 6   | `npm run build`                              | PASS               | exit 0                                                                                                                                                                                                                                                                                                                                                                                  |
| 7   | Docker worker stage                          | WRITTEN, not built | no Docker daemon in this sandbox — Stage W + compose service are syntax-reviewed only; `docker compose --env-file .env.local up --build` untested                                                                                                                                                                                                                                       |

## P7 release matrix (session 9, 2026-12-13)

| Test             | Result                          | Evidence                                                                                                                                    |
| ---------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| A application    | **PASS**                        | `npx tsc --noEmit` clean · `npm test` 160 files **1705/1705** · `npm run lint` 0 errors (51 warnings) · `npm run build` exit 0              |
| B authentication | **PASS**                        | auth/account/invitation/role suites in the 1705 (session-user, members, RBAC)                                                               |
| C whatsapp       | **PASS (mocked + live-issued)** | fake-socket engine lifecycle, loopback worker contract; **live**: 6 rotating QRs issued by WhatsApp's servers before the expected 408 close |
| D CRM regression | **PASS**                        | 1705/1705 incl. contacts/tags/custom fields/inbox/pipelines/broadcasts/automations/flows/analytics                                          |
| E security       | **PASS**                        | secret scan clean, `npm audit --omit=dev` = 0 vulns, RLS/requireRole suites, audit_logs append-only (migration invariant test)              |
| F deployment     | **NEEDS OPERATOR**              | Docker build/compose-up must run on the VPS (no daemon in sandbox); scripts + INSTALLATION.md shipped                                       |
| G real device    | **PENDING**                     | live QR issuance verified; phone scan + round-trip on the production deploy — never fabricated                                              |
| Playwright E2E   | **descoped**                    | documented in FINAL_RELEASE_REPORT (unit/contract + manual QA strategy)                                                                     |

## TEST G — real WhatsApp device acceptance

**PENDING.** No real WhatsApp account was used in any session so far. Results
will be appended here, dated and signed with the session number, once a real
device pairing test has actually been performed (QR scan with a real account,
real inbound/outbound messages, real reconnection).

# DECISIONS — Nepal WhatsApp CRM

Approved architecture and technical decisions. Every decision gets an ID,
a rationale, and (where relevant) the phase that will implement it.
New sessions must read this file before proposing changes; changing a
decision below requires a new entry that supersedes the old one — never
silently rewrite history.

---

## D-001 Product identity
- Working name: **Nepal WhatsApp CRM** (repo `nepal-whatsapp-crm`). Temporary;
  branding must remain configurable (D-016).
- Derived from upstream **ArnasDon/wacrm** (MIT, Copyright (c) 2026 Arnas Donauskas).
  Copyright notices are preserved (see LICENSE + LICENSES.md in Phase 8).
- Commercial model: **single tenant per installation**, one business, one WhatsApp
  number, multiple employees. Vendor-managed VPS per customer; portable to
  customer-owned Linux servers.

## D-002 Stack: keep upstream's architecture
- Frontend/backend: existing Next.js 16 (App Router) + React 19 + TypeScript +
  Tailwind 4 + existing shadcn/Base UI components. **No framework swaps.**
- Database: keep the Supabase architecture (Postgres + RLS + Auth + Realtime +
  Storage). It is demonstrably suitable: 38 tables, RLS on every table, realtime
  inbox, storage buckets for media. Avoiding migrations wherever possible.
- Tests: keep Vitest. Playwright E2E will be ADDED in Phase 7 (upstream has none).
- Node >= 22.12.0 (engines); npm with package-lock (no pnpm/yarn migration).

## D-003 WhatsApp: Baileys replaces Meta Cloud API completely
- Use the official npm package **@whiskeysockets/baileys**, pinned to a stable
  published release (decided at Phase 3 start by inspecting npm + release notes).
  Never install from GitHub master; never reimplement the protocol.
- The finished product must not require a Meta developer account, Meta app,
  WABA, Cloud API token, or webhook configuration.
- **Disclosure is mandatory** in README and the product UI: unofficial WhatsApp
  Web integration via Baileys; not affiliated with or endorsed by WhatsApp/Meta;
  account restrictions and connectivity interruptions are possible. Never imply
  official WhatsApp Business API support.

## D-004 Provider-independent messaging adapter
- All WhatsApp I/O flows through a `MessagingAdapter` interface (send text/media,
  receive events, connection state, connect/disconnect/reset). The CRM never
  imports Baileys directly outside the adapter implementation. This keeps the
  engine replaceable (e.g. back to official API later) without rebuilding the CRM.

## D-005 Worker topology
- Baileys runs as a **persistent Node.js worker process** (its own service in
  docker-compose, same network as the app), NEVER inside Next.js serverless/route
  handlers — a socket cannot survive route lifecycles.
- Worker ↔ app communication: worker exposes a small internal HTTP API
  (token-authed, bound to the compose network) for QR, status, send, logout,
  reset; inbound events are persisted by the worker directly to Postgres using
  the extracted inbound pipeline (Phase 4), so the inbox stays in sync via
  existing Supabase Realtime.
- Final details fixed in Phase 1 (P1-03) before implementation.

## D-006 Credential & session security
- Baileys auth state (session creds) is stored **encrypted at rest**
  (AES-256-GCM, reusing upstream's ENCRYPTION_KEY/keyring approach) on a
  persistent volume or in the database — never in Git, never in browser code,
  never in logs.
- The existing whatsapp_config table's Meta fields (access_token,
  phone_number_id, waba_id, verify_token) will be retired and replaced by a
  provider-neutral connection state model (exact migration in Phase 1/2).
- AI provider keys keep using the existing encrypted storage (unchanged).

## D-007 Anti-abuse stance (product policy)
- This product supports legitimate customer communication and consent-based
  follow-ups only. No spam tooling, no unsolicited mass messaging, no stealth
  or ban-evasion features, no scraping.
- Keep and harden broadcast throttling; document opt-in expectations in
  ADMIN_GUIDE.md.

## D-008 Deployment: single-stack Docker Compose
- One compose file: app + whatsapp worker + database stack + reverse proxy (HTTPS).
  No Kubernetes, no Redis, no microservices beyond the single worker, no external
  paid services. Persistent volumes for DB, media, sessions. Health checks +
  restart policies for every service.
- Baseline found in Phase 0: upstream already ships a multi-stage Dockerfile
  (standalone output) and app-only compose with healthcheck — we extend it.
- Self-hosted Supabase vs plain Postgres: decided in Phase 1 after P1-03
  analysis (realtime + storage + auth make the Supabase stack the likely keeper;
  it can be self-hosted fully offline in one compose network).

## D-009 Meta-only features: removal with documented reasons
Features that cannot exist without Meta Cloud API will be removed, each with a
technical reason recorded here when Phase 2 executes. Phase-0 assessment:
- **Template approval lifecycle** (submit/sync/status) — Meta approval flow does
  not exist in Baileys; broadcasts will use local templates instead.
- **WABA pairing / phone number registration / phone health** — Meta constructs.
- **24h customer service window enforcement** — Cloud API billing rule; not a
  Baileys constraint (kept only as UX guidance, not a hard gate).
- **Meta webhook signature verification** — replaced by worker-internal events.
- Replaced (not removed): media proxy, status sync, registration-on-first-inbound.

## D-010 Preservation commitments
All upstream CRM features stay unless listed in D-009 with reasons:
shared inbox, contacts, tags, custom fields, notes, assignments, employees/roles
(owner/admin/agent/viewer — already upstream), pipelines, deals, automations/flows,
search, filters, analytics, AI reply assistant + knowledge base, quick replies,
public REST API v1, MCP server, i18n (en/es/pt/ko), themes, presence,
notifications. No demo screens, no hardcoded data, no mocked functionality
shipped as real.

## D-011 Git & backup
- Upstream remote renamed `upstream` (fetch-only, never pushed). Our remote
  `origin` = private repo Samayanta/nepal-whatsapp-crm. Full history preserved
  from upstream (MIT permits this; attribution kept).
- Never committed: .env*, WhatsApp session credentials, customer DBs, customer
  media, API secrets, passwords. (.gitignore already covers .env*; verified P0-05.)

## D-012 Test honesty policy
- TEST G (real WhatsApp device) is tracked separately and marked PENDING until a
  real account is used. Mocked results are always labeled "tested with mocks".
  TEST_RESULTS.md records real commands + exit codes only — no fabricated runs.

## D-013 Environment/tooling notes (session 1)
- Sandbox: Node 24.23.0, npm 11.21.3 (upstream pins npm@10.9.9 as packageManager;
  lockfile compatible). npm 11 blocks install scripts for 3 packages
  (@parcel/watcher, @swc/core, unrs-resolver) — all ship prebuilt fallbacks and
  the full suite passes without approving them. Docker absent in the sandbox —
  deployment testing happens on a VPS or when Docker is available (Phase 6).
- GitHub token scope verified (repo present). Token was shared in chat: must be
  rotated by the owner after this session; never stored in the repo.

## D-014 Project memory locations
- PROJECT_STATE.md, TASKS.md, DECISIONS.md, HANDOFF.md, TEST_RESULTS.md at repo
  root; phase reports under docs/. These are working artifacts and will be moved
  under docs/dev/ at commercial release (Phase 8) to keep the shipped product root clean.

## D-015 Baseline verification policy
- A phase is only complete when `npm run lint`, `npm run typecheck`, `npm test`,
  and `npm run build` are all green (0 lint errors) AND results are recorded in
  TEST_RESULTS.md. Baseline at Phase 0: all green, 1996/1996 tests.

## D-016 Branding configurability
- Product name, locale defaults (Nepal-ready), and theming must be config/env
  driven so the vendor can white-label each customer install without code edits.

## D-017 Meta removal sequencing (Phase 1, session 2) — supersedes literal phase order
- Pure "delete Meta first, build Baileys later" would ship a message-less CRM
  for all of Phase 3. Approved instead: **decouple first, delete after the
  replacement is proven** (docs/MESSAGING_ARCHITECTURE.md §14).
  Phase 2 = adapter seam + verbatim inbound-pipeline extraction + removal of
  features that cannot survive on any transport (template lifecycle, WABA,
  registration) while Meta keeps working behind a temporary MetaAdapter.
  Phase 3 = Baileys engine proven behind the same interface; **Phase 3 exit =
  Meta deletion** with grep gates proving zero references
  (`graph.facebook.com`, `META_`, `waba`, webhook route).
- End state is identical to the mandate (no Meta requirement); every commit
  keeps a working CRM. This decision does not weaken D-003.

## D-018 Worker is a second entrypoint of the same npm package (Phase 1)
- No workspace split: `worker/src/**` imports shared code from
  `src/lib/messaging/**` directly; `npm run worker` runs it
  (Node ≥22 strip-types pattern, like upstream's reencrypt script).
  One lockfile, one vitest/lint/tsc scope. Baileys is a normal dependency
  that no `src/app/**` file may import (lint-enforced in Phase 3).

## D-019 Baileys session storage is DB-backed and encrypted (Phase 1)
- New `whatsapp_session_keys` table (migration 070): Baileys AuthState
  (creds + keys) stored AES-256-GCM with the existing keyring
  (encryption.ts unchanged; `secrets:reencrypt` keeps working). pg_dump
  backups then cover the WhatsApp session — one backup/restore path, nothing
  on disk, nothing in Git.

## D-020 Media flow uses storage refs, never public URLs (Phase 1)
- Outbound: composer uploads to the `chat-media` bucket (existing
  account-scoped RLS path) → send core parses `/api/media/...` with the
  existing pure `parseMediaObject` into `{bucket, path}` → worker fetches
  bytes via service client → Baileys sends bytes. Removes today's
  public-URL requirement for Meta entirely — privacy win.
- Inbound: worker decrypts media → uploads to the same bucket
  (`inbound/` subfolder) → thread renders via the existing RLS-gated proxy.

## D-021 Connection state replaces whatsapp_config (Phase 1)
- `whatsapp_connection_state` (migration 070, worker is sole writer via
  service role, RLS read for members) + `whatsapp_config` dropped at
  Phase 3 exit (migration 071). Full design: MESSAGING_ARCHITECTURE.md §9.
- Baileys candidate pin for Phase 3 review: **7.2.1** (current npm stable,
  MIT — verified on registry 2026-12-12).

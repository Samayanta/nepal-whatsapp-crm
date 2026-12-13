# Phase 0 Baseline Audit — WACRM → Nepal WhatsApp CRM

**Date:** 2026-12-12 · **Session:** 1 · **Phase:** 0 (repository recovery & baseline audit)
**Audited by:** autonomous engineering session (per MASTER PROJECT HANDOVER)
**Upstream:** https://github.com/ArnasDon/wacrm @ `a0b36ad` (main), wacrm 0.8.0

---

## 1. Executive summary

Upstream WACRM is not a toy project — it is a mature, security-hardened,
fully tested MIT-licensed WhatsApp CRM built on Next.js 16 + Supabase with
1,996 passing unit tests, zero known dependency vulnerabilities, RLS on all
38 database tables, and a rich feature set that already covers nearly every
CRM requirement of the target product (shared inbox, contacts, tags, custom
fields, notes, assignments, pipelines, deals, automations, flows, AI
assistant + knowledge base, public API, MCP server, owner/admin/agent/viewer
roles).

The Meta WhatsApp Business Cloud API integration is deep but **well
contained**: WhatsApp I/O flows through a small number of clearly
identified seams (`src/lib/whatsapp/*` lib, 12 `/api/whatsapp/*` routes,
the settings/broadcasts UI, and a handful of env vars + DB columns). This
makes the planned Baileys replacement feasible with a provider-independent
adapter, without touching the CRM core.

**Phase 0 exit criteria: all met.** Application code is untouched; every
gate (install/lint/typecheck/test/build/audit) is green.

## 2. Upstream repository & license

| Item            | Value                                                                               |
| --------------- | ----------------------------------------------------------------------------------- |
| Repository      | https://github.com/ArnasDon/wacrm                                                   |
| Imported HEAD   | `a0b36ad` on `main`                                                                 |
| Version         | 0.8.0 (changelog latest entry 0.8.1 dated 2026-07-10)                               |
| License         | **MIT** — "Copyright (c) 2026 Arnas Donauskas" (LICENSE, verified)                  |
| Tracked files   | 713 (429 ts, 152 tsx, 71 sql, 16 md)                                                |
| Activity        | 828+ merged PRs, recent security branches (GHSA fixes, SSRF, transitive vuln bumps) |
| Secrets in repo | None tracked (`.env*` gitignored; only `.env.example` templates)                    |

MIT verification details: LICENSE file present at root; `package.json`
declares `"license": "MIT"`; MIT permits commercial use, modification and
redistribution provided the copyright notice is preserved — we keep the
LICENSE and upstream git history intact. Full dependency license audit is
scheduled for Phase 8 (LICENSES.md); the 24 production deps are all
mainstream MIT/Apache/BSD packages (Next, React, Supabase, Tailwind,
recharts, next-intl, undici, dagre, dnd-kit, xyflow, lucide, sonner…).

## 3. Technology stack (verified)

- **Runtime:** Node ≥ 22.12.0 (engines), npm (packageManager npm@10.9.9), TypeScript 6
- **Framework:** Next.js 16.4.6 (App Router, standalone Docker output, middleware), React 19.2.4
- **UI:** Tailwind CSS 4, shadcn-style components on @base-ui/react, lucide icons, recharts + tremor charts, dark/light themes
- **Backend:** Next.js route handlers (`src/app/api/**`) — no separate server; server-side Supabase clients with service-role bypass where needed
- **Database:** Supabase — Postgres + Auth (email/password, invitations), RLS policies on every table, RPC helpers (`is_account_member`), Realtime (inbox), Storage (5 buckets), pgvector optional for AI semantic search
- **i18n:** next-intl with en / es / pt / ko catalogues
- **Tests:** Vitest 5 (180 files / 1,996 tests). **No E2E framework yet** — Playwright must be added in Phase 7
- **Extras:** MCP server (separate `mcp-server/` package), public REST API `/api/v1` with scoped API keys, outbound webhooks (HMAC-signed, SSRF-guarded), AES-256-GCM secret encryption with key rotation script

## 4. Architecture overview

```
src/
  app/
    (auth)/            login, signup, forgot/reset password, join/[token]
    (dashboard)/       dashboard, inbox, contacts, pipelines, broadcasts,
                       automations, flows, agents, settings, notifications
    api/
      whatsapp/        webhook, send, react, broadcast(+resume), media/[id],
                       config(+verify-registration), templates(sync/submit/[id]), health
      automations/     engine, cron, CRUD
      flows/           CRUD, runs, activate, cron, templates
      ai/              config, draft, autoreply, knowledge(+reindex), playground, usage, test
      contacts/ [id]/tags, quick-replies, account/* (members, invitations, api-keys,
                       transfer-ownership, leave), media/[bucket]/..., auth/callback,
      v1/              public REST API: contacts, conversations, messages, broadcasts, me, webhooks
      health/          liveness
  components/          inbox/*, contacts/*, pipelines/*, broadcasts/*, automations/*,
                       flows/*, dashboard/*, settings/*, agents/*, ui/*, presence/*…
  lib/
    whatsapp/          ★ 80 files, 15,199 lines — Meta Cloud API integration (§5)
    automations/       engine, steps-tree, validate, meta-send, time-of-day
    inbox/ contacts/ pipelines/ ai/ flows/ webhooks/ media/ storage/ api-keys/
    auth/roles.ts      owner/admin/agent/viewer rank model (mirrors SQL helper)
    supabase/          client/server/admin factories
  middleware.ts        auth + route protection
mcp-server/           standalone MCP server (drives the CRM's public API)
supabase/
  migrations/          67 SQL files → 38 tables (§7)
  ci/                  schema/tenant verification SQL
Dockerfile             multi-stage, standalone output, non-root user
docker-compose.yml     app-only (expects external Supabase project) + healthcheck
```

Data flow today: Meta Cloud API → POST /api/whatsapp/webhook (HMAC-verified) →
contact/conversation upsert + messages insert → Realtime → inbox UI. Outbound:
UI/engines → `sendMessageToConversation` / meta-api.ts → graph.facebook.com.
Post-Transformation (Phase 3/4): Baileys worker → same inbound pipeline
(extracted to lib) → Realtime → inbox UI; outbound → MessagingAdapter → worker.

## 5. Meta Cloud API dependency inventory (the Phase 2 removal map)

### 5.1 Environment variables

| Variable                                                                             | Status | Where used                                            |
| ------------------------------------------------------------------------------------ | ------ | ----------------------------------------------------- |
| `META_APP_SECRET` (required today)                                                   | REMOVE | webhook signature verification (webhook-signature.ts) |
| `META_APP_ID` (optional)                                                             | REMOVE | image-header template resumable upload                |
| `META_API_VERSION` (optional)                                                        | REMOVE | meta-version.ts                                       |
| `WHATSAPP_TEMPLATES_DRY_RUN` (optional)                                              | REMOVE | template submit route                                 |
| `SUPABASE_*`, `ENCRYPTION_KEY(S)`, `AUTOMATION_CRON_SECRET`, `AI_*`, `NEXT_PUBLIC_*` | KEEP   | core app (encryption reused for Baileys creds)        |

### 5.2 Library — `src/lib/whatsapp/` (80 files, 15,199 lines)

| Group                          | Files (selection)                                                                                                                                                                                                                                                                             | Phase 2/3 action                                                           |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Meta HTTP client               | meta-api.ts (1,352 ln; graph.facebook.com), meta-version.ts, meta-error-explain.ts, meta-media-url.ts + 6 test files                                                                                                                                                                          | REMOVE (adapter replaces)                                                  |
| Outbound seam                  | send-message.ts (`sendMessageToConversation`), engine-send.ts, phone-utils.ts, wa-identity.ts, conversation-scope.ts, resolve-conversation.ts                                                                                                                                                 | KEEP shells; rewire to MessagingAdapter                                    |
| Inbound processing             | registration-from-inbound.ts, mirror-inbound-media.ts, message-status.ts, message-status-sync.ts, webhook-body.ts                                                                                                                                                                             | EXTRACT to provider-agnostic inbound lib (Phase 4)                         |
| Webhook security               | webhook-signature.ts, verify-token.ts, webhook-route (§5.3)                                                                                                                                                                                                                                   | REMOVE (worker events replace HTTP webhooks)                               |
| Templates                      | template-webhook.ts, template-validators.ts, template-components.ts, template-body.ts, template-send-builder.ts, template-lifecycle, template-header-handle, template-row-guard, template-route-helpers, template-message-view, template-status-normalize, template-category-edit (~15 files) | REMOVE lifecycle; rework local template usage for broadcasts/quick replies |
| WABA/registration              | waba-pairing.ts, phone-health.ts                                                                                                                                                                                                                                                              | REMOVE                                                                     |
| Broadcasts                     | broadcast-core.ts, broadcast-delivery-lease.ts, broadcast-recipient-webhook.ts, broadcast-resume.ts                                                                                                                                                                                           | KEEP logic; rewire delivery + statuses to worker events                    |
| Cross-cutting (KEEP)           | encryption.ts, secret-rotation.ts (AES-256-GCM keyring — also used by AI keys), interactive.ts (needs Baileys-native rework), contact identity helpers                                                                                                                                        | KEEP/adapt                                                                 |
| graph.facebook.com direct refs | meta-api.ts, meta-version.ts, meta-error-explain.ts (+ 3 tests)                                                                                                                                                                                                                               | REMOVE                                                                     |

### 5.3 API routes (`src/app/api/whatsapp/`)

| Route                                            | Lines  | Action                                                                                                                                                      |
| ------------------------------------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `webhook/route.ts` (GET verify + POST)           | 1,475  | REMOVE route; EXTRACT processMessage/handleStatusUpdate/handleReaction/findOrCreateContact/findOrCreateConversation/parseMessageContent into lib for worker |
| `send/route.ts`                                  | ~200   | KEEP endpoint; swap internals to adapter                                                                                                                    |
| `react/route.ts`                                 | small  | KEEP; adapter implements reactions (Baileys supports)                                                                                                       |
| `broadcast/route.ts` + `[id]/resume`             | med    | KEEP; adapter delivery                                                                                                                                      |
| `media/[mediaId]/route.ts` (Meta CDN proxy)      | med    | REPLACE with worker-backed media fetch + storage bucket                                                                                                     |
| `config/route.ts` + `config/verify-registration` | med    | REMOVE (replaced by connection-state API from worker)                                                                                                       |
| `templates/sync                                  | submit | [id]`                                                                                                                                                       | med | REMOVE (no Meta approval); local template CRUD may remain |
| `health/route.ts`                                | small  | KEEP; rewrite to report worker connection state                                                                                                             |

### 5.4 Frontend components

- `settings/whatsapp-config.tsx` (Meta app/token/phone/WABA setup UI) — REPLACE with QR pairing + connection status UI
- `settings/template-manager.tsx`, `inbox/template-picker.tsx`, `broadcasts/step1-choose-template.tsx` — REWORK to local templates
- `dashboard/whatsapp-health-chip.tsx` — KEEP; source becomes worker status
- i18n catalogues (en/es/pt/ko) — purge Meta strings, add QR/connection strings

### 5.5 Database footprint

- `whatsapp_config` (access_token encrypted, phone_number_id, waba_id, verify_token, display phone; migrations 001/013/015/067) — REPLACE with provider-neutral connection/session state
- `message_templates` Meta columns (meta_template_id, Meta status, category — migrations 014/057) — REWORK to local templates
- `messages.wa_message_id`, statuses (pending_message_statuses, broadcast_recipients wamid — migrations 003/054) — KEEP structure; IDs become Baileys message IDs
- Automations `meta-send.ts` — rewire to adapter

### 5.6 Docs & misc

- docs/multi-waba.md, docs/whatsapp-connection-troubleshooting.md (Meta parts) — REMOVE/rewrite
- MCP server: references WhatsApp/Meta only as CRM domain entities via the public API — compatible after Phase 4 message/broadcast rework
- `.env.example`, Dockerfile comments (META_APP_SECRET mention), health report — update

## 6. CRM feature inventory (preservation map — user requirement §6)

| Feature                                                                                         | Upstream status                         | Location                                                                                                 |
| ----------------------------------------------------------------------------------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Shared inbox (realtime, assignment, status, reactions, quotes, media, notes sidebar)            | COMPLETE                                | app/(dashboard)/inbox, components/inbox/*                                                                |
| Contacts (profiles, tags, custom fields, CSV import, dedup, phone-country, referral source)     | COMPLETE                                | components/contacts, lib/contacts                                                                        |
| Internal notes                                                                                  | COMPLETE                                | contact_notes table + contact-detail-view                                                                |
| Conversation assignments                                                                        | COMPLETE                                | lib/inbox/assignment, conversation-list                                                                  |
| Employee management + invitations + ownership transfer                                          | COMPLETE                                | api/account/*, members-tab, settings                                                                     |
| Roles owner/admin/agent/viewer (+ server-side + RLS enforcement)                                | COMPLETE                                | lib/auth/roles, is_account_member SQL                                                                    |
| Sales pipelines (kanban DnD, stages, analytics)                                                 | COMPLETE                                | components/pipelines, pipelines table                                                                    |
| Deals                                                                                           | COMPLETE                                | deals table, deal-form/card                                                                              |
| Tasks                                                                                           | PARTIAL                                 | no dedicated tasks table; automations/flows + notifications cover follow-ups — treat in Phase 4 decision |
| Search & filters                                                                                | COMPLETE                                | lib/contacts/search-filter, inbox-filters                                                                |
| Analytics/reporting (dashboard KPIs, volume charts, reply times, pipeline value, activity feed) | COMPLETE                                | components/dashboard, lib/dashboard                                                                      |
| AI reply assistant (BYO OpenAI/Anthropic/compatible key, encrypted)                             | COMPLETE                                | lib/ai/_, api/ai/_                                                                                       |
| AI knowledge base (docs, chunking, FTS + optional pgvector)                                     | COMPLETE                                | ai_knowledge_* tables, api/ai/knowledge                                                                  |
| Automations (keyword/trigger/schedule, waits, branches, tags, webhooks)                         | COMPLETE                                | automations engine + builder                                                                             |
| Flows (visual builder, interactive messages, runs, media nodes)                                 | COMPLETE                                | flows + xyflow canvas                                                                                    |
| Broadcasts (audience, variables, scheduling, resume, CSV)                                       | COMPLETE (Meta-template-based → rework) | broadcasts wizard + engine                                                                               |
| Quick replies                                                                                   | COMPLETE                                | quick_replies                                                                                            |
| Presence, notifications (browser), themes, i18n                                                 | COMPLETE                                | hooks, components                                                                                        |
| Public REST API v1 (API keys, scoped)                                                           | COMPLETE                                | api/v1 + api-keys lib                                                                                    |
| MCP integration                                                                                 | COMPLETE                                | mcp-server/                                                                                              |
| REST API rate limiting                                                                          | COMPLETE                                | lib/rate-limit + security branches                                                                       |
| Auth (email/password, reset, invitations, sessions)                                             | COMPLETE                                | (auth)/ pages + Supabase Auth                                                                            |

Conclusion: every mandated CRM feature exists and works except **Tasks**
(narrow gap, decision in Phase 1) and the WhatsApp transport itself.

## 7. Database schema inventory (38 tables, 67 migrations)

accounts, profiles, account_invitations; contacts, contact_tags, contact_notes,
contact_custom_values, tags, custom_fields; conversations, messages,
message_reactions, pending_message_statuses; whatsapp_config (Meta — rework);
message_templates (Meta — rework); pipelines, pipeline_stages, deals;
automations, automation_steps, automation_logs, automation_pending_executions;
flows, flow_nodes, flow_runs, flow_run_events; broadcasts, broadcast_recipients;
ai_configs, ai_knowledge_documents, ai_knowledge_chunks, ai_usage_log;
quick_replies, notifications, webhook_endpoints, api_keys, member_presence.

Storage buckets (5): avatars, chat media, flow media, template headers,
AI knowledge uploads (migration 069 private buckets). RLS on every table;
definer-grant hygiene migrations 044/064. Data model is **retained as-is**
except §5.5 reworks — no unnecessary migrations (per user requirement §2).

## 8. Baseline verification results (TEST_RESULTS.md session 1)

| Gate                     | Result                                    |
| ------------------------ | ----------------------------------------- |
| `npm ci`                 | PASS                                      |
| `npm run lint`           | PASS — 0 errors, 39 pre-existing warnings |
| `npm run typecheck`      | PASS                                      |
| `npm test` (vitest)      | PASS — 180 files, **1996/1996**           |
| `npm run build`          | PASS                                      |
| `npm audit` (prod + dev) | 0 vulnerabilities                         |

Note: verification used a placeholder `.env.local` (gitignored, dummy
values). Production build requires no live Supabase connection at build
time — good for CI and Docker.

## 9. Dependency snapshot

24 production / 12 dev direct dependencies (all mainstream, MIT/Apache/BSD
class). Upstream maintains explicit security floors via `overrides`
(postcss, ip-address, fast-uri, hono, js-yaml, nanoid, babel, sharp,
brace-expansion, proxy-addr, undici, source-map-js, cross-spawn) and has
recent dependabot/GHSA fix history — the dependency posture is healthy and
will be re-audited before every release (Phase 8). Baileys will be added in
Phase 3 as the single new major dependency.

## 10. Key findings, risks & constraints

1. **Inbound webhook route is 1,475 lines of well-factored processing**
   (contact/conversation upsert, dedup, reaction, status, broadcast
   delivery accounting). It is the main extraction target of Phase 4 —
   the Baileys worker will call the same functions, giving the CRM
   identical behavior across transports.
2. **Engine send plumbing is already account-scoped and phone-variant
   retrying** (engine-send.ts) — adapter swap is localized.
3. **Meta-only features that cannot survive Baileys** (see DECISIONS
   D-009): template approval lifecycle, WABA pairing, phone registration,
   webhook signature verification, 24h-window enforcement, Meta media CDN
   proxy. Each removal will be documented with its technical reason.
4. **Baileys risks (product-level, must be disclosed prominently):**
   unofficial protocol — ban risk, session invalidations, protocol changes
   upstream; no message-history recovery guarantee; status support is
   best-effort. Mitigations: stable pinned version, retry/backoff, admin
   connection-diagnostics UI, clear disclosure (already in CHANGELOG;
   final wording in Phase 8 docs).
5. **Sandbox has no Docker** — deployment tests (TEST F) require a real
   VPS or Docker-enabled host in Phase 6.
6. **Upstream is actively maintained** — we pin our import to `a0b36ad`
   and cherry-pick future security fixes selectively via the `upstream`
   remote (fetch-only).
7. **Next.js 16 differs from older conventions** — upstream AGENTS.md
   warns agents to read bundled docs in node_modules/next/dist/docs before
   writing app code (applies to Phases 2–4).

## 11. Transformation roadmap (phases, from TASKS.md)

- Phase 1 — Messaging architecture & implementation plan (adapter interface, worker topology, session storage, Supabase self-host decision)
- Phase 2 — Complete Meta removal (map §5) with green gates at every step
- Phase 3 — Baileys engine as persistent worker (QR, reconnect, media, dedup, idempotency, worker API)
- Phase 4 — CRM integration (inbound pipeline extraction, composer/engines rewire, new settings UI, onboarding)
- Phase 5 — Security & polish (authz pass, rate limits, audit logs, branding)
- Phase 6 — Docker deployment & operations (compose stack, backups, upgrades, HTTPS)
- Phase 7 — Full QA (TESTS A–F automated; TEST G real-device separate, never fabricated)
- Phase 8 — Commercial release (license audit, docs set, release ZIP, FINAL_RELEASE_REPORT)

## 12. Blockers & open questions

| Item                                 | Status                          | Impact                                                                                 |
| ------------------------------------ | ------------------------------- | -------------------------------------------------------------------------------------- |
| GitHub token pasted in chat          | Owner must rotate after session | Next session push needs fresh token                                                    |
| No Docker in sandbox                 | Environment                     | Phase 6 testing needs VPS/Docker host                                                  |
| Real WhatsApp account                | Not yet available               | TEST G pending (honestly tracked)                                                      |
| Tasks feature gap (§6)               | Open                            | Decide in Phase 1: add tasks module or document automations as the follow-up mechanism |
| Supabase self-host vs plain Postgres | Open                            | Phase 1 P1-03 (leaning self-hosted Supabase: realtime + storage + auth preserved)      |

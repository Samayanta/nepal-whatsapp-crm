# TASKS — Nepal WhatsApp CRM (transformation of ArnasDon/wacrm)

Single source of truth for task tracking. Every session: check items off
here as they are completed, and reference task IDs in commits.

Legend: `[x]` done · `[~]` in progress · `[ ]` not started · `[-]` dropped (with reason in DECISIONS.md)

---

## PHASE 0 — Repository recovery & baseline audit

- [x] P0-01 Inspect workspace, tooling (git/node/npm/rg), network access
- [x] P0-02 Verify GitHub token identity + scopes (account: Samayanta, repo scope present)
- [x] P0-03 Clone upstream ArnasDon/wacrm into nepal-whatsapp-crm (HEAD a0b36ad, main)
- [x] P0-04 Verify upstream MIT license (LICENSE: Copyright (c) 2026 Arnas Donauskas)
- [x] P0-05 Confirm no secrets tracked in git (.env* ignored; only .env.example tracked)
- [x] P0-06 Audit architecture: Next.js 16 + React 19 + TS + Tailwind 4 + Supabase, Vitest, MCP server
- [x] P0-07 Inventory Meta Cloud API dependencies (see docs/PHASE0_BASELINE_AUDIT.md §5)
- [x] P0-08 Inventory CRM features + 38-table DB schema (audit §6–§7)
- [x] P0-09 Baseline verification: npm ci / lint / typecheck / vitest (1996/1996) / build — ALL PASS
- [x] P0-10 npm audit: 0 vulnerabilities (prod + dev)
- [x] P0-11 Create project memory files (this file + PROJECT_STATE/DECISIONS/HANDOFF/TEST_RESULTS/CHANGELOG)
- [x] P0-12 Write docs/PHASE0_BASELINE_AUDIT.md
- [x] P0-13 Create private GitHub repo + push baseline (Samayanta/nepal-whatsapp-crm)

## PHASE 1 — Architecture & implementation plan

- [ ] P1-01 Define MessagingAdapter provider interface (outbound: text/media; statuses; connection state)
- [ ] P1-02 Define inbound event pipeline extraction plan (move webhook processing into lib/messaging, provider-agnostic)
- [ ] P1-03 Decide worker↔app↔DB topology (worker as long-lived Node service in same compose network)
- [ ] P1-04 Decide Baileys auth-state persistence (encrypted, where: DB vs volume) and key management (reuse AES-256-GCM ENCRYPTION_KEY)
- [ ] P1-05 Decide session/connection-state DB model (replace whatsapp_config Meta fields)
- [ ] P1-06 Decide fate of Meta-only features: template lifecycle, WABA pairing, phone registration (see audit §10.3)
- [ ] P1-07 Decide media path: Baileys media download/upload ↔ Supabase storage buckets
- [ ] P1-08 Draft MESSAGING_ARCHITECTURE.md with module map + data flow diagrams
- [ ] P1-09 Commit Phase 1 plan; update PROJECT_STATE.md

## PHASE 2 — Meta integration removal

- [ ] P2-01 Remove env vars META_APP_SECRET / META_APP_ID / META_API_VERSION / WHATSAPP_TEMPLATES_DRY_RUN from .env.example + code
- [ ] P2-02 Delete /api/whatsapp/webhook (GET verify + POST) and webhook-signature/verify-token libs
- [ ] P2-03 Delete meta-api.ts and all its call sites (send/media/template/registration/health)
- [ ] P2-04 Remove /api/whatsapp/config + verify-registration + whatsapp-config.tsx UI
- [ ] P2-05 Remove template lifecycle machinery (submit/sync/status routes, template-manager Meta parts, meta_template_id)
- [ ] P2-06 Rework broadcasts to local templates (no Meta approval) keeping throttling
- [ ] P2-07 Remove WABA pairing, phone registration, phone-health
- [ ] P2-08 Remove /api/whatsapp/media/[mediaId] Meta download proxy (replace in Phase 3/4 with worker-backed media)
- [ ] P2-09 Clean automations/meta-send.ts, engine-send.ts Meta specifics
- [ ] P2-10 Purge i18n strings for removed features (en/es/pt/ko) and dead exports
- [ ] P2-11 Purge Meta-specific docs (multi-waba.md, troubleshooting Meta parts)
- [ ] P2-12 Full green: lint / typecheck / vitest / build after removal
- [ ] P2-13 Commit Phase 2; update PROJECT_STATE.md

## PHASE 3 — Baileys WhatsApp engine

- [ ] P3-01 Pin @whiskeysockets/baileys stable npm version; read its release notes/migration docs
- [ ] P3-02 Implement provider-independent MessagingAdapter interface
- [ ] P3-03 Implement BaileysAdapter: makeWASocket, QR pairing, QR refresh, connection close/reconnect with backoff
- [ ] P3-04 Session persistence (encrypted auth state; multi-file or DB-backed auth state store)
- [ ] P3-05 Restart recovery + graceful shutdown + structured logging (pino or console JSON)
- [ ] P3-06 Logout + session reset + connection diagnostics (state visible to admins)
- [ ] P3-07 Inbound: messages, reactions, statuses (sent/delivered/read), media download, contact upsert
- [ ] P3-08 Outbound: text/image/document/audio/video with idempotency keys + dedup + retry/backoff
- [ ] P3-09 Group conversation support (where available); contact/chat sync (best-effort, no full history guarantees)
- [ ] P3-10 Worker HTTP API (internal, token-authed): status, QR, send, logout, reset
- [ ] P3-11 Unit tests for adapter with mocked socket; integration tests for event mapping
- [ ] P3-12 Commit Phase 3; update PROJECT_STATE.md

## PHASE 4 — CRM integration

- [ ] P4-01 Wire inbound pipeline (contact/conversation/message persistence) to worker events
- [ ] P4-02 Wire outbound: inbox composer send, flows engine, automations engine, AI auto-reply
- [ ] P4-03 New WhatsApp settings UI: QR scan screen, connection status, logout/reset actions
- [ ] P4-04 Media: attach in composer, lightbox viewing, storage bucket writes
- [ ] P4-05 Broadcasts via Baileys adapter (throttled, consent-based)
- [ ] P4-06 Public API v1 + MCP server compatibility pass (messages/broadcasts endpoints)
- [ ] P4-07 Onboarding flow: first admin → business details → scan QR → connected → invite team
- [ ] P4-08 Full CRM regression: contacts/tags/custom fields/inbox/assignments/notes/pipelines/deals/tasks/search/analytics/employees
- [ ] P4-09 Commit Phase 4; update PROJECT_STATE.md

## PHASE 5 — Security & product polish

- [ ] P5-01 Worker internal API auth + network isolation (compose internal network)
- [ ] P5-02 Rate limiting on all send paths (anti-abuse; keep per-account throttle)
- [ ] P5-03 Audit logs for auth/whatsapp actions
- [ ] P5-04 Input validation pass on new endpoints; Zod or existing pattern
- [ ] P5-05 Error states, loading states, empty states, i18n strings for new UI
- [ ] P5-06 Security self-audit: authz boundaries, credential exposure scan, dependency audit
- [ ] P5-07 Branding configurability (name/logo/locale defaults; Nepal-ready defaults)
- [ ] P5-08 Commit Phase 5; update PROJECT_STATE.md

## PHASE 6 — Docker deployment & operations

- [ ] P6-01 Extend docker-compose: app + worker + self-hosted Supabase (or embedded Postgres decision per P1) + reverse proxy with HTTPS
- [ ] P6-02 Persistent volumes: DB, media/buckets, Baileys session, app data
- [ ] P6-03 Health checks + restart policies for every service
- [ ] P6-04 .env.example refresh for single-VPS install
- [ ] P6-05 backup.sh / restore.sh / upgrade.sh scripts
- [ ] P6-06 Migration runner instructions (migrations applied on install + upgrade)
- [ ] P6-07 INSTALLATION.md: clean VPS one-command-style install
- [ ] P6-08 Test: clean install → restart → session recovery → upgrade without data loss
- [ ] P6-09 Commit Phase 6; update PROJECT_STATE.md

## PHASE 7 — Full QA (mandatory gates)

- [ ] P7-A TEST A application: deps/lint/types/format/build — automated, repeatable command
- [ ] P7-B TEST B authentication: first admin, login/logout, invalid creds, user creation, permissions, unauthorized access
- [ ] P7-C TEST C whatsapp (mocked + real where possible): QR, pairing, persistence, restarts, reconnection, logout, session reset, in/out messages, media, dedup, error recovery
- [ ] P7-D TEST D CRM: full feature regression matrix
- [ ] P7-E TEST E security: authz boundaries, credential exposure, API validation, rate limiting, dependency vulns, session isolation
- [ ] P7-F TEST F deployment: clean install, DB init, restart, backup, restore, upgrade, session recovery
- [ ] P7-G TEST G real-device acceptance — SEPARATE protocol; document as PENDING until a real WhatsApp account is used; never fabricate
- [ ] P7-08 Playwright E2E suite for critical user journeys (login → QR screen → inbox → send)
- [ ] P7-09 Record all results in TEST_RESULTS.md with commands + exit codes

## PHASE 8 — Commercial release

- [ ] P8-01 License audit: verify upstream MIT + preserve copyright; LICENSES.md (third-party notices incl. Baileys MIT)
- [ ] P8-02 Remove dev secrets/demo data; final secret scan of repo + history
- [ ] P8-03 Documentation set: README, INSTALLATION, ADMIN_GUIDE, USER_GUIDE, BACKUP_RESTORE, SECURITY, LICENSES, CHANGELOG, TROUBLESHOOTING
- [ ] P8-04 Baileys unofficial-integration disclosure in README + product UI
- [ ] P8-05 docs/FINAL_RELEASE_REPORT.md (implemented / tested / mocked-tested / real-device-tested / not-tested / limitations / blockers)
- [ ] P8-06 Release ZIP in project downloads
- [ ] P8-07 Tag release; final push; publish

---

## Standing rules (apply to every phase)

- Never commit .env*, session credentials, customer data, secrets.
- Every phase ends: green lint/typecheck/vitest/build → commit → update PROJECT_STATE.md + HANDOFF.md.
- Upstream remote stays read-only (fetch only, never push).
- No fabricated test results. Real-device tests only with a real WhatsApp account.

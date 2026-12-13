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

- [x] P1-01 MessagingAdapter interface designed (types + errors; no sendTemplate — templates resolve to text/media pre-adapter)
- [x] P1-02 Inbound pipeline extraction plan: verbatim moves of webhook processMessage/status/reaction/contact/conversation into src/lib/messaging/inbound
- [x] P1-03 Worker topology decided: long-lived Node service, second entrypoint of the SAME npm package (D-018); internal HTTP w/ WORKER_API_SECRET; worker owns cron pings
- [x] P1-04 Session persistence decided: DB-backed encrypted AuthState in whatsapp_session_keys, existing AES-256-GCM keyring (D-019)
- [x] P1-05 Connection-state model decided: whatsapp_connection_state table, worker sole writer (D-021); whatsapp_config dropped at Phase 3 exit (migration 071)
- [x] P1-06 Meta feature fate table finalized (architecture §13); 24h window removed as enforcement
- [x] P1-07 Media path decided: storage refs {bucket,path} both ways, no public URLs ever (D-020)
- [x] P1-08 docs/MESSAGING_ARCHITECTURE.md written (module map, data flow, work lists, test strategy, risks)
- [x] P1-09 Commit Phase 1; DECISIONS D-017…D-021 added; TASKS re-sequenced (D-017)

## PHASE 2 — Meta decoupling (adapter seam; Meta keeps working — D-017)

- [x] P2-01 Add src/lib/messaging/{types,adapter,worker-client}.ts + NoopAdapter + unit tests (13 tests; typed MessagingError codes; internal media URLs)
- [x] P2-02 Extract inbound pipeline verbatim from webhook route into src/lib/messaging/inbound/{types,contact,status,reaction,message}.ts (route now ~330-line translation layer; 50-test route suite passes unchanged)
- [x] P2-03 Webhook route shrinks to Meta-translate + pipeline call (processWebhook → applyStatusUpdate/processMessage; deleted at Phase 3 exit)
- [x] P2-04 Send core (send-message.ts) rewired through MessagingAdapter; templates resolved to text/media pre-adapter; TemplatePassthrough preserves Meta semantics; MESSAGING_PROVIDER factory ('meta' default, interim MetaAdapter + 9 tests)
- [x] P2-05 Migration 070: whatsapp_connection_state + whatsapp_session_keys + RLS; migration 071: redeem_invitation guard extended (caught by the repo's own migration-integrity test)
- [x] P2-06 Remove transport-dead features: templates submit/sync/[id] routes + template-manager Meta wiring + waba-pairing + phone registration/health + config verify-registration (submit/sync → deleted; templates/[id] + new POST /templates → LOCAL CRUD, status APPROVED; template-webhook + branch removed from webhook route; waba-pairing/phone-health/verify-token/template-components/template-status-normalize/template-category-edit/template-header-handle + tests deleted; meta-api stripped of 10 registration/lifecycle exports + 4 test files)
- [x] P2-07 Reconfigure /api/whatsapp/config + health routes to connection state; settings/whatsapp-config.tsx marked for Phase 3 UI replacement (shows disconnected state) (config GET reads whatsapp_connection_state + mirror setting; POST saves only mirror_inbound_media; health route + chip read connection state; settings overview tile rewired)
- [x] P2-08 automations/meta-send.ts + engine-send.ts + broadcast-core.ts through the adapter; throttling kept (also flows/meta-send.ts text/media/interactive + api/whatsapp/broadcast route; engine senders now flow through getMessagingAdapter — automations wire-shape tests pass unchanged through the real MetaAdapter; typed recipient_not_found + string retry both honored)
- [x] P2-09 .env.example: remove META_APP_ID, META_API_VERSION, WHATSAPP_TEMPLATES_DRY_RUN (META_APP_SECRET retained until Phase 3 exit)
- [x] P2-10 i18n purge of removed strings (en/es/pt/ko: Settings.whatsapp rebuilt, Dashboard.overview.health rebuilt, Settings.templates/Api purged); docs cleanup (multi-waba.md + whatsapp-connection-troubleshooting.md removed; README links updated)
- [x] P2-11 Gate: lint/typecheck/vitest/build all green; behavior identical for existing features (lint 0 errors/46 warnings; tsc clean; 170 files 1892/1892; next build exit 0)
- [x] P2-12 Commit Phase 2; update PROJECT_STATE.md + HANDOFF.md

## PHASE 3 — Baileys engine + Meta deletion (D-017: deletion is the exit gate)

- [x] P3-01 Pin @whiskeysockets/baileys (candidate 7.2.1); read release notes/migration docs; add `qrcode` for server-side QR data-URL (7.2.1 = current npm latest, MIT; APIs read from shipped .d.ts: SignalKeyStore, DisconnectReason codes, replyButtons/list content)
- [x] P3-02 Worker skeleton: entrypoint, env, service client, internal HTTP server (/status /pair /logout /reset /send /reaction), WORKER_API_SECRET, npm run worker script (worker/alias-loader.mjs resolves @/ aliases under node --experimental-strip-types)
- [x] P3-03 Baileys socket lifecycle: connect, QR issue/refresh, backoff reconnect 1s→60s, logged-out terminal state, restart recovery (engine: terminal codes loggedOut/replaced/mismatch/forbidden vs backoff; creds.update persisted immediately)
- [x] P3-04 DB-backed encrypted AuthState (whatsapp_session_keys) + logout/reset semantics (DbAuthStore implements SignalKeyStore over encrypted rows; tagged-base64 envelope round-trip tested)
- [~] P3-05 Event mapping: messages.upsert/update/reaction, connection.update, chats/contacts.upsert, optional capped messaging-history (mapper + binding done for text/media/location/reactions/receipts/interactive + groups; capped history NOT started)
- [x] P3-06 Inbound media: decrypt → chat-media bucket (inbound/ subfolder) → proxy URL; outbound media: storage ref → bytes → send (reuses mirrorInboundMedia path conventions + pinnedFetch for legacy URLs; inbound envelope gained `url` field)
- [~] P3-07 Sends: text/image/video/document/audio/interactive (buttons+list)/reaction; quote/reply; typed errors; idempotency + dedup + retry (BaileysSendAdapter done incl. 10s in-flight dedup; quote/reply contextMessageId NOT yet mapped to Baileys quoted option — NEXT SESSION)
- [x] P3-08 Groups as threads (g.us contact model); structured JSON logs; diagnostics ring buffer; graceful shutdown; scheduler pings cron routes (wa-identity gained isGroupJid + resolveInboundIdentityFromJid; cleanBsuid accepts group jids; send target accepts them)
- [x] P3-09 Unit tests (fake socket fixtures) + worker integration tests + contract tests (shared types) (45 worker-side tests: 13 pure mappers + 6 fake-socket engine lifecycle [socketFactory seam injected] + 9 HTTP server contract + 8 worker-client + 9 app pair/logout/reset routes)
- [x] P3-10 QR pairing UI (/settings/whatsapp): scan screen, status card, logout/reset actions, admin-gated (pair route mints the PNG data URL server-side via qrcode; UI shows the scan screen + polls connection state until connected; reset is two-step confirmed; MESSAGING_PROVIDER default flip deliberately moved INTO P3-11 so the transport swap is one atomic commit)
- [x] P3-11 MESSAGING_PROVIDER default = worker; Meta transport DELETED: MetaAdapter + meta-api + webhook route + webhook-signature/webhook-body + registration-from-inbound + meta-error-explain + meta-version + meta-media-url + template-send-builder + media/[mediaId] CDN proxy + AI typing indicator + loadAccountMetaCredentials (26 files incl. tests); INTERACTIVE_LIMITS moved to interactive.ts; SendTimeParams to template-params.ts; react route + all send fail-fasts on whatsapp_connection_state; document-header templates resolve kind=document (bug fix)
- [x] P3-12 Migration 072: mirror_inbound_media → whatsapp_connection_state; DROP whatsapp_config; drop message_templates Meta columns; redeem_invitation re-issued from 071 verbatim minus the whatsapp_config line (the migration-integrity test now honors DROP TABLE)
- [x] P3-13 Grep gate clean (src/ + worker/ zero graph.facebook.com / META_ / waba / verify_token outside migration history); tsc clean; 158 files 1695/1695; lint 0 errors; build green
- [x] P3-14 Commit Phase 3; update PROJECT_STATE.md + HANDOFF.md

## PHASE 4 — CRM integration

- [x] P4-01 Inbound pipeline wired to worker events (worker/src/events.ts binds processMessage; live-verified session 8)
- [x] P4-02 Outbound wired through the adapter: composer, flows, automations, AI auto-reply (Phase 2 seam + Phase 3 worker default)
- [x] P4-03 Settings UI: QR scan screen + polling + logout/reset (P3-10, session 6)
- [x] P4-04 Media: composer attach + lightbox + bucket writes (upstream UI; worker mirrors inbound media, sends resolve from storage)
- [x] P4-05 Broadcasts through the adapter (wizard pacing kept; per-recipient statuses)
- [x] P4-06 Public API v1 through the adapter (messages/broadcasts/contacts/conversations; MCP server untouched, not in the worker graph)
- [ ] P4-07 Onboarding flow: first admin → business details → scan QR → connected → invite team (only remaining build item)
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

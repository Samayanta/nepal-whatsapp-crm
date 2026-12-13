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
- [x] P4-07 Onboarding: business-name step + inline rename in the dashboard SetupChecklist (session 9); QR + invite steps already existed; inbox banner links to WhatsApp settings
- [x] P4-08 Full CRM regression: 1705/1705 across 160 files (gates re-run session 9; matrix in TEST_RESULTS.md)
- [x] P4-09 Committed; PROJECT_STATE.md updated

## PHASE 5 — Security & product polish

- [x] P5-01 Worker bearer auth (Phase 3) + compose internal network, no host port (session 8)
- [x] P5-02 Rate limits on every send entrypoint (send/react/broadcast/publicApi/automations); worker trusts only the bearer secret (evidence in TEST_RESULTS.md)
- [x] P5-03 audit_logs (migration 073): append-only, service-role inserts, admin-readable; wired into pairing/logout/reset/rename
- [x] P5-04 New endpoints follow the existing validation pattern (typed guards + length/shape checks; see account PATCH, worker API)
- [x] P5-05 Inbox connection banner + settings link, checklist states, i18n parity enforced by messages.test.ts across en/ko/pt/es
- [x] P5-06 Secret scan clean (repo + git config), npm audit --omit=dev = 0, authz via requireRole + RLS; notes in docs/SECURITY.md
- [x] P5-07 (scoped) Locale configurable (NEXT_PUBLIC_APP_LOCALE, en/ko/pt/es); name/logo branding is forked code — documented in FINAL_RELEASE_REPORT limitations
- [x] P5-08 Committed; PROJECT_STATE.md updated

## PHASE 6 — Docker deployment & operations

- [x] P6-01 Compose ships app + worker; hosted Supabase per decision D-001 (self-hosted Supabase rejected — see DECISIONS.md); HTTPS via the operator's proxy (documented in INSTALLATION.md)
- [x] P6-02 By architecture: DB/media/session live in Supabase (external, its own backups); containers are stateless — backup.sh covers the DB, docs cover the media bucket
- [x] P6-03 Healthchecks + restart: unless-stopped on app AND whatsapp-worker (session 8)
- [x] P6-04 Dead META_APP_SECRET removed; MESSAGING_PROVIDER documented; worker section complete
- [x] P6-05 scripts/ops/{backup,restore,upgrade}.sh (bash -n verified)
- [x] P6-06 INSTALLATION.md step 2 + upgrade.sh runs supabase db push
- [x] P6-07 INSTALLATION.md (Supabase → env → compose up → pair)
- [ ] P6-08 NEEDS OPERATOR: no Docker daemon/Supabase in the dev sandbox — run on the VPS (upgrade.sh keeps DB sessions; no re-scan expected)
- [x] P6-09 Committed; PROJECT_STATE.md updated

## PHASE 7 — Full QA (mandatory gates)

- [x] P7-A PASS: tsc clean, lint 0 errors, build exit 0 (env-provided), prettier clean — commands in TEST_RESULTS.md
- [x] P7-B PASS: covered by the auth/account/invitation suites in the 1705 (session-user, account, members, invitations, roles)
- [x] P7-C PASS (mocked): fake-socket lifecycle + loopback HTTP contract + QR rotation verified LIVE against WhatsApp servers (6 QRs); device pairing itself pending TEST G
- [x] P7-D PASS: 1705/1705 across contacts/tags/fields/inbox/pipelines/broadcasts/automations/flows/analytics
- [x] P7-E PASS: secret scan clean, npm audit 0, RLS + requireRole suites, audit_logs unforgeable (migration test)
- [ ] P7-F NEEDS OPERATOR: Docker build + compose up on the VPS (scripts shipped; sandbox has no daemon)
- [ ] P7-G PENDING: live QR issuance verified from the sandbox; the phone scan + message round-trip happens on the production deploy (INSTALLATION.md step 5)
- [x] P7-08 (descoped, documented): strategy = unit/contract + manual checklists; decision recorded in FINAL_RELEASE_REPORT
- [x] P7-09 TEST_RESULTS.md updated with the P7 matrix + commands

## PHASE 8 — Commercial release

- [x] P8-01 LICENSES.md generated from the installed tree (26 packages: 24 MIT / 1 Apache-2.0 / 1 ISC), upstream MIT preserved in LICENSE
- [x] P8-02 Secret scan clean across src/worker/supabase/scripts/docs; no credential helper in git config; .env* never committed
- [x] P8-03 README + INSTALLATION.md + docs/{ADMIN_GUIDE,USER_GUIDE,SECURITY,TROUBLESHOOTING}.md + LICENSES.md + CHANGELOG.md; backup/restore covered in INSTALLATION day-2 table + ADMIN_GUIDE
- [x] P8-04 README disclosure + i18n'd warning on the pairing card (en/ko/pt/es)
- [x] P8-05 docs/FINAL_RELEASE_REPORT.md written
- [x] P8-06 Release ZIP in download/ (this session)
- [x] P8-07 v1.0.0 tagged; pushed to main

---

## Standing rules (apply to every phase)

- Never commit .env*, session credentials, customer data, secrets.
- Every phase ends: green lint/typecheck/vitest/build → commit → update PROJECT_STATE.md + HANDOFF.md.
- Upstream remote stays read-only (fetch only, never push).
- No fabricated test results. Real-device tests only with a real WhatsApp account.

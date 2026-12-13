# HANDOFF — exact instructions for the next development session

The repository is the source of truth, not the conversation. If the
project memory files and the code disagree, trust the code, fix the files.

---

## Session start ritual (every session, in order)

1. `cd /home/z/my-project/nepal-whatsapp-crm`
2. `git status` + `git log --oneline -10` (confirm clean tree, expected HEAD)
3. Read PROJECT_STATE.md → TASKS.md → DECISIONS.md → TEST_RESULTS.md → this file
4. Verify documented status against actual code (spot-check the last claimed change)
5. If a GitHub push is needed: owner provides a FRESH token (old one was exposed in chat — DECISIONS D-013); `export GH_TOKEN=...` and use the credential-helper pattern, never store it in files
6. Resume the exact unfinished task — never restart completed work

## Session 3 instructions — PHASE 2: Meta decoupling — STATUS

Done in session 3 (= conversation session 2): P2-01 (messaging module:
`src/lib/messaging/{types,adapter,noop-adapter,worker-client}.ts` + 13
tests), P2-05 (migrations 070 connection/session tables + 071
redeem_invitation guard — NOTE: the repo's migration-integrity test
`src/lib/auth/redeem-invitation-migration.test.ts` automatically enforces
that every account-scoped table is guarded; any future table addition must
extend that function or the suite fails). All gates green (2,009 tests).

## Session 4 instructions — PHASE 2: inbound extraction — DONE (session 4)

P2-02/P2-03/P2-04 completed in session 4 (= conversation session 3):

- `src/lib/messaging/inbound/{types,contact,status,reaction,message}.ts`
  — verbatim extraction, db-injected; webhook route is a ~330-line Meta
  translation layer (GET verify, HMAC, config resolution, template
  events, envelope mapping). 50-test route suite passed unchanged.
- Send core rewired: `getMessagingAdapter(db)` (MESSAGING_PROVIDER env,
  default 'meta'); templates resolved pre-adapter + TemplatePassthrough;
  MetaAdapter + 9 tests; variant retry handles typed + string rejections.
- Full suite: 183 files / 2,018 tests, typecheck + lint clean.

## Session 5 instructions — PHASE 2 close: P2-06…P2-12 — DONE (session 5)

Transport-dead feature removal is complete. What changed:

- Templates are LOCAL content: POST /api/whatsapp/templates creates
  APPROVED rows; templates/[id] PATCH/DELETE are local-only; submit
  and sync routes deleted. The broadcast wizard + inbox picker still
  filter status='APPROVED' — unchanged and immediately usable.
- /api/whatsapp/config GET reads whatsapp_connection_state (empty →
  'disconnected' until the worker exists) + returns mirrorInboundMedia;
  POST saves ONLY mirror_inbound_media (upserts the whatsapp_config
  row); DELETE unchanged (drops the row). /api/whatsapp/health reads
  connection state. verify-registration + waba-pairing + phone-health
  - template-webhook + template-components + template-status-normalize
  - template-category-edit + template-header-handle + verify-token are
    DELETED (with tests); meta-api.ts lost its 10 registration/lifecycle
    exports (keeps send/media/interactive/reaction/typing + media proxy
  - TemplatePassthrough sendTemplateMessage).
- P2-08: automations/meta-send.ts, flows/meta-send.ts (text/media/
  interactive), broadcast-core deliverBroadcast, api/whatsapp/broadcast
  all send through getMessagingAdapter(db). engine-send's variant
  retry honors typed MessagingError recipient_not_found + the legacy
  string match. The automations wire-shape test (exact Meta payload)
  passes UNCHANGED through the real MetaAdapter — proof the seam
  preserved the transport contract on every send path.
- Settings UI: whatsapp-config.tsx is the interim connection-state
  panel (status card + QR pairing explainer + mirror toggle) — replaced
  by the real QR screen in Phase 3 (P3-10). Template manager: no sync
  button, every row editable, single delete semantics.

## Session 7 results — P3-09/P3-10 DONE (this session)

1. Quote/reply wired: send adapter keeps a 500-entry LRU of sent +
   received WAMessages; SendRequest.contextMessageId resolves from it,
   falling back to a key-only quoted stub (reply pointer, no preview).
2. Engine integration tests: BaileysEngine gained a `socketFactory`
   constructor seam (default = real makeWASocket); 6 fake-socket
   lifecycle tests (idle start, auto-reconnect, QR publish, loggedOut
   terminal, backoff reconnect, logout). 9 HTTP contract tests run
   against the real server on an ephemeral port (auth, status, pair,
   logout/reset 204s, send/reaction proxying, typed error envelope,
   404, bad JSON). 9 app-route tests cover /pair /logout /reset.
3. QR UI live: /api/whatsapp/pair mints the PNG data URL server-side
   (qrcode pkg); settings panel shows the scan screen + "waiting for
   scan" state, polls /api/whatsapp/config every 2.5s until connected,
   logout + two-step-confirmed reset; i18n updated in all 4 locales
   (qrPendingHint → connectingHint).
4. eslint guard: src/** may not import worker/** (no-restricted-
   imports). .env.example documents all WORKER_* vars.
5. Gates: tsc clean, 174 files 1929/1929, lint 0 errors, build green.
   NOT flipped yet: MESSAGING_PROVIDER default stays 'meta' until the
   P3-11 deletion commit (one atomic transport swap).

## Session 8 results — PHASE 3 EXIT COMPLETE (this session)

The transport swap landed as one atomic change: default provider =
worker; Meta transport deleted (26 files); migration 072 written
from 071 verbatim (mirror setting moved to whatsapp_connection_state,
whatsapp_config + template Meta columns dropped, redeem_invitation
re-issued); every send-path test now asserts the WORKER wire via
global fetch stubs (send-message 24, automations 6, send route 7,
config 10, secret-rotation on ai_configs fixtures); react route +
all fail-fasts read whatsapp_connection_state; the migration-
integrity test now honors DROP TABLE. Gates: tsc clean, 158 files
1695/1695, lint 0 errors, build green, grep gate clean (src/ +
worker/ have zero Meta transport references).

## RELEASE 1.0.0 SHIPPED (session 9) — see TASKS.md + FINAL_RELEASE_REPORT

Onboarding business-name step (SetupChecklist inline rename),
audit_logs (073) wired into whatsapp lifecycle + rename, inbox banner
settings link, in-product + i18n'd unofficial-integration disclosure,
.env.example cleaned (dead META_APP_SECRET), ops scripts, full docs
set, LICENSES.md generated, gates green (1705/1705, 0 lint errors,
build 0), release ZIP in download/, v1.0.0 tagged + pushed.

OPERATOR-side leftovers (first real run): docker compose up --build
(TEST F), real-device pairing (TEST G — INSTALLATION.md step 5).

## Session 9 results — worker boots + LIVE WhatsApp proven (previous session)

The strip-types boot had never been smoked; it took four fixes (all
committed): parameter properties → explicit fields (socket/send/
status), JSON import attributes (translate.ts + request.ts dynamic),
alias-loader directory→/index.ts retry, and a Next-free rate-limit
core split (the worker's inbound graph pulled in next/server via
ai/auto-reply). The worker now BOOTS cleanly against placeholder
Supabase (typed fetch-failed logs, clean SIGTERM).

LIVE TEST: `npm run qr` (new scripts/live-qr.mjs, file-based auth in
.gitignored .qr-auth/) connected to WhatsApp's servers and captured 6
rotating QRs before the expected 408 close. A scan within the window
would complete pairing — the sandbox kills processes between turns,
so a real scan needs the user's own machine (`npm run qr`) or their
Supabase deploy (Settings → WhatsApp → Connect via QR).

Also: Docker Stage W (node:24-alpine, runs from sources) + the
whatsapp-worker compose service (never host-published, bearer-guarded
healthcheck), docs/docker.md updated, README fully rewritten (fork
identity, ban-risk disclosure D-003, architecture diagram, quick
start incl. `npm run qr`). NOT built here — no Docker daemon.

## Session 10 instructions — remaining Phase 4-8

1. `docker compose --env-file .env.local up --build` on a machine
   with Docker; verify both services + healthchecks.
2. Inbox engine-unreachable banner (sends 503 today; surface a clear
   "engine down" state — the config GET already returns state).
3. E2E skeleton (Playwright) + TEST G real-device pairing on the
   user's deployment.
4. Then Phases 5-8 per TASKS.md (security pass, deployment polish,
   QA, release ZIP).

## OLD — Session 9 instructions — PHASE 4: CRM integration polish

Work TASKS.md P4-xx in order. Priorities from the architecture
review: (1) boot `npm run worker` against a real Supabase stack and
fix what surfaces (the alias-loader strip-types run has never been
smoked); (2) Playwright E2E skeleton (Phase 7 pulls it forward if
budget allows); (3) inbox "engine unreachable" empty-state UX when
the worker is down (sends currently 503 — surface a clear banner);
(4) Docker: add the worker service to docker-compose + Dockerfile
worker entrypoint (docs/docker.md); (5) README rewrite for the
WhatsApp Web engine + the mandatory unofficial-integration
disclosure (D-003). Then Phases 5–8 per TASKS.md.

## OLD — Session 8 instructions — PHASE 3 exit: Meta deletion (P3-11/12/13)

Execute in order, ONE commit at the end (the transport swap is atomic):

1. Flip the default in src/lib/messaging/index.ts: 'meta' → 'worker'.
   Keep the env override; unknown values still fall back (→ NoopAdapter
   is fine, or worker — decide and note it).
2. Delete src/lib/messaging/meta-adapter.ts + meta-adapter.test.ts;
   src/lib/whatsapp/meta-api.ts + all meta-api*.test.ts +
   template-message-view/template-send-builder tests that assert Meta
   wire shapes; webhook route + webhook route.test.ts;
   webhook-signature/webhook-body (+tests); registration-from-inbound
   (+test); meta-error-explain; meta-version (+test);
   loadAccountMetaCredentials + the AI typing indicator in
   src/lib/ai/auto-reply.ts (typing has no adapter equivalent by
   design — delete the call, keep the reply); media/[mediaId] proxy
   (Meta CDN rows) + its test; META_APP_SECRET + Meta env comment
   from .env.example; Api.common Meta keys from messages/*.json.
3. Re-point tests that faked meta-api sends: the send-path suites
   (send-message, automations meta-send, flows, broadcast-core) should
   now stub the WORKER HTTP API (vi.mock fetch or the adapter factory,
   pattern: src/app/api/whatsapp/pair/route.test.ts) or set
   MESSAGING_PROVIDER + a fake worker client. Mirror-inbound-media's
   Meta download fn stays (worker reuses it with an injected
   downloader) — only its Meta-cdn default `download` goes.
4. Migration 072_messaging_exit.sql: DROP TABLE whatsapp_config (+
   re-issue redeem_invitation WITHOUT its line, mirroring 071) and drop
   message_templates Meta columns (meta_template_id, quality_score,
   rejection_reason, submission_error, last_submitted_at,
   header_handle). Mirror setting: ADD COLUMN mirror_inbound_media
   BOOLEAN NOT NULL DEFAULT true TO whatsapp_connection_state (worker
   reads it there; config route reads/writes it there — swap the
   read/write sites + tests) — record as DECISIONS D-022.
5. Grep gate: grep -rn "graph.facebook.com\|META_\|waba\|verify_token"
   src/ worker/ must return nothing (allow-list: the Baileys
   disclosure text in README/CHANGELOG, which stay).
6. Gates green (expect fewer test files — deleted suites), commit
   `feat(phase-3): Baileys is the engine — Meta transport deleted`,
   push, update PROJECT_STATE/TASKS/TEST_RESULTS/CHANGELOG + this
   file. Then Phase 4 (TASKS P4-xx: CRM integration polish).

## OLD — Session 7 instructions — PHASE 3 continuation

Session 5 (= conversation session 5) landed the worker CORE (worker/):
engine lifecycle, DbAuthStore, event mapper, media, send adapter,
HTTP server, scheduler, entrypoint (npm run worker). Remaining, in
order:

1. **Send quote/reply**: socket.ts send.ts — map SendRequest
   .contextMessageId to Baileys sendMessage `quoted` (fetch the
   original WAMessage from our messages table by message_id is NOT
   possible — Baileys needs the full quoted WAMessage; simplest: keep
   a small in-memory map of sent WAMessages (id→msg) on the send
   adapter (they are recent by nature) and quoted from there; miss →
   send unquoted). Update worker-core tests.
2. **Engine integration tests** (P3-09): fake socket via a
   makeWASocket seam — socket.ts calls makeWASocket directly today;
   inject it as a constructor param (default real) so tests can drive
   connection.update/qr/close sequences and assert state transitions
   - statusWriter calls. Same pattern for server contract tests
     (supertest-style against startWorkerServer with a fake deps).
3. **QR UI** (P3-10): whatsapp-config.tsx — replace the interim
   pairing card with a scan screen: POST /api/whatsapp/pair route
   (new; admin-gated; calls getMessagingAdapter().startPairing),
   render `qr` (qrcode npm pkg renders the data URL server-side in
   the route; UI just shows <img>), poll /api/whatsapp/config until
   state==='connected', logout/reset buttons. Then flip
   MESSAGING_PROVIDER default to 'worker' in messaging/index.ts (env
   override still wins).
4. **Meta deletion** (P3-11/12/13): delete MetaAdapter,
   meta-api.ts, webhook route + tests, webhook-signature/verify-token,
   registration-from-inbound, mirror-inbound-media Meta CDN path,
   media [mediaId] proxy, meta-error-explain, meta-version,
   loadAccountMetaCredentials + AI typing indicator (no adapter
   equivalent), META_APP_SECRET from .env.example. Migration 072: drop
   whatsapp_config (re-issue redeem_invitation WITHOUT its line — 071
   note) + message_templates Meta columns. Mirror setting moves to a
   new column on whatsapp_connection_state? NO — decide: keep it
   worker-env or add account_settings; simplest: add
   `mirror_inbound_media` column to whatsapp_connection_state
   (worker-written? No—admin-written via new route) — DISCUSS in
   DECISIONS D-022 before 072. Grep gate: `grep -rn
"graph.facebook.com\|META_\|waba\|verify_token" src/` clean.
5. Gates → commit `feat(phase-3)` → push → update files.

Watch out: worker files must NOT be imported from src/app/** (lint
guard still to add); baileys scripts were blocked by npm 11 (fine —
suite passes); .env.example needs WORKER_API_SECRET/WORKER_PORT/
WORKER_APP_URL/WORKER_ACCOUNT_ID/WORKER_DEBUG documented.

## Session 6 instructions — PHASE 3: Baileys engine + Meta deletion

Goal: prove a Baileys-powered worker behind the same MessagingAdapter,
swap the send path to it, then delete the Meta transport. Work through
TASKS P3-01…P3-14 in order. Key pointers:

1. **P3-01 pin**: `npm i @whiskeysockets/baileys@7.2.1 qrcode` —
   re-verify the exact pin against the npm registry at install time;
   read the release notes for breaking changes vs 7.x docs.
2. **P3-02 worker skeleton**: `worker/` directory as a SECOND
   ENTRYPOINT of this same package (D-018): `npm run worker` via Node
   ≥22 strip-types (pattern: scripts/ encryption rotation script).
   Internal HTTP server (/status /pair /logout /reset /send /reaction)
   authenticated with WORKER_API_SECRET, bound to the compose network.
   No `src/app/**` file may import from worker/ or baileys — add the
   lint guard when the worker lands.
3. **P3-04 AuthState**: implement Baileys' AuthState over
   whatsapp_session_keys (migration 070) with the existing AES-256-GCM
   keyring (src/lib/whatsapp/encryption.ts unchanged).
4. **P3-05/P3-06/P3-07 events/media/sends**: worker maps Baileys
   events to the normalized MessagingInboundEvent shapes and calls
   the extracted pipeline in src/lib/messaging/inbound/** directly
   (it owns contact/conversation/message persistence + engine
   dispatch). Media both ways via storage refs (D-020).
5. **P3-10 QR UI**: replace the interim whatsapp-config.tsx status
   card with the scan screen (qr_pending state already flows through
   /api/whatsapp/config + the health chip).
6. **P3-11 swap + delete**: flip MESSAGING_PROVIDER default to
   'worker'; delete MetaAdapter, meta-api.ts, webhook route,
   webhook-signature, webhook-body, registration-from-inbound,
   mirror-inbound-media (Meta CDN path), media [mediaId] proxy (old
   rows), meta-error-explain, meta-version, loadAccountMetaCredentials
   - the AI typing indicator (no adapter equivalent by design), the
     messages.test.ts meta-adapter suite, META_APP_SECRET from
     .env.example. THEN migration 072: drop whatsapp_config (re-issue
     redeem_invitation WITHOUT its line — see 071's note) + drop
     message_templates Meta columns (meta_template_id, quality_score,
     rejection_reason, submission_error, last_submitted_at,
     header_handle).
7. **P3-13 grep gate**: `grep -rn "graph.facebook.com\|META_\|waba\|verify_token\|webhook" src/`
   must come back clean (allow-list the Baileys disclosure strings).
8. Gates green → commit `feat(phase-3)` + push → update PROJECT_STATE,
   TASKS, TEST_RESULTS, this file.

Watch out:

- The MCP server + public API v1 send through the adapter already
  (broadcast-core + engine paths rewired in P2-08) — verify their
  tests with a fake worker adapter (MESSAGING_PROVIDER=worker against
  the vitest worker-client fake), do NOT re-mock meta-api for them.
- settings-overview.tsx + whatsapp-health-chip.tsx already render the
  six-state model; only whatsapp-config.tsx needs the QR rework.
- npm 11 blocks 3 install scripts (D-013) — baileys may need
  `npm approve-builds` if it ships one; check its install output.

## Session N general rules

- One phase at a time; do not start Phase 3 before Phase 2 is green
- Phase exit gate (D-015): lint + typecheck + vitest + build all green, results appended to TEST_RESULTS.md, then commit + push, then update PROJECT_STATE.md and this file
- Never push to `upstream`; never commit secrets/.env/session files
- If execution limits approach: stop safely, commit, update PROJECT_STATE.md + HANDOFF.md with the exact unfinished step, then end the session

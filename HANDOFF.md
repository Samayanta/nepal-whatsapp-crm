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

## Session 5 instructions — PHASE 2 continues: P2-06/P2-07 feature removal

Goal: delete the features no transport can support (MESSAGING_ARCHITECTURE.md
§13 REMOVE rows) and re-point config/health to the new connection state.
These routes/UI exist ONLY for Meta constructs:

1. **Delete** `src/app/api/whatsapp/templates/{submit,sync}/route.ts` and
   `templates/[id]/route.ts` Meta lifecycle parts (keep local CRUD if it
   backs the template picker) + `template-webhook.ts` + its route-hook in
   processWebhook (`isTemplateWebhookField` branch) + their tests.
2. **Delete** `waba-pairing.ts`, `phone-health.ts` + tests; simplify
   `/api/whatsapp/health` to read `whatsapp_connection_state` (migration
   070) — return state 'disconnected' while no worker exists (table is
   empty until Phase 3). Remove `getPhoneNumberHealth` usage.
3. **Delete** `/api/whatsapp/config/verify-registration` + registration
   UI bits (waba-pairing components) from whatsapp-config.tsx; config
   route keeps only fields that survive any transport
   (mirror_inbound_media toggle).
4. `meta-api.ts` stays (MetaAdapter + webhook media proxy still need it
   until Phase 3 exit) — but delete its template/registration/health
   exports once steps 1–2 remove their call sites (keep test files in
   sync).
5. i18n purge (en/es/pt/ko) of removed strings; update TASKS P2-09/P2-10
   as you go; gates green; commit `feat(phase-2): remove transport-dead
   Meta features`; update PROJECT_STATE + this file; push.

Then P2-08: rewire `automations/meta-send.ts` + `engine-send.ts` +
`broadcast-core.ts` attempt closures through `getMessagingAdapter(db)`
(the pattern is proven in send-message.ts — same shape), keeping their
existing tests passing by noting their fakes now flow through the real
MetaAdapter (config comes from THEIR db fakes — check each test harness
serves whatsapp_config, add it where missing).

Watch out:
- `/api/whatsapp/media/[mediaId]` (Meta CDN proxy) still serves OLD
  inbound media rows — keep it until Phase 3 replaces the backend.
- The broadcast wizard's template picker reads message_templates —
  local rows keep working; only Meta sync/submit/status die.
- Do NOT delete the webhook route or whatsapp_config reads in
  MetaAdapter (D-017 — Meta still owns the live transport until
  Phase 3 proves Baileys).

## Session N general rules

- One phase at a time; do not start Phase 3 before Phase 2 is green
- Phase exit gate (D-015): lint + typecheck + vitest + build all green, results appended to TEST_RESULTS.md, then commit + push, then update PROJECT_STATE.md and this file
- Never push to `upstream`; never commit secrets/.env/session files
- If execution limits approach: stop safely, commit, update PROJECT_STATE.md + HANDOFF.md with the exact unfinished step, then end the session

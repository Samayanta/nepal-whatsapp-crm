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

## Session 4 instructions — PHASE 2 continues: P2-02/P2-03 inbound extraction

**This is the biggest single chunk of Phase 2. Read before editing:**
- docs/MESSAGING_ARCHITECTURE.md §4, §6, §15 (target module map)
- src/app/api/whatsapp/webhook/route.ts in FULL (1,475 lines)
- src/app/api/whatsapp/webhook/route.test.ts (behavior contract)

Extraction plan (verbatim moves — do NOT redesign while moving):
1. Move from the route into `src/lib/messaging/inbound/`:
   - `identity.ts`: `resolveInboundIdentity` usage + `contactIdentityPatch`
     (route lines ~1242-1308) — depends only on wa-identity.ts + db
   - `contact.ts`: `findContactByWaUserId`, `findOrCreateContact`,
     `findOrCreateConversation` (~1242-1475)
   - `status.ts`: `handleStatusUpdate` body → `applyStatusUpdate(db, accountId, {messageId, status, failure, timestampIso})` (already thin over
     `applyMessageStatus` + `applyBroadcastRecipientStatus` + `dispatchWebhookEvent`)
   - `reaction.ts`: `handleReaction` (+ `lookupInternalIdByMetaId`)
   - `message.ts`: `processMessage` + `parseMessageContent` — the core;
     keep the flows/automations dispatch tail (`dispatchInboundToFlows`,
     `runAutomationsForTrigger`, `resumeAwaitingReply`) INSIDE
   - Take `supabaseAdmin`/db as parameters (functions must accept a
     SupabaseClient — the worker will pass its own service client).
2. The route keeps ONLY: GET verify (hub.challenge), HMAC verification,
   Meta payload → normalized events → pipeline calls.
3. Move/extend the route test: behavior must be byte-identical. The
   route test becomes a thin test of translation; the pipeline tests
   live next to the extracted modules (import them from the old test
   file where the logic now lives).
4. Gates after each module move (typecheck + `npx vitest run src/lib/messaging src/app/api/whatsapp`), full gates at the end.
5. Commit `feat(phase-2): extract provider-agnostic inbound pipeline`;
   update PROJECT_STATE + this file; push.

Then continue P2-04 (send-core rewire + interim MetaAdapter) per the
original Session 3 instructions below (steps 4-10 still pending).

Remaining from the original plan (steps still valid):
- P2-04 Send core: in `src/lib/whatsapp/send-message.ts` replace the
  `attempt()` Meta calls with a `MessagingAdapter.send()` call; templates
  resolve to text/media BEFORE the adapter (use templateContentText +
  header media); keep phone-variant retry; add a temporary MetaAdapter
  implementing MessagingAdapter around meta-api (deleted in Phase 3).
- P2-06/P2-07 Remove transport-dead features (§13 REMOVE rows) and
  reconfigure config/health routes to connection state.
- P2-08 Rewire automations/meta-send.ts + broadcast-core.ts through the adapter.
- P2-09/P2-10 env + i18n + docs cleanup.
- P2-11 Record gates in TEST_RESULTS.md; P2-12 commit/push/update memory.

Watch out:
- Upstream AGENTS.md: Next.js 16 conventions — read bundled docs before
  writing app code.
- Keep `whatsapp_config` reading in MetaAdapter until Phase 3.
- Do NOT delete the webhook route in Phase 2 (it stays live per D-017).
- Tests: vitest only; no new framework.

## Session N general rules

- One phase at a time; do not start Phase 3 before Phase 2 is green
- Phase exit gate (D-015): lint + typecheck + vitest + build all green, results appended to TEST_RESULTS.md, then commit + push, then update PROJECT_STATE.md and this file
- Never push to `upstream`; never commit secrets/.env/session files
- If execution limits approach: stop safely, commit, update PROJECT_STATE.md + HANDOFF.md with the exact unfinished step, then end the session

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

## Session 3 instructions — PHASE 2: Meta decoupling (adapter seam)

Goal: TASKS.md P2-01…P2-12. **Read docs/MESSAGING_ARCHITECTURE.md fully first** —
it is the implementation contract for this phase (§4 module map, §5 interface,
§6 events, §14 sequencing, §15 file-level work list). DECISIONS D-017…D-021
explain why the phase is ordered this way.

Execution order (each step keeps lint/typecheck/vitest/build green):
1. P2-01 `src/lib/messaging/types.ts` + `adapter.ts` + `worker-client.ts`
   (NoopAdapter: every send → typed `not_paired` MessagingError) + unit tests.
2. P2-02 Extract the inbound pipeline VERBATIM from
   `src/app/api/whatsapp/webhook/route.ts` into
   `src/lib/messaging/inbound/{identity,contact,message,status,reaction}.ts`
   — copy the functions + their behavior; move/adapt the existing webhook
   tests (`rg -l "webhook" src/lib/whatsapp/*.test.ts` and the route test).
3. P2-03 Webhook route becomes: Meta payload → normalized events → pipeline.
4. P2-04 Send core: in `src/lib/whatsapp/send-message.ts` replace the
   `attempt()` Meta calls with a `MessagingAdapter.send()` call; templates
   resolve to text/media BEFORE the adapter (use templateContentText +
   header media); keep phone-variant retry; add a temporary MetaAdapter
   implementing MessagingAdapter around meta-api (deleted in Phase 3).
5. P2-05 Migration 070 (`supabase/migrations/070_messaging_connection_state.sql`):
   whatsapp_connection_state + whatsapp_session_keys + RLS (design §8–§9).
6. P2-06/P2-07 Remove transport-dead features (§13 REMOVE rows) and reconfigure
   config/health routes to connection state.
7. P2-08 Rewire automations/meta-send.ts + broadcast-core.ts through the adapter.
8. P2-09/P2-10 env + i18n + docs cleanup.
9. P2-11 Run all gates; record in TEST_RESULTS.md (note the expected test-count
   drop from deleted Meta-only suites).
10. P2-12 Commit `feat(phase-2): messaging adapter seam + inbound pipeline extraction`;
    push; update PROJECT_STATE.md + this file.

Watch out:
- Upstream AGENTS.md: Next.js 16 conventions — read bundled docs before
  writing app code.
- Keep `whatsapp_config` reading in MetaAdapter until Phase 3 (it still owns
  the live transport). The new connection-state table is written by the
  worker only — Phase 2 leaves it unused-but-created (schema ready for 071).
- Do NOT delete the webhook route in Phase 2 (it stays live per D-017).
- Tests: vitest only; no new framework.

## Session N general rules

- One phase at a time; do not start Phase 3 before Phase 2 is green
- Phase exit gate (D-015): lint + typecheck + vitest + build all green, results appended to TEST_RESULTS.md, then commit + push, then update PROJECT_STATE.md and this file
- Never push to `upstream`; never commit secrets/.env/session files
- If execution limits approach: stop safely, commit, update PROJECT_STATE.md + HANDOFF.md with the exact unfinished step, then end the session

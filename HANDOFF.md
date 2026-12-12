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

## Session 2 instructions — PHASE 1: Architecture & implementation plan

Goal: turn the Phase 0 audit into a concrete, reviewed implementation plan and
commit it. Tasks P1-01…P1-09 in TASKS.md.

Key inputs (read these files first):
- docs/PHASE0_BASELINE_AUDIT.md §5 (Meta dependency inventory = removal map)
- docs/PHASE0_BASELINE_AUDIT.md §10 (transformation seams and risks)
- src/lib/whatsapp/send-message.ts — the outbound seam: `sendMessageToConversation` validates params then calls Meta; Phase 2/3 replaces the Meta call with `MessagingAdapter.send*`
- src/app/api/whatsapp/webhook/route.ts — the inbound seam: `processMessage`, `handleStatusUpdate`, `handleReaction`, `findOrCreateContact`, `findOrCreateConversation`, `parseMessageContent` (1,475 lines) — Phase 2/4 extracts these into a provider-agnostic `src/lib/messaging/inbound/` library the Baileys worker can call
- src/lib/auth/roles.ts — role model owner/admin/agent/viewer (no rework needed)
- supabase/migrations/015/067 — whatsapp_config Meta fields to retire
- src/lib/whatsapp/encryption.ts — AES-256-GCM + keyring; reuse for Baileys session creds
- upstream AGENTS.md: Next.js 16 has breaking changes — read node_modules/next/dist/docs/ before writing app code

Phase 1 deliverables:
1. docs/MESSAGING_ARCHITECTURE.md — adapter interface, worker topology (D-005), event flow diagrams, session/credential storage design (D-006), media path, DB model for connection state, fate of each Meta feature (D-009 table)
2. Decide self-hosted Supabase vs plain Postgres (D-008 open point) — weigh: realtime inbox, storage buckets, auth emails, RLS RPCs
3. Update TASKS.md Phase 2/3 items into a concrete file-level work list
4. Commit as `docs(phase-1): messaging architecture and implementation plan`

Phase 1 done-means: any engineer (or agent session) can execute Phase 2/3/4
from the documents alone, without re-deriving decisions.

## Session N general rules

- One phase at a time; do not start Phase 3 before Phase 2 is green
- Phase exit gate (D-015): lint + typecheck + vitest + build all green, results appended to TEST_RESULTS.md, then commit + push, then update PROJECT_STATE.md and this file
- Never push to `upstream`; never commit secrets/.env/session files
- If execution limits approach: stop safely, commit, update PROJECT_STATE.md + HANDOFF.md with the exact unfinished step, then end the session

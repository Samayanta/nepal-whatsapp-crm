# PUSH STATUS — what this branch currently holds (2026-12-17)

This commit is a RECORDS-ONLY sync from the active development sandbox.
Read PROJECT_STATE.md (status) and TASKS.md (task ledger) first.

## What is on `main` right now

- CODE: the superseded "old lineage" tree (release-1.0.0, 2026-12-13,
  Supabase-based) — now preserved verbatim on the branch
  `legacy-release-1.0.0`.
- RECORDS: this commit's updated memory files (TASKS.md, PROJECT_STATE.md,
  PUSH_STATUS.md) reflecting the CURRENT active tree's true state.

## The active tree (not yet pushed)

The current lineage (local stack — Supabase removed; Baileys worker is
the only WhatsApp transport) lives in the development sandbox and is
verified green at the P5-01 exit: tsc 0 errors / lint 0 errors /
172 test files, 1911 tests / build exit 0. It cannot be pushed here
yet: a full-tree push needs a GitHub token, and the token value was
lost to context resets (it was only ever exposed in chat, never stored
in files). The MCP file tools cannot carry a 6.8 MB / 685-file tree.

## What is needed to finish the push

Provide a GitHub token (the old one, or a freshly rotated one) to the
active development session; then push the sandbox VCS of record. The
old-lineage code on main is replaced by the current tree; the legacy
branch keeps the old release.

## Verified state of the active tree (evidence in sandbox TEST_RESULTS.md)

- Phases 0-4 complete and verified (Phase 4 exit gates 2026-12-17:
  Baileys worker is the only WhatsApp transport, zero Meta source refs).
- P5-01 complete: real-DB smoke 12/12 + 39 invariant tests ported onto
  the worker-driven pipeline (idempotency, BSUID contacts, referral,
  reactions, failed-status reasons, button taps).
- Next: P5-02 outbound surfacing (see PROJECT_STATE.md "Next action").
- TEST G (real-device WhatsApp acceptance) remains PENDING by design —
  never fabricated.

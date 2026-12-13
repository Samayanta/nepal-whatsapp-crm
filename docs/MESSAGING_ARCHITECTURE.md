# Messaging Architecture — Nepal WhatsApp CRM

**Phase:** 1 (architecture & implementation plan) · **Status:** approved for implementation
**Precedes:** Phase 2 (Meta decoupling), Phase 3 (Baileys engine), Phase 4 (CRM integration)
**Inputs:** docs/PHASE0_BASELINE_AUDIT.md, DECISIONS.md D-001…D-016

---

## 1. Goals and constraints

1. Replace the Meta WhatsApp Cloud API with a persistent, Baileys-powered
   WhatsApp Web connection (D-003), via a provider-independent adapter (D-004).
2. Preserve every CRM feature and the existing Supabase data model (D-002,
   D-010); avoid unnecessary migrations.
3. Single tenant per installation: one business (account), one WhatsApp number.
4. Worker runs as a persistent process — never inside Next.js route handlers
   (D-005). Baileys is installed from npm, pinned (candidate: 7.2.1, current
   stable, MIT — pin confirmed at Phase 3 start).
5. No spam/abuse tooling (D-007); QR pairing; sessions encrypted at rest (D-006);
   admin-visible connection state; CRM usable while WhatsApp is down.

## 2. What stays, what changes (summary)

| Area                                                                | Decision                                                                                                                                                                         |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Next.js app, routes, UI, auth, roles, RLS                           | **Unchanged**                                                                                                                                                                    |
| Supabase Postgres + Realtime + Storage + Auth                       | **Unchanged** (inbox live updates already come from `postgres_changes` on `messages`/`conversations`, so a worker writing rows keeps the UI live with **zero frontend changes**) |
| `sendMessageToConversation` (send core)                             | **Kept** — its Meta call block becomes an adapter call                                                                                                                           |
| Webhook inbound pipeline (contact/conversation/message persistence) | **Kept** — extracted from the route file into `src/lib/messaging/inbound/` and fed by the worker                                                                                 |
| `whatsapp_config` (Meta tokens)                                     | **Retired** — replaced by `whatsapp_connection_state`                                                                                                                            |
| Meta transport (meta-api, webhook route, WABA, templates lifecycle) | **Deleted** once Baileys is proven (D-017 sequencing)                                                                                                                            |

## 3. Target topology

```
                         ┌──────────────────────────────────────────────┐
                         │                 VPS (docker compose)        │
 Browser ──HTTPS──▶ ┌─────┴─────┐        ┌──────────────┐                │
 (agents, owner)   │  Next.js  │  HTTP  │ WhatsApp     │◄── WhatsApp    │
                   │  app      │───────▶│ worker       │    Web (Baileys│
                   │  :3000    │  send/ │ (Node, :4000 │    socket)     │
                   │           │  status│  internal)   │                │
                   └─────┬─────┘        └──────┬───────┘                │
                         │  service-role       │ service-role           │
                         ▼  supabase-js        ▼ supabase-js            │
                   ┌──────────────────────────────────┐                │
                   │ Supabase Postgres + Realtime +    │                │
                   │ Storage (buckets)                 │                │
                   └──────────────────────────────────┘                │
        Browser ◀──Realtime (postgres_changes: messages/conversations)──┘
```

- **App → worker:** internal HTTP (send, get status, pair, logout, reset),
  authenticated with `WORKER_API_SECRET`, bound to the compose network only.
- **Worker → Postgres/Storage:** service-role `supabase-js` (same privileges
  the webhook uses today, same account-scoping discipline).
- **Worker → app (cron):** the worker owns a 1-minute scheduler that pings
  `/api/automations/cron` + `/api/flows/cron` with `AUTOMATION_CRON_SECRET`
  over localhost — removes the host-cron requirement without touching the
  engines (kept optional: external cron still works).
- Worker never published to the internet; no inbound webhooks anywhere.

## 4. Module map (new code)

```
src/lib/messaging/
  types.ts              provider-agnostic types: ConnectionInfo, send requests,
                        results, normalized inbound events (§6)
  adapter.ts            MessagingAdapter interface + typed errors
  worker-client.ts      app-side HTTP client implementing MessagingAdapter
                        against the worker API (fetch + WORKER_API_SECRET)
  outbound.ts           (evolves from send-message.ts) — same core, adapter call
  inbound/
    identity.ts         (from webhook) identity → contact resolution helpers
    contact.ts          findOrCreateContact, findOrCreateConversation
                        (extracted verbatim from webhook route)
    message.ts          processInboundMessage — persist message, update
                        conversation, trigger flows/automations, webhooks
    status.ts           applyStatusUpdate — messages + pending statuses +
                        broadcast mirror (from handleStatusUpdate)
    reaction.ts         applyInboundReaction
    history.ts          optional first-pairing chat-history ingestion (capped)
worker/
  src/index.ts          entrypoint: env, supabase client, scheduler, server
  src/baileys/socket.ts BaileysAdapter — connection lifecycle, QR, reconnect
  src/baileys/send.ts   send text/media/interactive/reaction (protocol format)
  src/baileys/events.ts Baileys event → normalized MessagingEvent mapping
  src/baileys/media.ts  download inbound media (decrypt) → Storage upload;
                        read outbound media from Storage
  src/baileys/auth-store.ts  DB-backed encrypted AuthState (§8)
  src/server.ts         internal HTTP API (/status /pair /logout /reset
                        /send /reaction)
  src/log.ts            structured JSON logs + in-memory diagnostic ring buffer
```

Shared code is imported by both processes (single package — D-018); the worker
is a **second entrypoint of the same npm package** (`npm run worker`), not a
separate workspace, so there is one lockfile, one vitest, one lint/tsc scope.
Baileys is a normal dependency that Next never bundles (no `src/app/**` file
imports it — enforced by lint rule in Phase 3).

## 5. MessagingAdapter interface (implementation draft)

```ts
// src/lib/messaging/types.ts
export type ConnectionState =
  | 'disconnected' // never paired or after reset
  | 'connecting'
  | 'qr_pending' // QR issued, waiting for scan
  | 'connected'
  | 'logged_out' // phone logged out; needs re-pair
  | 'error';

export interface ConnectionInfo {
  state: ConnectionState;
  provider: 'baileys';
  me?: string; // connected number, e.g. '9779812345678'
  displayName?: string; // profile name of the connected number
  lastConnectedAt?: string;
  lastError?: { code: string; message: string };
  reconnects: number;
  qrIssuedAt?: string; // when qr_pending
}

export type SendKind =
  | 'text'
  | 'image'
  | 'video'
  | 'document'
  | 'audio'
  | 'interactive_buttons'
  | 'interactive_list';

export interface SendRequest {
  accountId: string;
  /** JID ('xxx@s.whatsapp.net') or digits-only phone. */
  to: string;
  kind: SendKind;
  text?: string; // text body / caption
  media?: { bucket: string; path: string }; // Storage object (worker fetches)
  filename?: string;
  interactive?: InteractiveMessagePayload; // existing upstream type
  contextMessageId?: string; // quote/reply
}
export interface SendResult {
  providerMessageId: string;
}
export interface ReactionRequest {
  accountId: string;
  to: string;
  targetMessageId: string;
  emoji: string;
}

// src/lib/messaging/adapter.ts
export interface MessagingAdapter {
  getConnectionInfo(accountId: string): Promise<ConnectionInfo>;
  /** Returns QR content for rendering; refresh handled by worker. */
  startPairing(accountId: string): Promise<{ qr: string }>;
  logout(accountId: string): Promise<void>;
  resetSession(accountId: string): Promise<void>;
  send(req: SendRequest): Promise<SendResult>;
  sendReaction(req: ReactionRequest): Promise<SendResult>;
}
export class MessagingError extends Error {
  code: string;
} // 'worker_unavailable'
// 'not_connected' | 'not_paired'
// 'recipient_not_found' | ...
```

Notes:

- **No `sendTemplate`** — templates are resolved to concrete text/media by the
  send core before the adapter (templates become local content, §10).
- Phone-variant retry stays in the send core (provider-agnostic, existing
  behavior); Baileys maps digits → `@s.whatsapp.net` internally and reports
  "not on WhatsApp" as `recipient_not_found`.
- `worker-client.ts` implements this interface over HTTP; a `NoopAdapter`
  returns `not_paired` for every send, which is what Phase 2 leaves wired in
  until the worker lands (clean, typed errors instead of broken buttons).

## 6. Normalized inbound events (provider-agnostic)

```ts
export type MessagingInboundEvent =
  | {
      kind: 'message';
      accountId: string;
      identity: InboundIdentity;
      messageId: string;
      timestamp: string;
      content: InboundContent; // text | media | location | contacts |
      // button_reply | list_reply | reaction-ref
      contextMessageId?: string;
      isGroup?: boolean;
      groupJid?: string;
    }
  | {
      kind: 'status';
      accountId: string;
      messageId: string;
      status: 'sent' | 'delivered' | 'read' | 'failed';
      timestamp: string;
      failure?: { code: string; message: string };
    }
  | {
      kind: 'reaction';
      accountId: string;
      identity: InboundIdentity;
      targetMessageId: string;
      emoji: string | null;
      timestamp: string;
    }
  | {
      kind: 'history';
      accountId: string;
      messages: MessagingInboundEvent[];
      capped: boolean;
    };
```

The **webhook route today already performs this normalization internally**
(Meta payload → identity via `resolveInboundIdentity` → `findOrCreateContact`
→ `findOrCreateConversation` → `processMessage` → flows/automations dispatch →
outbound webhooks). Phase 2 extracts those functions into
`src/lib/messaging/inbound/**` **verbatim** (same signatures, same tests);
the Meta→normalized translation collapses into a thin translator that is
deleted with the webhook in Phase 3; the Baileys→normalized translator lives
in `worker/src/baileys/events.ts`. Inbound dispatch (`dispatchInboundToFlows`,
`runAutomationsForTrigger`, `resumeAwaitingReply`, `dispatchWebhookEvent`)
remains inside the extracted pipeline — the worker gets identical CRM
side-effects to today's webhook for free.

## 7. Worker design (Baileys engine)

- **Lifecycle:** start → load session from DB (if paired) → connect; else wait
  for `startPairing`. `connection.update`: QR → expose via `/status` (rotates
  ~20s automatically); `connecting`/`connected`/`reconnecting`; `logged_out`
  → terminal state, no auto-reconnect (admin must re-pair). Transient
  disconnects: exponential backoff 1s→60s with jitter, reconnect counter in
  status. Restart recovery: creds + keys in DB (§8) → auto-reconnect on boot.
- **Graceful shutdown:** SIGTERM → stop scheduler, flush creds, `sock.end`,
  close HTTP server, exit 0. Compose `stop_grace_period: 20s`.
- **Idempotency & dedup:** inbound `messageId` checked against
  `messages.message_id` (same guard the webhook uses for Meta retries — Baileys
  can redeliver on reconnect); outbound sends deduped by adapter-internal
  in-flight map keyed `(to, kind, text|media.path, contextId)` for 10s.
- **Structured logs:** one JSON line per event (level, event, accountId,
  messageId, durationMs); QR content is **never** logged.
- **Diagnostics ring buffer:** last 200 events kept in memory, exposed on
  `/status?diagnostics=1` (admin-only surface in the app).
- **Capabilities:** 1:1 chats; group chats (JID `…@g.us` as a contact of type
  group, name/size from `groupMetadata`); inbound media download+decrypt;
  contact sync via `chats.upsert`/`contacts.upsert` + optional capped history
  ingestion (`messaging-history.set`, max 7 days / 200 messages per chat,
  setting-gated, marked `source='history'`); receipts → status events; send
  text/media/interactive/reactions; quote/reply; typing indicator NOT in v1.
- **What is explicitly NOT promised:** full history recovery, delivery receipts
  for all recipients, presence/typing, read receipts in groups. Documented as
  limitations (D-012 honesty policy).

## 8. Session & credential storage (DB-backed, encrypted)

- New table **`whatsapp_session_keys`** (`migration 070`):
  `account_id uuid PK`, `key text`, `data_encrypted text` (AES-256-GCM via the
  existing keyring in `src/lib/whatsapp/encryption.ts` — unchanged), unique
  `(account_id, key)`. The worker implements Baileys' `AuthState` (creds.json +
  per-key rows) over this table instead of `useMultiFileAuthState`. One
  backup/restore path (pg_dump covers the session); nothing on disk, nothing
  in Git (D-006, D-011).
- **Rotate/decay:** Baileys signals `creds.update`; the worker upserts
  encrypted rows transactionally. Logout deletes all rows for the account.
- The existing `secrets:reencrypt` script and `docs/encryption-key-rotation.md`
  continue to apply (the session rows use the same keyring).

## 9. Connection-state DB model (replaces whatsapp_config)

**`whatsapp_connection_state`** (`migration 070`), one row per account:

| column                                   | type                 | notes                             |
| ---------------------------------------- | -------------------- | --------------------------------- |
| account_id                               | uuid PK, FK accounts | single number per install (D-001) |
| provider                                 | text                 | 'baileys'                         |
| state                                    | text                 | ConnectionState enum              |
| me                                       | text                 | connected number digits           |
| display_name                             | text                 |                                   |
| last_error_code / last_error_message     | text                 |                                   |
| reconnects                               | int                  |                                   |
| qr_issued_at                             | timestamptz          |                                   |
| last_connected_at / last_disconnected_at | timestamptz          |                                   |
| updated_at                               | timestamptz          | worker heartbeat ≤ 30s            |

The worker is the only writer (service role). App reads it for: settings
status card, dashboard health chip, `whatsapp/health` route (rewritten),
send-path guard (fail fast with `not_paired`/`not_connected` before calling
the worker). RLS: readable by account members, writable by service role only.

`whatsapp_config` is retired in `migration 072` (Phase 3 end, after Baileys is
proven): drop table. For fresh commercial installs this is a clean path; the
transformation repo has no production users yet (single-tenant deployments
start at release), so no data-migration burden exists. (Migration 071
extends the `redeem_invitation` account-guard to the new tables — enforced by
`src/lib/auth/redeem-invitation-migration.test.ts`; when 072 drops
`whatsapp_config` that function must be re-issued with its line removed.)

## 10. Media pipeline

- **Outbound (composer / flows send-media / broadcast headers):** unchanged
  first half — client uploads via `uploadAccountMedia` to `chat-media` bucket
  (account-scoped path, RLS-enforced), passes the `/api/media/...` proxy URL.
  The send core parses it with the existing pure `parseMediaObject` into
  `{bucket, path}` and hands that to the adapter. The worker downloads the
  object with its service client and sends bytes. **No public media URLs are
  ever needed** (today Meta required a fetchable link; Baileys removes that
  constraint — strictly better privacy).
- **Inbound:** `messages` with media → worker `downloadMediaMessage` (decrypt
  with media key) → upload to `chat-media/account-<id>/inbound/<messageId>.<ext>`
  → set `media_url` to the proxy URL (RLS-gated rendering, unchanged UI);
  mirrors the existing `mirror-inbound-media` pattern with the Meta CDN step
  replaced by the Baileys decrypt step. MIME sniffed from Baileys metadata;
  size cap 16 MB (bucket limit; larger inbound media is skipped with a
  system note in the thread).
- **Templates with media headers:** resolved to plain media sends
  (header image + body text) by the send core.

## 11. Identity model (phone / JID / BSUID / groups)

- 1:1 chats: JID local part = phone digits → contact `phone` (existing
  contacts match immediately — no migration). Full JID stored in `wa_user_id`
  only when the phone is absent (rare; keeps `resolveContactSendTarget`
  semantics: phone preferred, opaque id fallback).
- Groups: contact with `wa_user_id = <gid>@g.us`, `phone = ''`, name from
  group metadata, `contact_handle` renders the group name. Sends addressed to
  the group JID. Group membership is not modeled in v1 (thread view only).
- Legacy Meta BSUIDs (US.xxx) may exist in imported data; treat as opaque
  ids, never routable via Baileys — the send path surfaces a clear
  "not reachable via WhatsApp Web" error.
- `wa-identity.ts` gains a `resolveInboundIdentityFromJid` variant (pure,
  unit-tested) instead of the Meta payload variant.

## 12. Status & receipt mapping

| Baileys event                             | Internal effect                                                                                |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `sendMessage` resolves                    | message row `status='sent'`, `message_id=<protocol id>`                                        |
| `message.update` receipt `delivered/read` | `applyStatusUpdate` → messages.status, broadcast mirror                                        |
| `message.update` reaction                 | `applyInboundReaction` (emoji null = remove)                                                   |
| send error (not-on-WhatsApp etc.)         | typed `recipient_not_found` / `send_failed` + failure reason persisted (mirrors #535 behavior) |
| group participant receipt                 | v1: skip (documented limitation)                                                               |

## 13. Meta-only feature fate (D-009 detailed)

| Feature                                                                     | Fate                    | Reason                                                                  |
| --------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------- |
| Template approval lifecycle (submit/sync/status webhooks, meta_template_id) | REMOVE                  | approvals are a Cloud API concept; templates become local content       |
| Template picker & broadcasts-by-template                                    | REWORK                  | pick from local templates; variable substitution stays                  |
| WABA pairing, phone registration, phone health/quality/limit                | REMOVE                  | no Meta objects exist                                                   |
| Webhook verify (GET) + X-Hub signature                                      | REMOVE                  | replaced by worker events; no inbound HTTP at all                       |
| 24h window gating                                                           | REMOVE (as enforcement) | Cloud API billing rule; Baileys has no such gate (kept as UI hint only) |
| Meta media CDN + resumable upload                                           | REMOVE                  | storage buckets + worker bytes (§10)                                    |
| `whatsapp_config` table                                                     | RETIRE (071)            | replaced by connection state + session keys                             |
| Outbound customer webhooks (`webhook_endpoints`)                            | KEEP                    | provider-agnostic, valuable                                             |
| `message-status-sync` pending statuses                                      | KEEP                    | works with protocol ids                                                 |

## 14. Sequencing decision (D-017 — supersedes literal phase order)

Pure "remove Meta first, add Baileys later" would leave the product without
messaging for the whole of Phase 3. Instead, Meta is decoupled **behind the
adapter first**, and deleted only after Baileys is proven:

1. **Phase 2 — decoupling:** introduce `src/lib/messaging/**`; extract the
   inbound pipeline verbatim; rewire the send core to `MessagingAdapter`;
   ship `NoopAdapter` + new connection-state table; remove features that
   cannot survive regardless (§13 REMOVE rows: template lifecycle, WABA,
   registration); keep the webhook live via a `MetaAdapter` that implements
   the adapter interface around existing meta-api calls. **Gate: everything
   green, behavior identical.**
2. **Phase 3 — Baileys engine:** worker + `BaileysAdapter` behind the same
   interface; `worker-client` swaps from MetaAdapter to the worker; QR UI.
   **Gate: unit + mocked-integration green; app builds; Meta now unused.**
3. **Phase 3 exit — Meta deletion:** delete MetaAdapter, webhook route,
   meta-api, Meta docs/env vars; grep gates prove zero Meta references
   (`graph.facebook.com`, `META_`, `waba`, `verify_token`, webhook route).
   **Gate: green + zero-reference scan + fresh-install migration path.**

The end state is exactly the mandated one (no Meta requirement), reached with
a working CRM at every commit.

## 15. File-level work lists

### Phase 2 (decoupling)

- add `src/lib/messaging/{types,adapter,worker-client}.ts` + `noop` impl + tests
- extract `inbound/{identity,contact,message,status,reaction}.ts` from
  webhook route (verbatim moves + their tests); webhook route shrinks to
  Meta-translate + call pipeline
- `send-message.ts` → `messaging/outbound.ts`: adapter call replaces meta-api
  call block; templates resolved to text/media before adapter
- `migrations/070_whatsapp_connection_state.sql` (+ RLS)
- remove §13 REMOVE rows: templates submit/sync/[id] routes, template-manager
  Meta wiring, WABA/registration/phone-health libs + their tests, config
  verify-registration; rework config route to connection-state read
- rewrite `whatsapp/health` route to read connection state
- `automations/meta-send.ts` → adapter calls; engines keep behavior
- broadcast-core: template resolution before send; throttle retained
- env: drop `META_APP_ID`, `META_API_VERSION`, `WHATSAPP_TEMPLATES_DRY_RUN`;
  `META_APP_SECRET` retained only until Phase 3 exit
- i18n purge of removed strings; docs updates

### Phase 3 (engine + Meta deletion)

- `worker/**` (§4) + `npm run worker` script + tsconfig/lint/vitest scoping
- pin `@whiskeysockets/baileys` (release-notes check), `qrcode` for QR
  rendering (server-side data-URL, no client lib)
- `worker-client` → worker HTTP; MetaAdapter deleted; webhook route deleted
- `migrations/071` drop `whatsapp_config` + `message_templates` Meta columns
- connection UI: QR screen (`/settings/whatsapp`), status card, logout/reset
- scheduler pings cron routes; graceful shutdown; healthcheck endpoint
- grep gate for Meta references; `.env.example` final form (Phase 6 polish)

### Phase 4 (integration & polish)

- inbox regression (send/receive/media/quotes/reactions/statuses)
- broadcasts end-to-end on Baileys; MCP + public API v1 compatibility pass
- onboarding checklist flow (§user requirement 7)
- group threads; optional capped history ingestion setting

## 16. Test strategy

- **Unit (vitest):** adapter types/errors; inbound pipeline (already covered
  by webhook tests — they follow the extraction); Baileys event→normalized
  mappers with recorded fixture events; auth-store crypto roundtrip; send
  core against a fake adapter (text/media/template→text/interactive).
- **Worker integration (vitest, mocked socket):** fake Baileys socket
  injecting events; assert DB writes via supabase test client or an
  in-memory fake (extend `flows/fake-db.test-helper.ts` pattern).
- **Contract tests:** worker HTTP API request/response schema (app and
  worker share `types.ts`; contract test pins both sides).
- **E2E (Playwright, Phase 7):** login → settings QR screen → mock-worker
  "connected" state → inbox send → message appears (mocked worker in test
  mode only, clearly labeled).
- **TEST G (real device):** manual protocol doc (checklist from TASKS P7-G),
  executed when a real account is available; never fabricated (D-012).

## 17. Risks & mitigations

| Risk                                        | Mitigation                                                                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Baileys ban/unofficial-protocol instability | disclosure (D-003), pinned version, reconnection UX, session reset, documented recovery runbook                                            |
| Worker down → sends fail                    | typed `worker_unavailable`, visible status chip, CRM read-only features unaffected (D-005 note); broadcast resume machinery already exists |
| Number not on WhatsApp                      | variant retry + typed error surfaced in composer                                                                                           |
| Group messaging quirks                      | v1 treats groups as threads; limitations documented                                                                                        |
| Session theft                               | AES-256-GCM at rest; WORKER_API_SECRET; worker never published; no QR in logs                                                              |
| Supabase realtime scale                     | unchanged from upstream (proven inbox design)                                                                                              |

## 18. Open items (resolved at named phases)

- Baileys exact pin + breaking changes review — Phase 3 start.
- Playwright fixture strategy for the QR screen — Phase 7.
- Self-hosted Supabase compose layout — Phase 6 (leaning: official
  self-host stack; realtime + storage + auth preserved).
- Nepal-specific defaults (locale, currency NPR, phone country) — Phase 5 branding config.

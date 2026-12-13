# Nepal WhatsApp CRM

> Private, self-hosted WhatsApp CRM for a Nepali adventure-trekking
> business: shared inbox, contacts, tags, sales pipelines, broadcasts,
> message templates, no-code automations and AI auto-replies — powered
> by a self-run WhatsApp Web engine.

A fork of the MIT-licensed
[wacrm](https://github.com/ArnasDon/wacrm) retooled end-to-end: the
Meta Cloud API transport is gone, replaced by our own Baileys worker
(see below). Everything runs on infrastructure you control — your
Supabase, your server, your WhatsApp number.

## ⚠️ Read this first: unofficial WhatsApp integration

This product connects to WhatsApp through the **WhatsApp Web protocol**
(the same channel a phone's linked device uses), driven by the
open-source [Baileys](https://github.com/WhiskeySockets/Baileys)
library. It is **not** the official WhatsApp Business Platform
(Meta Cloud API) and **not** approved by or affiliated with Meta.

Practical consequences, accepted deliberately:

- **Ban risk.** Automating a personal/WhatsApp Web session violates
  WhatsApp's Terms of Service. Meta does not routinely ban
  Baileys-linked numbers, but it can — for spam-pattern behaviour,
  bulk unsolicited sends, or at random. Use it on a number you can
  afford to lose, warm it up gradually, and message people who expect
  to hear from you.
- **No per-message fees, no provider signup** — and no SLA: if the
  protocol shifts, the worker needs an update.
- **The number is one device.** The engine links as a WhatsApp Web
  device to a single number. The phone must stay connected to the
  internet; it can keep using WhatsApp normally.

If any of that is unacceptable for your use case, run the upstream
wacrm on the official Cloud API instead.

## What's inside

| Area                | Highlights                                                                                       |
| ------------------- | ------------------------------------------------------------------------------------------------ |
| Inbox               | Shared team inbox, live updates, replies with quotes, reactions, media, templates, quick replies |
| Contacts            | Full CRM records, custom fields, tags, referral capture                                          |
| Pipeline            | Stages, deals, drag-and-drop, per-pipeline value                                                 |
| Broadcasts          | Template fan-out with pacing, per-recipient statuses, resume                                     |
| Automations & Flows | Trigger → steps engine (send, wait, tag, …), visual flow builder                                 |
| AI                  | Optional BYO-key auto-replies grounded in a knowledge base                                       |
| Multi-user          | Owner/Admin/Agent/Viewer roles, invitations, per-account tenancy                                 |
| API                 | Public REST API (`/api/v1/*`) with scoppable keys + outbound webhooks                            |

## Architecture

Two processes, one repo:

```
┌─────────────┐  internal HTTP (bearer)  ┌──────────────────┐
│  Next.js app │ ───────────────────────▶ │  WhatsApp worker  │
│  (CRM UI/API)│ ◀─────── status/events ── │  (Baileys)        │
└──────┬──────┘                           └────────┬─────────┘
       │                                             │
       │  Supabase (Postgres + Auth + Storage)       │ wss (WhatsApp Web)
       ▼                                             ▼
```

- **App** (`npm run dev` / `npm start`): the CRM. Never talks to
  WhatsApp directly — every send/reaction/pairing call goes through
  the messaging adapter (`src/lib/messaging/`), which selects the
  engine via `MESSAGING_PROVIDER` (default: `worker`).
- **Worker** (`npm run worker`): owns the WhatsApp Web socket, the
  QR pairing flow, session persistence (in Supabase), inbound
  mapping (contacts/conversations/messages, media mirroring), and a
  bearer-guarded internal HTTP API on port 4000. It never exposes a
  public port.

## Quick start

Prereqs: Node ≥ 22.12, a Supabase project (free tier is fine), a
WhatsApp number you accept the ban risk on.

1. **Env**

   ```bash
   cp .env.example .env.local
   ```

   Fill in the Supabase keys, `ENCRYPTION_KEY` (`openssl rand -hex 32`
   — 64 hex chars), and `WORKER_API_SECRET` (`openssl rand -hex 32`).

2. **Database** — apply the SQL migrations in order:

   ```bash
   supabase db push    # or paste supabase/migrations/*.sql into the SQL editor
   ```

3. **Run both processes** (two terminals):

   ```bash
   npm run dev      # app on :3000
   npm run worker   # WhatsApp engine on :4000 (internal)
   ```

4. **Pair the number** — sign in, open _Settings → WhatsApp_, click
   **Connect via QR code**, and scan it from the phone
   (WhatsApp → Settings → Linked Devices → Link a Device).

   No Supabase handy and just want to poke the engine? `npm run qr`
   boots a standalone Baileys session (file-based, not the product's
   DB store) and drops the QR into `download/whatsapp-qr.png`.

5. **Docker** (both services, one command):

   ```bash
   docker compose --env-file .env.local up --build -d
   ```

   See [docs/docker.md](docs/docker.md).

## Tests

```bash
npx tsc --noEmit   # types
npm test           # ~1 700 tests (unit + contract, no network)
npm run lint       # eslint (flat config)
npm run build      # production build
```

The worker's engine is covered by fake-socket lifecycle tests and
real-loopback HTTP contract tests; no live WhatsApp connection is
needed for the suite.

## Layout

```
src/           app (Next.js): UI, API routes, libs (messaging, auth, CRM)
worker/        the WhatsApp engine: socket, auth store, inbound pipeline, HTTP API
supabase/      migrations (SQL), idempotent, in order
scripts/       ops scripts (live-qr, …)
docs/          docker, migration, architecture notes
```

Design decisions live in `DECISIONS.md` (why Baileys, why a separate
worker process, why the transport contract is provider-neutral).

## License & credits

MIT. Built on [wacrm](https://github.com/ArnasDon/wacrm) by Arnas
(Peakmo) — see [LICENSES.md](LICENSES.md) for the full dependency
attribution. WhatsApp is a trademark of Meta; this project is not
affiliated with or endorsed by Meta.

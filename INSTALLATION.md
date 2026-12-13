# Installation guide

This guide takes a fresh server (or laptop) to a running CRM with a
paired WhatsApp number. Two paths: **Docker** (recommended) or
**manual** (Node + two processes).

> **Before you start — read the disclosure.** This product connects to
> WhatsApp through the unofficial WhatsApp Web protocol (Baileys), not
> the official WhatsApp Business Platform. Numbers can be banned. Use
> a number you can afford to lose, and see the README section
> "Unofficial WhatsApp integration" before deciding.

## 1. Supabase project (required either way)

1. Create a project at [supabase.com](https://supabase.com) (the free
   tier is fine to start).
2. From **Project Settings → API** note:
   - `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`
   - `anon public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `service_role` key → `SUPABASE_SERVICE_ROLE_KEY`
3. From **Project Settings → Database → Connection string (URI)**,
   note the `postgres://` URL — migrations, backups and restores use
   it (`SUPABASE_DB_URL`).

## 2. Apply the database migrations

Install the [Supabase CLI](https://supabase.com/docs/guides/cli),
then from the repo root:

```bash
supabase db push --db-url "postgres://…"
```

The migrations in `supabase/migrations/` are ordered and idempotent
(`CREATE TABLE IF NOT EXISTS`, guarded alters) — re-running is safe.
There is no seed data: the first user to sign up becomes the account
Owner.

No CLI? Paste each `supabase/migrations/*.sql` file **in filename
order** into the Supabase Dashboard SQL editor and run it.

## 3. Configure the environment

```bash
cp .env.example .env.local
```

Fill in:

| Variable                        | Value                                                |
| ------------------------------- | ---------------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Supabase project URL                                 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | anon key                                             |
| `SUPABASE_SERVICE_ROLE_KEY`     | service_role key (server-side only)                  |
| `ENCRYPTION_KEY`                | 64 hex chars — `openssl rand -hex 32`                |
| `WORKER_API_SECRET`             | `openssl rand -hex 32`                               |
| `NEXT_PUBLIC_SITE_URL`          | e.g. `https://crm.yourdomain.com` (optional locally) |

Everything else is optional and documented inline in `.env.example`.

## 4a. Run with Docker

```bash
docker compose --env-file .env.local up --build -d
```

That starts **two** services: the app (`:3000`, or set `HOST_PORT`)
and the WhatsApp worker (internal-only, never published). Verify:

```bash
docker compose --env-file .env.local ps     # both healthy
curl http://localhost:3000/api/health        # {"status":"ok",…}
```

## 4b. Run manually (no Docker)

Node **≥ 22.12** required (the worker runs TypeScript through Node's
type stripping). Two terminals:

```bash
npm ci
npm run dev      # terminal 1 — the app on :3000
npm run worker   # terminal 2 — the WhatsApp engine on :4000 (internal)
```

Production: `npm run build && npm start` + keep the worker running
under PM2/systemd/supervisor — it must stay up for WhatsApp to stay
connected.

## 5. First sign-in and pairing

1. Open the app, create the first user — that account is the Owner.
2. **Settings → WhatsApp → Connect via QR code**.
3. On the phone (the number you accept the ban risk on):
   WhatsApp → Settings → **Linked Devices** → **Link a Device** → scan.
4. The dashboard checklist walks the rest: business name, invite the
   team, first contact.

The pairing session is stored in Supabase (`whatsapp_session_creds`,
encrypted) — restarts and upgrades keep the number linked, no re-scan.

## Day-2 operations

| Task    | How                                                            |
| ------- | -------------------------------------------------------------- |
| Upgrade | `./scripts/ops/upgrade.sh` (Docker) or `--no-docker`           |
| Backup  | `./scripts/ops/backup.sh` — DB dump; storage bucket separately |
| Restore | `./scripts/ops/restore.sh backups/db-….sql.gz` (destructive)   |
| Logs    | `docker compose logs -f app whatsapp-worker`                   |
| Health  | `GET /api/health` (app), worker healthcheck in compose         |

More: [docs/docker.md](docs/docker.md),
[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md),
[docs/SECURITY.md](docs/SECURITY.md).

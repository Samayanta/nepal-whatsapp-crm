// Worker environment — parsed and validated once at boot.
//
// The worker runs outside Next.js, so only the server-side secrets it
// actually needs are required. NEXT_PUBLIC_* naming is a build-time
// artifact of the shared package; here they are plain runtime env.

export interface WorkerEnv {
  /** Supabase project URL (service-role access). */
  supabaseUrl: string;
  /** Service-role key — the worker owns all DB writes. */
  supabaseServiceRoleKey: string;
  /** Shared secret the app presents on the worker's HTTP API. */
  workerApiSecret: string;
  /** Port the internal HTTP API listens on (default 4000). */
  port: number;
  /** Where the Next.js app lives (scheduler pings, default http://127.0.0.1:3000). */
  appUrl: string;
  /** Optional: AUTOMATION_CRON_SECRET when the engines use Wait steps. */
  automationCronSecret: string | null;
  /**
   * Optional account override. Single-tenant installs (D-001) have
   * exactly one account; when unset, the worker resolves it at boot
   * and re-checks while no account exists yet.
   */
  accountId: string | null;
  /** Optional Baileys protocol override '[major, minor, patch]'. */
  baileysVersion: [number, number, number] | null;
  /** Verbose protocol logging (dev only — never in production). */
  debug: boolean;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(
      `[worker] ${name} must be set (see .env.example). Worker not started.`
    );
  }
  return value;
}

function optional(name: string): string | null {
  const value = process.env[name]?.trim();
  return value ? value : null;
}

export function parseWorkerEnv(): WorkerEnv {
  const env: WorkerEnv = {
    supabaseUrl:
      process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
      process.env.SUPABASE_URL?.trim() ||
      '',
    supabaseServiceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '',
    workerApiSecret: process.env.WORKER_API_SECRET?.trim() || '',
    port: Number.parseInt(process.env.WORKER_PORT?.trim() || '4000', 10),
    appUrl: (
      process.env.WORKER_APP_URL?.trim() || 'http://127.0.0.1:3000'
    ).replace(/\/+$/, ''),
    automationCronSecret: optional('AUTOMATION_CRON_SECRET'),
    accountId: optional('WORKER_ACCOUNT_ID'),
    baileysVersion: null,
    debug:
      process.env.WORKER_DEBUG === 'true' || process.env.WORKER_DEBUG === '1',
  };

  if (!env.supabaseUrl) {
    throw new Error(
      '[worker] NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL) must be set.'
    );
  }
  if (!env.supabaseServiceRoleKey) {
    throw new Error('[worker] SUPABASE_SERVICE_ROLE_KEY must be set.');
  }
  if (!env.workerApiSecret) {
    throw new Error(
      '[worker] WORKER_API_SECRET must be set — the internal HTTP API fails closed without it.'
    );
  }
  if (!Number.isInteger(env.port) || env.port < 1 || env.port > 65535) {
    throw new Error('[worker] WORKER_PORT must be a valid port number.');
  }

  const versionRaw = optional('WORKER_BAILEYS_VERSION');
  if (versionRaw) {
    const parts = versionRaw
      .replace(/^\[|\]$/g, '')
      .split(',')
      .map((p) => Number.parseInt(p.trim(), 10));
    if (parts.length === 3 && parts.every((p) => Number.isInteger(p))) {
      env.baileysVersion = parts as [number, number, number];
    } else {
      throw new Error(
        '[worker] WORKER_BAILEYS_VERSION must look like "7,2,1" (or "[7,2,1]").'
      );
    }
  }

  return env;
}

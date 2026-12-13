// Worker entrypoint: env → DB → engine → pipeline → HTTP API →
// scheduler → graceful shutdown. Run with:
//   npm run worker

import type { WASocket } from '@whiskeysockets/baileys';
import { parseWorkerEnv } from './env';
import {
  createServiceClient,
  resolveAccountContext,
  type AccountContext,
} from './db';
import { DbAuthStore } from './auth-store';
import { BaileysEngine, type EngineStatus } from './socket';
import { createInboundPipeline } from './events';
import { BaileysSendAdapter } from './send';
import { startWorkerServer } from './server';
import { ConnectionStateWriter } from './status';
import { log } from './logger';

async function main(): Promise<void> {
  const env = parseWorkerEnv();
  log('info', 'worker:boot', { port: env.port, appUrl: env.appUrl });

  const db = createServiceClient(env.supabaseUrl, env.supabaseServiceRoleKey);

  // Resolve the single tenant; re-check every 30s while no account
  // exists yet (fresh install before onboarding).
  let ctx: AccountContext | null = null;
  const tryResolve = async (): Promise<AccountContext | null> => {
    const resolved = await resolveAccountContext(db, env.accountId);
    if (resolved) {
      log('info', 'worker:account', { accountId: resolved.accountId });
    }
    return resolved;
  };
  ctx = await tryResolve();

  const auth = new DbAuthStore(db, ctx?.accountId ?? '');
  const statusWriter = new ConnectionStateWriter(
    db,
    ctx?.accountId ?? '00000000-0000-0000-0000-000000000000'
  );

  let pipeline: ReturnType<typeof createInboundPipeline> | null = null;
  let sendAdapter: BaileysSendAdapter | null = null;

  const engine = new BaileysEngine(
    auth,
    {
      onStatusChange: (status: EngineStatus) => {
        void statusWriter.write({
          state: status.state,
          me: status.me,
          displayName: status.displayName,
          lastErrorCode: status.lastError?.code ?? null,
          lastErrorMessage: status.lastError?.message ?? null,
          qrIssuedAt: status.qrIssuedAt,
          lastConnectedAt:
            status.state === 'connected' ? new Date().toISOString() : undefined,
          lastDisconnectedAt:
            status.state === 'disconnected' || status.state === 'logged_out'
              ? new Date().toISOString()
              : undefined,
        });
      },
      bindSocket: (sock: WASocket) => {
        if (!ctx || !pipeline) return;
        pipeline.bind(sock);
      },
    },
    env.baileysVersion,
    env.debug
  );

  if (ctx) {
    const ctxForPipeline = ctx;
    pipeline = createInboundPipeline({
      db,
      accountId: ctx.accountId,
      ownerUserId: ctx.ownerUserId,
      mirrorInboundMedia: ctx.mirrorInboundMedia,
      storeMedia: (msg) =>
        import('./media').then((m) =>
          m.storeInboundMedia({ db, accountId: ctxForPipeline.accountId, msg })
        ),
    });
    sendAdapter = new BaileysSendAdapter(
      () => null,
      db,
      ctx.accountId,
      () => engine.status().state === 'connected'
    );
  }

  const { server } = startWorkerServer(env.port, {
    secret: env.workerApiSecret,
    engine: {
      connectionInfo: () => engine.connectionInfo(),
      pair: () => engine.pair(),
      logout: () => engine.logout(),
      resetSession: () => engine.resetSession(),
    },
    sendAdapter: sendAdapter as unknown as BaileysSendAdapter,
  });

  // Scheduler: 1-minute pings of the app's cron routes (Wait steps in
  // automations + flows). Best-effort; failures are logged and retried
  // on the next tick.
  const cronTick = async () => {
    if (!env.automationCronSecret) return;
    for (const route of ['automations', 'flows']) {
      try {
        await fetch(`${env.appUrl}/api/${route}/cron`, {
          method: 'POST',
          headers: { 'x-cron-secret': env.automationCronSecret },
        });
      } catch (err) {
        log('warn', 'cron:ping_failed', {
          route,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  };
  const scheduler = setInterval(() => void cronTick(), 60_000);

  // Heartbeat while connected (updated_at ≤ 30s, migration 070).
  const heartbeat = setInterval(() => {
    if (!ctx) return;
    const s = engine.status();
    if (s.state === 'connected') {
      void statusWriter.heartbeat(s.me, s.displayName);
    }
  }, 20_000);

  await engine.start();

  // Account-poll while the tenant hasn't been created yet.
  const accountPoll = setInterval(async () => {
    if (ctx) return;
    const resolved = await tryResolve();
    if (resolved) {
      ctx = resolved;
      log('info', 'worker:account_resolved_late', {
        accountId: resolved.accountId,
      });
      await engine.start();
    }
  }, 30_000);

  const shutdown = async (signal: string) => {
    log('info', 'worker:shutdown', { signal });
    clearInterval(scheduler);
    clearInterval(heartbeat);
    clearInterval(accountPoll);
    await engine.stop();
    server.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  log('error', 'worker:fatal', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});

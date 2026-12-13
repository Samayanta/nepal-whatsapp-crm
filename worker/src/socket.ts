// The Baileys engine manager — one WhatsApp Web socket per install
// (single number, D-001).
//
// Lifecycle (MESSAGING_ARCHITECTURE.md §7):
//   boot      → session rows exist? reconnect automatically
//               (restart recovery: creds + keys are in the DB)
//   pairing  → fresh socket, QR rotates ~20s, state 'qr_pending'
//   open     → 'connected' (me = the paired number)
//   close    → terminal codes (logged_out / replaced / mismatch /
//               forbidden) stop the engine; anything else reconnects
//               with exponential backoff 1s → 60s + jitter
//   logout   → Baileys logout() + clear session rows → 'disconnected'
//   reset    → clear session rows + fresh state → 'disconnected'
//
// QR content never leaves this process via logs; it is served to the
// app over the authenticated internal API only.

import {
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  makeWASocket,
  type ConnectionState as BaileysConnectionState,
  type WASocket,
  type WAVersion,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import type { ConnectionInfo } from '@/lib/messaging/types';
import type { DbAuthStore } from './auth-store';
import { baileysLogger, log } from './logger';

export type EngineState =
  | 'stopped'
  | 'disconnected'
  | 'connecting'
  | 'qr_pending'
  | 'connected'
  | 'logged_out'
  | 'error';

export interface EngineStatus {
  state: Exclude<EngineState, 'stopped'>;
  me: string | null;
  displayName: string | null;
  qr: string | null;
  qrIssuedAt: string | null;
  reconnects: number;
  lastError: { code: string; message: string } | null;
}

/** Callbacks the engine hands back to the worker (status writes, pipeline binding). */
export interface EngineHooks {
  onStatusChange: (status: EngineStatus, previous: EngineState) => void;
  /** Called with every fresh socket so the pipeline can bind its event handlers. */
  bindSocket: (sock: WASocket) => void;
}

const BACKOFF_BASE_MS = 1_000;
const BACKOFF_MAX_MS = 60_000;
const BACKOFF_JITTER_MS = 500;

export function backoffDelayMs(attempt: number): number {
  const exp = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt);
  return Math.round(exp + Math.random() * BACKOFF_JITTER_MS);
}

export type SocketFactory = typeof makeWASocket;

export class BaileysEngine {
  private sock: WASocket | null = null;
  private state: EngineState = 'stopped';
  private me: string | null = null;
  private displayName: string | null = null;
  private qr: string | null = null;
  private qrIssuedAt: string | null = null;
  private reconnects = 0;
  private attempt = 0;
  private lastError: { code: string; message: string } | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private stopping = false;

  private readonly auth: DbAuthStore;
  private readonly hooks: EngineHooks;
  private readonly versionOverride: WAVersion | null;
  private readonly debug: boolean;
  /** Injectable for tests (fake socket); defaults to the real socket. */
  private readonly socketFactory: SocketFactory;

  constructor(
    auth: DbAuthStore,
    hooks: EngineHooks,
    versionOverride: WAVersion | null,
    debug: boolean,
    socketFactory: SocketFactory = makeWASocket
  ) {
    this.auth = auth;
    this.hooks = hooks;
    this.versionOverride = versionOverride;
    this.debug = debug;
    this.socketFactory = socketFactory;
  }

  // ---------------------------------------------------------------
  // Public surface
  // ---------------------------------------------------------------

  status(): EngineStatus {
    return {
      state: this.state === 'stopped' ? 'disconnected' : this.state,
      me: this.me,
      displayName: this.displayName,
      qr: this.qr,
      qrIssuedAt: this.qrIssuedAt,
      reconnects: this.reconnects,
      lastError: this.lastError,
    };
  }

  connectionInfo(): ConnectionInfo {
    const s = this.status();
    return {
      state: s.state,
      provider: 'baileys',
      me: s.me,
      displayName: s.displayName,
      reconnects: s.reconnects,
      qrIssuedAt: s.qrIssuedAt,
      lastError: s.lastError,
    };
  }

  /** Boot: auto-reconnect a stored session, otherwise idle until pair(). */
  async start(): Promise<void> {
    if (this.state !== 'stopped') return;
    this.stopping = false;
    const hasSession = await this.auth.hasSession();
    if (hasSession) {
      log('info', 'engine:start', { mode: 'reconnect' });
      await this.openSocket();
    } else {
      this.transition('disconnected');
      log('info', 'engine:start', { mode: 'idle-until-pair' });
    }
  }

  /** Begin QR pairing (idempotent — restarts the socket in QR mode). */
  async pair(): Promise<{ qr: string }> {
    if (this.stopping) throw new Error('Engine is shutting down');
    log('info', 'engine:pair_requested');
    // A stored session takes precedence — pairing over it would orphan
    // the linked device. Callers should resetSession first when the
    // admin explicitly wants to re-pair over an existing session.
    if (await this.auth.hasSession()) {
      await this.openSocket();
      return { qr: this.qr ?? '' };
    }
    await this.openSocket();
    // QR arrives via connection.update within a second or two; wait
    // briefly so the UI gets it in the pair response itself.
    const deadline = Date.now() + 5_000;
    while (!this.qr && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (!this.qr) {
      throw new Error('No QR available yet — retry in a moment.');
    }
    return { qr: this.qr };
  }

  /** Log out of WhatsApp and clear the stored session. */
  async logout(): Promise<void> {
    log('info', 'engine:logout');
    this.cancelReconnect();
    if (this.sock && this.state === 'connected') {
      try {
        await this.sock.logout('CRM logout');
      } catch (err) {
        // The phone may already be gone; the local rows are cleared
        // below either way.
        log('warn', 'engine:logout_remote_failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    detachSocket(this.sock);
    try {
      this.sock?.end(undefined);
    } catch {
      // already closed
    }
    this.sock = null;
    this.qr = null;
    this.me = null;
    this.displayName = null;
    this.reconnects = 0;
    this.attempt = 0;
    this.lastError = null;
    await this.auth.clear();
    this.transition('disconnected');
  }

  /** Wipe the local session and return to a clean disconnected state. */
  async resetSession(): Promise<void> {
    log('info', 'engine:reset');
    this.cancelReconnect();
    detachSocket(this.sock);
    try {
      this.sock?.end(undefined);
    } catch {
      // already closed
    }
    this.sock = null;
    this.qr = null;
    this.me = null;
    this.displayName = null;
    this.reconnects = 0;
    this.attempt = 0;
    this.lastError = null;
    await this.auth.clear();
    this.transition('disconnected');
  }

  /** Graceful shutdown (SIGTERM). */
  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    this.cancelReconnect();
    detachSocket(this.sock);
    try {
      this.sock?.end(undefined);
    } catch {
      // already closed
    }
    this.sock = null;
    this.transition('disconnected');
    log('info', 'engine:stopped');
  }

  // ---------------------------------------------------------------
  // Socket lifecycle
  // ---------------------------------------------------------------

  private async openSocket(): Promise<void> {
    if (this.stopping) return;
    this.transition('connecting');
    const creds = await this.auth.loadCreds();

    let version: WAVersion | null = this.versionOverride;
    if (!version) {
      try {
        const fetched = await fetchLatestBaileysVersion();
        version = fetched.version;
      } catch {
        // fetchLatestBaileysVersion normally returns its baked-in
        // fallback on network errors; this guards a hard throw too.
        version = [7, 2, 1] as WAVersion;
      }
    }

    const logger = baileysLogger(this.debug);
    const sock = this.socketFactory({
      version,
      logger,
      // Reconnection is OWNED here (manual backoff + state machine),
      // not by the socket.
      autoConnect: true,
      browser: BROWSER,
      syncFullHistory: false,
      markOnlineOnConnect: false,
      auth: {
        creds,
        keys: makeCacheableSignalKeyStore(this.auth, logger),
      },
      shouldSyncHistoryMessage: () => false,
    });

    this.sock = sock;
    this.qr = null;

    // The canonical pattern (useMultiFileAuthState): persist every
    // creds mutation immediately — pre-key rotation, registration, the
    // pairing handshake. saveCreds owns its error logging.
    sock.ev.on('creds.update', (update) => {
      Object.assign(creds, update);
      void this.auth.saveCreds(creds);
    });
    sock.ev.on('connection.update', (update) =>
      this.onConnectionUpdate(update).catch((err) =>
        log('error', 'engine:connection_update_failed', {
          error: err instanceof Error ? err.message : String(err),
        })
      )
    );

    this.hooks.bindSocket(sock);
  }

  private async onConnectionUpdate(
    update: Partial<BaileysConnectionState>
  ): Promise<void> {
    // QR content lives in memory + the authenticated /status surface
    // only — never in logs.
    if (update.qr) {
      this.qr = update.qr;
      this.qrIssuedAt = new Date().toISOString();
      this.transition('qr_pending');
    }

    if (update.connection === 'open') {
      this.attempt = 0;
      this.qr = null;
      const me = sockUser(this.sock);
      this.me = me?.id ?? null;
      this.displayName = me?.name ?? null;
      this.lastError = null;
      this.transition('connected');
      log('info', 'engine:connected', { me: this.me ?? 'unknown' });
      return;
    }

    if (update.connection === 'close') {
      const statusCode = disconnectCode(update.lastDisconnect?.error);
      const reason = DisconnectReason[statusCode] ?? 'unknown';
      log('warn', 'engine:closed', { code: statusCode, reason });

      if (
        statusCode === DisconnectReason.loggedOut ||
        statusCode === DisconnectReason.connectionReplaced ||
        statusCode === DisconnectReason.multideviceMismatch ||
        statusCode === DisconnectReason.forbidden
      ) {
        // Terminal: reconnecting with these credentials cannot work.
        this.qr = null;
        this.lastError = {
          code: String(statusCode),
          message:
            statusCode === DisconnectReason.connectionReplaced
              ? 'This number was linked to another device; pair again.'
              : 'The phone logged out this device; pair again.',
        };
        if (statusCode === DisconnectReason.loggedOut) {
          await this.auth.clear();
          this.reconnects = 0;
          this.me = null;
          this.transition('logged_out');
        } else {
          this.transition('error');
        }
        this.sock = null;
        return;
      }

      // Transient — reconnect with backoff. restartRequired wants an
      // immediate retry (session re-key after registration).
      this.sock = null;
      if (this.stopping) {
        this.transition('disconnected');
        return;
      }
      const attempt =
        statusCode === DisconnectReason.restartRequired ? 0 : this.attempt;
      this.attempt = attempt + 1;
      if (this.attempt > 1) {
        this.reconnects += 1;
        this.hooks.onStatusChange(this.status(), this.state);
      }
      const delay = backoffDelayMs(attempt);
      log('info', 'engine:reconnect_scheduled', {
        attempt: this.attempt,
        delayMs: delay,
      });
      this.reconnectTimer = setTimeout(() => {
        this.reconnectTimer = null;
        void this.openSocket().catch((err) =>
          log('error', 'engine:reconnect_failed', {
            error: err instanceof Error ? err.message : String(err),
          })
        );
      }, delay);
      this.transition('connecting');
      this.lastError = {
        code: String(statusCode),
        message: `Connection closed (${reason})`,
      };
    }
  }

  private cancelReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private transition(next: EngineState): void {
    if (next === this.state) return;
    const previous = this.state;
    this.state = next;
    this.hooks.onStatusChange(this.status(), previous);
  }
}

/** Detach every Baileys event listener (typed emitter requires an event arg). */
function detachSocket(sock: WASocket | null): void {
  if (!sock) return;
  const ev = sock.ev as unknown as { removeAllListeners: () => void };
  ev.removeAllListeners();
}

/** The browser identity WhatsApp Web sees. */
const BROWSER: [string, string, string] = ['Nepal CRM', 'Chrome', '1.0.0'];

function sockUser(
  sock: WASocket | null
): { id: string; name: string | null } | null {
  const user = sock?.user;
  if (!user?.id) return null;
  return {
    id: jidNormalizedUser(user.id).split(':')[0].split('@')[0],
    name: user.name ?? null,
  };
}

function disconnectCode(error: unknown): DisconnectReason {
  if (error instanceof Boom) {
    return (
      (error.output?.statusCode as DisconnectReason) ??
      DisconnectReason.badSession
    );
  }
  return DisconnectReason.badSession;
}

export { disconnectCode, sockUser };

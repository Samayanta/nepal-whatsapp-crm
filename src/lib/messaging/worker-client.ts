// ============================================================
// App-side client for the WhatsApp worker (Phase 3).
//
// Implements the MessagingAdapter interface over the worker's
// internal HTTP API (compose network only; authenticated with
// WORKER_API_SECRET). During Phase 2 the send core still runs on
// the interim Meta adapter — this client ships now, contract-
// tested against the shared types, so the Phase 3 swap is a
// factory change rather than new surface area.
//
// Wire format (both sides share src/lib/messaging/types.ts):
//   GET  /status?accountId=…            → ConnectionInfo
//   POST /pair    { accountId }          → { qr }
//   POST /logout  { accountId }         → 204
//   POST /reset   { accountId }         → 204
//   POST /send    SendRequest            → { providerMessageId }
//   POST /reaction ReactionRequest       → { providerMessageId }
// Failure envelope: { error: { code, message } } with an HTTP
// status; transport failures (refused, timeout) surface as
// `worker_unavailable` so the CRM stays usable and the UI can say
// "engine unreachable" instead of hanging.
// ============================================================

import {
  MessagingError,
  type MessagingAdapter,
  type MessagingErrorCode,
} from './adapter';
import type {
  ConnectionInfo,
  ReactionRequest,
  SendRequest,
  SendResult,
} from './types';

export interface WorkerClientConfig {
  /** Base URL of the worker (e.g. http://whatsapp-worker:4000). */
  baseUrl: string;
  /** Shared secret; sent as a bearer token. */
  secret: string;
  /** Per-request timeout. Defaults to 15s (Baileys sends are fast). */
  timeoutMs?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 15_000;

export class WorkerMessagingClient implements MessagingAdapter {
  readonly provider = 'baileys';

  private readonly baseUrl: string;
  private readonly secret: string;
  private readonly timeoutMs: number;
  private readonly injectedFetch: typeof fetch | null;

  constructor(config: WorkerClientConfig) {
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.secret = config.secret;
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.injectedFetch = config.fetchImpl ?? null;
  }

  /**
   * Resolve fetch at CALL time (not construction). The client is a
   * process-wide singleton; capturing global fetch once would freeze
   * the test-suite stubs that `vi.stubGlobal` swaps in later.
   */
  private fetchOf(): typeof fetch {
    return this.injectedFetch ?? fetch;
  }

  private async request<T>(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.fetchOf()(
        body !== undefined
          ? `${this.baseUrl}${path}`
          : `${this.baseUrl}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${this.secret}`,
            ...(body !== undefined
              ? { 'Content-Type': 'application/json' }
              : {}),
          },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          signal: AbortSignal.timeout(this.timeoutMs),
        }
      );
    } catch (err) {
      // Abort = our timeout; TypeError = refused/DNS — both are
      // "the engine is not answering", not a send failure.
      throw new MessagingError(
        'worker_unavailable',
        `WhatsApp engine unreachable (${err instanceof Error ? err.name : 'network error'}). Check the worker service and try again.`,
        503
      );
    }

    if (response.ok) {
      if (response.status === 204) return undefined as T;
      return (await response.json()) as T;
    }

    // Typed error envelope from the worker.
    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      // Non-JSON body — fall through to provider_error.
    }
    const errorBody =
      payload && typeof payload === 'object' && 'error' in payload
        ? (payload as { error?: { code?: string; message?: string } }).error
        : undefined;
    const code = errorBody?.code;
    throw new MessagingError(
      isMessagingErrorCode(code) ? code : 'provider_error',
      errorBody?.message ?? `WhatsApp engine error (HTTP ${response.status}).`,
      response.status
    );
  }

  async getConnectionInfo(accountId: string): Promise<ConnectionInfo> {
    return this.request<ConnectionInfo>(
      'GET',
      `/status?accountId=${encodeURIComponent(accountId)}`
    );
  }

  async startPairing(accountId: string): Promise<{ qr: string }> {
    return this.request<{ qr: string }>('POST', '/pair', { accountId });
  }

  async logout(accountId: string): Promise<void> {
    await this.request<void>('POST', '/logout', { accountId });
  }

  async resetSession(accountId: string): Promise<void> {
    await this.request<void>('POST', '/reset', { accountId });
  }

  async send(req: SendRequest): Promise<SendResult> {
    return this.request<SendResult>('POST', '/send', req);
  }

  async sendReaction(req: ReactionRequest): Promise<SendResult> {
    return this.request<SendResult>('POST', '/reaction', req);
  }
}

const VALID_ERROR_CODES: ReadonlySet<string> = new Set<string>([
  'not_paired',
  'not_connected',
  'worker_unavailable',
  'recipient_not_found',
  'send_failed',
  'bad_request',
  'unsupported',
  'provider_error',
]);

function isMessagingErrorCode(value: unknown): value is MessagingErrorCode {
  return typeof value === 'string' && VALID_ERROR_CODES.has(value);
}

/**
 * Process-wide singleton reading WORKER_URL / WORKER_API_SECRET
 * lazily (per call), so tests and runtime env changes don't need
 * module-reload tricks.
 */
let cachedClient: WorkerMessagingClient | null = null;

export function getWorkerMessagingClient(): WorkerMessagingClient {
  if (!cachedClient) {
    cachedClient = new WorkerMessagingClient({
      baseUrl: process.env.WORKER_URL ?? 'http://127.0.0.1:4000',
      secret: process.env.WORKER_API_SECRET ?? '',
    });
  }
  return cachedClient;
}

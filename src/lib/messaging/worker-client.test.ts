import { afterEach, describe, expect, it, vi } from 'vitest';
import { MessagingError } from './adapter';
import { WorkerMessagingClient } from './worker-client';
import type { ConnectionInfo, SendRequest } from './types';

function makeClient(
  handler: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
) {
  return new WorkerMessagingClient({
    baseUrl: 'http://worker.test:4000/',
    secret: 'test-secret',
    timeoutMs: 50,
    fetchImpl: handler as unknown as typeof fetch,
  });
}

const SEND_REQ: SendRequest = {
  accountId: 'acc-1',
  to: '9779812345678',
  kind: 'text',
  text: 'Namaste',
};

const INFO: ConnectionInfo = {
  state: 'connected',
  provider: 'baileys',
  me: '9779800000001',
  reconnects: 2,
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe('WorkerMessagingClient.send', () => {
  it('POSTs the request with bearer auth and returns the message id', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const client = makeClient(async (url, init) => {
      calls.push({ url: String(url), init });
      return new Response(JSON.stringify({ providerMessageId: 'bailey-1' }), {
        status: 200,
      });
    });

    const result = await client.send(SEND_REQ);
    expect(result).toEqual({ providerMessageId: 'bailey-1' });
    expect(calls[0].url).toBe('http://worker.test:4000/send');
    expect(calls[0].init?.method).toBe('POST');
    const headers = new Headers(calls[0].init?.headers);
    expect(headers.get('authorization')).toBe('Bearer test-secret');
    expect(headers.get('content-type')).toBe('application/json');
    expect(JSON.parse(String(calls[0].init?.body))).toEqual(SEND_REQ);
  });

  it('maps the typed error envelope to MessagingError', async () => {
    const client = makeClient(
      async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 'recipient_not_found',
              message: 'Number not on WhatsApp',
            },
          }),
          { status: 404 }
        )
    );

    await expect(client.send(SEND_REQ)).rejects.toMatchObject({
      name: 'MessagingError',
      code: 'recipient_not_found',
      status: 404,
      message: 'Number not on WhatsApp',
    });
  });

  it('falls back to provider_error for unknown codes or non-JSON bodies', async () => {
    const unknownCode = makeClient(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 'martian', message: '??' } }),
          {
            status: 500,
          }
        )
    );
    await expect(unknownCode.send(SEND_REQ)).rejects.toMatchObject({
      code: 'provider_error',
      status: 500,
    });

    const notJson = makeClient(
      async () => new Response('gateway crash', { status: 502 })
    );
    await expect(notJson.send(SEND_REQ)).rejects.toMatchObject({
      code: 'provider_error',
    });
  });

  it('surfaces network refusal as worker_unavailable', async () => {
    const client = makeClient(async () => {
      throw new TypeError('fetch failed: connection refused');
    });
    await expect(client.send(SEND_REQ)).rejects.toMatchObject({
      code: 'worker_unavailable',
      status: 503,
    });
  });

  it('surfaces a timeout as worker_unavailable, not send_failed', async () => {
    // Mock fetch that never resolves on its own — like a hung worker —
    // but honors the abort signal exactly like real fetch does.
    const client = new WorkerMessagingClient({
      baseUrl: 'http://worker.test:4000',
      secret: 's',
      timeoutMs: 20,
      fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted', 'AbortError'))
          );
        });
      }) as unknown as typeof fetch,
    });
    const err = await client.send(SEND_REQ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessagingError);
    expect((err as MessagingError).code).toBe('worker_unavailable');
  });
});

describe('WorkerMessagingClient connection lifecycle', () => {
  it('GETs /status with the accountId encoded', async () => {
    const urls: string[] = [];
    const client = makeClient(async (url) => {
      urls.push(String(url));
      return new Response(JSON.stringify(INFO), { status: 200 });
    });

    await expect(client.getConnectionInfo('acc with space')).resolves.toEqual(
      INFO
    );
    expect(urls[0]).toBe(
      'http://worker.test:4000/status?accountId=acc%20with%20space'
    );
  });

  it('pair / logout / reset hit their endpoints with JSON bodies', async () => {
    const bodies: Array<{ path: string; body: unknown }> = [];
    const client = makeClient(async (url, init) => {
      bodies.push({ path: new URL(String(url)).pathname, body: init?.body });
      return new Response(JSON.stringify({ qr: 'qr-data' }), { status: 200 });
    });

    await expect(client.startPairing('acc-1')).resolves.toEqual({
      qr: 'qr-data',
    });

    const noContent = makeClient(
      async () => new Response(null, { status: 204 })
    );
    await expect(noContent.logout('acc-1')).resolves.toBeUndefined();
    await expect(noContent.resetSession('acc-1')).resolves.toBeUndefined();
    expect(bodies[0]).toEqual({
      path: '/pair',
      body: JSON.stringify({ accountId: 'acc-1' }),
    });
  });

  it('propagates reaction requests', async () => {
    const client = makeClient(
      async () =>
        new Response(JSON.stringify({ providerMessageId: 'r-1' }), {
          status: 200,
        })
    );
    await expect(
      client.sendReaction({
        accountId: 'acc-1',
        to: '9779812345678',
        targetMessageId: 'm-9',
        emoji: '❤️',
      })
    ).resolves.toEqual({ providerMessageId: 'r-1' });
  });
});

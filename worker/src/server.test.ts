import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import { startWorkerServer } from './server';
import type { BaileysSendAdapter } from './send';
import { MessagingError } from '@/lib/messaging/adapter';
import type { ConnectionInfo } from '@/lib/messaging/types';

// Contract tests against the internal HTTP API, over a real loopback
// socket — the same wire the app's WorkerMessagingClient speaks.

const SECRET = 'test-worker-secret';

const fakeEngine = {
  connectionInfo: (): ConnectionInfo => ({
    state: 'connected',
    provider: 'baileys',
    me: '9779812345678',
    displayName: 'Acme Treks',
    reconnects: 1,
    lastError: null,
  }),
  pair: vi.fn(async () => ({ qr: '2@QR-CONTENT' })),
  logout: vi.fn(async () => undefined),
  resetSession: vi.fn(async () => undefined),
};

const send = vi.fn(async () => ({ providerMessageId: 'WID.OUT.42' }));
const sendReaction = vi.fn(async () => ({ providerMessageId: 'WID.REACT.1' }));

const fakeAdapter = {
  send,
  sendReaction,
} as unknown as BaileysSendAdapter;

let baseUrl = '';
let server: import('node:http').Server;

beforeAll(async () => {
  const started = startWorkerServer(0, {
    secret: SECRET,
    engine: fakeEngine,
    sendAdapter: fakeAdapter,
  });
  server = started.server;
  // listen() is async — the address only exists after 'listening'.
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(() => {
  server.close();
});

function call(path: string, init: RequestInit = {}, token = SECRET) {
  return fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  });
}

describe('worker HTTP API', () => {
  it('rejects a missing or wrong bearer token', async () => {
    const noToken = await fetch(`${baseUrl}/status`);
    expect(noToken.status).toBe(401);

    const wrong = await call('/status', {}, 'wrong-secret');
    expect(wrong.status).toBe(401);
  });

  it('GET /status returns the ConnectionInfo', async () => {
    const res = await call('/status');
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      state: 'connected',
      provider: 'baileys',
      me: '9779812345678',
      displayName: 'Acme Treks',
      reconnects: 1,
      lastError: null,
    });
  });

  it('POST /pair returns the QR content', async () => {
    const res = await call('/pair', { method: 'POST', body: '{}' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ qr: '2@QR-CONTENT' });
  });

  it('POST /logout and /reset answer 204', async () => {
    const logout = await call('/logout', { method: 'POST', body: '{}' });
    expect(logout.status).toBe(204);
    expect(fakeEngine.logout).toHaveBeenCalledTimes(1);

    const reset = await call('/reset', { method: 'POST', body: '{}' });
    expect(reset.status).toBe(204);
    expect(fakeEngine.resetSession).toHaveBeenCalledTimes(1);
  });

  it('POST /send proxies the send adapter', async () => {
    const res = await call('/send', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acct-1',
        to: '9779812345678',
        kind: 'text',
        text: 'hello',
      }),
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      providerMessageId: 'WID.OUT.42',
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ to: '9779812345678', kind: 'text' })
    );
  });

  it('POST /reaction proxies the reaction adapter', async () => {
    const res = await call('/reaction', {
      method: 'POST',
      body: JSON.stringify({
        to: '9779812345678',
        targetMessageId: 'm1',
        emoji: '👍',
      }),
    });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      providerMessageId: 'WID.REACT.1',
    });
  });

  it('maps a typed adapter error to the error envelope + status', async () => {
    send.mockRejectedValueOnce(
      new MessagingError('not_connected', 'WhatsApp is not connected.')
    );

    const res = await call('/send', {
      method: 'POST',
      body: JSON.stringify({
        accountId: 'acct-1',
        to: '9779812345678',
        kind: 'text',
      }),
    });

    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({
      error: { code: 'not_connected', message: 'WhatsApp is not connected.' },
    });
  });

  it('answers 404 on an unknown route', async () => {
    const res = await call('/nope');
    expect(res.status).toBe(404);
  });

  it('rejects a non-JSON body with a typed error', async () => {
    const res = await call('/send', { method: 'POST', body: 'not json' });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('bad_request');
  });
});

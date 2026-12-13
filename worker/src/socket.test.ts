import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Boom } from '@hapi/boom';
import { BaileysEngine, type EngineStatus, type EngineHooks } from './socket';
import type { DbAuthStore } from './auth-store';
import type { WASocket } from '@whiskeysockets/baileys';

// Engine integration tests with a fake socket: drive connection.update
// sequences through the real state machine and assert transitions +
// hook calls + reconnect scheduling.

type Emit = (event: string, arg: unknown) => void;

function fakeSocket(): { sock: WASocket; emit: Emit } {
  const listeners = new Map<string, Array<(arg: unknown) => void>>();
  const ev = {
    on: (event: string, fn: (arg: unknown) => void) => {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    off: () => undefined,
    emit: (event: string, arg: unknown) => {
      for (const fn of listeners.get(event) ?? []) fn(arg);
    },
    removeAllListeners: () => listeners.clear(),
  };
  const sock = {
    ev,
    user: { id: '9779812345678:5@s.whatsapp.net', name: 'Acme Treks' },
    end: vi.fn(),
    logout: vi.fn(),
    sendMessage: vi.fn(),
  };
  return { sock: sock as unknown as WASocket, emit: ev.emit as Emit };
}

function fakeAuth(session = false) {
  return {
    hasSession: vi.fn(async () => session),
    loadCreds: vi.fn(async () => ({ registered: session })),
    saveCreds: vi.fn(),
    clear: vi.fn(),
  } as unknown as DbAuthStore;
}

function makeHooks() {
  const calls: EngineStatus[] = [];
  const bound: WASocket[] = [];
  const hooks: EngineHooks = {
    onStatusChange: (status) => calls.push({ ...status }),
    bindSocket: (sock) => bound.push(sock),
  };
  return { hooks, calls, bound };
}

describe('BaileysEngine lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts idle (disconnected) without a stored session', async () => {
    const { hooks, calls, bound } = makeHooks();
    const factory = vi.fn();
    const engine = new BaileysEngine(
      fakeAuth(),
      hooks,
      [7, 2, 1],
      false,
      factory
    );

    await engine.start();

    expect(factory).not.toHaveBeenCalled();
    expect(bound).toHaveLength(0);
    expect(engine.status()).toMatchObject({ state: 'disconnected', me: null });
    expect(calls.map((c) => c.state)).toEqual(['disconnected']);
  });

  it('auto-reconnects a stored session and reaches connected', async () => {
    const { hooks, calls, bound } = makeHooks();
    const { sock, emit } = fakeSocket();
    const factory = vi.fn(() => sock);
    const engine = new BaileysEngine(
      fakeAuth(true),
      hooks,
      [7, 2, 1],
      false,
      factory
    );

    await engine.start();
    expect(factory).toHaveBeenCalledTimes(1);

    emit('connection.update', { connection: 'open' });

    const status = engine.status();
    expect(status.state).toBe('connected');
    expect(status.me).toBe('9779812345678');
    expect(status.displayName).toBe('Acme Treks');
    expect(bound).toEqual([sock]);
    expect(calls.map((c) => c.state)).toEqual(['connecting', 'connected']);
  });

  it('publishes the QR and stays qr_pending during pairing', async () => {
    const { hooks } = makeHooks();
    const { sock, emit } = fakeSocket();
    const factory = vi.fn(() => sock);
    const engine = new BaileysEngine(
      fakeAuth(),
      hooks,
      [7, 2, 1],
      false,
      factory
    );

    const pairPromise = engine.pair();
    // Flush microtasks so openSocket registers its listeners before emit.
    await vi.advanceTimersByTimeAsync(1);
    emit('connection.update', { qr: '2@QR-DATA' });
    await vi.advanceTimersByTimeAsync(200);

    const { qr } = await pairPromise;
    expect(qr).toBe('2@QR-DATA');
    expect(engine.status()).toMatchObject({
      state: 'qr_pending',
      qr: '2@QR-DATA',
    });
  });

  it('treats loggedOut as terminal: clears the session, no reconnect', async () => {
    const { hooks, calls } = makeHooks();
    const auth = fakeAuth(true);
    const { sock, emit } = fakeSocket();
    const factory = vi.fn(() => sock);
    const engine = new BaileysEngine(auth, hooks, [7, 2, 1], false, factory);

    await engine.start();
    emit('connection.update', { connection: 'open' });

    emit('connection.update', {
      connection: 'close',
      lastDisconnect: {
        error: new Boom('logged out', { statusCode: 401 }),
        date: new Date(),
      },
    });
    // The close handler awaits auth.clear() before transitioning.
    await vi.advanceTimersByTimeAsync(0);

    expect(engine.status()).toMatchObject({ state: 'logged_out', me: null });
    expect(auth.clear).toHaveBeenCalledTimes(1);
    expect(factory).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => c.state)).toEqual(
      expect.arrayContaining(['connected', 'logged_out'])
    );
  });

  it('reconnects with backoff after a transient close', async () => {
    const { hooks } = makeHooks();
    const { sock, emit } = fakeSocket();
    const factory = vi.fn(() => sock);
    const engine = new BaileysEngine(
      fakeAuth(true),
      hooks,
      [7, 2, 1],
      false,
      factory
    );

    await engine.start();
    emit('connection.update', { connection: 'open' });

    emit('connection.update', {
      connection: 'close',
      lastDisconnect: {
        error: new Boom('timed out', { statusCode: 408 }),
        date: new Date(),
      },
    });

    expect(engine.status()).toMatchObject({ state: 'connecting' });
    expect(engine.status().reconnects).toBe(0);

    await vi.advanceTimersByTimeAsync(2_000);
    expect(factory).toHaveBeenCalledTimes(2);

    // The new socket completes the recovery.
    emit('connection.update', { connection: 'open' });
    expect(engine.status()).toMatchObject({ state: 'connected' });
  });

  it('logout ends the socket, clears the session and resets state', async () => {
    const { hooks } = makeHooks();
    const auth = fakeAuth(true);
    const { sock, emit } = fakeSocket();
    const factory = vi.fn(() => sock);
    const engine = new BaileysEngine(auth, hooks, [7, 2, 1], false, factory);

    await engine.start();
    emit('connection.update', { connection: 'open' });

    await engine.logout();

    expect(sock.logout).toHaveBeenCalledTimes(1);
    expect(auth.clear).toHaveBeenCalledTimes(1);
    expect(engine.status()).toMatchObject({
      state: 'disconnected',
      me: null,
      qr: null,
      reconnects: 0,
    });
  });
});

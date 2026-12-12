import { describe, expect, it } from 'vitest';
import { MessagingError } from './adapter';
import { NoopAdapter } from './noop-adapter';
import type { SendRequest } from './types';

const REQ: SendRequest = {
  accountId: 'acc-1',
  to: '9779812345678',
  kind: 'text',
  text: 'Hello',
};

describe('NoopAdapter', () => {
  it('reports a disconnected connection with no error noise', async () => {
    const info = await new NoopAdapter().getConnectionInfo('acc-1');
    expect(info.state).toBe('disconnected');
    expect(info.provider).toBe('none');
    expect(info.me).toBeNull();
    expect(info.reconnects).toBe(0);
    expect(info.lastError).toBeNull();
  });

  it('fails sends with a typed not_paired error', async () => {
    const adapter = new NoopAdapter();
    await expect(adapter.send(REQ)).rejects.toMatchObject({
      name: 'MessagingError',
      code: 'not_paired',
      status: 503,
    });
  });

  it('fails reactions and pairing with actionable messages', async () => {
    const adapter = new NoopAdapter();
    await expect(
      adapter.sendReaction({
        accountId: 'acc-1',
        to: '9779812345678',
        targetMessageId: 'm-1',
        emoji: '👍',
      })
    ).rejects.toBeInstanceOf(MessagingError);
    await expect(adapter.startPairing('acc-1')).rejects.toMatchObject({
      code: 'unsupported',
    });
    await expect(adapter.logout('acc-1')).rejects.toMatchObject({
      code: 'not_paired',
    });
  });

  it('makes resetSession idempotent (no throw on empty state)', async () => {
    await expect(
      new NoopAdapter().resetSession('acc-1')
    ).resolves.toBeUndefined();
  });

  it('keeps the not-paired message human-actionable', async () => {
    const err = await new NoopAdapter().send(REQ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessagingError);
    expect((err as MessagingError).message).toContain('scan the QR code');
  });
});

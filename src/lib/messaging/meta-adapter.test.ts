import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { MetaAdapter } from './meta-adapter';
import { MessagingError } from './adapter';
import type { SendRequest } from './types';

// Only the senders are stubbed — the real module also exports the
// INTERACTIVE_LIMITS constant and validation helpers we don't touch.
const metaApiMocks = vi.hoisted(() => ({
  sendTextMessage: vi.fn(async () => ({ messageId: 'wamid.1' })),
  sendTemplateMessage: vi.fn(async () => ({ messageId: 'wamid.t' })),
  sendMediaMessage: vi.fn(async () => ({ messageId: 'wamid.m' })),
  sendInteractiveButtons: vi.fn(async () => ({ messageId: 'wamid.b' })),
  sendInteractiveList: vi.fn(async () => ({ messageId: 'wamid.l' })),
  sendReactionMessage: vi.fn(async () => ({ messageId: 'wamid.r' })),
}));

vi.mock('@/lib/whatsapp/meta-api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  ...metaApiMocks,
}));

vi.mock('@/lib/whatsapp/encryption', () => ({
  decrypt: (v: string) => `dec:${v}`,
  encrypt: (v: string) => v,
  isLegacyFormat: () => false,
}));

/** Fake db serving whatsapp_config through a chainable builder. */
function configDb(config: Record<string, unknown> | null): SupabaseClient {
  return {
    from() {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        single: async () => ({ data: config, error: null }),
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

const CONFIG = {
  id: 'cfg-1',
  phone_number_id: 'pn-1',
  access_token: 'tok',
  registered_at: '2026-01-01T00:00:00Z',
};

const TEXT_REQ: SendRequest = {
  accountId: 'acct-1',
  to: '9779812345678',
  kind: 'text',
  text: 'Namaste',
};

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('MetaAdapter.send', () => {
  it('loads the account config and sends text via meta-api', async () => {
    const adapter = new MetaAdapter(configDb(CONFIG));
    const result = await adapter.send(TEXT_REQ);
    expect(result).toEqual({ providerMessageId: 'wamid.1' });
    expect(metaApiMocks.sendTextMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        phoneNumberId: 'pn-1',
        accessToken: 'dec:tok',
        to: '9779812345678',
        text: 'Namaste',
      })
    );
  });

  it('fails with not_paired when the account has no config', async () => {
    const adapter = new MetaAdapter(configDb(null));
    await expect(adapter.send(TEXT_REQ)).rejects.toMatchObject({
      name: 'MessagingError',
      code: 'not_paired',
    });
  });

  it('passes the template passthrough through to sendTemplateMessage', async () => {
    const adapter = new MetaAdapter(configDb(CONFIG));
    await adapter.send({
      ...TEXT_REQ,
      kind: 'text',
      template: {
        name: 'order_update',
        language: 'en',
        params: ['A1'],
        row: { id: 'tpl-1', name: 'order_update' } as never,
      },
    });
    expect(metaApiMocks.sendTemplateMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        templateName: 'order_update',
        language: 'en',
        params: ['A1'],
      })
    );
    // Template present ⇒ the concrete text sender is NOT used.
    expect(metaApiMocks.sendTextMessage).not.toHaveBeenCalled();
  });

  it('maps recipient rejections to the typed recipient_not_found code', async () => {
    metaApiMocks.sendTextMessage.mockRejectedValueOnce(
      new Error(
        'Remote end returned: (#131026) Re-engagement message — recipient phone number not in allowed list'
      )
    );
    const adapter = new MetaAdapter(configDb(CONFIG));
    const err = await adapter.send(TEXT_REQ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(MessagingError);
    expect((err as MessagingError).code).toBe('recipient_not_found');
    // Original message preserved — the variant retry + final error
    // surface depend on it.
    expect((err as MessagingError).message).toContain('131026');
  });

  it('lets non-recipient errors propagate untouched', async () => {
    const original = new Error('#131047) Re-engagement message');
    metaApiMocks.sendTextMessage.mockRejectedValueOnce(original);
    const adapter = new MetaAdapter(configDb(CONFIG));
    await expect(adapter.send(TEXT_REQ)).rejects.toBe(original);
  });
});

describe('MetaAdapter.sendReaction', () => {
  it('translates null emoji to the empty-string removal Meta expects', async () => {
    const adapter = new MetaAdapter(configDb(CONFIG));
    await adapter.sendReaction({
      accountId: 'acct-1',
      to: '9779812345678',
      targetMessageId: 'wamid.9',
      emoji: null,
    });
    expect(metaApiMocks.sendReactionMessage).toHaveBeenCalledWith(
      expect.objectContaining({ emoji: '' })
    );
  });
});

describe('MetaAdapter connection surface', () => {
  it('reports connected when a registered config exists', async () => {
    const info = await new MetaAdapter(configDb(CONFIG)).getConnectionInfo(
      'acct-1'
    );
    expect(info.state).toBe('connected');
    expect(info.provider).toBe('meta');
  });

  it('reports disconnected without a config', async () => {
    const info = await new MetaAdapter(configDb(null)).getConnectionInfo(
      'acct-1'
    );
    expect(info.state).toBe('disconnected');
  });

  it('refuses QR pairing — Meta pairs through settings, not scans', async () => {
    await expect(
      new MetaAdapter(configDb(CONFIG)).startPairing('acct-1')
    ).rejects.toMatchObject({ code: 'unsupported' });
  });
});

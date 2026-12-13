import { describe, expect, it } from 'vitest';
import { serialize, deserialize } from './auth-store';
import { backoffDelayMs } from './socket';
import { jidDigits, mapInboundMessage, mapReceipt } from './events';
import type { WAMessage } from '@whiskeysockets/baileys';

// Pure units of the worker engine — the socket lifecycle, media and DB
// paths are covered by the Phase 3 integration harness (fake socket)
// in the next session per HANDOFF.md.

const msg = (over: Partial<WAMessage>): WAMessage =>
  ({
    key: {
      remoteJid: '15551234567@s.whatsapp.net',
      fromMe: false,
      id: 'WID.IN.1',
    },
    messageTimestamp: 1700000000,
    message: { conversation: 'hello' },
    ...over,
  }) as unknown as WAMessage;

describe('auth-store serialization', () => {
  it('round-trips binary values inside plain objects', () => {
    const value = {
      noiseKey: {
        public: new Uint8Array([1, 2, 3, 255]),
        private: new Uint8Array(32),
      },
      name: 'test',
      nested: { list: [new Uint8Array([9]), 'x'] },
    };
    const text = serialize(value);
    expect(text).not.toContain('[object Uint8Array]');
    const back = deserialize<typeof value>(text);
    expect(Array.from(back.noiseKey.public as Uint8Array)).toEqual([
      1, 2, 3, 255,
    ]);
    expect(back.name).toBe('test');
    expect(Array.from(back.nested.list[0] as Uint8Array)).toEqual([9]);
  });
});

describe('engine backoff', () => {
  it('grows exponentially and caps at 60s + jitter', () => {
    for (let attempt = 0; attempt < 8; attempt++) {
      const d = backoffDelayMs(attempt);
      const base = Math.min(60_000, 1_000 * 2 ** attempt);
      expect(d).toBeGreaterThanOrEqual(base);
      expect(d).toBeLessThanOrEqual(base + 500);
    }
  });
});

describe('mapInboundMessage', () => {
  it('maps a plain text message with 1:1 identity on the contact', () => {
    const mapped = mapInboundMessage(msg({}))!;
    expect(mapped.message.type).toBe('text');
    expect(mapped.message.text).toEqual({ body: 'hello' });
    expect(mapped.message.id).toBe('WID.IN.1');
    expect(mapped.contact.wa_id).toBe('15551234567');
  });

  it('maps an extended text reply with quote context', () => {
    const mapped = mapInboundMessage(
      msg({
        message: {
          extendedTextMessage: {
            text: 'hi again',
            contextInfo: { stanzaId: 'WID.OUT.9' },
          },
        },
      } as Partial<WAMessage>)
    )!;
    expect(mapped.message.text).toEqual({ body: 'hi again' });
    expect(mapped.message.context).toEqual({ id: 'WID.OUT.9' });
  });

  it('keys a group message on the group jid (§11)', () => {
    const mapped = mapInboundMessage(
      msg({
        key: { remoteJid: '1203630229@g.us', fromMe: false, id: 'G.1' },
// eslint-disable-next-line @typescript-eslint/no-explicit-any
      } as any)
    )!;
    expect(mapped.contact).toEqual({ user_id: '1203630229@g.us', profile: {} });
  });

  it('maps an image with caption', () => {
    const mapped = mapInboundMessage(
      msg({
        message: {
          imageMessage: {
            mimetype: 'image/jpeg',
            caption: 'a pic',
            fileLength: 10,
          },
        },
      } as Partial<WAMessage>)
    )!;
    expect(mapped.message.type).toBe('image');
    expect(mapped.message.image).toMatchObject({
      id: 'WID.IN.1',
      mime_type: 'image/jpeg',
      caption: 'a pic',
    });
  });

  it('maps a button reply tap to the interactive envelope', () => {
    const mapped = mapInboundMessage(
      msg({
        message: {
          buttonsResponseMessage: {
            selectedButtonId: 'btn-yes',
            selectedDisplayText: 'Yes please',
          },
        },
      } as Partial<WAMessage>)
    )!;
    expect(mapped.message.type).toBe('interactive');
    expect(mapped.message.interactive).toEqual({
      type: 'button_reply',
      button_reply: { id: 'btn-yes', title: 'Yes please' },
    });
  });

  it('maps a reaction to our outbound message', () => {
    const mapped = mapInboundMessage(
      msg({
        message: { reactionMessage: { key: { id: 'WID.OUT.1' }, text: '👍' } },
      } as Partial<WAMessage>)
    )!;
    expect(mapped.message.type).toBe('reaction');
    expect(mapped.message.reaction).toEqual({
      message_id: 'WID.OUT.1',
      emoji: '👍',
    });
  });

  it('drops own sends and unknown content', () => {
    expect(
      mapInboundMessage(
        msg({
          key: {
            remoteJid: '15551234567@s.whatsapp.net',
            fromMe: true,
            id: 'X',
          },
// eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)
      )
    ).toBeNull();
    expect(
      mapInboundMessage(msg({ message: undefined } as Partial<WAMessage>))
    ).toBeNull();
  });
});

describe('mapReceipt', () => {
  it('prefers read over delivered', () => {
    const read = mapReceipt(
      { id: 'WID.OUT.1', remoteJid: '15551234567@s.whatsapp.net' },
      {
        userJid: '9779812345678@s.whatsapp.net',
        readTimestamp: 1700000001,
        receiptTimestamp: 1700000000,
      }
    );
    expect(read).toEqual({
      id: 'WID.OUT.1',
      status: 'read',
      timestamp: '1700000001',
      recipient_id: '9779812345678',
    });
  });

  it('maps a delivery receipt', () => {
    const delivered = mapReceipt(
      { id: 'WID.OUT.2', remoteJid: '15551234567@s.whatsapp.net' },
      { userJid: '9779812345678@s.whatsapp.net', receiptTimestamp: 1700000005 }
    );
    expect(delivered).toMatchObject({
      status: 'delivered',
      timestamp: '1700000005',
    });
  });

  it('returns null for an empty receipt', () => {
    expect(
      mapReceipt({ id: 'x', remoteJid: '15551234567@s.whatsapp.net' }, {})
    ).toBeNull();
  });
});

describe('jidDigits', () => {
  it('extracts digits from user jids', () => {
    expect(jidDigits('9779812345678:12@s.whatsapp.net')).toBe('9779812345678');
    expect(jidDigits('15551234567@s.whatsapp.net')).toBe('15551234567');
  });
});

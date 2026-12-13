import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// engineSendTemplate through the messaging seam: MESSAGING_PROVIDER
// defaults to the worker, so the send surfaces as a POST to the
// worker's /send with the resolved-template SendRequest (kind + text +
// mediaUrl resolved pre-adapter, plus the template passthrough). The
// fake db serves the template rows; global fetch is the worker wire.

const state = vi.hoisted(() => ({
  templateRows: [] as unknown[],
  insertedMessage: null as Record<string, unknown> | null,
}));

vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from(table: string) {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        update: () => builder,
        insert: (row: Record<string, unknown>) => {
          if (table === 'messages') state.insertedMessage = row;
          return builder;
        },
        maybeSingle: async () => {
          if (table === 'contacts') {
            return {
              data: { id: 'ct-1', phone: '15551234567', wa_user_id: null },
              error: null,
            };
          }
          if (table === 'conversations')
            return { data: { id: 'cv-1' }, error: null };
          return { data: null, error: null };
        },
        single: async () => {
          if (table === 'whatsapp_connection_state') {
            return { data: { me: '9779812345678' }, error: null };
          }
          return { data: null, error: null };
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({
            data: table === 'message_templates' ? state.templateRows : null,
            error: null,
          }),
      };
      return builder;
    },
  }),
}));

import { engineSendTemplate } from './meta-send';

const fetchMock = vi.fn(
  async (
    url: string,
    init?: RequestInit
  ): Promise<{ ok: boolean; json: () => Promise<unknown> }> => ({
    ok: true,
    json: async () => ({ providerMessageId: 'WAMID.AUTO' }),
  })
);

/** The SendRequest the worker received (single call asserted). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function sentRequest(): Record<string, any> {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:4000/send');
  const init = fetchMock.mock.calls[0][1]!;
  expect(init?.method).toBe('POST');
  return JSON.parse(String(init?.body));
}

const BASE_ROW = {
  id: 'tpl-1',
  user_id: 'u-1',
  name: 'order_update',
  category: 'Utility',
  language: 'en_US',
  body_text: 'Your order {{1}} ships on {{2}}',
  created_at: '2026-01-01T00:00:00Z',
};

const SEND_ARGS = {
  accountId: 'acct-1',
  userId: 'u-1',
  conversationId: 'cv-1',
  contactId: 'ct-1',
  templateName: 'order_update',
  language: 'en_US',
  params: ['A123', 'Friday'],
};

beforeEach(() => {
  state.templateRows = [];
  state.insertedMessage = null;
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('engineSendTemplate — resolved content on the worker wire', () => {
  it.each(['image', 'video', 'document'] as const)(
    'resolves a %s header to that send kind + media URL',
    async (headerType) => {
      state.templateRows = [
        {
          ...BASE_ROW,
          header_type: headerType,
          header_media_url: `https://cdn.example.com/header.${headerType}`,
        },
      ];

      await engineSendTemplate(SEND_ARGS);

      const req = sentRequest();
      expect(req).toMatchObject({
        accountId: 'acct-1',
        to: '15551234567',
        kind: headerType,
        mediaUrl: `https://cdn.example.com/header.${headerType}`,
        text: 'Your order A123 ships on Friday',
      });
      expect(req.template).toMatchObject({
        name: 'order_update',
        language: 'en_US',
        params: ['A123', 'Friday'],
      });
      expect(state.insertedMessage?.media_url).toBe(
        `https://cdn.example.com/header.${headerType}`
      );
    }
  );

  it('sends a header-less template as text with the rendered body', async () => {
    state.templateRows = [BASE_ROW];

    await engineSendTemplate(SEND_ARGS);

    const req = sentRequest();
    expect(req).toMatchObject({
      kind: 'text',
      text: 'Your order A123 ships on Friday',
      mediaUrl: null,
    });
    expect(req.template).toMatchObject({
      name: 'order_update',
      language: 'en_US',
    });
  });

  it('sends a fully static template with no params', async () => {
    state.templateRows = [{ ...BASE_ROW, body_text: 'Static promo copy' }];

    await engineSendTemplate({ ...SEND_ARGS, params: undefined });

    const req = sentRequest();
    expect(req).toMatchObject({
      kind: 'text',
      text: 'Static promo copy',
    });
    expect(req.template.params).toEqual([]);
  });

  it('keeps the passthrough (row null) when the account has no local row', async () => {
    state.templateRows = [];

    await engineSendTemplate(SEND_ARGS);

    const req = sentRequest();
    expect(req.kind).toBe('text');
    expect(req.text).toBeNull();
    expect(req.template).toMatchObject({
      name: 'order_update',
      language: 'en_US',
      params: ['A123', 'Friday'],
      row: null,
    });
  });
});

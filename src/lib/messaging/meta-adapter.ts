// ============================================================
// MetaAdapter — the INTERIM engine behind the messaging seam.
//
// Phase 2 (DECISIONS D-017): the send core now talks to
// MessagingAdapter only; this class keeps the existing Meta Cloud
// API transport working behind that interface, byte-for-byte,
// until the Baileys worker is proven and deletes it at Phase 3 exit.
//
// Config loading: the adapter reads whatsapp_config through the db
// client it was constructed with — the caller's client, so the exact
// same RLS/tenancy path the send core already uses (and the same
// fake in tests). Service-role contexts (engines, broadcasts) pass
// their own admin client. When no client is given, the shared
// service-role admin client is used.
//
// Known interim cost: one extra whatsapp_config read per send (the
// core keeps its own fail-fast lookup). Acceptable for a transport
// that is scheduled for deletion.
// ============================================================

import type { SupabaseClient } from '@supabase/supabase-js';

import { supabaseAdmin } from '@/lib/flows/admin-client';
import { decrypt } from '@/lib/whatsapp/encryption';
import {
  sendInteractiveButtons,
  sendInteractiveList,
  sendMediaMessage,
  sendReactionMessage,
  sendTemplateMessage,
  sendTextMessage,
} from '@/lib/whatsapp/meta-api';
import { isRecipientNotAllowedError } from '@/lib/whatsapp/phone-utils';
import { MessagingError, type MessagingAdapter } from './adapter';
import type {
  ConnectionInfo,
  ReactionRequest,
  SendRequest,
  SendResult,
} from './types';

interface MetaConfigRow {
  id: string;
  phone_number_id: string;
  access_token: string;
  registered_at?: string | null;
}

export class MetaAdapter implements MessagingAdapter {
  readonly provider = 'meta';

  private readonly db: SupabaseClient;

  constructor(db?: SupabaseClient) {
    this.db = db ?? supabaseAdmin();
  }

  private async loadConfig(accountId: string): Promise<MetaConfigRow> {
    const { data, error } = await this.db
      .from('whatsapp_config')
      .select('id, phone_number_id, access_token, registered_at')
      .eq('account_id', accountId)
      .single();

    if (error || !data) {
      throw new MessagingError(
        'not_paired',
        'WhatsApp not configured. Please set up your WhatsApp integration first.'
      );
    }
    return data as MetaConfigRow;
  }

  async getConnectionInfo(accountId: string): Promise<ConnectionInfo> {
    try {
      const config = await this.loadConfig(accountId);
      return {
        state: config.registered_at ? 'connected' : 'connecting',
        provider: this.provider,
        reconnects: 0,
      };
    } catch {
      return {
        state: 'disconnected',
        provider: this.provider,
        reconnects: 0,
        lastError: { code: 'not_paired', message: 'Not configured' },
      };
    }
  }

  async startPairing(_accountId: string): Promise<{ qr: string }> {
    // Meta pairing is the WABA/phone-number registration flow in the
    // settings UI, not a QR scan — nothing for this adapter to do.
    throw new MessagingError(
      'unsupported',
      'The Meta engine pairs through WhatsApp Business settings, not a QR code.'
    );
  }

  async logout(_accountId: string): Promise<void> {
    throw new MessagingError(
      'unsupported',
      'The Meta engine is disconnected by removing the WhatsApp settings.'
    );
  }

  async resetSession(_accountId: string): Promise<void> {
    // Same as logout for the config-based Meta transport — no session
    // state exists beyond the config row, whose lifecycle the settings
    // UI owns. Idempotent success mirrors the adapter contract.
  }

  async send(req: SendRequest): Promise<SendResult> {
    const config = await this.loadConfig(req.accountId);
    const accessToken = decrypt(config.access_token);
    const contextMessageId = req.contextMessageId ?? undefined;

    try {
      if (req.template) {
        const result = await sendTemplateMessage({
          phoneNumberId: config.phone_number_id,
          accessToken,
          to: req.to,
          accountId: req.accountId,
          templateName: req.template.name,
          language: req.template.language,
          template: req.template.row ?? undefined,
          messageParams: req.template.messageParams ?? undefined,
          params: req.template.params || [],
          contextMessageId,
        });
        return { providerMessageId: result.messageId };
      }

      switch (req.kind) {
        case 'text': {
          const result = await sendTextMessage({
            phoneNumberId: config.phone_number_id,
            accessToken,
            to: req.to,
            text: req.text ?? '',
            contextMessageId,
          });
          return { providerMessageId: result.messageId };
        }

        case 'image':
        case 'video':
        case 'document':
        case 'audio': {
          const result = await sendMediaMessage({
            phoneNumberId: config.phone_number_id,
            accessToken,
            to: req.to,
            accountId: req.accountId,
            kind: req.kind,
            link: req.mediaUrl ?? '',
            caption: req.text || undefined,
            filename: req.filename || undefined,
            contextMessageId,
          });
          return { providerMessageId: result.messageId };
        }

        case 'interactive_buttons':
        case 'interactive_list': {
          const p = req.interactive;
          if (!p) {
            throw new MessagingError(
              'bad_request',
              'An interactive payload is required for interactive sends.'
            );
          }
          if (p.kind === 'buttons') {
            const result = await sendInteractiveButtons({
              phoneNumberId: config.phone_number_id,
              accessToken,
              to: req.to,
              bodyText: p.body,
              headerText: p.header || undefined,
              footerText: p.footer || undefined,
              buttons: p.buttons,
              contextMessageId,
            });
            return { providerMessageId: result.messageId };
          }
          const result = await sendInteractiveList({
            phoneNumberId: config.phone_number_id,
            accessToken,
            to: req.to,
            bodyText: p.body,
            buttonLabel: p.button_label,
            headerText: p.header || undefined,
            footerText: p.footer || undefined,
            sections: p.sections,
            contextMessageId,
          });
          return { providerMessageId: result.messageId };
        }
      }
    } catch (err) {
      // Map Meta's "recipient not in allowed list" family to the typed
      // code so the send core's variant retry can branch on it. The
      // original message is preserved — it is user-visible on the final
      // attempt and matches the pre-adapter error contract.
      if (err instanceof MessagingError) throw err;
      const message = err instanceof Error ? err.message : String(err);
      if (isRecipientNotAllowedError(message)) {
        throw new MessagingError('recipient_not_found', message);
      }
      throw err;
    }
    // Unreachable — the switch covers every SendKind.
    throw new MessagingError(
      'bad_request',
      `Unsupported send kind: ${req.kind}`
    );
  }

  async sendReaction(req: ReactionRequest): Promise<SendResult> {
    const config = await this.loadConfig(req.accountId);
    // Meta's contract: an empty string removes the reaction; our neutral
    // contract uses null for removal. Translate here, at the seam.
    const result = await sendReactionMessage({
      phoneNumberId: config.phone_number_id,
      accessToken: decrypt(config.access_token),
      to: req.to,
      targetMessageId: req.targetMessageId,
      emoji: req.emoji ?? '',
    });
    return { providerMessageId: result.messageId };
  }
}

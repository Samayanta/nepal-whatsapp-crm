import { NextResponse } from 'next/server';
import {
  ForbiddenError,
  UnauthorizedError,
  toErrorResponse,
} from '@/lib/auth/account';
import { validateTemplatePayload } from '@/lib/whatsapp/template-validators';
import {
  readTemplatePayload,
  requireTemplateAdmin,
  templatePayloadColumns,
} from '@/lib/whatsapp/template-route-helpers';
import { getT } from '@/lib/i18n/translate';

const t = getT('Api');

/**
 * POST /api/whatsapp/templates — create a LOCAL message template.
 *
 * Phase 2 (DECISIONS D-009, MESSAGING_ARCHITECTURE.md §13): templates
 * are local content. There is no provider-side approval lifecycle on
 * any transport we ship (Baileys has none; Meta's is a Cloud API
 * billing construct), so a row is created directly with status
 * 'APPROVED' — the status the inbox template picker and the broadcast
 * wizard filter on — and variable substitution keeps working exactly
 * as before. Rows imported from Meta during the Cloud API era keep
 * their stored status.
 *
 * Admin-only, rate-limited via requireTemplateAdmin: message templates
 * are settings-class data (GHSA-m4fx-g6pr-hrw8).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireTemplateAdmin();
    if (!auth.ok) return auth.response;
    const { supabase, accountId, userId } = auth.ctx;

    const body = await readTemplatePayload(request);
    if (!body.ok) return body.response;
    const payload = body.payload;

    if (payload.category === 'Authentication') {
      return NextResponse.json(
        {
          error: t('templates.authNotSupported'),
        },
        { status: 400 }
      );
    }

    try {
      validateTemplatePayload(payload);
    } catch (e) {
      return NextResponse.json(
        {
          error:
            e instanceof Error ? e.message : t('templates.validationFailed'),
        },
        { status: 400 }
      );
    }

    // Duplicate guard on (account, name, language) — same UX the
    // Meta-era submit route had (migration 057 makes the DB enforce
    // this too, but a 409 with the offending name beats a 500 from
    // the unique index).
    const { data: existing, error: existingErr } = await supabase
      .from('message_templates')
      .select('id')
      .eq('account_id', accountId)
      .eq('name', payload.name)
      .eq('language', payload.language)
      .maybeSingle();
    if (existingErr) {
      return NextResponse.json(
        { error: t('templates.submitFailed') },
        { status: 500 }
      );
    }
    if (existing) {
      return NextResponse.json(
        {
          error: t('templates.alreadyExists', {
            name: payload.name,
            language: payload.language,
          }),
        },
        { status: 409 }
      );
    }

    const { data: row, error: saveErr } = await supabase
      .from('message_templates')
      .insert({
        // Account tenancy — required NOT NULL on message_templates as
        // of migration 017. Without this an INSERT throws on the
        // not-null constraint.
        account_id: accountId,
        user_id: userId,
        name: payload.name,
        category: payload.category,
        language: payload.language,
        ...templatePayloadColumns(payload),
        status: 'APPROVED',
        rejection_reason: null,
        submission_error: null,
      })
      .select()
      .single();

    if (saveErr) {
      return NextResponse.json(
        {
          error: t('templates.submittedSaveFailed', {
            message: saveErr.message,
          }),
        },
        { status: 500 }
      );
    }

    return NextResponse.json({
      success: true,
      template: row,
    });
  } catch (error) {
    // Auth failures map to 401/403. Handled before the generic branch
    // below, which surfaces `error.message` as a 500 — reporting "you
    // aren't an admin" as a template creation failure would send the
    // user chasing the wrong problem.
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error('Error creating template:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : t('templates.submitFailed'),
      },
      { status: 500 }
    );
  }
}

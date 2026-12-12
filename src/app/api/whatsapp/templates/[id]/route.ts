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
 * Per-template CRUD endpoint.
 *
 * PATCH  — edit an existing LOCAL template row. Templates are local
 *          content since Phase 2 (DECISIONS D-009): no provider-side
 *          approval exists, so an edit lands immediately and the row
 *          keeps whatever status it already had (locally created rows
 *          are 'APPROVED'; rows imported from the Meta era keep their
 *          stored status).
 *
 * DELETE — drop the local row. There is no remote counterpart to
 *          remove on any transport we ship.
 *
 * Both handlers require 'admin' (GHSA-m4fx-g6pr-hrw8): message
 * templates are settings-class data.
 */

// uuid v4 plus the looser shape Postgres gen_random_uuid emits.
// We don't need exhaustive RFC parsing — just enough to reject
// "../etc/passwd"-style payloads before they hit Supabase.
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type TemplateIdContext = { params: Promise<{ id: string }> };

async function readTemplateId(
  context: TemplateIdContext
): Promise<{ ok: true; id: string } | { ok: false; response: NextResponse }> {
  const { id } = await context.params;
  if (!UUID_RE.test(id)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: t('templates.invalidId') },
        { status: 400 }
      ),
    };
  }
  return { ok: true, id };
}

export async function PATCH(request: Request, context: TemplateIdContext) {
  try {
    const parsedId = await readTemplateId(context);
    if (!parsedId.ok) return parsedId.response;
    const { id } = parsedId;
    const auth = await requireTemplateAdmin();
    if (!auth.ok) return auth.response;
    const { supabase, accountId } = auth.ctx;

    const body = await readTemplatePayload(request);
    if (!body.ok) return body.response;
    const payload = body.payload;

    if (payload.category === 'Authentication') {
      return NextResponse.json(
        {
          error: t('templates.authNotEditable'),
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

    // Editing is local-only: every column is provider-agnostic
    // content, so the category may change freely (no Meta-era lock).
    const { data: row, error: updErr } = await supabase
      .from('message_templates')
      .update({
        category: payload.category,
        ...templatePayloadColumns(payload),
        // Clear stale Meta-era failure markers; a locally edited row is
        // exactly what the user sees on screen.
        rejection_reason: null,
        submission_error: null,
      })
      .eq('id', id)
      .eq('account_id', accountId)
      .select()
      .single();

    if (updErr || !row) {
      return NextResponse.json(
        { error: t('templates.notFound') },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      template: row,
    });
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error('Error editing template:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : t('templates.editFailed'),
      },
      { status: 500 }
    );
  }
}

export async function DELETE(_request: Request, context: TemplateIdContext) {
  try {
    const parsedId = await readTemplateId(context);
    if (!parsedId.ok) return parsedId.response;
    const { id } = parsedId;
    const auth = await requireTemplateAdmin();
    if (!auth.ok) return auth.response;
    const { supabase, accountId } = auth.ctx;

    const { error: delErr } = await supabase
      .from('message_templates')
      .delete()
      .eq('id', id)
      .eq('account_id', accountId);
    if (delErr) {
      return NextResponse.json(
        {
          error: t('templates.deletedLocalFailed', { message: delErr.message }),
        },
        { status: 500 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof UnauthorizedError || error instanceof ForbiddenError) {
      return toErrorResponse(error);
    }
    console.error('Error deleting template:', error);
    return NextResponse.json(
      {
        error:
          error instanceof Error ? error.message : t('templates.deleteFailed'),
      },
      { status: 500 }
    );
  }
}

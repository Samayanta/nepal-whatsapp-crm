-- ============================================================
-- 072 — MESSAGING EXIT: drop the Meta transport's leftovers
--
-- The Baileys worker is the only WhatsApp engine (Phase 3 exit,
-- DECISIONS D-003/D-017/D-021). Two Meta-era structures retire:
--
--   1. whatsapp_config — the Cloud API credential row (access_token,
--      phone_number_id, waba_id, verify_token, status, …). Its last
--      surviving duty, the mirror_inbound_media setting, moves to
--      whatsapp_connection_state (D-022). The worker-owned
--      connection-state row becomes the single WhatsApp table.
--   2. message_templates' Meta lifecycle columns (meta_template_id,
--      quality_score, rejection_reason, submission_error,
--      last_submitted_at, header_handle) — templates are local
--      content since Phase 2.
--
-- The redeem_invitation has-data check names whatsapp_config, so the
-- function is re-issued with that line removed (same shape as 047
-- and 071; enforced by src/lib/auth/redeem-invitation-migration.test.ts).
--
-- Idempotent — safe to re-run.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Move the mirror setting onto the connection-state row.
-- ------------------------------------------------------------
ALTER TABLE whatsapp_connection_state
  ADD COLUMN IF NOT EXISTS mirror_inbound_media BOOLEAN NOT NULL DEFAULT TRUE;

UPDATE whatsapp_connection_state s
SET mirror_inbound_media = c.mirror_inbound_media
FROM whatsapp_config c
WHERE c.account_id = s.account_id
  AND c.mirror_inbound_media IS NOT NULL
  AND c.mirror_inbound_media <> s.mirror_inbound_media;

-- ------------------------------------------------------------
-- 2. Drop whatsapp_config (RLS + policies go with the table).
-- ------------------------------------------------------------
DROP TABLE IF EXISTS whatsapp_config CASCADE;

-- ------------------------------------------------------------
-- 3. Drop the Meta lifecycle columns from message_templates.
--    Template components (header_*, body_text, footer_text, buttons,
--    sample_values) are provider-neutral and stay.
-- ------------------------------------------------------------
ALTER TABLE message_templates
  DROP COLUMN IF EXISTS meta_template_id,
  DROP COLUMN IF EXISTS quality_score,
  DROP COLUMN IF EXISTS rejection_reason,
  DROP COLUMN IF EXISTS submission_error,
  DROP COLUMN IF EXISTS last_submitted_at,
  DROP COLUMN IF EXISTS header_handle;

-- ------------------------------------------------------------
-- 4. Re-issue redeem_invitation WITHOUT the whatsapp_config line
--    (the dropped table would make the has-data check error out).
--    Verbatim copy of 071 minus that one UNION line.
-- ------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.redeem_invitation(
  p_token_hash TEXT
) RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_inv account_invitations%ROWTYPE;
  v_old_account_id UUID;
  v_old_account_owner UUID;
  v_has_other_members BOOLEAN;
  v_has_data BOOLEAN;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_inv
  FROM account_invitations
  WHERE token_hash = p_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found' USING ERRCODE = '22023';
  END IF;
  IF v_inv.accepted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invitation has already been redeemed'
      USING ERRCODE = '22023';
  END IF;
  IF v_inv.expires_at <= NOW() THEN
    RAISE EXCEPTION 'Invitation has expired' USING ERRCODE = '22023';
  END IF;

  SELECT p.account_id, a.owner_user_id
  INTO v_old_account_id, v_old_account_owner
  FROM profiles p
  JOIN accounts a ON a.id = p.account_id
  WHERE p.user_id = v_caller_id
  FOR UPDATE OF p, a;

  IF v_old_account_id IS NULL THEN
    RAISE EXCEPTION 'Caller has no profile' USING ERRCODE = '42501';
  END IF;

  IF v_old_account_id = v_inv.account_id THEN
    RAISE EXCEPTION 'You are already a member of this account'
      USING ERRCODE = '23505';
  END IF;

  IF v_old_account_owner <> v_caller_id THEN
    RAISE EXCEPTION 'You are already in a shared account; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM profiles
    WHERE account_id = v_old_account_id
      AND user_id <> v_caller_id
  ) INTO v_has_other_members;

  IF v_has_other_members THEN
    RAISE EXCEPTION 'Your account has other members; remove them or transfer ownership before joining another account'
      USING ERRCODE = '23505';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM contacts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM conversations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM broadcasts WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automations WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_logs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM automation_pending_executions WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flows WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM flow_runs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM pipelines WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM deals WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM message_templates WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM tags WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM custom_fields WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM contact_notes WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM api_keys WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM webhook_endpoints WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM quick_replies WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM notifications WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_configs WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_documents WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_knowledge_chunks WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM ai_usage_log WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_connection_state WHERE account_id = v_old_account_id
    UNION ALL SELECT 1 FROM whatsapp_session_keys WHERE account_id = v_old_account_id
    LIMIT 1
  ) INTO v_has_data;

  IF v_has_data THEN
    RAISE EXCEPTION 'Your account already contains data; sign up with a different email to join this one'
      USING ERRCODE = '23505';
  END IF;

  UPDATE profiles
  SET account_id = v_inv.account_id,
      account_role = v_inv.role
  WHERE user_id = v_caller_id;

  UPDATE account_invitations
  SET accepted_at = NOW(),
      accepted_by_user_id = v_caller_id
  WHERE id = v_inv.id;

  DELETE FROM accounts WHERE id = v_old_account_id;

  RETURN v_inv.account_id;
END;
$$;

ALTER FUNCTION public.redeem_invitation(TEXT) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.redeem_invitation(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.redeem_invitation(TEXT) TO authenticated;

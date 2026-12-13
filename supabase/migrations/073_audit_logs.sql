-- ============================================================
-- 073: audit_logs — append-only account activity trail (P5-03)
--
-- Security-relevant actions (WhatsApp lifecycle, account/membership
-- changes) get a durable record. The table is append-only for
-- everyone: the app and the worker insert with the service role,
-- and no INSERT/UPDATE/DELETE policy exists for authenticated
-- users, so no user — including an account owner — can forge or
-- rewrite history. Owners/admins can READ their own account's
-- trail (a future admin UI); agents and viewers cannot.
-- ============================================================

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  account_id UUID NOT NULL REFERENCES public.accounts(id) ON DELETE CASCADE,
  -- NULL = system actor (the WhatsApp worker, cron, …).
  actor_user_id UUID,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The one read pattern: newest first, per account.
CREATE INDEX IF NOT EXISTS audit_logs_account_created_idx
  ON public.audit_logs (account_id, created_at DESC);

ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- Reads: owners/admins of that account only (profiles carries the
-- caller's account + role — the same source the admin RPCs use).
CREATE POLICY audit_logs_admin_read ON public.audit_logs
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.user_id = auth.uid()
        AND p.account_id = audit_logs.account_id
        AND p.account_role IN ('owner', 'admin')
    )
  );

-- No INSERT/UPDATE/DELETE policies: writes happen exclusively via
-- the service role (which bypasses RLS), so audit rows can never be
-- forged or tampered with from any user session.

-- ============================================================
-- 070 — MESSAGING ENGINE STATE (Phase 2, DECISIONS D-019/D-021)
--
-- Provider-neutral connection state + encrypted Baileys session
-- storage, replacing whatsapp_config (which is dropped at Phase 3
-- exit in 071 once the worker is proven — D-017 sequencing).
--
-- Writers: the WhatsApp worker (service role) ONLY. Readers:
-- account members (status card, health chip, send-path guard).
-- The app never writes here; there is no inbound webhook to
-- react to anymore — the worker pushes events.
-- ============================================================

-- ------------------------------------------------------------
-- whatsapp_connection_state — one row per account (single
-- WhatsApp number per installation, D-001).
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS whatsapp_connection_state (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'baileys',
  state TEXT NOT NULL DEFAULT 'disconnected',
  -- Mirror of the TS ConnectionState union (src/lib/messaging/types.ts).
  CONSTRAINT whatsapp_connection_state_state_check CHECK (
    state IN (
      'disconnected',
      'connecting',
      'qr_pending',
      'connected',
      'logged_out',
      'error'
    )
  ),
  -- Digits-only connected number, e.g. '9779812345678'.
  me TEXT,
  display_name TEXT,
  last_error_code TEXT,
  last_error_message TEXT,
  reconnects INT NOT NULL DEFAULT 0,
  qr_issued_at TIMESTAMPTZ,
  last_connected_at TIMESTAMPTZ,
  last_disconnected_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE whatsapp_connection_state ENABLE ROW LEVEL SECURITY;

-- Members can read the connection status of their own account.
DROP POLICY IF EXISTS whatsapp_connection_state_select ON whatsapp_connection_state;
CREATE POLICY whatsapp_connection_state_select ON whatsapp_connection_state
  FOR SELECT USING (is_account_member(account_id));

-- Only the worker (service role, bypasses RLS) may write.
REVOKE INSERT, UPDATE, DELETE ON whatsapp_connection_state FROM anon, authenticated;

DROP TRIGGER IF EXISTS set_updated_at ON whatsapp_connection_state;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON whatsapp_connection_state
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ------------------------------------------------------------
-- whatsapp_session_keys — Baileys AuthState, encrypted at rest.
--
-- One row per (account, key): key 'creds' holds the encrypted
-- creds.json; every other key is one entry of the Baileys
-- multi-file auth state (pre-keys, identity, app-state …).
-- data_encrypted is AES-256-GCM ciphertext produced by
-- src/lib/whatsapp/encryption.ts (same keyring as AI keys and
-- the legacy access token; secrets:reencrypt keeps working).
--
-- Session secrets are never readable through the API surface:
-- NO policy grants access to anon/authenticated; only the
-- service role (worker) touches this table.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS whatsapp_session_keys (
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  data_encrypted TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (account_id, key)
);

ALTER TABLE whatsapp_session_keys ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE whatsapp_session_keys FROM anon, authenticated;

DROP TRIGGER IF EXISTS set_updated_at ON whatsapp_session_keys;
CREATE TRIGGER set_updated_at BEFORE UPDATE ON whatsapp_session_keys
  FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- ------------------------------------------------------------
-- Fresh installs of a single-tenant deployment start with zero
-- rows: the first connection creates state when the owner pairs.
-- No data migration from whatsapp_config — that table's rows are
-- Meta-transport credentials with no Baileys equivalent.
-- ------------------------------------------------------------

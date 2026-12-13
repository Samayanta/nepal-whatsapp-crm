'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  QrCode,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import { useAuth } from '@/hooks/use-auth';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Switch } from '@/components/ui/switch';
import { SettingsPanelHead } from './settings-panel-head';
import type { ConnectionState } from '@/lib/messaging/types';

// Shape answered by GET /api/whatsapp/config (Phase 2, DECISIONS
// D-021): the worker-owned whatsapp_connection_state plus the one
// transport-neutral setting, mirror_inbound_media.
type ConfigStatus = {
  state: ConnectionState;
  me: string | null;
  displayName: string | null;
  reconnects: number;
  lastConnectedAt: string | null;
  lastError: { code: string | null; message: string | null } | null;
  mirrorInboundMedia: boolean;
};

const STATE_ICON_CLASS: Record<ConnectionState, string> = {
  connected: 'text-status-good',
  connecting: 'text-status-warning',
  qr_pending: 'text-status-warning',
  disconnected: 'text-status-critical',
  logged_out: 'text-status-critical',
  error: 'text-status-critical',
};

function StateIcon({ state }: { state: ConnectionState }) {
  if (state === 'connected')
    return <CheckCircle2 className={`size-4 ${STATE_ICON_CLASS[state]}`} />;
  if (state === 'connecting' || state === 'qr_pending')
    return (
      <Loader2 className={`size-4 animate-spin ${STATE_ICON_CLASS[state]}`} />
    );
  return <XCircle className={`size-4 ${STATE_ICON_CLASS[state]}`} />;
}

export function WhatsAppConfig() {
  const t = useTranslations('Settings.whatsapp');
  const supabase = createClient();
  const {
    user,
    accountId,
    loading: authLoading,
    profileLoading,
    canEditSettings,
  } = useAuth();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  // Guards against re-hydrating when the load effect re-runs for
  // reasons unrelated to switching accounts (e.g. a token refresh
  // firing Supabase's onAuthStateChange) — mirrors the pre-Phase-2
  // form guard.
  const loadedAccountIdRef = useRef<string | null>(null);

  // Inbound-media mirror (issue #466). The switch writes straight to
  // the row — RLS (migration 017) restricts whatsapp_config UPDATE to
  // admins, hence the canEditSettings gate below; without it a
  // viewer's toggle would match zero rows and appear to work.
  const [mirrorMedia, setMirrorMedia] = useState(true);
  const [savingMirror, setSavingMirror] = useState(false);

  // QR pairing flow. The worker issues a fresh QR roughly every 20s;
  // while the engine is qr_pending we poll the connection state so
  // the panel flips to "connected" the moment the phone scans.
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [pairing, setPairing] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/whatsapp/config', { method: 'GET' });
      if (res.ok) {
        const payload = (await res.json()) as ConfigStatus;
        setStatus(payload);
        setMirrorMedia(payload.mirrorInboundMedia);
      } else {
        setStatus(null);
      }
    } catch (err) {
      console.error('Failed to load WhatsApp connection status:', err);
      toast.error(t('loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    // Need both the auth session (`!authLoading`) AND the profile
    // (`!profileLoading`, which carries `accountId`).
    if (authLoading || profileLoading) return;
    if (!user?.id || !accountId) {
      loadedAccountIdRef.current = null;
      setLoading(false);
      return;
    }
    if (loadedAccountIdRef.current === accountId) return;
    loadedAccountIdRef.current = accountId;
    void fetchStatus();
  }, [authLoading, profileLoading, user?.id, accountId, fetchStatus]);

  async function handleRefresh() {
    setRefreshing(true);
    try {
      const res = await fetch('/api/whatsapp/config', { method: 'GET' });
      if (res.ok) {
        const payload = (await res.json()) as ConfigStatus;
        setStatus(payload);
        setMirrorMedia(payload.mirrorInboundMedia);
      }
    } catch (err) {
      console.error('Refresh failed:', err);
      toast.error(t('loadFailed'));
    } finally {
      setRefreshing(false);
    }
  }

  async function handleToggleMirrorMedia(next: boolean) {
    if (!accountId || savingMirror) return;
    // Optimistic — the switch should feel instant; a failure rolls it
    // back rather than leaving the UI ahead of the row.
    const previous = mirrorMedia;
    setMirrorMedia(next);
    setSavingMirror(true);
    try {
      const { error } = await supabase
        .from('whatsapp_config')
        .update({ mirror_inbound_media: next })
        .eq('account_id', accountId);
      if (error) throw new Error(error.message);
      setStatus((prev) =>
        prev ? { ...prev, mirrorInboundMedia: next } : prev
      );
    } catch (error) {
      console.error('Failed to update media retention setting:', error);
      setMirrorMedia(previous);
      toast.error(t('mirrorInboundSaveFailed'));
    } finally {
      setSavingMirror(false);
    }
  }

  const state = status?.state ?? 'disconnected';
  const isConnected = state === 'connected';
  const showQr =
    qrDataUrl !== null && (state === 'qr_pending' || state === 'connecting');

  async function handlePair() {
    if (pairing) return;
    setPairing(true);
    setConfirmReset(false);
    try {
      const res = await fetch('/api/whatsapp/pair', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok || !body.qrDataUrl) {
        throw new Error(body.error || 'Pairing failed');
      }
      setQrDataUrl(body.qrDataUrl as string);
    } catch (err) {
      console.error('Pairing failed:', err);
      toast.error(err instanceof Error ? err.message : t('connectFailed'));
    } finally {
      setPairing(false);
    }
  }

  async function handleLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const res = await fetch('/api/whatsapp/logout', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success(t('states.logged_out'));
      setQrDataUrl(null);
      await handleRefresh();
    } catch (err) {
      console.error('Logout failed:', err);
      toast.error(t('logoutFailed'));
    } finally {
      setLoggingOut(false);
    }
  }

  async function handleReset() {
    if (resetting) return;
    setResetting(true);
    try {
      const res = await fetch('/api/whatsapp/reset', { method: 'POST' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      toast.success(t('states.disconnected'));
      setQrDataUrl(null);
      setConfirmReset(false);
      await handleRefresh();
    } catch (err) {
      console.error('Reset failed:', err);
      toast.error(t('resetFailed'));
    } finally {
      setResetting(false);
    }
  }

  // While a QR is showing, poll the engine state until the phone
  // scans it (worker rotates the QR server-side; the panel just
  // watches for the transition).
  useEffect(() => {
    if (state !== 'qr_pending') return;
    const id = setInterval(async () => {
      try {
        const res = await fetch('/api/whatsapp/config', {
          cache: 'no-store',
        });
        if (!res.ok) return;
        const payload = (await res.json()) as ConfigStatus;
        if (payload.state === 'connected') {
          toast.success(t('pairSuccess'));
          setQrDataUrl(null);
        }
        setStatus(payload);
      } catch {
        // Transient poll failure — the next tick retries.
      }
    }, 2500);
    return () => clearInterval(id);
  }, [state, t]);

  if (loading) {
    return (
      <section className="animate-in fade-in-50 duration-200">
        <SettingsPanelHead title={t('title')} description={t('description')} />
        <div className="flex items-center justify-center py-12">
          <Loader2 className="text-primary size-6 animate-spin" />
        </div>
      </section>
    );
  }

  return (
    <section className="animate-in fade-in-50 space-y-6 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
        action={
          <Button
            variant="outline"
            onClick={handleRefresh}
            disabled={refreshing}
            className="border-border text-foreground hover:bg-muted bg-transparent"
          >
            <RefreshCw
              className={`size-4 ${refreshing ? 'animate-spin' : ''}`}
            />
            {t('refresh')}
          </Button>
        }
      />

      {/* Connection status — worker-owned state (migration 070). Until
          the WhatsApp Web engine ships, every install reports
          'disconnected' here. */}
      <Alert className="bg-card border-border">
        <div className="flex items-center gap-2">
          <StateIcon state={state} />
          <AlertTitle className="text-foreground mb-0">
            {t(`states.${state}`)}
          </AlertTitle>
        </div>
        <AlertDescription className="text-muted-foreground">
          {isConnected && status?.me
            ? t('connectedAs', {
                name: status.displayName || status.me,
                me: status.me,
              })
            : t('statesDesc')}
          {isConnected &&
            status?.reconnects != null &&
            status.reconnects > 0 && (
              <span className="mt-1 block">
                {t('reconnects', { count: status.reconnects })}
              </span>
            )}
          {status?.lastError?.message && (
            <span className="mt-1 block">
              {t('lastError', { message: status.lastError.message })}
            </span>
          )}
        </AlertDescription>
      </Alert>

      {/* QR pairing — the real WhatsApp Web flow. Connect → scan the
          QR with the phone (Settings → Linked Devices → Link a Device);
          the panel polls until the engine reports connected. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground flex items-center gap-2">
            <QrCode className="text-muted-foreground size-4" />
            {t('pairingTitle')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('pairingDesc')}
          </CardDescription>
          <p
            className="text-muted-foreground mt-1 text-xs leading-snug"
            role="note"
          >
            {t('disclosure')}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {showQr && qrDataUrl ? (
            <div className="space-y-3">
              <div className="border-border mx-auto w-fit rounded-lg border bg-white p-3">
                {/* data:text/html is not possible here — the data URL
                    is a PNG minted server-side by /api/whatsapp/pair. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrDataUrl}
                  alt={t('qrImageAlt')}
                  className="size-60"
                  width={264}
                  height={264}
                />
              </div>
              <p className="text-muted-foreground flex items-center justify-center gap-2 text-sm">
                <Loader2 className="text-status-warning size-4 animate-spin" />
                {t('connectingHint')}
              </p>
            </div>
          ) : isConnected ? (
            <Alert className="bg-status-good/10 border-status-good/30">
              <CheckCircle2 className="text-status-good size-4" />
              <AlertDescription className="text-muted-foreground">
                {t('engineConnectedHint')}
              </AlertDescription>
            </Alert>
          ) : (
            <Alert className="bg-muted/50 border-border">
              <AlertDescription className="text-muted-foreground">
                {t('engineOffline')}
              </AlertDescription>
            </Alert>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {!isConnected && (
              <Button
                onClick={handlePair}
                disabled={pairing || !canEditSettings || !user}
              >
                {pairing ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t('refresh')}
                  </>
                ) : (
                  <>
                    <QrCode className="size-4" />
                    {t('connect')}
                  </>
                )}
              </Button>
            )}
            {isConnected && (
              <Button
                variant="outline"
                onClick={handleLogout}
                disabled={loggingOut || !canEditSettings || !user}
                className="border-border text-foreground hover:bg-muted bg-transparent"
              >
                {loggingOut ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <XCircle className="size-4" />
                )}
                {t('logoutAction')}
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() =>
                confirmReset ? handleReset() : setConfirmReset(true)
              }
              disabled={resetting || !canEditSettings || !user}
              className="text-muted-foreground hover:bg-red-950/30 hover:text-red-400"
            >
              {resetting ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <AlertTriangle className="size-4" />
              )}
              {confirmReset ? t('resetConfirmAction') : t('resetAction')}
            </Button>
            {confirmReset && !resetting && (
              <span className="text-muted-foreground text-xs">
                {t('resetWarning')}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Attachment retention. Only meaningful once a number is
          connected, since it governs what the inbound pipeline does
          with inbound media. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground">{t('mediaTitle')}</CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('mediaDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="border-border flex items-center justify-between gap-4 rounded-md border p-3">
            <div>
              <p className="text-foreground text-sm font-medium">
                {t('mirrorInbound')}
              </p>
              <p className="text-muted-foreground text-xs">
                {t('mirrorInboundDesc')}
              </p>
              {!mirrorMedia && (
                <p className="mt-1 text-xs text-amber-600 dark:text-amber-500">
                  {t('mirrorInboundOffWarning')}
                </p>
              )}
            </div>
            <Switch
              checked={mirrorMedia}
              onCheckedChange={handleToggleMirrorMedia}
              disabled={savingMirror || !canEditSettings || !user}
              aria-label={t('mirrorInbound')}
            />
          </div>
        </CardContent>
      </Card>
    </section>
  );
}

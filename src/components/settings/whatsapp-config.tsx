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

  const state = status?.state ?? 'disconnected';
  const isConnected = state === 'connected';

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

      {/* QR pairing — arrives with the WhatsApp Web engine (Phase 3).
          Shown now so operators know exactly what connecting will look
          like. */}
      <Card>
        <CardHeader>
          <CardTitle className="text-foreground flex items-center gap-2">
            <QrCode className="text-muted-foreground size-4" />
            {t('pairingTitle')}
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            {t('pairingDesc')}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {state === 'qr_pending' ? (
            <Alert className="bg-status-warning/10 border-status-warning/30">
              <AlertTriangle className="text-status-warning size-4" />
              <AlertDescription className="text-muted-foreground">
                {t('qrPendingHint')}
              </AlertDescription>
            </Alert>
          ) : (
            <Alert className="bg-muted/50 border-border">
              <AlertDescription className="text-muted-foreground">
                {isConnected ? t('engineConnectedHint') : t('engineOffline')}
              </AlertDescription>
            </Alert>
          )}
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

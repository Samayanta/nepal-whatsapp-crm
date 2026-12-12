'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';

import type { ConnectionState } from '@/lib/messaging/types';
import { cn } from '@/lib/utils';

// Provider-neutral connection health (Phase 2, DECISIONS D-021): the
// chip reads the worker-owned whatsapp_connection_state via
// /api/whatsapp/health. Until the Phase 3 worker exists every install
// answers 'disconnected'.
type ConnectionHealth = {
  state: ConnectionState;
  me: string | null;
  displayName: string | null;
  reconnects: number;
  lastError: { code: string | null; message: string | null } | null;
};

const DOT_CLASS: Record<ConnectionState, string> = {
  connected: 'bg-status-good',
  connecting: 'bg-status-warning',
  qr_pending: 'bg-status-warning',
  disconnected: 'bg-status-critical',
  logged_out: 'bg-status-critical',
  error: 'bg-status-critical',
};

export function WhatsAppHealthChip() {
  const t = useTranslations('Dashboard.overview.health');
  const [health, setHealth] = useState<ConnectionHealth | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/whatsapp/health')
      .then((res) =>
        res.ok ? (res.json() as Promise<ConnectionHealth>) : null
      )
      .then((body) => {
        if (!cancelled && body) setHealth(body);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  if (!health) return null;

  const label = health.displayName || health.me || t(`states.${health.state}`);

  return (
    <Link
      href="/settings?tab=whatsapp"
      title={t('title')}
      className="border-border bg-card text-muted-foreground hover:text-foreground focus-visible:ring-ring inline-flex h-8 max-w-full items-center gap-2 rounded-lg border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:outline-none"
    >
      <span
        className={cn('size-2 shrink-0 rounded-full', DOT_CLASS[health.state])}
        aria-hidden
      />
      <span className="truncate">{label}</span>
    </Link>
  );
}

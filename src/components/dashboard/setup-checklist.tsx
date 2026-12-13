'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { buttonVariants } from '@/components/ui/button';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { setupSteps, type OverviewSetup } from '@/lib/dashboard/overview';
import { cn } from '@/lib/utils';

interface SetupChecklistProps {
  setup: OverviewSetup;
  /** Current account name — for the inline business-name rename. */
  currentName?: string;
  /** Rename is Admin+; others get the plain settings link. */
  canRename?: boolean;
  /** Notify the parent to refetch (the overview flags its account). */
  onRenamed?: () => void;
}

export function SetupChecklist({
  setup,
  currentName = '',
  canRename = false,
  onRenamed,
}: SetupChecklistProps) {
  const t = useTranslations('Dashboard.overview.setup');
  const steps = setupSteps(setup);
  const done = steps.filter((s) => s.done).length;
  const nextId = steps.find((s) => !s.done)?.id;

  // Inline rename for the business-name step (P4-07). This is the only
  // step without a destination page: the name edit happens here, via
  // the same PATCH /api/account the settings API exposes.
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState(false);

  async function saveName() {
    const name = (nameDraft ?? '').trim();
    if (!name || name === currentName) return;
    setSavingName(true);
    setNameError(false);
    try {
      const res = await fetch('/api/account', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      });
      if (!res.ok) {
        setNameError(true);
        return;
      }
      setNameDraft(null);
      onRenamed?.();
    } catch {
      setNameError(true);
    } finally {
      setSavingName(false);
    }
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>{t('title')}</CardTitle>
          <CardDescription>
            {t('progress', { done, total: steps.length })}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-1">
          <div
            className="bg-muted mb-3 h-1.5 overflow-hidden rounded-full"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={done}
            aria-label={t('progress', { done, total: steps.length })}
          >
            <div
              className="bg-status-good h-full rounded-full"
              style={{ width: `${(done / steps.length) * 100}%` }}
            />
          </div>
          <ol className="divide-border divide-y">
            {steps.map((s) => (
              <li key={s.id} className="flex items-center gap-3 py-3">
                <span
                  className={cn(
                    'flex size-6 shrink-0 items-center justify-center rounded-full border',
                    s.done
                      ? 'border-status-good bg-status-good text-white'
                      : 'border-border'
                  )}
                >
                  {s.done ? <Check className="size-3.5" aria-hidden /> : null}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      'text-sm font-medium',
                      s.done
                        ? 'text-muted-foreground line-through'
                        : 'text-foreground'
                    )}
                  >
                    {t(`steps.${s.id}.title`)}
                    <span className="sr-only">
                      {' '}
                      {s.done ? t('doneLabel') : t('todoLabel')}
                    </span>
                  </p>
                  {!s.done ? (
                    <p className="text-muted-foreground text-xs">
                      {t(`steps.${s.id}.description`)}
                    </p>
                  ) : null}
                  {s.id === 'businessName' && nameError ? (
                    <p className="mt-1 text-xs text-red-600" role="alert">
                      {t('steps.businessName.failed')}
                    </p>
                  ) : null}
                </div>
                {!s.done ? (
                  s.id === 'businessName' && canRename ? (
                    <form
                      className="flex items-center gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void saveName();
                      }}
                    >
                      <label className="sr-only" htmlFor="business-name-input">
                        {t('steps.businessName.inputLabel')}
                      </label>
                      <input
                        id="business-name-input"
                        type="text"
                        value={nameDraft ?? currentName}
                        maxLength={120}
                        onChange={(e) => setNameDraft(e.target.value)}
                        className="border-input bg-background h-8 w-44 rounded-md border px-2 text-sm"
                      />
                      <Button
                        type="submit"
                        size="sm"
                        variant={s.id === nextId ? 'default' : 'outline'}
                        disabled={
                          savingName ||
                          (nameDraft ?? '').trim().length === 0 ||
                          (nameDraft ?? '').trim() === currentName
                        }
                      >
                        {savingName
                          ? t('steps.businessName.saving')
                          : t('steps.businessName.save')}
                      </Button>
                    </form>
                  ) : (
                    <Link
                      href={s.href}
                      className={buttonVariants({
                        variant: s.id === nextId ? 'default' : 'outline',
                        size: 'sm',
                      })}
                    >
                      {t(`steps.${s.id}.action`)}
                    </Link>
                  )
                ) : null}
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
      <Card className="justify-center">
        <CardContent className="py-8 text-center">
          <p className="text-foreground text-sm font-semibold">
            {t('previewTitle')}
          </p>
          <p className="text-muted-foreground mx-auto mt-1 max-w-sm text-sm">
            {t('previewHint')}
          </p>
          <Link
            href="/inbox"
            className={cn(
              buttonVariants({ variant: 'outline', size: 'sm' }),
              'mt-4'
            )}
          >
            {t('previewAction')}
          </Link>
        </CardContent>
      </Card>
    </div>
  );
}

'use client';

import type { DependencyCheck } from '@dokanflow/shared';
import { useQuery } from '@tanstack/react-query';
import { useT } from '@/i18n/i18n';
import { publicEnv } from '@/lib/env';
import { fetchReadiness } from '@/lib/health';
import { cn } from '@/lib/utils';

function Dot({ up }: { up: boolean }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block size-2 rounded-full', up ? 'bg-success' : 'bg-destructive')}
    />
  );
}

function DependencyRow({ name, check }: { name: string; check: DependencyCheck }) {
  const t = useT();
  return (
    <li className="flex items-center gap-2">
      <Dot up={check.status === 'up'} />
      <span>
        {name}:{' '}
        <strong className="font-medium">
          {check.status === 'up' ? t('status.up') : t('status.down')}
        </strong>
      </span>
      <span className="ml-auto text-muted-foreground tabular-nums">
        {check.latencyMs} ms{check.error ? `, ${check.error}` : ''}
      </span>
    </li>
  );
}

/** Live readiness of the API and its dependencies (polled every 15 s). */
export function ApiStatus() {
  const t = useT();
  const { data, error, isPending } = useQuery({
    queryKey: ['health', 'readiness'],
    queryFn: ({ signal }) => fetchReadiness(publicEnv.NEXT_PUBLIC_API_URL, fetch, signal),
    refetchInterval: 15_000,
  });

  return (
    <section className="rounded-xl border bg-card p-4 text-sm shadow-xs" aria-live="polite">
      <h2 className="mb-3 text-xs font-medium tracking-wider text-muted-foreground uppercase">
        {t('status.title')}
      </h2>
      {isPending ? (
        <p className="text-muted-foreground">{t('status.checking')}</p>
      ) : error ? (
        <p className="flex items-center gap-2">
          <Dot up={false} />
          {t('status.unreachable', { url: publicEnv.NEXT_PUBLIC_API_URL })}
        </p>
      ) : (
        <ul className="space-y-1.5">
          <li className="flex items-center gap-2">
            <Dot up={data.status === 'ok'} />
            <span>
              {t('status.api')}:{' '}
              <strong className="font-medium">
                {data.status === 'ok' ? t('status.ready') : t('status.degraded')}
              </strong>
            </span>
          </li>
          <DependencyRow name={t('status.database')} check={data.checks.database} />
          <DependencyRow name={t('status.redis')} check={data.checks.redis} />
        </ul>
      )}
    </section>
  );
}

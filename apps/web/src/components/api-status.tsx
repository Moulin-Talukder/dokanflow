'use client';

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

/**
 * Whether the API is ready. Checked once per visit, and again every minute only while it
 * is not: an open landing page must not keep a sleeping hosted database awake.
 */
export function ApiStatus() {
  const t = useT();
  const { data, error, isPending } = useQuery({
    queryKey: ['health', 'readiness'],
    queryFn: ({ signal }) => fetchReadiness(publicEnv.NEXT_PUBLIC_API_URL, fetch, signal),
    staleTime: 60_000,
    refetchInterval: (query) => (query.state.data?.status === 'ok' ? false : 60_000),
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
        <p className="flex items-center gap-2">
          <Dot up={data.status === 'ok'} />
          <span>
            {t('status.api')}:{' '}
            <strong className="font-medium">
              {data.status === 'ok' ? t('status.ready') : t('status.degraded')}
            </strong>
          </span>
        </p>
      )}
    </section>
  );
}

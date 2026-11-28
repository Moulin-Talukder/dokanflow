'use client';

import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

/** Skeleton rows for a table or list while it loads; announced once for screen readers. */
export function ListSkeleton({ rows = 6, className }: { rows?: number; className?: string }) {
  const t = useT();
  const widths = ['w-2/5', 'w-1/2', 'w-1/3', 'w-3/5', 'w-2/5', 'w-1/2', 'w-1/3', 'w-2/5'];
  return (
    <div className={cn('divide-y', className)} role="status" aria-live="polite">
      <span className="sr-only">{t('common.loading')}</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-4 px-4 py-3.5" aria-hidden>
          <div className="flex-1 space-y-1.5">
            <Skeleton className={cn('h-4', widths[i % widths.length])} />
            <Skeleton className="h-3 w-24" />
          </div>
          <Skeleton className="h-4 w-16" />
          <Skeleton className="hidden h-5 w-16 rounded-full sm:block" />
        </div>
      ))}
    </div>
  );
}

/** A page-shaped skeleton: header, a few stat tiles and a panel. */
export function PageSkeleton() {
  const t = useT();
  return (
    <div role="status" aria-live="polite" className="space-y-6">
      <span className="sr-only">{t('common.loading')}</span>
      <div className="space-y-2" aria-hidden>
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-4 w-72" />
      </div>
      <div className="grid gap-3 sm:grid-cols-3" aria-hidden>
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
        <Skeleton className="h-24 rounded-xl" />
      </div>
      <Skeleton className="h-64 rounded-xl" aria-hidden />
    </div>
  );
}

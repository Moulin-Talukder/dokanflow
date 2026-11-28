'use client';

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';

export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
}) {
  const t = useT();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav
      className="flex items-center justify-between gap-3 border-t px-4 py-3"
      aria-label={t('common.pageOf', { page, pages })}
    >
      <span className="text-sm text-muted-foreground tabular-nums">
        {t('common.pageOf', { page, pages })}
      </span>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page <= 1}
          onClick={() => {
            onPageChange(page - 1);
          }}
        >
          <ChevronLeftIcon aria-hidden />
          {t('common.previous')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page >= pages}
          onClick={() => {
            onPageChange(page + 1);
          }}
        >
          {t('common.next')}
          <ChevronRightIcon aria-hidden />
        </Button>
      </div>
    </nav>
  );
}

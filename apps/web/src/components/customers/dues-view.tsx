'use client';

import { duesListResponseSchema, formatPoisha } from '@dokanflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { HandCoinsIcon, PartyPopperIcon, UsersIcon } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader } from '@/components/common/page-header';
import { Pagination } from '@/components/common/pagination';
import { StatCard } from '@/components/common/stat-card';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { FormMessage } from '@/components/form/field';
import { useT } from '@/i18n/i18n';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { customerKey } from './use-customers';

/** Customers who owe money, largest balance first. */
export function DuesView() {
  const t = useT();
  const { client, session, can } = useAuth();
  const [page, setPage] = useState(1);
  const dues = useQuery({
    queryKey: customerKey(session?.tenant.id, 'dues', page),
    queryFn: ({ signal }) =>
      client.request('GET', `/dues?page=${String(page)}`, {
        schema: duesListResponseSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });

  if (!can('customer:read')) {
    return <FormMessage kind="error">{t('error.forbidden')}</FormMessage>;
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('dues.title')} description={t('dues.lead')} />
      {dues.isPending ? (
        <div className="overflow-hidden rounded-xl border bg-card">
          <ListSkeleton rows={6} />
        </div>
      ) : dues.isError ? (
        <FormMessage kind="error">{errorMessage(dues.error, t)}</FormMessage>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <StatCard
              icon={HandCoinsIcon}
              tone="warning"
              label={t('dues.stat.outstanding')}
              value={formatPoisha(dues.data.totalOutstandingPoisha)}
            />
            <StatCard
              icon={UsersIcon}
              label={t('dues.stat.customers')}
              value={String(dues.data.total)}
            />
          </div>
          <p className="sr-only" role="status">
            {t('dues.totalOutstanding', {
              amount: formatPoisha(dues.data.totalOutstandingPoisha),
              count: dues.data.total,
            })}
          </p>
          <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
            {dues.data.items.length === 0 ? (
              <EmptyState icon={PartyPopperIcon} title={t('dues.empty')} />
            ) : (
              <Table>
                <TableHeader className="bg-muted/50">
                  <TableRow className="hover:bg-transparent">
                    <TableHead scope="col" className="pl-4">
                      {t('customers.col.name')}
                    </TableHead>
                    <TableHead scope="col" className="hidden sm:table-cell">
                      {t('customers.col.phone')}
                    </TableHead>
                    <TableHead scope="col" className="hidden text-right md:table-cell">
                      {t('customers.col.limit')}
                    </TableHead>
                    <TableHead scope="col" className="pr-4 text-right">
                      {t('dues.col.owed')}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dues.data.items.map((c) => {
                    const share =
                      c.creditLimitPoisha && c.creditLimitPoisha > 0
                        ? Math.min(1, c.balancePoisha / c.creditLimitPoisha)
                        : null;
                    return (
                      <TableRow key={c.id} className="group">
                        <TableCell className="py-3 pl-4">
                          <Link
                            href={`/app/customers/${c.id}`}
                            className="rounded-sm font-medium underline-offset-4 outline-none group-hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {c.name}
                          </Link>
                          <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
                            {c.phone}
                          </span>
                        </TableCell>
                        <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">
                          {c.phone}
                        </TableCell>
                        <TableCell className="hidden text-right md:table-cell">
                          <span className="text-muted-foreground tabular-nums">
                            {c.creditLimitPoisha === null
                              ? t('customers.noLimit')
                              : formatPoisha(c.creditLimitPoisha)}
                          </span>
                          {share !== null ? (
                            <span
                              className="mt-1.5 ml-auto block h-1 w-24 overflow-hidden rounded-full bg-muted"
                              aria-hidden
                            >
                              <span
                                className={
                                  share >= 0.9
                                    ? 'block h-full rounded-full bg-destructive'
                                    : 'block h-full rounded-full bg-warning'
                                }
                                style={{ width: `${String(Math.round(share * 100))}%` }}
                              />
                            </span>
                          ) : null}
                        </TableCell>
                        <TableCell className="pr-4 text-right font-semibold text-warning-foreground tabular-nums">
                          {formatPoisha(c.balancePoisha)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
            <Pagination
              page={dues.data.page}
              pageSize={dues.data.pageSize}
              total={dues.data.total}
              onPageChange={setPage}
            />
          </div>
        </>
      )}
    </div>
  );
}

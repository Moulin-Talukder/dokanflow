'use client';

import { duesListResponseSchema, formatPoisha } from '@dokanflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { Pagination } from '@/components/common/pagination';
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
    <div className="stack">
      <h1>{t('dues.title')}</h1>
      {dues.isPending ? (
        <p className="muted">{t('common.loading')}</p>
      ) : dues.isError ? (
        <FormMessage kind="error">{errorMessage(dues.error, t)}</FormMessage>
      ) : (
        <>
          <p>
            {t('dues.totalOutstanding', {
              amount: formatPoisha(dues.data.totalOutstandingPoisha),
              count: dues.data.total,
            })}
          </p>
          {dues.data.items.length === 0 ? (
            <p className="muted">{t('dues.empty')}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('customers.col.name')}</th>
                    <th scope="col">{t('customers.col.phone')}</th>
                    <th scope="col" className="numeric">
                      {t('customers.col.limit')}
                    </th>
                    <th scope="col" className="numeric">
                      {t('dues.col.owed')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {dues.data.items.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link href={`/app/customers/${c.id}`}>{c.name}</Link>
                      </td>
                      <td>{c.phone}</td>
                      <td className="numeric">
                        {c.creditLimitPoisha === null
                          ? t('customers.noLimit')
                          : formatPoisha(c.creditLimitPoisha)}
                      </td>
                      <td className="numeric balance-owed">{formatPoisha(c.balancePoisha)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <Pagination
            page={dues.data.page}
            pageSize={dues.data.pageSize}
            total={dues.data.total}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

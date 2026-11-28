'use client';

import { formatPoisha, statementSchema } from '@dokanflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { ListSkeleton } from '@/components/common/loading';
import { FormMessage } from '@/components/form/field';
import { PrintToolbar } from '@/components/sales/invoice-view';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { isNotFound } from '@/components/sales/use-sale';
import { useT } from '@/i18n/i18n';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { dhakaToday, monthStart } from './dhaka-date';
import { LedgerTable } from './ledger-table';
import { customerKey } from './use-customers';

const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });
const formatDay = (day: string) => dateFormat.format(new Date(`${day}T00:00:00Z`));

/** A printable account statement for a date range (Asia/Dhaka days, inclusive). */
export function StatementView({ customerId }: { customerId: string }) {
  const t = useT();
  const { client, session } = useAuth();
  const today = dhakaToday();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const valid = from !== '' && to !== '' && from <= to;

  const statement = useQuery({
    queryKey: customerKey(session?.tenant.id, 'statement', customerId, from, to),
    queryFn: ({ signal }) =>
      client.request(
        'GET',
        `/customers/${customerId}/statement?${new URLSearchParams({ from, to }).toString()}`,
        { schema: statementSchema, signal },
      ),
    enabled: valid,
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <style>{'@page { size: A4; margin: 14mm; }'}</style>
      <PrintToolbar back={{ href: `/app/customers/${customerId}`, label: t('statement.back') }}>
        <div className="grid gap-1">
          <Label htmlFor="statement-from" className="text-xs text-muted-foreground">
            {t('sales.from')}
          </Label>
          <Input
            id="statement-from"
            type="date"
            className="w-auto"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="statement-to" className="text-xs text-muted-foreground">
            {t('sales.to')}
          </Label>
          <Input
            id="statement-to"
            type="date"
            className="w-auto"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
          />
        </div>
      </PrintToolbar>
      {!valid ? (
        <FormMessage kind="error" className="mb-4 print:hidden">
          {t('validation.dateRange')}
        </FormMessage>
      ) : null}
      {statement.isPending ? (
        valid ? (
          <div className="mx-auto max-w-[210mm] rounded-sm border bg-card">
            <ListSkeleton rows={6} />
          </div>
        ) : null
      ) : statement.isError ? (
        <FormMessage kind="error">
          {isNotFound(statement.error) ? t('customers.notFound') : errorMessage(statement.error, t)}
        </FormMessage>
      ) : (
        <article
          className="invoice paper mx-auto w-full max-w-[210mm] space-y-8 rounded-sm bg-white px-8 py-10 text-foreground shadow-lg ring-1 ring-black/5 sm:px-12 sm:py-12"
          aria-label={t('statement.title')}
        >
          <header className="flex flex-wrap items-start justify-between gap-6 border-b pb-6">
            <div>
              <h1 className="text-xl font-bold tracking-tight">{statement.data.shopName}</h1>
              <h2 className="mt-1 text-sm font-medium tracking-wide text-muted-foreground uppercase">
                {t('statement.title')}
              </h2>
            </div>
            <div className="text-right text-sm">
              <p className="font-semibold">{statement.data.customer.name}</p>
              <p className="text-muted-foreground tabular-nums">{statement.data.customer.phone}</p>
              {statement.data.customer.address ? (
                <p className="text-muted-foreground">{statement.data.customer.address}</p>
              ) : null}
              <p className="mt-2 text-muted-foreground">
                {t('statement.period', {
                  from: formatDay(statement.data.from),
                  to: formatDay(statement.data.to),
                })}
              </p>
            </div>
          </header>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border text-sm sm:grid-cols-4">
            {[
              { label: t('statement.opening'), value: statement.data.openingBalancePoisha },
              { label: t('statement.charges'), value: statement.data.chargesPoisha },
              { label: t('statement.credits'), value: -statement.data.creditsPoisha },
            ].map((item) => (
              <div key={item.label} className="bg-white p-3">
                <dt className="text-xs text-muted-foreground">{item.label}</dt>
                <dd className="mt-1 font-medium tabular-nums">{formatPoisha(item.value)}</dd>
              </div>
            ))}
            <div className="bg-muted/60 p-3">
              <dt className="text-xs font-medium">{t('statement.closing')}</dt>
              <dd
                className="mt-1 text-base font-semibold tabular-nums"
                data-testid="statement-closing"
              >
                {formatPoisha(statement.data.closingBalancePoisha)}
              </dd>
            </div>
          </dl>
          {statement.data.entries.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('statement.empty')}</p>
          ) : (
            <LedgerTable entries={statement.data.entries} linkSales={false} />
          )}
          <p className="border-t pt-4 text-xs text-muted-foreground">{t('statement.note')}</p>
        </article>
      )}
    </div>
  );
}

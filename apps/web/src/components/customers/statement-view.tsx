'use client';

import { formatPoisha, statementSchema } from '@dokanflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { FormMessage } from '@/components/form/field';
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
    <div className="invoice-page a4">
      <style>{'@page { size: A4; margin: 15mm; }'}</style>
      <div className="row no-print invoice-toolbar">
        <Link href={`/app/customers/${customerId}`}>{t('statement.back')}</Link>
        <div className="field">
          <label htmlFor="statement-from">{t('sales.from')}</label>
          <input
            id="statement-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
          />
        </div>
        <div className="field">
          <label htmlFor="statement-to">{t('sales.to')}</label>
          <input
            id="statement-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
          />
        </div>
        <button
          type="button"
          className="button"
          onClick={() => {
            window.print();
          }}
        >
          {t('invoice.print')}
        </button>
      </div>
      {!valid ? <FormMessage kind="error">{t('validation.dateRange')}</FormMessage> : null}
      {statement.isPending ? (
        valid ? (
          <p className="muted">{t('common.loading')}</p>
        ) : null
      ) : statement.isError ? (
        <FormMessage kind="error">
          {isNotFound(statement.error) ? t('customers.notFound') : errorMessage(statement.error, t)}
        </FormMessage>
      ) : (
        <article className="invoice stack">
          <header className="stack-tight">
            <h1>{statement.data.shopName}</h1>
            <h2>{t('statement.title')}</h2>
            <p>
              <strong>{statement.data.customer.name}</strong> · {statement.data.customer.phone}
              {statement.data.customer.address ? ` · ${statement.data.customer.address}` : ''}
            </p>
            <p className="muted">
              {t('statement.period', {
                from: formatDay(statement.data.from),
                to: formatDay(statement.data.to),
              })}
            </p>
          </header>
          <dl className="totals">
            <dt>{t('statement.opening')}</dt>
            <dd>{formatPoisha(statement.data.openingBalancePoisha)}</dd>
            <dt>{t('statement.charges')}</dt>
            <dd>{formatPoisha(statement.data.chargesPoisha)}</dd>
            <dt>{t('statement.credits')}</dt>
            <dd>{formatPoisha(-statement.data.creditsPoisha)}</dd>
            <dt className="grand">{t('statement.closing')}</dt>
            <dd className="grand" data-testid="statement-closing">
              {formatPoisha(statement.data.closingBalancePoisha)}
            </dd>
          </dl>
          {statement.data.entries.length === 0 ? (
            <p className="muted">{t('statement.empty')}</p>
          ) : (
            <LedgerTable entries={statement.data.entries} linkSales={false} />
          )}
          <p className="muted small">{t('statement.note')}</p>
        </article>
      )}
    </div>
  );
}

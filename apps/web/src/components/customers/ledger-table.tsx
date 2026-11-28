'use client';

import { formatPoisha, type LedgerEntry } from '@dokanflow/shared';
import Link from 'next/link';
import { formatDateTime } from '@/components/catalog/format';
import { useT } from '@/i18n/i18n';

/** Ledger entries with the running balance; `linkSales` is off for the printed statement. */
export function LedgerTable({
  entries,
  linkSales = true,
}: {
  entries: LedgerEntry[];
  linkSales?: boolean;
}) {
  const t = useT();
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('ledger.col.date')}</th>
            <th scope="col">{t('ledger.col.entry')}</th>
            <th scope="col" className="numeric">
              {t('ledger.col.charge')}
            </th>
            <th scope="col" className="numeric">
              {t('ledger.col.credit')}
            </th>
            <th scope="col" className="numeric">
              {t('ledger.col.balance')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id}>
              <td>{formatDateTime(e.createdAt)}</td>
              <td>
                {t(`ledger.type.${e.type}`)}
                {e.sale ? (
                  <>
                    {' '}
                    {linkSales ? (
                      <Link href={`/app/sales/${e.sale.id}`}>{e.sale.invoiceNumber}</Link>
                    ) : (
                      e.sale.invoiceNumber
                    )}
                  </>
                ) : null}
                {e.payment ? (
                  <div className="muted small">
                    {t(`ledger.method.${e.payment.method}`)}
                    {e.payment.reference ? ` · ${e.payment.reference}` : ''}
                  </div>
                ) : null}
                <div className="muted small">{e.actor.name}</div>
              </td>
              <td className="numeric">{e.amountPoisha > 0 ? formatPoisha(e.amountPoisha) : ''}</td>
              <td className="numeric">{e.amountPoisha < 0 ? formatPoisha(-e.amountPoisha) : ''}</td>
              <td className="numeric">{formatPoisha(e.balanceAfterPoisha)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

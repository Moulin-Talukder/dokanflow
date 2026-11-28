'use client';

import { formatPoisha, type LedgerEntry } from '@dokanflow/shared';
import Link from 'next/link';
import { formatDateTime } from '@/components/catalog/format';
import { Badge } from '@/components/ui/badge';
import { useT } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

/** Ledger entries with the running balance; `linkSales` is off for the printed statement. */
export function LedgerTable({
  entries,
  linkSales = true,
}: {
  entries: LedgerEntry[];
  linkSales?: boolean;
}) {
  const t = useT();
  const cell = 'px-3 py-2.5 align-top';
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b text-left text-xs tracking-wide text-muted-foreground uppercase">
            <th scope="col" className={cn(cell, 'font-medium')}>
              {t('ledger.col.date')}
            </th>
            <th scope="col" className={cn(cell, 'font-medium')}>
              {t('ledger.col.entry')}
            </th>
            <th scope="col" className={cn(cell, 'text-right font-medium')}>
              {t('ledger.col.charge')}
            </th>
            <th scope="col" className={cn(cell, 'text-right font-medium')}>
              {t('ledger.col.credit')}
            </th>
            <th scope="col" className={cn(cell, 'text-right font-medium')}>
              {t('ledger.col.balance')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((e) => (
            <tr key={e.id} className="border-b last:border-b-0">
              <td className={cn(cell, 'whitespace-nowrap text-muted-foreground tabular-nums')}>
                {formatDateTime(e.createdAt)}
              </td>
              <td className={cell}>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Badge
                    variant={
                      e.type === 'sale_due' ? 'warning' : e.type === 'payment' ? 'success' : 'muted'
                    }
                  >
                    {t(`ledger.type.${e.type}`)}
                  </Badge>
                  {e.sale ? (
                    linkSales ? (
                      <Link
                        href={`/app/sales/${e.sale.id}`}
                        className="font-mono text-xs font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {e.sale.invoiceNumber}
                      </Link>
                    ) : (
                      <span className="font-mono text-xs">{e.sale.invoiceNumber}</span>
                    )
                  ) : null}
                </span>
                {e.payment ? (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    {t(`ledger.method.${e.payment.method}`)}
                    {e.payment.reference ? ` · ${e.payment.reference}` : ''}
                  </span>
                ) : null}
                <span className="mt-0.5 block text-xs text-muted-foreground">{e.actor.name}</span>
              </td>
              <td className={cn(cell, 'text-right tabular-nums')}>
                {e.amountPoisha > 0 ? formatPoisha(e.amountPoisha) : ''}
              </td>
              <td className={cn(cell, 'text-right text-success tabular-nums')}>
                {e.amountPoisha < 0 ? formatPoisha(-e.amountPoisha) : ''}
              </td>
              <td className={cn(cell, 'text-right font-medium tabular-nums')}>
                {formatPoisha(e.balanceAfterPoisha)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

'use client';

import { discountToInput, formatPoisha, type Sale } from '@dokanflow/shared';
import { formatQuantity } from '@/components/catalog/format';
import { useT } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

/** Lines and totals of a sale; shared by the detail page and the invoice. */
export function SaleLines({ sale, compact = false }: { sale: Sale; compact?: boolean }) {
  const t = useT();
  const cell = compact ? 'px-0.5 py-1' : 'px-2 py-2.5';
  return (
    <div className={compact ? 'space-y-2' : 'space-y-4'}>
      <table className={cn('w-full border-collapse', compact ? 'text-[0.78rem]' : 'text-sm')}>
        <thead>
          <tr className="border-b-2 border-foreground/80 text-left text-xs tracking-wide text-muted-foreground uppercase">
            <th scope="col" className={cn(cell, 'pl-0 font-medium')}>
              {t('pos.col.item')}
            </th>
            <th scope="col" className={cn(cell, 'text-right font-medium')}>
              {t('invoice.qty')}
            </th>
            {compact ? null : (
              <th scope="col" className={cn(cell, 'text-right font-medium')}>
                {t('invoice.rate')}
              </th>
            )}
            <th scope="col" className={cn(cell, 'pr-0 text-right font-medium')}>
              {t('invoice.amount')}
            </th>
          </tr>
        </thead>
        <tbody>
          {sale.lines.map((line) => (
            <tr key={line.lineNo} className="border-b border-dashed border-foreground/20 align-top">
              <td className={cn(cell, 'pl-0')}>
                <span className="font-medium">{line.productName}</span>
                {line.lineDiscountPoisha > 0 ? (
                  <span className="block text-xs text-muted-foreground">
                    {t('pos.col.discount')} {line.discount ? discountToInput(line.discount) : ''} (
                    {formatPoisha(-line.lineDiscountPoisha)})
                  </span>
                ) : null}
                {compact ? (
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {formatPoisha(line.unitPricePoisha)} {t(`unit.${line.unit}.per`)}
                  </span>
                ) : null}
              </td>
              <td className={cn(cell, 'text-right whitespace-nowrap tabular-nums')}>
                {formatQuantity(t, line.quantity, line.unit)}
              </td>
              {compact ? null : (
                <td className={cn(cell, 'text-right tabular-nums')}>
                  {formatPoisha(line.unitPricePoisha)}
                  <span className="block text-xs text-muted-foreground">
                    {t(`unit.${line.unit}.per`)}
                  </span>
                </td>
              )}
              <td
                className={cn(cell, 'pr-0 text-right font-medium whitespace-nowrap tabular-nums')}
              >
                {formatPoisha(line.grossPoisha - line.lineDiscountPoisha)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl
        className={cn(
          'ml-auto grid grid-cols-[1fr_auto] gap-x-6 gap-y-1',
          compact ? 'text-[0.78rem]' : 'max-w-sm text-sm',
        )}
      >
        <dt className="text-muted-foreground">{t('pos.subtotal')}</dt>
        <dd className="text-right tabular-nums">
          {formatPoisha(sale.subtotalPoisha - sale.lineDiscountPoisha)}
        </dd>
        {sale.saleDiscountPoisha > 0 ? (
          <>
            <dt className="text-muted-foreground">
              {t('sale.saleDiscount')}
              {sale.saleDiscount?.type === 'percent'
                ? ` (${discountToInput(sale.saleDiscount)})`
                : ''}
            </dt>
            <dd className="text-right tabular-nums">{formatPoisha(-sale.saleDiscountPoisha)}</dd>
          </>
        ) : null}
        <div
          className={cn(
            'col-span-2 mt-1 grid grid-cols-subgrid border-t border-foreground/80 pt-1.5 font-semibold',
            compact ? 'text-sm' : 'text-base',
          )}
        >
          <dt>{t('pos.total')}</dt>
          <dd className={cn('text-right tabular-nums', !compact && 'text-lg')}>
            {formatPoisha(sale.totalPoisha)}
          </dd>
        </div>
        <dt className="text-muted-foreground">{t('pos.vatIncluded')}</dt>
        <dd className="text-right text-muted-foreground tabular-nums">
          {formatPoisha(sale.taxPoisha)}
        </dd>
        {sale.payments.map((p, i) => (
          <PaymentRow
            key={i}
            method={p.method}
            amount={p.amountPoisha}
            tendered={p.tenderedPoisha}
            change={p.changePoisha}
            reference={p.reference}
          />
        ))}
        {sale.customer ? (
          <>
            <dt className="text-muted-foreground">{t('sale.customer')}</dt>
            <dd className="text-right">
              {sale.customer.name}
              <span className="block text-xs text-muted-foreground tabular-nums">
                {sale.customer.phone}
              </span>
            </dd>
          </>
        ) : null}
      </dl>
    </div>
  );
}

function PaymentRow({
  method,
  amount,
  tendered,
  change,
  reference,
}: {
  method: Sale['payments'][number]['method'];
  amount: number;
  tendered: number | null;
  change: number | null;
  reference: string | null;
}) {
  const t = useT();
  return (
    <>
      <dt className="text-muted-foreground">{t(`sale.method.${method}`)}</dt>
      <dd className="text-right tabular-nums">
        {formatPoisha(amount)}
        {tendered !== null && change !== null ? (
          <span className="block text-xs text-muted-foreground">
            {t('sale.tendered', { amount: formatPoisha(tendered), change: formatPoisha(change) })}
          </span>
        ) : null}
        {reference ? (
          <span className="block text-xs text-muted-foreground">
            {t('sale.reference', { reference })}
          </span>
        ) : null}
      </dd>
    </>
  );
}

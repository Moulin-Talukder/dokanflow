'use client';

import type { Product } from '@dokanflow/shared';
import { Badge } from '@/components/ui/badge';
import { useT } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

export type StockState = 'archived' | 'out' | 'low' | 'in';

export function stockState(
  product: Pick<Product, 'archived' | 'stockQuantity' | 'isLowStock'>,
): StockState {
  if (product.archived) return 'archived';
  if (product.stockQuantity <= 0) return 'out';
  if (product.isLowStock) return 'low';
  return 'in';
}

const DOT: Record<StockState, string> = {
  archived: 'bg-muted-foreground',
  out: 'bg-destructive',
  low: 'bg-warning',
  in: 'bg-success',
};

/** In stock, low, out of stock or archived, with a coloured dot (never colour alone). */
export function StockBadge({
  product,
  className,
}: {
  product: Pick<Product, 'archived' | 'stockQuantity' | 'isLowStock'>;
  className?: string;
}) {
  const t = useT();
  const state = stockState(product);
  const label = {
    archived: t('products.archivedBadge'),
    out: t('products.status.out'),
    low: t('products.lowStockBadge'),
    in: t('products.status.inStock'),
  }[state];
  const variant = { archived: 'muted', out: 'danger', low: 'warning', in: 'success' } as const;
  return (
    <Badge variant={variant[state]} className={cn('gap-1.5', className)}>
      <span className={cn('size-1.5 rounded-full', DOT[state])} aria-hidden />
      {label}
    </Badge>
  );
}

/** A thin bar: stock against three times the low-stock threshold. Decorative. */
export function StockBar({
  product,
}: {
  product: Pick<Product, 'archived' | 'stockQuantity' | 'isLowStock' | 'lowStockThreshold'>;
}) {
  const state = stockState(product);
  const threshold = product.lowStockThreshold;
  const fill =
    threshold === null || threshold <= 0
      ? product.stockQuantity > 0
        ? 1
        : 0
      : Math.min(1, product.stockQuantity / (threshold * 3));
  return (
    <span className="block h-1 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      <span
        className={cn('block h-full rounded-full', state === 'in' ? 'bg-success/70' : DOT[state])}
        style={{ width: `${String(state === 'out' ? 0 : Math.max(6, Math.round(fill * 100)))}%` }}
      />
    </span>
  );
}

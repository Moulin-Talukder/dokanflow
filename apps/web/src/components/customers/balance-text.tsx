import { formatPoisha } from '@dokanflow/shared';
import { useT } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

/** What a customer owes (marigold), or their store credit (green). */
export function BalanceText({ poisha, className }: { poisha: number; className?: string }) {
  const t = useT();
  if (poisha > 0) {
    return (
      <span className={cn('font-semibold text-warning-foreground tabular-nums', className)}>
        {formatPoisha(poisha)}
      </span>
    );
  }
  if (poisha < 0) {
    return (
      <span className={cn('font-medium text-success tabular-nums', className)}>
        {t('customers.storeCredit', { amount: formatPoisha(-poisha) })}
      </span>
    );
  }
  return (
    <span className={cn('text-muted-foreground tabular-nums', className)}>{formatPoisha(0)}</span>
  );
}

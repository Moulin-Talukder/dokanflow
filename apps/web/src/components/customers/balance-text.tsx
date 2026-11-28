import { formatPoisha } from '@dokanflow/shared';
import { useT } from '@/i18n/i18n';

/** What a customer owes (red), or their store credit (green). */
export function BalanceText({ poisha }: { poisha: number }) {
  const t = useT();
  if (poisha > 0) return <span className="balance-owed">{formatPoisha(poisha)}</span>;
  if (poisha < 0) {
    return (
      <span className="balance-credit">
        {t('customers.storeCredit', { amount: formatPoisha(-poisha) })}
      </span>
    );
  }
  return <span className="muted">{formatPoisha(0)}</span>;
}

'use client';

import { formatPoisha } from '@dokanflow/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { FormMessage } from '@/components/form/field';
import { useT } from '@/i18n/i18n';
import { fetchPublicIntent } from './public-intent';

/**
 * Where the payer lands after the gateway. The `outcome` in the URL is only what
 * the browser was told; the status shown comes from the server, which records a
 * payment only after confirming it with the provider. A pending payment is polled
 * briefly, because the confirmation may arrive a moment after the redirect.
 */
export function PaymentResultView() {
  const t = useT();
  const params = useSearchParams();
  const tranId = params.get('tranId');
  const outcome = params.get('outcome');
  const intent = useQuery({
    queryKey: ['public-intent', tranId],
    queryFn: ({ signal }) => fetchPublicIntent(tranId ?? '', signal),
    enabled: tranId !== null,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === 'pending' && outcome === 'success' ? 2_000 : false,
  });

  return (
    <main className="container narrow stack">
      <h1>{t('pay.result.title')}</h1>
      {tranId === null || intent.isError ? (
        <FormMessage kind="error">{t('pay.notFound')}</FormMessage>
      ) : intent.isPending ? (
        <p className="muted">{t('common.loading')}</p>
      ) : (
        <section className="card stack" data-testid="pay-result">
          <p>{t('pay.paying', { shop: intent.data.shopName, name: intent.data.customerName })}</p>
          <p className="grand">{formatPoisha(intent.data.amountPoisha)}</p>
          {intent.data.status === 'succeeded' ? (
            <FormMessage kind="success">{t('pay.result.succeeded')}</FormMessage>
          ) : outcome === 'success' ? (
            <p className="muted" role="status">
              {t('pay.result.confirming')}
            </p>
          ) : (
            <FormMessage kind="error">
              {outcome === 'cancel' ? t('pay.result.cancelled') : t('pay.result.failed')}
            </FormMessage>
          )}
        </section>
      )}
    </main>
  );
}

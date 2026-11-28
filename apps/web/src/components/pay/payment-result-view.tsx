'use client';

import { formatPoisha } from '@dokanflow/shared';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'next/navigation';
import { Loader2Icon } from 'lucide-react';
import { FormMessage } from '@/components/form/field';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n/i18n';
import { PayLayout } from './pay-layout';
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
    <PayLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{t('pay.result.title')}</h1>
      {tranId === null || intent.isError ? (
        <FormMessage kind="error">{t('pay.notFound')}</FormMessage>
      ) : intent.isPending ? (
        <Skeleton className="h-48 rounded-xl" />
      ) : (
        <section
          className="space-y-5 rounded-xl border bg-card p-6 shadow-sm"
          data-testid="pay-result"
        >
          <p className="text-sm text-muted-foreground">
            {t('pay.paying', { shop: intent.data.shopName, name: intent.data.customerName })}
          </p>
          <p className="text-4xl font-semibold tracking-tight tabular-nums">
            {formatPoisha(intent.data.amountPoisha)}
          </p>
          {intent.data.status === 'succeeded' ? (
            <FormMessage kind="success">{t('pay.result.succeeded')}</FormMessage>
          ) : outcome === 'success' ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
              <Loader2Icon className="size-4 animate-spin" aria-hidden />
              {t('pay.result.confirming')}
            </p>
          ) : (
            <FormMessage kind="error">
              {outcome === 'cancel' ? t('pay.result.cancelled') : t('pay.result.failed')}
            </FormMessage>
          )}
        </section>
      )}
    </PayLayout>
  );
}

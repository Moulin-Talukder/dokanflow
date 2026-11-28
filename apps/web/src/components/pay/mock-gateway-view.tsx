'use client';

import { formatPoisha } from '@dokanflow/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { FlaskConicalIcon, Loader2Icon } from 'lucide-react';
import { FormMessage } from '@/components/form/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useT } from '@/i18n/i18n';
import { ApiRequestError } from '@/lib/api-error';
import { publicEnv } from '@/lib/env';
import { errorMessage } from '@/lib/error-message';
import { PayLayout } from './pay-layout';
import { fetchPublicIntent } from './public-intent';

const completeResponseSchema = z.object({
  returnUrl: z.url(),
  fields: z.record(z.string(), z.string()),
});
type ReturnPost = z.infer<typeof completeResponseSchema>;

/**
 * A stand-in for a hosted payment page (mock provider, development only). Paying
 * makes the mock gateway send its IPN to the API; then, like a real gateway, the
 * browser posts the result fields to the API's return URL, which redirects to the
 * result page.
 */
export function MockGatewayView({ tranId }: { tranId: string }) {
  const t = useT();
  const formRef = useRef<HTMLFormElement>(null);
  const [post, setPost] = useState<ReturnPost | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Like a real gateway, post the result to the return URL once the fields are rendered.
  useEffect(() => {
    if (post) formRef.current?.submit();
  }, [post]);
  const intent = useQuery({
    queryKey: ['public-intent', tranId],
    queryFn: ({ signal }) => fetchPublicIntent(tranId, signal),
    retry: false,
  });

  async function finish(outcome: 'success' | 'fail' | 'cancel') {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `${publicEnv.NEXT_PUBLIC_API_URL}/payments/mock/${encodeURIComponent(tranId)}/complete`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ outcome }),
        },
      );
      if (!response.ok) throw await ApiRequestError.fromResponse(response);
      const result = completeResponseSchema.parse(await response.json());
      setPost(result);
    } catch (e) {
      setError(errorMessage(e, t));
      setBusy(false);
    }
  }

  return (
    <PayLayout>
      <Badge variant="warning" className="gap-1.5">
        <FlaskConicalIcon aria-hidden />
        {t('pay.mock.badge')}
      </Badge>
      <h1 className="text-2xl font-semibold tracking-tight">{t('pay.mock.title')}</h1>
      {intent.isPending ? (
        <Skeleton className="h-56 rounded-xl" />
      ) : intent.isError ? (
        <FormMessage kind="error">{t('pay.notFound')}</FormMessage>
      ) : (
        <section className="space-y-5 rounded-xl border bg-card p-6 shadow-sm">
          <p className="text-sm text-muted-foreground">
            {t('pay.paying', { shop: intent.data.shopName, name: intent.data.customerName })}
          </p>
          <p
            className="text-4xl font-semibold tracking-tight tabular-nums"
            data-testid="pay-amount"
          >
            {formatPoisha(intent.data.amountPoisha)}
          </p>
          {intent.data.status === 'succeeded' ? (
            <FormMessage kind="success">{t('pay.alreadyPaid')}</FormMessage>
          ) : (
            <div className="space-y-2">
              <Button
                type="button"
                size="lg"
                className="h-11 w-full"
                disabled={busy}
                onClick={() => void finish('success')}
              >
                {busy ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
                {t('pay.mock.pay')}
              </Button>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void finish('fail')}
                >
                  {t('pay.mock.fail')}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void finish('cancel')}
                >
                  {t('pay.mock.cancel')}
                </Button>
              </div>
            </div>
          )}
          {error ? <FormMessage kind="error">{error}</FormMessage> : null}
          <p className="border-t pt-4 text-xs text-muted-foreground">{t('pay.mock.note')}</p>
        </section>
      )}
      {post ? (
        <form ref={formRef} method="post" action={post.returnUrl} hidden>
          {Object.entries(post.fields).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
        </form>
      ) : null}
    </PayLayout>
  );
}

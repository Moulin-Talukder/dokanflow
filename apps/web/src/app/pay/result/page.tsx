import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PaymentResultView } from '@/components/pay/payment-result-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = {
  title: createTranslator('en')('pay.result.title'),
  robots: { index: false },
};

export default function Page() {
  return (
    <Suspense>
      <PaymentResultView />
    </Suspense>
  );
}

import type { Metadata } from 'next';
import { MockGatewayView } from '@/components/pay/mock-gateway-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = {
  title: createTranslator('en')('pay.mock.title'),
  robots: { index: false },
};

export default async function Page({ params }: { params: Promise<{ tranId: string }> }) {
  const { tranId } = await params;
  return <MockGatewayView tranId={tranId} />;
}

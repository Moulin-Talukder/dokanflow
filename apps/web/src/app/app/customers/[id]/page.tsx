import type { Metadata } from 'next';
import { CustomerDetailView } from '@/components/customers/customer-detail-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = { title: createTranslator('en')('customers.title') };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CustomerDetailView customerId={id} />;
}

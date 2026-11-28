import type { Metadata } from 'next';
import { CustomersListView } from '@/components/customers/customers-list-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = { title: createTranslator('en')('customers.title') };

export default function Page() {
  return <CustomersListView />;
}

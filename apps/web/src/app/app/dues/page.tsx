import type { Metadata } from 'next';
import { DuesView } from '@/components/customers/dues-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = { title: createTranslator('en')('dues.title') };

export default function Page() {
  return <DuesView />;
}

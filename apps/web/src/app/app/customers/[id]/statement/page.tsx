import type { Metadata } from 'next';
import { StatementView } from '@/components/customers/statement-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = { title: createTranslator('en')('statement.title') };

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StatementView customerId={id} />;
}

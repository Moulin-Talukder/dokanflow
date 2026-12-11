import type { Metadata } from 'next';
import { Suspense } from 'react';
import { ReportsView } from '@/components/reports/reports-view';
import { createTranslator } from '@/i18n/translate';

export const metadata: Metadata = { title: createTranslator('en')('reports.title') };

export default function Page() {
  // useSearchParams (?date=, from the emails) needs a Suspense boundary.
  return (
    <Suspense fallback={null}>
      <ReportsView />
    </Suspense>
  );
}

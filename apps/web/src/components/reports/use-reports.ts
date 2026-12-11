'use client';

import {
  dailyReportListResponseSchema,
  dailyReportSchema,
  reportSettingsResponseSchema,
} from '@dokanflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { isNotFound } from '@/components/sales/use-sale';
import { useAuth } from '@/lib/auth/auth-provider';

export const reportKey = (tenantId: string | undefined, ...rest: unknown[]) => [
  'reports',
  tenantId,
  ...rest,
];

const PAGE_SIZE = 10;

export function useReports(page: number) {
  const { client, session } = useAuth();
  return useQuery({
    queryKey: reportKey(session?.tenant.id, 'list', page),
    queryFn: ({ signal }) =>
      client.request('GET', `/reports/daily?page=${String(page)}&pageSize=${String(PAGE_SIZE)}`, {
        schema: dailyReportListResponseSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.items.some((r) => r.status === 'pending') ? 2_000 : false,
  });
}

/** One day's report; checks again every moment while it is being calculated. */
export function useReport(date: string | null) {
  const { client, session } = useAuth();
  return useQuery({
    queryKey: reportKey(session?.tenant.id, 'day', date),
    queryFn: ({ signal }) =>
      client.request('GET', `/reports/daily/${date ?? ''}`, { schema: dailyReportSchema, signal }),
    enabled: date !== null,
    retry: (count, error) => !isNotFound(error) && count < 1,
    refetchInterval: (query) => (query.state.data?.status === 'pending' ? 1_000 : false),
  });
}

export function useReportSettings() {
  const { client, session } = useAuth();
  return useQuery({
    queryKey: reportKey(session?.tenant.id, 'settings'),
    queryFn: ({ signal }) =>
      client.request('GET', '/reports/settings', { schema: reportSettingsResponseSchema, signal }),
  });
}

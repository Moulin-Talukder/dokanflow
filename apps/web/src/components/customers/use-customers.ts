'use client';

import { customerSchema } from '@dokanflow/shared';
import { useQuery } from '@tanstack/react-query';
import { catalogKey } from '@/components/catalog/use-catalog';
import { ApiRequestError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-provider';

/**
 * Customer data lives under the shop's catalog key, so a completed sale (which
 * invalidates the catalog) also refreshes balances, and switching shops never
 * shows another shop's customers.
 */
export function customerKey(tenantId: string | undefined, ...rest: unknown[]): unknown[] {
  return catalogKey(tenantId, 'customers', ...rest);
}

export function useCustomer(customerId: string) {
  const { client, session } = useAuth();
  return useQuery({
    queryKey: customerKey(session?.tenant.id, 'detail', customerId),
    queryFn: ({ signal }) =>
      client.request('GET', `/customers/${customerId}`, { schema: customerSchema, signal }),
    retry: (count, error) =>
      !(error instanceof ApiRequestError && [400, 404].includes(error.status)) && count < 1,
  });
}

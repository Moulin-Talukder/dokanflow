'use client';

import {
  type Customer,
  customerListResponseSchema,
  customerSchema,
  formatPoisha,
} from '@dokanflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toQueryString } from '@/components/catalog/query-string';
import { customerKey } from '@/components/customers/use-customers';
import { UserPlusIcon, UserRoundIcon, XIcon } from 'lucide-react';
import { SearchInput } from '@/components/common/filters';
import { FieldError, FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage, fieldErrors } from '@/lib/error-message';

/** Attach a customer to the sale: search by name or phone, or add one on the spot. */
export function CustomerPicker({
  customer,
  onChange,
}: {
  customer: Customer | null;
  onChange: (customer: Customer | null) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session } = useAuth();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
    }, 250);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  const results = useQuery({
    queryKey: customerKey(session?.tenant.id, 'pos-search', search),
    queryFn: ({ signal }) =>
      client.request('GET', `/customers?${toQueryString({ search, pageSize: 5 })}`, {
        schema: customerListResponseSchema,
        signal,
      }),
    enabled: search !== '' && customer === null,
  });

  const create = useMutation({
    mutationFn: () =>
      client.request('POST', '/customers', { body: { name, phone }, schema: customerSchema }),
    onSuccess: async (created) => {
      onChange(created);
      setCreating(false);
      setName('');
      setPhone('');
      setSearchInput('');
      await queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id) });
    },
  });
  const errors = fieldErrors(create.error);

  if (customer) {
    return (
      <div
        className="flex items-center gap-3 rounded-lg border bg-card p-2.5 animate-in fade-in-0 duration-200"
        aria-live="polite"
      >
        <span
          aria-hidden
          className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground"
        >
          {customer.name
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => part[0]?.toUpperCase() ?? '')
            .join('')}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {customer.name}{' '}
            <span className="font-normal text-muted-foreground tabular-nums">{customer.phone}</span>
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
            <span
              className={
                customer.balancePoisha > 0
                  ? 'rounded-full bg-warning/20 px-1.5 font-medium text-warning-foreground tabular-nums'
                  : 'tabular-nums'
              }
            >
              {t('pos.customer.balance', { amount: formatPoisha(customer.balancePoisha) })}
            </span>
            <span className="tabular-nums">
              {customer.creditLimitPoisha === null
                ? t('pos.customer.noLimit')
                : t('pos.customer.limit', { amount: formatPoisha(customer.creditLimitPoisha) })}
            </span>
          </span>
        </span>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange(null);
          }}
        >
          <XIcon aria-hidden />
          {t('pos.customer.remove')}
        </Button>
      </div>
    );
  }

  const found = search === '' ? [] : (results.data?.items ?? []);
  return (
    <div className="space-y-2">
      {creating ? (
        <form
          className="space-y-3 rounded-lg border bg-card p-3 animate-in fade-in-0 duration-200"
          aria-label={t('pos.customer.newTitle')}
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <p className="text-sm font-medium">{t('pos.customer.newTitle')}</p>
          <div className="grid gap-1.5">
            <Label htmlFor="pos-customer-name">{t('customers.field.name')}</Label>
            <Input
              id="pos-customer-name"
              value={name}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? 'pos-customer-name-error' : undefined}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            <FieldError id="pos-customer-name" error={translateMessage(t, errors.name)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="pos-customer-phone">{t('customers.field.phone')}</Label>
            <Input
              id="pos-customer-phone"
              value={phone}
              inputMode="tel"
              autoComplete="off"
              placeholder="01XXXXXXXXX"
              aria-invalid={errors.phone ? true : undefined}
              aria-describedby={errors.phone ? 'pos-customer-phone-error' : undefined}
              onChange={(e) => {
                setPhone(e.target.value);
              }}
            />
            <FieldError id="pos-customer-phone" error={translateMessage(t, errors.phone)} />
          </div>
          {create.isError && Object.keys(errors).length === 0 ? (
            <FormMessage kind="error">{errorMessage(create.error, t)}</FormMessage>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={create.isPending}>
              {t('pos.customer.add')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setCreating(false);
                create.reset();
              }}
            >
              {t('common.cancel')}
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <SearchInput
              id="pos-customer-search"
              label={t('pos.customer.label')}
              autoComplete="off"
              placeholder={t('pos.customer.placeholder')}
              className="flex-1"
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-9 bg-card"
              onClick={() => {
                setCreating(true);
              }}
            >
              <UserPlusIcon aria-hidden />
              <span className="sr-only">{t('pos.customer.new')}</span>
              <span aria-hidden className="hidden xl:inline">
                {t('pos.customer.newShort')}
              </span>
            </Button>
          </div>
          {search !== '' ? (
            <ul
              className="divide-y overflow-hidden rounded-lg border bg-card animate-in fade-in-0 duration-150"
              aria-label={t('pos.customer.results')}
            >
              {found.length === 0 && !results.isPending ? (
                <li className="px-3 py-2.5 text-sm text-muted-foreground">
                  {t('pos.customer.noResults')}
                </li>
              ) : null}
              {found.map((c) => (
                <li key={c.id} className="flex items-center gap-2 pr-3">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2 px-3 py-2.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent"
                    onClick={() => {
                      onChange(c);
                      setSearchInput('');
                    }}
                  >
                    <UserRoundIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="truncate">
                      {c.name} · {c.phone}
                    </span>
                  </button>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {formatPoisha(c.balancePoisha)}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </div>
  );
}

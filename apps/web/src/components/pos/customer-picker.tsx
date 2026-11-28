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
import { FormMessage } from '@/components/form/field';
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
      <div className="pos-customer stack-tight" aria-live="polite">
        <div className="row spread">
          <span>
            <strong>{customer.name}</strong> <span className="muted">{customer.phone}</span>
          </span>
          <button
            type="button"
            className="button-link"
            onClick={() => {
              onChange(null);
            }}
          >
            {t('pos.customer.remove')}
          </button>
        </div>
        <span className="muted small">
          {t('pos.customer.balance', { amount: formatPoisha(customer.balancePoisha) })}
          {' · '}
          {customer.creditLimitPoisha === null
            ? t('pos.customer.noLimit')
            : t('pos.customer.limit', { amount: formatPoisha(customer.creditLimitPoisha) })}
        </span>
      </div>
    );
  }

  const found = search === '' ? [] : (results.data?.items ?? []);
  return (
    <div className="pos-customer stack-tight">
      {creating ? (
        <form
          className="stack-tight"
          aria-label={t('pos.customer.newTitle')}
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <div className="field">
            <label htmlFor="pos-customer-name">{t('customers.field.name')}</label>
            <input
              id="pos-customer-name"
              value={name}
              autoComplete="off"
              aria-invalid={errors.name ? true : undefined}
              onChange={(e) => {
                setName(e.target.value);
              }}
            />
            {errors.name ? <p className="field-error">{translateMessage(t, errors.name)}</p> : null}
          </div>
          <div className="field">
            <label htmlFor="pos-customer-phone">{t('customers.field.phone')}</label>
            <input
              id="pos-customer-phone"
              value={phone}
              inputMode="tel"
              autoComplete="off"
              placeholder="01XXXXXXXXX"
              aria-invalid={errors.phone ? true : undefined}
              onChange={(e) => {
                setPhone(e.target.value);
              }}
            />
            {errors.phone ? (
              <p className="field-error">{translateMessage(t, errors.phone)}</p>
            ) : null}
          </div>
          {create.isError && Object.keys(errors).length === 0 ? (
            <FormMessage kind="error">{errorMessage(create.error, t)}</FormMessage>
          ) : null}
          <div className="row">
            <button type="submit" className="button" disabled={create.isPending}>
              {t('pos.customer.add')}
            </button>
            <button
              type="button"
              className="button-link"
              onClick={() => {
                setCreating(false);
                create.reset();
              }}
            >
              {t('common.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <>
          <div className="field">
            <label htmlFor="pos-customer-search">{t('pos.customer.label')}</label>
            <input
              id="pos-customer-search"
              type="search"
              autoComplete="off"
              placeholder={t('pos.customer.placeholder')}
              value={searchInput}
              onChange={(e) => {
                setSearchInput(e.target.value);
              }}
            />
          </div>
          {search !== '' ? (
            <ul className="pos-results" aria-label={t('pos.customer.results')}>
              {found.length === 0 && !results.isPending ? (
                <li className="muted">{t('pos.customer.noResults')}</li>
              ) : null}
              {found.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="button-link"
                    onClick={() => {
                      onChange(c);
                      setSearchInput('');
                    }}
                  >
                    {c.name} · {c.phone}
                  </button>{' '}
                  <span className="muted small">{formatPoisha(c.balancePoisha)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            className="button-link"
            onClick={() => {
              setCreating(true);
            }}
          >
            {t('pos.customer.new')}
          </button>
        </>
      )}
    </div>
  );
}

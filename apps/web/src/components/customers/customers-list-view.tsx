'use client';

import { customerListResponseSchema, customerSchema, formatPoisha } from '@dokanflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toQueryString } from '@/components/catalog/query-string';
import { Pagination } from '@/components/common/pagination';
import { Field, FormMessage } from '@/components/form/field';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage, fieldErrors } from '@/lib/error-message';
import { parseCreditLimitInput } from './money-input';
import { BalanceText } from './balance-text';
import { customerKey } from './use-customers';

export function CustomersListView() {
  const t = useT();
  const { client, session, can } = useAuth();
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  const query = toQueryString({
    search: search || undefined,
    includeArchived: includeArchived ? 'true' : undefined,
    page,
  });
  const customers = useQuery({
    queryKey: customerKey(session?.tenant.id, 'list', query),
    queryFn: ({ signal }) =>
      client.request('GET', `/customers?${query}`, { schema: customerListResponseSchema, signal }),
    placeholderData: keepPreviousData,
  });

  if (!can('customer:read')) {
    return <FormMessage kind="error">{t('error.forbidden')}</FormMessage>;
  }

  return (
    <div className="stack">
      <div className="row space-between">
        <h1>{t('customers.title')}</h1>
        {can('customer:write') && !creating ? (
          <button
            type="button"
            className="button"
            onClick={() => {
              setCreating(true);
            }}
          >
            {t('customers.new')}
          </button>
        ) : null}
      </div>
      {creating ? (
        <NewCustomerForm
          onDone={() => {
            setCreating(false);
          }}
        />
      ) : null}
      <div className="filters">
        <div className="field">
          <label htmlFor="customers-search">{t('customers.searchLabel')}</label>
          <input
            id="customers-search"
            type="search"
            placeholder={t('customers.searchPlaceholder')}
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
            }}
          />
        </div>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={includeArchived}
            onChange={(e) => {
              setIncludeArchived(e.target.checked);
              setPage(1);
            }}
          />{' '}
          {t('customers.includeArchived')}
        </label>
      </div>

      {customers.isPending ? (
        <p className="muted">{t('common.loading')}</p>
      ) : customers.isError ? (
        <FormMessage kind="error">{errorMessage(customers.error, t)}</FormMessage>
      ) : customers.data.items.length === 0 ? (
        <p className="muted">{t('customers.empty')}</p>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('customers.col.name')}</th>
                  <th scope="col">{t('customers.col.phone')}</th>
                  <th scope="col" className="numeric">
                    {t('customers.col.limit')}
                  </th>
                  <th scope="col" className="numeric">
                    {t('customers.col.balance')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {customers.data.items.map((c) => (
                  <tr key={c.id}>
                    <td>
                      <Link href={`/app/customers/${c.id}`}>{c.name}</Link>{' '}
                      {c.archived ? <span className="badge">{t('customers.archived')}</span> : null}
                    </td>
                    <td>{c.phone}</td>
                    <td className="numeric">
                      {c.creditLimitPoisha === null
                        ? t('customers.noLimit')
                        : formatPoisha(c.creditLimitPoisha)}
                    </td>
                    <td className="numeric">
                      <BalanceText poisha={c.balancePoisha} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pagination
            page={customers.data.page}
            pageSize={customers.data.pageSize}
            total={customers.data.total}
            onPageChange={setPage}
          />
        </>
      )}
    </div>
  );
}

function NewCustomerForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { client, session, can } = useAuth();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [limit, setLimit] = useState('');
  const [limitError, setLimitError] = useState<string | null>(null);

  const create = useMutation({
    mutationFn: (body: object) =>
      client.request('POST', '/customers', { body, schema: customerSchema }),
    onSuccess: async (created) => {
      await queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id) });
      onDone();
      router.push(`/app/customers/${created.id}`);
    },
  });
  const errors = fieldErrors(create.error);

  return (
    <section className="card stack">
      <h2>{t('customers.newTitle')}</h2>
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseCreditLimitInput(limit);
          if (!parsed.ok) {
            setLimitError(t('validation.money'));
            return;
          }
          setLimitError(null);
          create.mutate({
            name,
            phone,
            address: address.trim() === '' ? null : address,
            creditLimitPoisha: parsed.value,
          });
        }}
      >
        <Field
          id="customer-name"
          label={t('customers.field.name')}
          value={name}
          error={translateMessage(t, errors.name)}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <Field
          id="customer-phone"
          label={t('customers.field.phone')}
          inputMode="tel"
          placeholder="01XXXXXXXXX"
          value={phone}
          error={translateMessage(t, errors.phone)}
          onChange={(e) => {
            setPhone(e.target.value);
          }}
        />
        <Field
          id="customer-address"
          label={t('customers.field.address')}
          value={address}
          error={translateMessage(t, errors.address)}
          onChange={(e) => {
            setAddress(e.target.value);
          }}
        />
        {can('customer:credit-limit') ? (
          <Field
            id="customer-limit"
            label={t('customers.field.creditLimit')}
            hint={t('customers.field.creditLimitHint')}
            inputMode="decimal"
            value={limit}
            error={limitError ?? translateMessage(t, errors.creditLimitPoisha)}
            onChange={(e) => {
              setLimit(e.target.value);
            }}
          />
        ) : null}
        {create.isError && Object.keys(errors).length === 0 ? (
          <FormMessage kind="error">{errorMessage(create.error, t)}</FormMessage>
        ) : null}
        <div className="row">
          <button type="submit" className="button" disabled={create.isPending}>
            {t('common.save')}
          </button>
          <button type="button" className="button-link" onClick={onDone}>
            {t('common.cancel')}
          </button>
        </div>
      </form>
    </section>
  );
}

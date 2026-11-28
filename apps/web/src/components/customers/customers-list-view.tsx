'use client';

import { customerListResponseSchema, customerSchema, formatPoisha } from '@dokanflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { toQueryString } from '@/components/catalog/query-string';
import { PlusIcon, SearchIcon, UserPlusIcon, UsersIcon } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { FilterBar, FilterCheckbox, SearchInput } from '@/components/common/filters';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { Pagination } from '@/components/common/pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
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

  const filtered = search !== '' || includeArchived;

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('customers.title')}
        description={
          customers.data ? t('customers.total', { total: customers.data.total }) : undefined
        }
        actions={
          can('customer:write') && !creating ? (
            <Button
              type="button"
              onClick={() => {
                setCreating(true);
              }}
            >
              <PlusIcon aria-hidden />
              {t('customers.new')}
            </Button>
          ) : undefined
        }
      />
      {creating ? (
        <NewCustomerForm
          onDone={() => {
            setCreating(false);
          }}
        />
      ) : null}
      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <FilterBar>
          <SearchInput
            id="customers-search"
            label={t('customers.searchLabel')}
            placeholder={t('customers.searchPlaceholder')}
            className="sm:w-72"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
            }}
          />
          <FilterCheckbox
            label={t('customers.includeArchived')}
            checked={includeArchived}
            onChange={(e) => {
              setIncludeArchived(e.target.checked);
              setPage(1);
            }}
          />
        </FilterBar>

        {customers.isPending ? (
          <ListSkeleton rows={8} />
        ) : customers.isError ? (
          <div className="p-4">
            <FormMessage kind="error">{errorMessage(customers.error, t)}</FormMessage>
          </div>
        ) : customers.data.items.length === 0 ? (
          <EmptyState icon={filtered ? SearchIcon : UsersIcon} title={t('customers.empty')} />
        ) : (
          <>
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="pl-4">
                    {t('customers.col.name')}
                  </TableHead>
                  <TableHead scope="col" className="hidden sm:table-cell">
                    {t('customers.col.phone')}
                  </TableHead>
                  <TableHead scope="col" className="hidden text-right md:table-cell">
                    {t('customers.col.limit')}
                  </TableHead>
                  <TableHead scope="col" className="pr-4 text-right">
                    {t('customers.col.balance')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {customers.data.items.map((c) => (
                  <TableRow key={c.id} className="group">
                    <TableCell className="py-3 pl-4">
                      <span className="flex items-center gap-3">
                        <span
                          aria-hidden
                          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
                        >
                          {c.name
                            .split(/\s+/)
                            .slice(0, 2)
                            .map((part) => part[0]?.toUpperCase() ?? '')
                            .join('')}
                        </span>
                        <span className="min-w-0">
                          <Link
                            href={`/app/customers/${c.id}`}
                            className="rounded-sm font-medium underline-offset-4 outline-none group-hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {c.name}
                          </Link>{' '}
                          {c.archived ? (
                            <Badge variant="muted">{t('customers.archived')}</Badge>
                          ) : null}
                          <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
                            {c.phone}
                          </span>
                        </span>
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">
                      {c.phone}
                    </TableCell>
                    <TableCell className="hidden text-right text-muted-foreground tabular-nums md:table-cell">
                      {c.creditLimitPoisha === null
                        ? t('customers.noLimit')
                        : formatPoisha(c.creditLimitPoisha)}
                    </TableCell>
                    <TableCell className="pr-4 text-right">
                      <BalanceText poisha={c.balancePoisha} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination
              page={customers.data.page}
              pageSize={customers.data.pageSize}
              total={customers.data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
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
    <Section
      id="new-customer"
      title={
        <span className="flex items-center gap-2">
          <UserPlusIcon className="size-4 text-primary" aria-hidden />
          {t('customers.newTitle')}
        </span>
      }
      className="animate-in duration-200 fade-in-0 slide-in-from-top-1"
    >
      <form
        className="grid gap-4 sm:grid-cols-2"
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
          <FormMessage kind="error" className="sm:col-span-2">
            {errorMessage(create.error, t)}
          </FormMessage>
        ) : null}
        <div className="flex gap-2 sm:col-span-2">
          <Button type="submit" disabled={create.isPending}>
            {t('common.save')}
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            {t('common.cancel')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

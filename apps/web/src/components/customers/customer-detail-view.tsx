'use client';

import {
  collectDueResponseSchema,
  type Customer,
  customerSchema,
  formatPoisha,
  IDEMPOTENCY_HEADER,
  ledgerListResponseSchema,
  MIN_ONLINE_PAYMENT_POISHA,
  parseTakaToPoisha,
  paymentIntentListResponseSchema,
  paymentIntentSchema,
} from '@dokanflow/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/components/catalog/format';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  FileTextIcon,
  HandCoinsIcon,
  LinkIcon,
  MapPinIcon,
  PencilIcon,
  PhoneIcon,
  ShieldCheckIcon,
  WalletIcon,
} from 'lucide-react';
import { ListSkeleton, PageSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { Pagination } from '@/components/common/pagination';
import { StatCard } from '@/components/common/stat-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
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
import { BalanceText } from './balance-text';
import { LedgerTable } from './ledger-table';
import { parseCreditLimitInput, poishaToInput } from './money-input';
import { customerKey, useCustomer } from './use-customers';
import { isNotFound } from '@/components/sales/use-sale';

type Message = { kind: 'error' | 'success'; text: string } | null;

export function CustomerDetailView({ customerId }: { customerId: string }) {
  const t = useT();
  const { can } = useAuth();
  const customer = useCustomer(customerId);
  const [message, setMessage] = useState<Message>(null);

  if (customer.isPending) return <PageSkeleton />;
  if (customer.isError) {
    return (
      <div className="space-y-4">
        <PageHeader
          title={t('customers.title')}
          back={{ href: '/app/customers', label: t('common.back') }}
        />
        <FormMessage kind="error">
          {isNotFound(customer.error) ? t('customers.notFound') : errorMessage(customer.error, t)}
        </FormMessage>
      </div>
    );
  }
  const c = customer.data;

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/app/customers', label: t('customers.title') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {c.name}
            {c.archived ? <Badge variant="muted">{t('customers.archived')}</Badge> : null}
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 tabular-nums">
              <PhoneIcon className="size-3.5" aria-hidden />
              {c.phone}
            </span>
            {c.address ? (
              <span className="inline-flex items-center gap-1.5">
                <MapPinIcon className="size-3.5" aria-hidden />
                {c.address}
              </span>
            ) : null}
          </span>
        }
        actions={
          <Button asChild variant="outline">
            <Link href={`/app/customers/${c.id}/statement`}>
              <FileTextIcon aria-hidden />
              {t('customers.statement')}
            </Link>
          </Button>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2">
        <StatCard
          icon={WalletIcon}
          label={t('customers.balance')}
          tone={c.balancePoisha > 0 ? 'warning' : 'success'}
          value={<BalanceText poisha={c.balancePoisha} className="text-2xl" />}
          testId="customer-balance"
        />
        <StatCard
          icon={ShieldCheckIcon}
          label={t('customers.field.creditLimit')}
          value={
            c.creditLimitPoisha === null
              ? t('customers.noLimit')
              : formatPoisha(c.creditLimitPoisha)
          }
        />
      </div>
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Section
          id="ledger"
          title={t('customers.ledger')}
          className="p-0 sm:p-0 [&>div:first-child]:px-5 [&>div:first-child]:pt-5"
        >
          <CustomerLedger customerId={c.id} />
        </Section>
        <div className="space-y-6">
          {can('due:collect') && c.balancePoisha > 0 ? (
            <CollectForm customer={c} onMessage={setMessage} />
          ) : null}
          {can('due:collect') ? <PaymentLinks customer={c} /> : null}
          {can('customer:write') ? <EditCustomer customer={c} onMessage={setMessage} /> : null}
        </div>
      </div>
    </div>
  );
}

function newKey(): string {
  return `due-${crypto.randomUUID().replace(/-/g, '')}`;
}

function CollectForm({
  customer,
  onMessage,
}: {
  customer: Customer;
  onMessage: (message: Message) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session } = useAuth();
  const [method, setMethod] = useState<'cash' | 'card' | 'mobile_wallet'>('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);
  // One key per payment: a double-click or a retry after a network error reuses it,
  // so the server records the payment once. A new key after each success.
  const [key, setKey] = useState(newKey);

  const collect = useMutation({
    mutationFn: (body: object) =>
      client.request('POST', `/customers/${customer.id}/payments`, {
        body,
        schema: collectDueResponseSchema,
        headers: { [IDEMPOTENCY_HEADER]: key },
      }),
    onSuccess: async (result) => {
      onMessage({
        kind: 'success',
        text: t('customers.collect.done', {
          amount: formatPoisha(result.payment.amountPoisha),
          balance: formatPoisha(result.balancePoisha),
        }),
      });
      setAmount('');
      setReference('');
      setKey(newKey());
      await queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id) });
    },
    onError: (e) => {
      onMessage({ kind: 'error', text: errorMessage(e, t) });
    },
  });
  const errors = fieldErrors(collect.error);

  return (
    <Section
      id="collect"
      title={
        <span className="flex items-center gap-2">
          <HandCoinsIcon className="size-4 text-primary" aria-hidden />
          {t('customers.collect.title')}
        </span>
      }
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const poisha = parseTakaToPoisha(amount);
          if (poisha === null || poisha <= 0) {
            setAmountError(t('validation.money'));
            return;
          }
          if (poisha > customer.balancePoisha) {
            setAmountError(
              t('customers.collect.tooMuch', { balance: formatPoisha(customer.balancePoisha) }),
            );
            return;
          }
          setAmountError(null);
          onMessage(null);
          collect.mutate({
            method,
            amountPoisha: poisha,
            reference: method === 'cash' ? null : reference,
          });
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="collect-method">{t('customers.collect.method')}</Label>
          <NativeSelect
            id="collect-method"
            className="[&_select]:h-10"
            value={method}
            onChange={(e) => {
              const value = e.target.value;
              if (value === 'cash' || value === 'card' || value === 'mobile_wallet') {
                setMethod(value);
              }
            }}
          >
            <option value="cash">{t('sale.method.cash')}</option>
            <option value="card">{t('sale.method.card')}</option>
            <option value="mobile_wallet">{t('sale.method.mobile_wallet')}</option>
          </NativeSelect>
        </div>
        <Field
          id="collect-amount"
          label={t('customers.collect.amount')}
          inputMode="decimal"
          value={amount}
          hint={t('customers.collect.amountHint', {
            balance: formatPoisha(customer.balancePoisha),
          })}
          error={amountError ?? translateMessage(t, errors.amountPoisha)}
          onChange={(e) => {
            setAmount(e.target.value);
          }}
        />
        {method !== 'cash' ? (
          <Field
            id="collect-reference"
            label={t('customers.collect.reference')}
            value={reference}
            error={translateMessage(t, errors.reference)}
            onChange={(e) => {
              setReference(e.target.value);
            }}
          />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={collect.isPending}>
            {t('customers.collect.submit')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setAmount(poishaToInput(customer.balancePoisha));
            }}
          >
            {t('customers.collect.full')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

function PaymentLinks({ customer }: { customer: Customer }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session } = useAuth();
  const [amount, setAmount] = useState('');
  const [amountError, setAmountError] = useState<string | null>(null);

  const links = useQuery({
    queryKey: customerKey(session?.tenant.id, 'payment-links', customer.id),
    queryFn: ({ signal }) =>
      client.request('GET', `/customers/${customer.id}/payment-links`, {
        schema: paymentIntentListResponseSchema,
        signal,
      }),
    // A payer may be paying right now; keep the status fresh while a link is open.
    refetchInterval: (query) =>
      query.state.data?.items.some((i) => i.status === 'pending') ? 5_000 : false,
  });
  const create = useMutation({
    mutationFn: (amountPoisha: number) =>
      client.request('POST', `/customers/${customer.id}/payment-links`, {
        body: { amountPoisha },
        schema: paymentIntentSchema,
      }),
    onSuccess: async () => {
      setAmount('');
      await queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id) });
    },
  });
  // When a payment comes in, refresh the balance and ledger.
  const succeeded = links.data?.items.filter((i) => i.status === 'succeeded').length ?? 0;
  useEffect(() => {
    if (succeeded === 0) return;
    void queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id, 'detail') });
    void queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id, 'ledger') });
  }, [succeeded, queryClient, session?.tenant.id]);

  // This installation has online payments turned off, and never had any for this customer.
  if (links.data && !links.data.available && links.data.items.length === 0) return null;

  return (
    <Section
      id="online"
      title={
        <span className="flex items-center gap-2">
          <LinkIcon className="size-4 text-primary" aria-hidden />
          {t('customers.online.title')}
        </span>
      }
      description={t('customers.online.hint')}
    >
      {links.data?.available && customer.balancePoisha >= MIN_ONLINE_PAYMENT_POISHA ? (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const poisha = parseTakaToPoisha(amount);
            if (poisha === null || poisha < MIN_ONLINE_PAYMENT_POISHA) {
              setAmountError(
                t('customers.online.min', { amount: formatPoisha(MIN_ONLINE_PAYMENT_POISHA) }),
              );
              return;
            }
            if (poisha > customer.balancePoisha) {
              setAmountError(
                t('customers.collect.tooMuch', { balance: formatPoisha(customer.balancePoisha) }),
              );
              return;
            }
            setAmountError(null);
            create.mutate(poisha);
          }}
        >
          <Field
            id="link-amount"
            label={t('customers.online.amount')}
            inputMode="decimal"
            value={amount}
            error={amountError ?? undefined}
            onChange={(e) => {
              setAmount(e.target.value);
            }}
          />
          {create.isError ? (
            <FormMessage kind="error">{errorMessage(create.error, t)}</FormMessage>
          ) : null}
          <Button type="submit" variant="outline" disabled={create.isPending}>
            {t('customers.online.create')}
          </Button>
        </form>
      ) : null}
      {links.data && links.data.items.length > 0 ? (
        <div className="mt-4 overflow-hidden rounded-lg border">
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow className="hover:bg-transparent">
                <TableHead scope="col" className="pl-3">
                  {t('customers.online.col.created')}
                </TableHead>
                <TableHead scope="col" className="text-right">
                  {t('customers.online.col.amount')}
                </TableHead>
                <TableHead scope="col">{t('customers.online.col.status')}</TableHead>
                <TableHead scope="col" className="pr-3">
                  {t('customers.online.col.link')}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {links.data.items.map((link) => (
                <TableRow key={link.id}>
                  <TableCell className="pl-3 text-xs whitespace-normal text-muted-foreground">
                    {formatDateTime(link.createdAt)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatPoisha(link.amountPoisha)}
                  </TableCell>
                  <TableCell data-testid="link-status">
                    <Badge
                      variant={
                        link.status === 'succeeded'
                          ? 'success'
                          : link.status === 'pending'
                            ? 'warning'
                            : 'muted'
                      }
                    >
                      {t(`customers.online.status.${link.status}`)}
                    </Badge>
                  </TableCell>
                  <TableCell className="pr-3">
                    {link.status === 'pending' ? (
                      <a
                        href={link.gatewayUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        {t('customers.online.open')}
                      </a>
                    ) : (
                      '—'
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      ) : null}
    </Section>
  );
}

function CustomerLedger({ customerId }: { customerId: string }) {
  const t = useT();
  const { client, session } = useAuth();
  const [page, setPage] = useState(1);
  const ledger = useQuery({
    queryKey: customerKey(session?.tenant.id, 'ledger', customerId, page),
    queryFn: ({ signal }) =>
      client.request('GET', `/customers/${customerId}/ledger?page=${String(page)}`, {
        schema: ledgerListResponseSchema,
        signal,
      }),
    placeholderData: keepPreviousData,
  });
  if (ledger.isPending) return <ListSkeleton rows={5} />;
  if (ledger.isError) {
    return (
      <div className="p-4">
        <FormMessage kind="error">{errorMessage(ledger.error, t)}</FormMessage>
      </div>
    );
  }
  if (ledger.data.items.length === 0) {
    return <p className="px-5 pb-6 text-sm text-muted-foreground">{t('customers.ledgerEmpty')}</p>;
  }
  return (
    <>
      <LedgerTable entries={ledger.data.items} />
      <Pagination
        page={ledger.data.page}
        pageSize={ledger.data.pageSize}
        total={ledger.data.total}
        onPageChange={setPage}
      />
    </>
  );
}

function EditCustomer({
  customer,
  onMessage,
}: {
  customer: Customer;
  onMessage: (message: Message) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session, can } = useAuth();
  const [name, setName] = useState(customer.name);
  const [phone, setPhone] = useState(customer.phone);
  const [address, setAddress] = useState(customer.address ?? '');
  const [limit, setLimit] = useState(poishaToInput(customer.creditLimitPoisha));
  const [limitError, setLimitError] = useState<string | null>(null);

  const update = useMutation({
    mutationFn: (body: object) =>
      client.request('PATCH', `/customers/${customer.id}`, { body, schema: customerSchema }),
    onSuccess: async (_, body) => {
      onMessage({
        kind: 'success',
        text:
          'archived' in body
            ? t(customer.archived ? 'customers.restored' : 'customers.archivedDone')
            : t('customers.saved'),
      });
      await queryClient.invalidateQueries({ queryKey: customerKey(session?.tenant.id) });
    },
    onError: (e) => {
      onMessage({ kind: 'error', text: errorMessage(e, t) });
    },
  });
  const errors = fieldErrors(update.error);

  return (
    <Section
      id="edit-customer"
      title={
        <span className="flex items-center gap-2">
          <PencilIcon className="size-4 text-muted-foreground" aria-hidden />
          {t('customers.edit')}
        </span>
      }
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const body: Record<string, unknown> = {
            name,
            phone,
            address: address.trim() === '' ? null : address,
          };
          if (can('customer:credit-limit')) {
            const parsed = parseCreditLimitInput(limit);
            if (!parsed.ok) {
              setLimitError(t('validation.money'));
              return;
            }
            body.creditLimitPoisha = parsed.value;
          }
          setLimitError(null);
          onMessage(null);
          update.mutate(body);
        }}
      >
        <Field
          id="edit-name"
          label={t('customers.field.name')}
          value={name}
          error={translateMessage(t, errors.name)}
          onChange={(e) => {
            setName(e.target.value);
          }}
        />
        <Field
          id="edit-phone"
          label={t('customers.field.phone')}
          value={phone}
          error={translateMessage(t, errors.phone)}
          onChange={(e) => {
            setPhone(e.target.value);
          }}
        />
        <Field
          id="edit-address"
          label={t('customers.field.address')}
          value={address}
          error={translateMessage(t, errors.address)}
          onChange={(e) => {
            setAddress(e.target.value);
          }}
        />
        {can('customer:credit-limit') ? (
          <Field
            id="edit-limit"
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
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={update.isPending}>
            {t('common.save')}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={update.isPending}
            onClick={() => {
              onMessage(null);
              update.mutate({ archived: !customer.archived });
            }}
          >
            {customer.archived ? <ArchiveRestoreIcon aria-hidden /> : <ArchiveIcon aria-hidden />}
            {customer.archived ? t('customers.restore') : t('customers.archive')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

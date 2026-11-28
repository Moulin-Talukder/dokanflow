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
import { Pagination } from '@/components/common/pagination';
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

  if (customer.isPending) return <p className="muted">{t('common.loading')}</p>;
  if (customer.isError) {
    return (
      <div className="stack">
        <FormMessage kind="error">
          {isNotFound(customer.error) ? t('customers.notFound') : errorMessage(customer.error, t)}
        </FormMessage>
        <Link href="/app/customers">{t('common.back')}</Link>
      </div>
    );
  }
  const c = customer.data;

  return (
    <div className="stack narrow-wide">
      <p>
        <Link href="/app/customers">{t('common.back')}</Link>
      </p>
      <div className="row space-between">
        <h1>
          {c.name} {c.archived ? <span className="badge">{t('customers.archived')}</span> : null}
        </h1>
        <Link className="button" href={`/app/customers/${c.id}/statement`}>
          {t('customers.statement')}
        </Link>
      </div>
      <p className="muted">
        {c.phone}
        {c.address ? ` · ${c.address}` : ''}
      </p>
      <dl className="totals">
        <dt className="grand">{t('customers.balance')}</dt>
        <dd className="grand" data-testid="customer-balance">
          <BalanceText poisha={c.balancePoisha} />
        </dd>
        <dt>{t('customers.field.creditLimit')}</dt>
        <dd>
          {c.creditLimitPoisha === null
            ? t('customers.noLimit')
            : formatPoisha(c.creditLimitPoisha)}
        </dd>
      </dl>
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      {can('due:collect') && c.balancePoisha > 0 ? (
        <CollectForm customer={c} onMessage={setMessage} />
      ) : null}
      {can('due:collect') ? <PaymentLinks customer={c} /> : null}
      <section className="card stack">
        <h2>{t('customers.ledger')}</h2>
        <CustomerLedger customerId={c.id} />
      </section>
      {can('customer:write') ? <EditCustomer customer={c} onMessage={setMessage} /> : null}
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
    <section className="card stack">
      <h2>{t('customers.collect.title')}</h2>
      <form
        className="stack"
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
        <div className="field">
          <label htmlFor="collect-method">{t('customers.collect.method')}</label>
          <select
            id="collect-method"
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
          </select>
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
        <div className="row">
          <button type="submit" className="button" disabled={collect.isPending}>
            {t('customers.collect.submit')}
          </button>
          <button
            type="button"
            className="button-link"
            onClick={() => {
              setAmount(poishaToInput(customer.balancePoisha));
            }}
          >
            {t('customers.collect.full')}
          </button>
        </div>
      </form>
    </section>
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

  return (
    <section className="card stack">
      <h2>{t('customers.online.title')}</h2>
      <p className="muted">{t('customers.online.hint')}</p>
      {customer.balancePoisha >= MIN_ONLINE_PAYMENT_POISHA ? (
        <form
          className="stack"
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
          <button type="submit" className="button" disabled={create.isPending}>
            {t('customers.online.create')}
          </button>
        </form>
      ) : null}
      {links.data && links.data.items.length > 0 ? (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th scope="col">{t('customers.online.col.created')}</th>
                <th scope="col" className="numeric">
                  {t('customers.online.col.amount')}
                </th>
                <th scope="col">{t('customers.online.col.status')}</th>
                <th scope="col">{t('customers.online.col.link')}</th>
              </tr>
            </thead>
            <tbody>
              {links.data.items.map((link) => (
                <tr key={link.id}>
                  <td>{formatDateTime(link.createdAt)}</td>
                  <td className="numeric">{formatPoisha(link.amountPoisha)}</td>
                  <td data-testid="link-status">{t(`customers.online.status.${link.status}`)}</td>
                  <td>
                    {link.status === 'pending' ? (
                      <a href={link.gatewayUrl} target="_blank" rel="noopener noreferrer">
                        {t('customers.online.open')}
                      </a>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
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
  if (ledger.isPending) return <p className="muted">{t('common.loading')}</p>;
  if (ledger.isError)
    return <FormMessage kind="error">{errorMessage(ledger.error, t)}</FormMessage>;
  if (ledger.data.items.length === 0) return <p className="muted">{t('customers.ledgerEmpty')}</p>;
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
    <section className="card stack">
      <h2>{t('customers.edit')}</h2>
      <form
        className="stack"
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
        <div className="row">
          <button type="submit" className="button" disabled={update.isPending}>
            {t('common.save')}
          </button>
          <button
            type="button"
            className="button-link"
            disabled={update.isPending}
            onClick={() => {
              onMessage(null);
              update.mutate({ archived: !customer.archived });
            }}
          >
            {customer.archived ? t('customers.restore') : t('customers.archive')}
          </button>
        </div>
      </form>
    </section>
  );
}

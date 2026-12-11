'use client';

import { type VoidSaleRequest, voidSaleRequestSchema, saleSchema } from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { formatDateTime } from '@/components/catalog/format';
import { catalogKey } from '@/components/catalog/use-catalog';
import { BanIcon, PrinterIcon, UserRoundIcon } from 'lucide-react';
import { PageSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { Field, FormMessage } from '@/components/form/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { DownloadPdfButton } from './download-pdf-button';
import { SaleLines } from './sale-lines';
import { isNotFound, useSale } from './use-sale';

type Message = { kind: 'error' | 'success'; text: string } | null;

export function SaleDetailView({ saleId }: { saleId: string }) {
  const t = useT();
  const sale = useSale(saleId);
  const { can } = useAuth();
  // Kept here, not in the form: a successful void unmounts the form.
  const [voidMessage, setVoidMessage] = useState<Message>(null);

  if (sale.isPending) return <PageSkeleton />;
  if (sale.isError) {
    return (
      <div className="space-y-4">
        <PageHeader
          title={t('sales.title')}
          back={{ href: '/app/sales', label: t('common.back') }}
        />
        <FormMessage kind="error">
          {isNotFound(sale.error) ? t('sale.notFound') : errorMessage(sale.error, t)}
        </FormMessage>
      </div>
    );
  }
  const s = sale.data;

  return (
    <div className="max-w-4xl space-y-5">
      <PageHeader
        back={{ href: '/app/sales', label: t('sales.title') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="font-mono">{s.invoiceNumber}</span>
            {s.status === 'voided' ? (
              <Badge variant="danger">{t('sales.status.voided')}</Badge>
            ) : (
              <Badge variant="success">{t('sales.status.completed')}</Badge>
            )}
          </span>
        }
        description={
          <>
            {formatDateTime(s.createdAt)} · {t('sale.cashier', { name: s.cashier.name })}
          </>
        }
        actions={
          <>
            <DownloadPdfButton saleId={s.id} format="a4" />
            <DownloadPdfButton saleId={s.id} format="receipt" />
            <Button asChild>
              <Link href={`/app/sales/${s.id}/invoice`}>
                <PrinterIcon aria-hidden />
                {t('pos.printInvoice')}
              </Link>
            </Button>
          </>
        }
      />
      {voidMessage ? <FormMessage kind={voidMessage.kind}>{voidMessage.text}</FormMessage> : null}
      {s.customer ? (
        <p className="flex items-center gap-2 text-sm">
          <UserRoundIcon className="size-4 text-muted-foreground" aria-hidden />
          {t('sale.customer')}:{' '}
          {can('customer:read') ? (
            <Link
              href={`/app/customers/${s.customer.id}`}
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              {s.customer.name}
            </Link>
          ) : (
            s.customer.name
          )}
        </p>
      ) : null}
      {s.creditOverride ? (
        <p
          className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm"
          role="status"
        >
          {t('sale.creditOverride', {
            name: s.creditOverride.by.name,
            reason: s.creditOverride.reason,
          })}
        </p>
      ) : null}
      {s.void ? (
        <p
          className="rounded-lg border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-sm"
          role="status"
        >
          {t('sale.voidedNotice', {
            date: formatDateTime(s.void.at),
            name: s.void.by.name,
            reason: s.void.reason,
          })}
        </p>
      ) : null}
      <Section>
        <SaleLines sale={s} />
      </Section>
      {s.status === 'completed' && can('sale:void') ? (
        <VoidForm saleId={s.id} due={s.duePoisha} onMessage={setVoidMessage} />
      ) : null}
    </div>
  );
}

function VoidForm({
  saleId,
  due,
  onMessage,
}: {
  saleId: string;
  due: number;
  onMessage: (message: Message) => void;
}) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session } = useAuth();
  const form = useForm<VoidSaleRequest>({
    resolver: zodResolver(voidSaleRequestSchema),
    defaultValues: { reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (body: VoidSaleRequest) =>
      client.request('POST', `/sales/${saleId}/void`, { body, schema: saleSchema }),
    onSuccess: async () => {
      onMessage({ kind: 'success', text: t('sale.void.done') });
      await queryClient.invalidateQueries({ queryKey: catalogKey(session?.tenant.id) });
    },
    onError: (e) => {
      onMessage({
        kind: 'error',
        text: errorMessage(e, t, {}, { ALREADY_VOIDED: 'sale.void.already' }),
      });
    },
  });

  return (
    <Section
      id="void-sale"
      title={
        <span className="flex items-center gap-2">
          <BanIcon className="size-4 text-destructive" aria-hidden />
          {t('sale.void.title')}
        </span>
      }
      description={
        <>
          <span className="block">{t('sale.void.hint')}</span>
          {due > 0 ? <span className="mt-1 block">{t('sale.void.dueHint')}</span> : null}
        </>
      }
      className="border-destructive/25"
    >
      <form
        className="flex flex-col gap-3 sm:flex-row sm:items-start"
        noValidate
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            onMessage(null);
            mutation.mutate(values);
          })(event)
        }
      >
        <Field
          id="void-reason"
          label={t('sale.void.reason')}
          wrapperClassName="flex-1"
          error={translateMessage(t, form.formState.errors.reason?.message)}
          {...form.register('reason')}
        />
        <Button
          type="submit"
          variant="destructive"
          className="h-10 sm:mt-[1.375rem]"
          disabled={mutation.isPending}
        >
          {t('sale.void.submit')}
        </Button>
      </form>
    </Section>
  );
}

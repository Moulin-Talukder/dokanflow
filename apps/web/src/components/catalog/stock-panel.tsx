'use client';

import {
  formatDisplayQuantity,
  IDEMPOTENCY_HEADER,
  parseDisplayQuantity,
  type Product,
  stockChangeResponseSchema,
  stockMovementListResponseSchema,
} from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { HistoryIcon, MinusCircleIcon, PlusCircleIcon } from 'lucide-react';
import { ListSkeleton } from '@/components/common/loading';
import { Section } from '@/components/common/page-header';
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
import { errorMessage } from '@/lib/error-message';
import { formatDateTime, formatQuantity, formatSignedQuantity } from './format';
import { catalogKey } from './use-catalog';
import { cn } from '@/lib/utils';

type Message = { kind: 'error' | 'success'; text: string } | null;

function signedDisplayQuantity(delta: number, unit: Product['unit']): string {
  return `${delta > 0 ? '+' : ''}${formatDisplayQuantity(delta, unit)}`;
}

function useInvalidateCatalog() {
  const queryClient = useQueryClient();
  const { session } = useAuth();
  // Products list, this product and its history all change with the stock.
  return () => queryClient.invalidateQueries({ queryKey: catalogKey(session?.tenant.id) });
}

export function StockPanel({ product }: { product: Product }) {
  const t = useT();
  const { can } = useAuth();
  const unitLabel = t(`unit.${product.unit}.short`);
  const editable = can('stock:write') && !product.archived;

  return (
    <Section
      id="stock"
      title={t('stock.title')}
      description={t('stock.current', {
        quantity: formatDisplayQuantity(product.stockQuantity, product.unit),
        unit: unitLabel,
      })}
    >
      <div className="space-y-5">
        {product.isLowStock && product.lowStockThreshold !== null ? (
          <p
            className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm"
            role="status"
          >
            {t('stock.lowNotice', {
              threshold: formatDisplayQuantity(product.lowStockThreshold, product.unit),
              unit: unitLabel,
            })}
          </p>
        ) : null}
        {product.archived ? (
          <p className="text-sm text-muted-foreground">{t('product.archivedNotice')}</p>
        ) : null}
        {editable ? (
          <div className="grid items-start gap-4 md:grid-cols-2">
            <StockInForm product={product} />
            <AdjustForm product={product} />
          </div>
        ) : null}
        <MovementHistory product={product} />
      </div>
    </Section>
  );
}

function StockInForm({ product }: { product: Product }) {
  const t = useT();
  const { client } = useAuth();
  const invalidate = useInvalidateCatalog();
  const [message, setMessage] = useState<Message>(null);
  const unitLabel = t(`unit.${product.unit}.short`);
  const schema = useMemo(
    () =>
      z
        .object({ quantity: z.string(), note: z.string().max(200, 'validation.tooLong') })
        .transform((v, ctx) => {
          const quantity = parseDisplayQuantity(v.quantity, product.unit);
          if (quantity === null || quantity <= 0) {
            ctx.addIssue({
              code: 'custom',
              path: ['quantity'],
              message: 'validation.quantityPositive',
            });
          }
          return { quantity: quantity ?? 0, ...(v.note.trim() ? { note: v.note.trim() } : {}) };
        }),
    [product.unit],
  );
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { quantity: '', note: '' },
  });
  const mutation = useMutation({
    mutationFn: (body: z.output<typeof schema>) =>
      client.request('POST', `/products/${product.id}/stock/in`, {
        body,
        schema: stockChangeResponseSchema,
        // One key per submission: the server applies it once even if the request is retried.
        headers: { [IDEMPOTENCY_HEADER]: crypto.randomUUID() },
      }),
    onSuccess: async (result) => {
      setMessage({
        kind: 'success',
        text: t('stock.in.done', {
          quantity: formatDisplayQuantity(result.movement.quantityDelta, product.unit),
          unit: unitLabel,
        }),
      });
      form.reset();
      await invalidate();
    },
    onError: (e) => {
      setMessage({ kind: 'error', text: errorMessage(e, t) });
    },
  });

  return (
    <form
      className="space-y-4 rounded-lg border bg-muted/30 p-4"
      noValidate
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setMessage(null);
          mutation.mutate(values);
        })(event)
      }
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <PlusCircleIcon className="size-4 text-success" aria-hidden />
        {t('stock.in.title')}
      </h3>
      <Field
        id="stock-in-quantity"
        label={t('stock.in.quantity', { unit: unitLabel })}
        inputMode="decimal"
        error={translateMessage(t, form.formState.errors.quantity?.message)}
        {...form.register('quantity')}
      />
      <Field
        id="stock-in-note"
        label={t('stock.in.note')}
        error={translateMessage(t, form.formState.errors.note?.message)}
        {...form.register('note')}
      />
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      <Button type="submit" disabled={mutation.isPending}>
        {t('stock.in.submit')}
      </Button>
    </form>
  );
}

function AdjustForm({ product }: { product: Product }) {
  const t = useT();
  const { client } = useAuth();
  const invalidate = useInvalidateCatalog();
  const [message, setMessage] = useState<Message>(null);
  const unitLabel = t(`unit.${product.unit}.short`);
  const schema = useMemo(
    () =>
      z.object({ delta: z.string(), reason: z.string() }).transform((v, ctx) => {
        const delta = parseDisplayQuantity(v.delta, product.unit, { signed: true });
        if (delta === null || delta === 0) {
          ctx.addIssue({ code: 'custom', path: ['delta'], message: 'validation.signedQuantity' });
        }
        if (v.reason.trim().length < 3) {
          ctx.addIssue({ code: 'custom', path: ['reason'], message: 'validation.reasonRequired' });
        }
        return { delta: delta ?? 0, reason: v.reason.trim() };
      }),
    [product.unit],
  );
  const form = useForm<z.input<typeof schema>, unknown, z.output<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: { delta: '', reason: '' },
  });
  const mutation = useMutation({
    mutationFn: (body: z.output<typeof schema>) =>
      client.request('POST', `/products/${product.id}/stock/adjustments`, {
        body,
        schema: stockChangeResponseSchema,
        headers: { [IDEMPOTENCY_HEADER]: crypto.randomUUID() },
      }),
    onSuccess: async (result) => {
      setMessage({
        kind: 'success',
        text: t('stock.adjust.done', {
          delta: signedDisplayQuantity(result.movement.quantityDelta, product.unit),
          unit: unitLabel,
        }),
      });
      form.reset();
      await invalidate();
    },
    onError: (e) => {
      setMessage({
        kind: 'error',
        text: errorMessage(e, t, {}, { INSUFFICIENT_STOCK: 'stock.insufficient' }),
      });
    },
  });

  return (
    <form
      className="space-y-4 rounded-lg border bg-muted/30 p-4"
      noValidate
      onSubmit={(event) =>
        void form.handleSubmit((values) => {
          setMessage(null);
          mutation.mutate(values);
        })(event)
      }
    >
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <MinusCircleIcon className="size-4 text-warning-foreground" aria-hidden />
        {t('stock.adjust.title')}
      </h3>
      <Field
        id="stock-adjust-delta"
        label={t('stock.adjust.delta', { unit: unitLabel })}
        inputMode="decimal"
        error={translateMessage(t, form.formState.errors.delta?.message)}
        {...form.register('delta')}
      />
      <Field
        id="stock-adjust-reason"
        label={t('stock.adjust.reason')}
        hint={t('stock.adjust.reasonHint')}
        error={translateMessage(t, form.formState.errors.reason?.message)}
        {...form.register('reason')}
      />
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      <Button type="submit" variant="outline" className="bg-card" disabled={mutation.isPending}>
        {t('stock.adjust.submit')}
      </Button>
    </form>
  );
}

function MovementHistory({ product }: { product: Product }) {
  const t = useT();
  const { client, session } = useAuth();
  const [page, setPage] = useState(1);
  const history = useQuery({
    queryKey: catalogKey(session?.tenant.id, 'movements', product.id, page),
    queryFn: ({ signal }) =>
      client.request(
        'GET',
        `/products/${product.id}/stock/movements?page=${String(page)}&pageSize=10`,
        {
          schema: stockMovementListResponseSchema,
          signal,
        },
      ),
  });

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <HistoryIcon className="size-4 text-muted-foreground" aria-hidden />
        {t('stock.history.title')}
      </h3>
      <div className="overflow-hidden rounded-lg border">
        {history.isPending ? (
          <ListSkeleton rows={4} />
        ) : history.isError ? (
          <div className="p-4">
            <FormMessage kind="error">{errorMessage(history.error, t)}</FormMessage>
          </div>
        ) : history.data.items.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            {t('stock.history.empty')}
          </p>
        ) : (
          <>
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="pl-4">
                    {t('stock.history.when')}
                  </TableHead>
                  <TableHead scope="col">{t('stock.history.type')}</TableHead>
                  <TableHead scope="col" className="text-right">
                    {t('stock.history.change')}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t('stock.history.after')}
                  </TableHead>
                  <TableHead scope="col" className="hidden md:table-cell">
                    {t('stock.history.by')}
                  </TableHead>
                  <TableHead scope="col" className="hidden pr-4 lg:table-cell">
                    {t('stock.history.reason')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {history.data.items.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell className="pl-4 text-muted-foreground tabular-nums">
                      {formatDateTime(m.createdAt)}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{t(`stock.type.${m.type}`)}</Badge>
                    </TableCell>
                    <TableCell
                      className={cn(
                        'text-right font-medium tabular-nums',
                        m.quantityDelta > 0 ? 'text-success' : 'text-destructive',
                      )}
                    >
                      {formatSignedQuantity(t, m.quantityDelta, product.unit)}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {formatQuantity(t, m.quantityAfter, product.unit)}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{m.actor.name}</TableCell>
                    <TableCell className="hidden max-w-56 truncate pr-4 text-muted-foreground lg:table-cell">
                      {m.reason ?? ''}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination
              page={history.data.page}
              pageSize={history.data.pageSize}
              total={history.data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}

'use client';

import { formatPoisha, productSchema } from '@dokanflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  BarcodeIcon,
  PackageIcon,
  TagIcon,
  WalletIcon,
} from 'lucide-react';
import { PageSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { StatCard } from '@/components/common/stat-card';
import { FormMessage } from '@/components/form/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { ApiRequestError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { formatQuantity } from './format';
import { ProductForm } from './product-form';
import { StockBadge } from './stock-badge';
import { StockPanel } from './stock-panel';
import { catalogKey } from './use-catalog';

export function ProductDetailView({ productId }: { productId: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session, can } = useAuth();
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const product = useQuery({
    queryKey: catalogKey(session?.tenant.id, 'product', productId),
    queryFn: ({ signal }) =>
      client.request('GET', `/products/${productId}`, { schema: productSchema, signal }),
    retry: (count, error) =>
      !(error instanceof ApiRequestError && [400, 404].includes(error.status)) && count < 1,
  });
  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: catalogKey(session?.tenant.id) });
  const archive = useMutation({
    mutationFn: (archived: boolean) =>
      client.request('PATCH', `/products/${productId}`, {
        body: { archived },
        schema: productSchema,
      }),
    onSuccess: invalidate,
    onError: (e) => {
      setMessage({ kind: 'error', text: errorMessage(e, t) });
    },
  });

  if (product.isPending) return <PageSkeleton />;
  if (product.isError) {
    const notFound =
      product.error instanceof ApiRequestError && [400, 404].includes(product.error.status);
    return (
      <div className="space-y-4">
        <PageHeader
          title={t('nav.products')}
          back={{ href: '/app/products', label: t('common.back') }}
        />
        <FormMessage kind="error">
          {notFound ? t('product.notFound') : errorMessage(product.error, t)}
        </FormMessage>
      </div>
    );
  }
  const p = product.data;

  return (
    <div className="space-y-6">
      <PageHeader
        back={{ href: '/app/products', label: t('nav.products') }}
        title={
          <span className="flex flex-wrap items-center gap-3">
            {p.name}
            <StockBadge product={p} />
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5">
              <BarcodeIcon className="size-3.5" aria-hidden />
              <code className="font-mono">{p.sku}</code>
              {p.barcode ? <span className="font-mono">· {p.barcode}</span> : null}
            </span>
            {p.category ? (
              <span className="inline-flex items-center gap-1.5">
                <TagIcon className="size-3.5" aria-hidden />
                {p.category.name}
              </span>
            ) : null}
          </span>
        }
        actions={
          can('catalog:write') ? (
            <Button
              type="button"
              variant="outline"
              disabled={archive.isPending}
              onClick={() => {
                archive.mutate(!p.archived);
              }}
            >
              {p.archived ? <ArchiveRestoreIcon aria-hidden /> : <ArchiveIcon aria-hidden />}
              {p.archived ? t('product.restore') : t('product.archive')}
            </Button>
          ) : undefined
        }
      />
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          icon={WalletIcon}
          label={t('product.form.price', { per: t(`unit.${p.unit}.per`) })}
          value={formatPoisha(p.pricePoisha)}
          hint={
            p.vatRateBp !== null ? (
              <Badge variant="muted">{t('product.vatIncluded')}</Badge>
            ) : undefined
          }
        />
        <StatCard
          icon={PackageIcon}
          label={t('stock.title')}
          value={formatQuantity(t, p.stockQuantity, p.unit)}
          tone={p.isLowStock ? 'warning' : undefined}
        />
        <StatCard
          icon={WalletIcon}
          label={t('product.form.cost', { per: t(`unit.${p.unit}.per`) })}
          value={formatPoisha(p.costPoisha)}
        />
      </div>

      <StockPanel product={p} />

      {can('catalog:write') ? (
        <Section id="edit-product" title={t('product.editTitle')} className="max-w-3xl">
          <ProductForm
            key={p.updatedAt}
            product={p}
            submitLabel={t('product.form.save')}
            onSubmit={async (values) => {
              setMessage(null);
              try {
                await client.request('PATCH', `/products/${productId}`, {
                  body: values,
                  schema: productSchema,
                });
                await invalidate();
                setMessage({ kind: 'success', text: t('product.form.saved') });
              } catch (e) {
                setMessage({
                  kind: 'error',
                  text: errorMessage(
                    e,
                    t,
                    { 409: 'product.form.skuTaken' },
                    { UNIT_LOCKED: 'product.form.unitLocked' },
                  ),
                });
              }
            }}
          />
        </Section>
      ) : null}
    </div>
  );
}

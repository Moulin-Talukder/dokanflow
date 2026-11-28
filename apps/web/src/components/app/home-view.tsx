'use client';

import {
  type CreateTenantRequest,
  createTenantRequestSchema,
  membershipSummarySchema,
  type Permission,
} from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  AlertTriangleIcon,
  ArrowRightIcon,
  HandCoinsIcon,
  PackagePlusIcon,
  ReceiptTextIcon,
  ScanBarcodeIcon,
  StoreIcon,
  UserCogIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useProducts } from '@/components/catalog/use-catalog';
import { Section } from '@/components/common/page-header';
import { Field, FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import type { MessageKey } from '@/i18n/messages/en';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';

const ACTIONS: readonly {
  href: string;
  title: MessageKey;
  body: MessageKey;
  icon: LucideIcon;
  permission: Permission;
}[] = [
  {
    href: '/app/pos',
    title: 'home.action.sell',
    body: 'home.action.sellBody',
    icon: ScanBarcodeIcon,
    permission: 'sale:create',
  },
  {
    href: '/app/products/new',
    title: 'home.action.product',
    body: 'home.action.productBody',
    icon: PackagePlusIcon,
    permission: 'catalog:write',
  },
  {
    href: '/app/dues',
    title: 'home.action.dues',
    body: 'home.action.duesBody',
    icon: HandCoinsIcon,
    permission: 'customer:read',
  },
  {
    href: '/app/sales',
    title: 'home.action.sales',
    body: 'home.action.salesBody',
    icon: ReceiptTextIcon,
    permission: 'sale:read',
  },
];

export function HomeView() {
  const t = useT();
  const { session, client, can } = useAuth();
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const form = useForm<CreateTenantRequest>({
    resolver: zodResolver(createTenantRequestSchema),
    defaultValues: { businessName: '' },
  });
  const { errors, isSubmitting } = form.formState;

  if (!session) return null;

  const onSubmit = form.handleSubmit(async (values) => {
    setCreated(null);
    setError(null);
    try {
      const shop = await client.request('POST', '/tenants', {
        body: values,
        schema: membershipSummarySchema,
      });
      // Refresh so the new shop appears in the switcher.
      await client.refresh();
      setCreated(t('home.newBusiness.created', { name: shop.tenantName }));
      form.reset();
    } catch (e) {
      setError(errorMessage(e, t));
    }
  });

  const actions = ACTIONS.filter((a) => can(a.permission));

  return (
    <div className="space-y-8">
      <section>
        <p className="text-sm font-medium text-primary">{session.tenant.name}</p>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight sm:text-3xl">
          {t('home.welcome', { name: session.user.name })}
        </h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          {t('home.role', { shop: session.tenant.name, role: t(`role.${session.role}`) })}
        </p>
        {can('staff:read') ? (
          <Button asChild variant="link" className="mt-1 h-auto px-0">
            <Link href="/app/staff">
              <UserCogIcon aria-hidden />
              {t('home.manageStaff')}
            </Link>
          </Button>
        ) : null}
      </section>

      {can('stock:read') ? <LowStockAlert /> : null}

      {actions.length > 0 ? (
        <section aria-labelledby="quick-actions">
          <h2 id="quick-actions" className="mb-3 text-sm font-medium text-muted-foreground">
            {t('home.quickActions')}
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {actions.map(({ href, title, body, icon: Icon }) => (
              <li key={href}>
                <Link
                  href={href}
                  className="group flex h-full flex-col rounded-xl border bg-card p-4 shadow-xs outline-none transition-[box-shadow,border-color,transform] duration-150 hover:-translate-y-px hover:border-primary/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span className="flex size-9 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
                    <Icon className="size-4.5" aria-hidden />
                  </span>
                  <span className="mt-3 flex items-center gap-1 font-medium">
                    {t(title)}
                    <ArrowRightIcon
                      className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                      aria-hidden
                    />
                  </span>
                  <span className="mt-0.5 text-sm text-muted-foreground">{t(body)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {session.user.isDemo ? null : (
        <Section
          id="new-business"
          title={
            <span className="flex items-center gap-2">
              <StoreIcon className="size-4 text-primary" aria-hidden />
              {t('home.newBusiness.title')}
            </span>
          }
          description={t('home.newBusiness.hint')}
          className="max-w-xl"
        >
          <div className="space-y-4">
            {created ? <FormMessage kind="success">{created}</FormMessage> : null}
            {error ? <FormMessage kind="error">{error}</FormMessage> : null}
            <form
              className="flex flex-col gap-3 sm:flex-row sm:items-start"
              onSubmit={(event) => void onSubmit(event)}
              noValidate
            >
              <Field
                id="businessName"
                label={t('register.businessName')}
                wrapperClassName="flex-1"
                error={translateMessage(t, errors.businessName?.message)}
                {...form.register('businessName')}
              />
              <Button type="submit" className="h-10 sm:mt-[1.375rem]" disabled={isSubmitting}>
                {t('home.newBusiness.submit')}
              </Button>
            </form>
          </div>
        </Section>
      )}
    </div>
  );
}

/** Low-stock alert for the home page; hidden when nothing is low. */
function LowStockAlert() {
  const t = useT();
  const low = useProducts({ lowStock: 'true', pageSize: 1 });
  const count = low.data?.total ?? 0;
  if (count === 0) return null;
  return (
    <section
      className="flex animate-in flex-col gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 duration-300 fade-in-0 sm:flex-row sm:items-center"
      role="status"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-warning/20 text-warning-foreground">
        <AlertTriangleIcon className="size-4.5" aria-hidden />
      </span>
      <div className="flex-1">
        <strong className="font-semibold">{t('home.lowStock.title')}</strong>
        <p className="text-sm text-muted-foreground">
          {count === 1 ? t('products.lowStockAlertOne') : t('products.lowStockAlert', { count })}
        </p>
      </div>
      <Button asChild variant="outline" size="sm" className="bg-card">
        <Link href="/app/products?lowStock=true">{t('products.viewLowStock')}</Link>
      </Button>
    </section>
  );
}

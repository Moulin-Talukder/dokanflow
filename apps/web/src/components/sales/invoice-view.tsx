'use client';

import { ArrowLeftIcon, PrinterIcon } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { LogoMark } from '@/components/brand/logo';
import { formatDateTime } from '@/components/catalog/format';
import { PageSkeleton } from '@/components/common/loading';
import { FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { errorMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';
import { DownloadPdfButton } from './download-pdf-button';
import { SaleLines } from './sale-lines';
import { isNotFound, useSale } from './use-sale';

/**
 * Printable invoice. `?format=receipt` lays it out for 80 mm thermal paper,
 * otherwise A4. Printing hides the app's navigation. Not a Mushak invoice.
 */
export function InvoiceView({ saleId }: { saleId: string }) {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const receipt = searchParams.get('format') === 'receipt';
  const sale = useSale(saleId);

  if (sale.isPending) return <PageSkeleton />;
  if (sale.isError) {
    return (
      <FormMessage kind="error">
        {isNotFound(sale.error) ? t('sale.notFound') : errorMessage(sale.error, t)}
      </FormMessage>
    );
  }
  const s = sale.data;

  return (
    <div>
      {/* Paper size and margins for the browser's print dialog. */}
      <style>
        {receipt ? '@page { size: 80mm auto; margin: 3mm; }' : '@page { size: A4; margin: 14mm; }'}
      </style>
      <PrintToolbar
        back={{ href: `/app/sales/${s.id}`, label: t('invoice.backToSale') }}
        receipt={receipt}
        onFormat={(format) => {
          router.replace(
            format === 'receipt'
              ? `/app/sales/${s.id}/invoice?format=receipt`
              : `/app/sales/${s.id}/invoice`,
          );
        }}
        download={<DownloadPdfButton saleId={s.id} format={receipt ? 'receipt' : 'a4'} />}
      />

      <article
        className={cn(
          'invoice paper mx-auto rounded-sm bg-white text-foreground shadow-lg ring-1 ring-black/5',
          receipt
            ? 'w-full max-w-[80mm] px-3 py-4 text-[0.8rem] leading-snug'
            : 'w-full max-w-[210mm] px-8 py-10 sm:px-12 sm:py-12',
        )}
        aria-label={t('invoice.title')}
      >
        {receipt ? (
          <header className="mb-3 text-center">
            <h1 className="text-base font-bold">{s.shopName}</h1>
            <p className="mt-1 font-mono font-semibold">
              {t('invoice.number', { number: s.invoiceNumber })}
            </p>
            <p className="mt-1 text-xs">
              {t('invoice.date')}: {formatDateTime(s.createdAt)}
              <br />
              {t('invoice.cashier')}: {s.cashier.name}
            </p>
            {s.status === 'voided' ? <VoidStamp label={t('invoice.voidedStamp')} /> : null}
            <p className="mt-3 border-b border-dashed border-foreground/40" aria-hidden />
          </header>
        ) : (
          <header className="mb-8 flex items-start justify-between gap-6 border-b pb-6">
            <div className="flex items-center gap-3">
              <LogoMark className="size-10 print:hidden" />
              <div>
                <h1 className="text-xl font-bold tracking-tight">{s.shopName}</h1>
                <p className="text-sm text-muted-foreground">{t('invoice.title')}</p>
              </div>
            </div>
            <div className="text-right text-sm">
              <p className="font-mono text-base font-semibold">
                {t('invoice.number', { number: s.invoiceNumber })}
              </p>
              <p className="mt-1 text-muted-foreground">
                {t('invoice.date')}: {formatDateTime(s.createdAt)}
              </p>
              <p className="text-muted-foreground">
                {t('invoice.cashier')}: {s.cashier.name}
              </p>
              {s.status === 'voided' ? <VoidStamp label={t('invoice.voidedStamp')} /> : null}
            </div>
          </header>
        )}

        <SaleLines sale={s} compact={receipt} />

        <footer
          className={cn(
            'text-center',
            receipt
              ? 'mt-4 border-t border-dashed border-foreground/40 pt-3'
              : 'mt-10 border-t pt-6',
          )}
        >
          <p className="text-xs text-muted-foreground">{t('invoice.vatNote')}</p>
          <p className={cn('mt-1 font-medium', receipt ? 'text-sm' : 'text-base')}>
            {t('invoice.thanks')}
          </p>
        </footer>
      </article>
    </div>
  );
}

function VoidStamp({ label }: { label: string }) {
  return (
    <p className="mt-3 inline-block -rotate-3 border-[3px] border-[#b91c1c] px-3 py-0.5 text-sm font-extrabold tracking-[0.2em] text-[#b91c1c]">
      {label}
    </p>
  );
}

/** Back link, paper format toggle and Print; hidden when printing. */
export function PrintToolbar({
  back,
  receipt,
  onFormat,
  download,
  children,
}: {
  back: { href: string; label: string };
  receipt?: boolean;
  onFormat?: (format: 'a4' | 'receipt') => void;
  download?: ReactNode;
  children?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="mb-6 flex flex-wrap items-end gap-3 print:hidden">
      <Button asChild variant="ghost" size="sm" className="-ml-2">
        <Link href={back.href}>
          <ArrowLeftIcon aria-hidden />
          {back.label}
        </Link>
      </Button>
      <div className="ml-auto flex flex-wrap items-end gap-3">
        {children}
        {onFormat ? (
          <div
            className="inline-flex rounded-lg bg-muted p-1"
            role="group"
            aria-label={t('invoice.format')}
          >
            {(['a4', 'receipt'] as const).map((format) => {
              const pressed = format === 'receipt' ? receipt === true : receipt !== true;
              return (
                <button
                  key={format}
                  type="button"
                  aria-pressed={pressed}
                  className={cn(
                    'h-8 rounded-md px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring',
                    pressed
                      ? 'bg-card text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  onClick={() => {
                    onFormat(format);
                  }}
                >
                  {format === 'a4' ? t('invoice.formatA4') : t('invoice.formatReceipt')}
                </button>
              );
            })}
          </div>
        ) : null}
        {download}
        <Button
          type="button"
          onClick={() => {
            window.print();
          }}
        >
          <PrinterIcon aria-hidden />
          {t('invoice.print')}
        </Button>
      </div>
    </div>
  );
}

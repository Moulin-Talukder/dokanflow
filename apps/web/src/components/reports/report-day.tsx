'use client';

import type { DailyReport, DailyReportSummary } from '@dokanflow/shared';
import { formatPoisha } from '@dokanflow/shared';
import { BadgePercentIcon, LandmarkIcon, ReceiptTextIcon, WalletIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatDateTime, formatQuantity } from '@/components/catalog/format';
import { Section } from '@/components/common/page-header';
import { StatCard } from '@/components/common/stat-card';
import { FormMessage } from '@/components/form/field';
import { Badge } from '@/components/ui/badge';
import { useT } from '@/i18n/i18n';
import { cn } from '@/lib/utils';

const dayFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' });
const shortDayFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'UTC' });

export const formatReportDay = (date: string, short = false): string =>
  (short ? shortDayFormat : dayFormat).format(new Date(`${date}T00:00:00Z`));

/** One day's figures: totals, how customers paid, and what sold best. */
export function ReportDay({ report }: { report: DailyReport }) {
  const t = useT();
  const { summary } = report;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-lg font-semibold tracking-tight">{formatReportDay(report.date)}</h2>
        {summary && !summary.complete ? (
          <Badge variant="warning">{t('reports.soFar')}</Badge>
        ) : null}
        {report.generatedAt ? (
          <span className="text-sm text-muted-foreground">
            {t('reports.generated', { time: formatDateTime(report.generatedAt) })}
          </span>
        ) : null}
      </div>
      {report.status === 'pending' ? (
        <p className="text-sm text-muted-foreground" role="status">
          {t('reports.pending')}
        </p>
      ) : null}
      {report.status === 'failed' ? (
        <FormMessage kind="error">{t('reports.failed')}</FormMessage>
      ) : null}
      {summary ? <Figures summary={summary} /> : null}
    </div>
  );
}

function Figures({ summary }: { summary: DailyReportSummary }) {
  const t = useT();
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <StatCard
          icon={WalletIcon}
          tone="success"
          label={t('reports.stat.revenue')}
          value={formatPoisha(summary.revenuePoisha)}
          testId="report-revenue"
        />
        <StatCard
          icon={ReceiptTextIcon}
          label={t('reports.stat.sales')}
          value={String(summary.salesCount)}
          testId="report-sales"
        />
        <StatCard
          icon={LandmarkIcon}
          label={t('reports.stat.vat')}
          value={formatPoisha(summary.vatPoisha)}
        />
        <StatCard
          icon={BadgePercentIcon}
          label={t('reports.stat.discounts')}
          value={formatPoisha(summary.discountPoisha)}
        />
      </div>
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Section id="report-payments" title={t('reports.payments')}>
          <Payments summary={summary} />
        </Section>
        <Section id="report-top" title={t('reports.top')}>
          {summary.topProducts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('reports.topEmpty')}</p>
          ) : (
            <ol className="space-y-3">
              {summary.topProducts.map((product, i) => (
                <li key={product.productId} className="flex items-center gap-3 text-sm">
                  <span
                    aria-hidden
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
                  >
                    {i + 1}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{product.name}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatQuantity(t, product.quantity, product.unit)}
                    </span>
                  </span>
                  <span className="font-medium tabular-nums">
                    {formatPoisha(product.revenuePoisha)}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </Section>
      </div>
    </>
  );
}

const METHODS = [
  { key: 'cash', color: 'bg-primary' },
  { key: 'card', color: 'bg-primary/60' },
  { key: 'mobile_wallet', color: 'bg-primary/30' },
  // Not money in hand yet, so it stands apart.
  { key: 'due', color: 'bg-warning' },
] as const;

function Payments({ summary }: { summary: DailyReportSummary }) {
  const t = useT();
  const { revenuePoisha: total, payments } = summary;
  return (
    <div className="space-y-4 text-sm">
      {total > 0 ? (
        // The list below says the same in words.
        <div className="flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden>
          {METHODS.filter(({ key }) => payments[key] > 0).map(({ key, color }) => (
            <span
              key={key}
              className={cn('h-full min-w-1', color)}
              style={{ flexGrow: payments[key] / total, flexBasis: 0 }}
            />
          ))}
        </div>
      ) : null}
      <dl className="space-y-2">
        {METHODS.map(({ key, color }) => (
          <Row
            key={key}
            label={
              <span className="inline-flex items-center gap-2">
                <span className={cn('size-2.5 rounded-full', color)} aria-hidden />
                {t(`reports.method.${key}`)}
              </span>
            }
            value={formatPoisha(payments[key])}
          />
        ))}
      </dl>
      <dl className="space-y-2 border-t pt-3">
        <Row
          label={t('reports.duesCollected', { count: summary.duesCollectedCount })}
          value={formatPoisha(summary.duesCollectedPoisha)}
        />
        {summary.voidedCount > 0 ? (
          <Row
            label={t('reports.voided', { count: summary.voidedCount })}
            value={formatPoisha(summary.voidedPoisha)}
          />
        ) : null}
      </dl>
    </div>
  );
}

function Row({ label, value }: { label: ReactNode; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

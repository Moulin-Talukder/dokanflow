'use client';

import {
  type DailyReport,
  dailyReportSchema,
  formatPoisha,
  type ReportSettings,
  type ReportSettingsResponse,
  reportSettingsResponseSchema,
} from '@dokanflow/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarClockIcon, ChartColumnIcon, Loader2Icon, PlayIcon } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { EmptyState } from '@/components/common/empty-state';
import { FilterCheckbox } from '@/components/common/filters';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { Pagination } from '@/components/common/pagination';
import { Field, FormMessage } from '@/components/form/field';
import { isNotFound } from '@/components/sales/use-sale';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage, fieldErrors } from '@/lib/error-message';
import { formatReportDay, ReportDay } from './report-day';
import { reportKey, useReport, useReports, useReportSettings } from './use-reports';

const STATUS_VARIANT = { ready: 'success', pending: 'warning', failed: 'danger' } as const;

export function ReportsView() {
  const t = useT();
  const { can } = useAuth();
  const searchParams = useSearchParams();
  const [chosen, setChosen] = useState<string | null>(searchParams.get('date'));
  const [page, setPage] = useState(1);
  const reports = useReports(page);
  const settings = useReportSettings();
  // Nothing chosen: show the newest day.
  const date = chosen ?? reports.data?.items[0]?.date ?? null;
  const report = useReport(date);

  if (!can('report:read')) {
    return <FormMessage kind="error">{t('error.forbidden')}</FormMessage>;
  }

  return (
    <div className="space-y-6">
      <PageHeader title={t('reports.title')} description={t('reports.lead')} />
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-6">
          {date === null ? (
            reports.isPending ? (
              <Skeleton className="h-64 rounded-xl" />
            ) : null
          ) : report.isPending ? (
            <Skeleton className="h-64 rounded-xl" />
          ) : report.isError ? (
            <FormMessage kind="error">
              {isNotFound(report.error) ? t('reports.notFound') : errorMessage(report.error, t)}
            </FormMessage>
          ) : (
            <ReportDay report={report.data} />
          )}
          <section aria-labelledby="latest-reports" className="space-y-3">
            <h2 id="latest-reports" className="text-sm font-medium text-muted-foreground">
              {t('reports.latest')}
            </h2>
            <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
              {reports.isPending ? (
                <ListSkeleton rows={5} />
              ) : reports.isError ? (
                <div className="p-4">
                  <FormMessage kind="error">{errorMessage(reports.error, t)}</FormMessage>
                </div>
              ) : reports.data.items.length === 0 ? (
                <EmptyState
                  icon={ChartColumnIcon}
                  title={t('reports.empty')}
                  body={t('reports.emptyBody')}
                />
              ) : (
                <>
                  <ReportTable reports={reports.data.items} selected={date} onSelect={setChosen} />
                  <Pagination
                    page={reports.data.page}
                    pageSize={reports.data.pageSize}
                    total={reports.data.total}
                    onPageChange={setPage}
                  />
                </>
              )}
            </div>
          </section>
        </div>
        {can('report:run') && can('report:settings') ? (
          <div className="space-y-6">
            {settings.data ? (
              <>
                <RunForm today={settings.data.today} onStarted={setChosen} />
                <SettingsForm settings={settings.data} />
              </>
            ) : settings.isError ? (
              <FormMessage kind="error">{errorMessage(settings.error, t)}</FormMessage>
            ) : (
              <Skeleton className="h-64 rounded-xl" />
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function ReportTable({
  reports,
  selected,
  onSelect,
}: {
  reports: DailyReport[];
  selected: string | null;
  onSelect: (date: string) => void;
}) {
  const t = useT();
  return (
    <Table>
      <TableHeader className="bg-muted/50">
        <TableRow className="hover:bg-transparent">
          <TableHead scope="col" className="pl-4">
            {t('reports.col.date')}
          </TableHead>
          <TableHead scope="col" className="hidden text-right sm:table-cell">
            {t('reports.col.sales')}
          </TableHead>
          <TableHead scope="col" className="text-right">
            {t('reports.col.revenue')}
          </TableHead>
          <TableHead scope="col" className="hidden text-right md:table-cell">
            {t('reports.col.due')}
          </TableHead>
          <TableHead scope="col" className="pr-4">
            {t('reports.col.status')}
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {reports.map((r) => (
          <TableRow key={r.date} data-state={r.date === selected ? 'selected' : undefined}>
            <TableCell className="py-3 pl-4">
              <button
                type="button"
                aria-pressed={r.date === selected}
                className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => {
                  onSelect(r.date);
                }}
              >
                {formatReportDay(r.date, true)}
              </button>
            </TableCell>
            <TableCell className="hidden text-right tabular-nums sm:table-cell">
              {r.summary?.salesCount ?? '—'}
            </TableCell>
            <TableCell className="text-right font-medium tabular-nums">
              {r.summary ? formatPoisha(r.summary.revenuePoisha) : '—'}
            </TableCell>
            <TableCell className="hidden text-right tabular-nums md:table-cell">
              {r.summary ? formatPoisha(r.summary.payments.due) : '—'}
            </TableCell>
            <TableCell className="pr-4">
              <Badge variant={STATUS_VARIANT[r.status]}>{t(`reports.status.${r.status}`)}</Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function RunForm({ today, onStarted }: { today: string; onStarted: (date: string) => void }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session } = useAuth();
  const [date, setDate] = useState(today);
  const [started, setStarted] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: (day: string) =>
      client.request('POST', '/reports/daily', { body: { date: day }, schema: dailyReportSchema }),
    onSuccess: async (report) => {
      const tenantId = session?.tenant.id;
      queryClient.setQueryData(reportKey(tenantId, 'day', report.date), report);
      setStarted(report.date);
      onStarted(report.date);
      await queryClient.invalidateQueries({ queryKey: reportKey(tenantId, 'list') });
    },
  });
  // The page polls the same report, so this follows it until it is done.
  const result = useReport(started);
  const running = run.isPending || result.data?.status === 'pending';
  const errors = fieldErrors(run.error);

  return (
    <Section
      id="run-report"
      title={
        <span className="flex items-center gap-2">
          <PlayIcon className="size-4 text-primary" aria-hidden />
          {t('reports.run.title')}
        </span>
      }
      description={t('reports.run.hint')}
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          setStarted(null);
          run.mutate(date);
        }}
      >
        <Field
          id="report-date"
          type="date"
          label={t('reports.run.date')}
          max={today}
          value={date}
          error={translateMessage(t, errors.date)}
          onChange={(e) => {
            setDate(e.target.value);
          }}
        />
        {run.isError && !errors.date ? (
          <FormMessage kind="error">{errorMessage(run.error, t)}</FormMessage>
        ) : null}
        {started && result.data?.status === 'ready' ? (
          <FormMessage kind="success">
            {t('reports.run.done', { date: formatReportDay(started, true) })}
          </FormMessage>
        ) : null}
        <Button type="submit" className="w-full" disabled={running || date === ''}>
          {running ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {running ? t('reports.run.running') : t('reports.run.submit')}
        </Button>
      </form>
    </Section>
  );
}

function SettingsForm({ settings }: { settings: ReportSettingsResponse }) {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session } = useAuth();
  const [form, setForm] = useState<ReportSettings>({
    reportTime: settings.reportTime,
    dailyReportEmail: settings.dailyReportEmail,
    lowStockEmail: settings.lowStockEmail,
  });
  const save = useMutation({
    mutationFn: (body: ReportSettings) =>
      client.request('PUT', '/reports/settings', { body, schema: reportSettingsResponseSchema }),
    onSuccess: (saved) => {
      queryClient.setQueryData(reportKey(session?.tenant.id, 'settings'), saved);
    },
  });
  const errors = fieldErrors(save.error);
  const change = (values: Partial<ReportSettings>) => {
    setForm((current) => ({ ...current, ...values }));
    save.reset();
  };

  return (
    <Section
      id="report-settings"
      title={
        <span className="flex items-center gap-2">
          <CalendarClockIcon className="size-4 text-primary" aria-hidden />
          {t('reports.settings.title')}
        </span>
      }
      description={t('reports.settings.hint', { timeZone: settings.timeZone })}
    >
      <form
        className="space-y-4"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(form);
        }}
      >
        <Field
          id="report-time"
          type="time"
          label={t('reports.settings.time')}
          value={form.reportTime}
          error={translateMessage(t, errors.reportTime)}
          onChange={(e) => {
            change({ reportTime: e.target.value });
          }}
        />
        <div className="grid gap-3">
          <FilterCheckbox
            label={t('reports.settings.daily')}
            checked={form.dailyReportEmail}
            onChange={(e) => {
              change({ dailyReportEmail: e.target.checked });
            }}
          />
          <FilterCheckbox
            label={t('reports.settings.lowStock')}
            checked={form.lowStockEmail}
            onChange={(e) => {
              change({ lowStockEmail: e.target.checked });
            }}
          />
        </div>
        {save.isError && !errors.reportTime ? (
          <FormMessage kind="error">{errorMessage(save.error, t)}</FormMessage>
        ) : null}
        {save.isSuccess ? (
          <FormMessage kind="success">{t('reports.settings.saved')}</FormMessage>
        ) : null}
        <Button type="submit" variant="outline" className="w-full" disabled={save.isPending}>
          {t('reports.settings.save')}
        </Button>
      </form>
    </Section>
  );
}

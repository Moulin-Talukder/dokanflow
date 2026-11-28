'use client';

import { formatPoisha, saleListResponseSchema } from '@dokanflow/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/components/catalog/format';
import { catalogKey } from '@/components/catalog/use-catalog';
import { ReceiptTextIcon, ScanBarcodeIcon } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { FilterBar, SearchInput } from '@/components/common/filters';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader } from '@/components/common/page-header';
import { Pagination } from '@/components/common/pagination';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
import { FormMessage } from '@/components/form/field';
import { useT } from '@/i18n/i18n';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';

export function SalesListView() {
  const t = useT();
  const { client, session, can } = useAuth();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  const params = new URLSearchParams();
  if (from) params.set('from', from);
  if (to) params.set('to', to);
  if (search) params.set('search', search);
  if (status) params.set('status', status);
  params.set('page', String(page));
  const query = params.toString();

  const sales = useQuery({
    queryKey: catalogKey(session?.tenant.id, 'sales', query),
    queryFn: ({ signal }) =>
      client.request('GET', `/sales?${query}`, { schema: saleListResponseSchema, signal }),
    placeholderData: keepPreviousData,
  });

  const filtered = from !== '' || to !== '' || search !== '' || status !== '';

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('sales.title')}
        description={sales.data ? t('sales.total', { total: sales.data.total }) : undefined}
        actions={
          can('sale:create') ? (
            <Button asChild>
              <Link href="/app/pos">
                <ScanBarcodeIcon aria-hidden />
                {t('nav.pos')}
              </Link>
            </Button>
          ) : undefined
        }
      />
      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <FilterBar>
          <SearchInput
            id="sales-search"
            label={t('sales.searchLabel')}
            placeholder={t('sales.searchPlaceholder')}
            className="sm:w-64"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
            }}
          />
          <div className="flex items-center gap-2">
            <Label htmlFor="sales-from" className="text-muted-foreground">
              {t('sales.from')}
            </Label>
            <Input
              id="sales-from"
              type="date"
              className="w-auto"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor="sales-to" className="text-muted-foreground">
              {t('sales.to')}
            </Label>
            <Input
              id="sales-to"
              type="date"
              className="w-auto"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
                setPage(1);
              }}
            />
          </div>
          <label htmlFor="sales-status" className="sr-only">
            {t('sales.status')}
          </label>
          <NativeSelect
            id="sales-status"
            className="sm:w-44"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('sales.allStatuses')}</option>
            <option value="completed">{t('sales.status.completed')}</option>
            <option value="voided">{t('sales.status.voided')}</option>
          </NativeSelect>
        </FilterBar>

        {sales.isPending ? (
          <ListSkeleton rows={8} />
        ) : sales.isError ? (
          <div className="p-4">
            <FormMessage kind="error">{errorMessage(sales.error, t)}</FormMessage>
          </div>
        ) : sales.data.items.length === 0 ? (
          <EmptyState
            icon={ReceiptTextIcon}
            title={filtered ? t('sales.noMatches') : t('sales.empty')}
          />
        ) : (
          <>
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="pl-4">
                    {t('sales.col.invoice')}
                  </TableHead>
                  <TableHead scope="col" className="hidden sm:table-cell">
                    {t('sales.col.date')}
                  </TableHead>
                  <TableHead scope="col" className="hidden md:table-cell">
                    {t('sales.col.cashier')}
                  </TableHead>
                  <TableHead scope="col" className="hidden text-right sm:table-cell">
                    {t('sales.col.items')}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t('sales.col.total')}
                  </TableHead>
                  <TableHead scope="col" className="pr-4">
                    {t('sales.col.status')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {sales.data.items.map((sale) => (
                  <TableRow key={sale.id} className="group">
                    <TableCell className="py-3 pl-4">
                      <Link
                        href={`/app/sales/${sale.id}`}
                        className="rounded-sm font-mono font-medium underline-offset-4 outline-none group-hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {sale.invoiceNumber}
                      </Link>
                      <span className="block text-xs text-muted-foreground tabular-nums sm:hidden">
                        {formatDateTime(sale.createdAt)}
                      </span>
                    </TableCell>
                    <TableCell className="hidden text-muted-foreground tabular-nums sm:table-cell">
                      {formatDateTime(sale.createdAt)}
                    </TableCell>
                    <TableCell className="hidden md:table-cell">{sale.cashier.name}</TableCell>
                    <TableCell className="hidden text-right tabular-nums sm:table-cell">
                      {sale.itemCount}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatPoisha(sale.totalPoisha)}
                    </TableCell>
                    <TableCell className="pr-4">
                      {sale.status === 'voided' ? (
                        <Badge variant="danger">{t('sales.status.voided')}</Badge>
                      ) : (
                        <Badge variant="success">{t('sales.status.completed')}</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination
              page={sales.data.page}
              pageSize={sales.data.pageSize}
              total={sales.data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}

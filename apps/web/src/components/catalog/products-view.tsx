'use client';

import { formatPoisha } from '@dokanflow/shared';
import { AlertTriangleIcon, PackagePlusIcon, PlusIcon, SearchIcon, TagsIcon } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { EmptyState } from '@/components/common/empty-state';
import { FilterBar, FilterCheckbox, SearchInput } from '@/components/common/filters';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader } from '@/components/common/page-header';
import { Pagination } from '@/components/common/pagination';
import { FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { Kbd } from '@/components/ui/kbd';
import { NativeSelect } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useT } from '@/i18n/i18n';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';
import { formatQuantity } from './format';
import { StockBadge, StockBar } from './stock-badge';
import { useCategories, useProducts } from './use-catalog';

const PAGE_SIZE = 20;

export function ProductsView() {
  const t = useT();
  const { can } = useAuth();
  const searchParams = useSearchParams();
  const searchRef = useRef<HTMLInputElement>(null);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [lowStock, setLowStock] = useState(searchParams.get('lowStock') === 'true');
  const [includeArchived, setIncludeArchived] = useState(false);
  const [page, setPage] = useState(1);

  // Search as the user types, without a request per keystroke.
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  // "/" focuses search, unless the person is already typing somewhere.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (event.key === '/' && !target?.closest('input, textarea, select, [contenteditable]')) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const categories = useCategories();
  const products = useProducts({
    search,
    categoryId,
    lowStock: lowStock ? 'true' : 'false',
    includeArchived: includeArchived ? 'true' : 'false',
    page,
    pageSize: PAGE_SIZE,
  });
  const lowStockCount = useProducts({ lowStock: 'true', pageSize: 1 });
  const lowCount = lowStockCount.data?.total ?? 0;
  const filtered = search !== '' || categoryId !== '' || lowStock || includeArchived;

  function clearFilters() {
    setSearchInput('');
    setSearch('');
    setCategoryId('');
    setLowStock(false);
    setIncludeArchived(false);
    setPage(1);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('products.title')}
        description={
          products.data ? t('products.total', { total: products.data.total }) : undefined
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/app/categories">
                <TagsIcon aria-hidden />
                {t('products.manageCategories')}
              </Link>
            </Button>
            {can('catalog:write') ? (
              <Button asChild>
                <Link href="/app/products/new">
                  <PlusIcon aria-hidden />
                  {t('products.new')}
                </Link>
              </Button>
            ) : null}
          </>
        }
      />

      {lowCount > 0 && !lowStock ? (
        <div
          role="status"
          className="flex animate-in items-center gap-3 rounded-lg border border-warning/40 bg-warning/10 px-4 py-2.5 text-sm duration-300 fade-in-0"
        >
          <AlertTriangleIcon className="size-4 shrink-0 text-warning-foreground" aria-hidden />
          <span className="flex-1">
            {lowCount === 1
              ? t('products.lowStockAlertOne')
              : t('products.lowStockAlert', { count: lowCount })}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-my-1 text-warning-foreground hover:bg-warning/15 hover:text-warning-foreground"
            onClick={() => {
              setLowStock(true);
              setPage(1);
            }}
          >
            {t('products.viewLowStock')}
          </Button>
        </div>
      ) : null}

      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        <FilterBar>
          <SearchInput
            id="product-search"
            ref={searchRef}
            label={t('products.searchLabel')}
            placeholder={t('products.searchPlaceholder')}
            className="sm:w-72"
            aria-keyshortcuts="/"
            value={searchInput}
            trailing={<Kbd className="border bg-card">/</Kbd>}
            onChange={(e) => {
              setSearchInput(e.target.value);
            }}
          />
          <label htmlFor="product-category" className="sr-only">
            {t('products.categoryFilter')}
          </label>
          <NativeSelect
            id="product-category"
            className="sm:w-52"
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              setPage(1);
            }}
          >
            <option value="">{t('products.allCategories')}</option>
            {categories.data?.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </NativeSelect>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 sm:ml-2">
            <FilterCheckbox
              label={t('products.lowStockOnly')}
              checked={lowStock}
              onChange={(e) => {
                setLowStock(e.target.checked);
                setPage(1);
              }}
            />
            <FilterCheckbox
              label={t('products.showArchived')}
              checked={includeArchived}
              onChange={(e) => {
                setIncludeArchived(e.target.checked);
                setPage(1);
              }}
            />
          </div>
          {filtered ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="sm:ml-auto"
              onClick={clearFilters}
            >
              {t('products.clearFilters')}
            </Button>
          ) : null}
        </FilterBar>

        {products.isPending ? (
          <ListSkeleton rows={8} />
        ) : products.isError ? (
          <div className="p-4">
            <FormMessage kind="error">{errorMessage(products.error, t)}</FormMessage>
          </div>
        ) : products.data.items.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchIcon}
              title={t('products.noMatchesTitle')}
              body={t('products.noMatches')}
              action={
                <Button type="button" variant="outline" size="sm" onClick={clearFilters}>
                  {t('products.clearFilters')}
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={PackagePlusIcon}
              title={t('products.emptyTitle')}
              body={t('products.empty')}
              action={
                can('catalog:write') ? (
                  <Button asChild>
                    <Link href="/app/products/new">
                      <PlusIcon aria-hidden />
                      {t('products.new')}
                    </Link>
                  </Button>
                ) : undefined
              }
            />
          )
        ) : (
          <>
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow className="hover:bg-transparent">
                  <TableHead scope="col" className="pl-4">
                    {t('products.col.name')}
                  </TableHead>
                  <TableHead scope="col" className="hidden md:table-cell">
                    {t('products.col.sku')}
                  </TableHead>
                  <TableHead scope="col" className="hidden lg:table-cell">
                    {t('products.col.category')}
                  </TableHead>
                  <TableHead scope="col" className="text-right whitespace-normal">
                    {t('products.col.price')}
                  </TableHead>
                  <TableHead scope="col" className="text-right">
                    {t('products.col.stock')}
                  </TableHead>
                  <TableHead scope="col" className="hidden pr-4 sm:table-cell">
                    {t('products.col.status')}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.data.items.map((product) => (
                  <TableRow
                    key={product.id}
                    className={cn('group', product.archived && 'text-muted-foreground')}
                  >
                    <TableCell className="max-w-72 py-3 pl-4 whitespace-normal">
                      <Link
                        href={`/app/products/${product.id}`}
                        className="block rounded-sm font-medium sm:truncate text-foreground underline-offset-4 outline-none group-hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {product.name}
                      </Link>
                      <span className="font-mono text-xs text-muted-foreground md:hidden">
                        {product.sku}
                      </span>
                    </TableCell>
                    <TableCell className="hidden md:table-cell">
                      <code className="font-mono text-xs text-muted-foreground">{product.sku}</code>
                    </TableCell>
                    <TableCell className="hidden lg:table-cell">
                      {product.category?.name ?? (
                        <span className="text-muted-foreground">{t('common.none')}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {formatPoisha(product.pricePoisha)}{' '}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {t(`unit.${product.unit}.per`)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="ml-auto flex w-24 flex-col items-end gap-1.5">
                        <span className="text-sm tabular-nums">
                          {formatQuantity(t, product.stockQuantity, product.unit)}
                        </span>
                        <StockBar product={product} />
                      </div>
                    </TableCell>
                    <TableCell className="hidden pr-4 sm:table-cell">
                      <StockBadge product={product} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <Pagination
              page={products.data.page}
              pageSize={products.data.pageSize}
              total={products.data.total}
              onPageChange={setPage}
            />
          </>
        )}
      </div>
    </div>
  );
}

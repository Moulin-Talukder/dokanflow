'use client';

import {
  formatDisplayQuantity,
  formatPoisha,
  IDEMPOTENCY_HEADER,
  poishaToTakaString,
  productListResponseSchema,
  productSchema,
  type Product,
  type Sale,
  saleSchema,
} from '@dokanflow/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  CircleCheckBigIcon,
  Loader2Icon,
  PrinterIcon,
  ScanBarcodeIcon,
  SearchIcon,
  ShoppingBasketIcon,
  Trash2Icon,
  XIcon,
} from 'lucide-react';
import { formatQuantity } from '@/components/catalog/format';
import { toQueryString } from '@/components/catalog/query-string';
import { stockState } from '@/components/catalog/stock-badge';
import { catalogKey, useCategories, useProducts } from '@/components/catalog/use-catalog';
import { EmptyState } from '@/components/common/empty-state';
import { FieldError, FieldHint, FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useT } from '@/i18n/i18n';
import { ApiRequestError } from '@/lib/api-error';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { CustomerPicker } from './customer-picker';
import {
  addToCart,
  type CartLine,
  emptyCart,
  evaluateCart,
  type CartState,
  type LineIssue,
  type PaymentIssue,
  saleIdempotencyKey,
} from './cart';

const PAYMENT_ISSUE_KEYS = {
  invalid_amount: 'pos.payment.invalidAmount',
  exceeds_total: 'pos.payment.exceedsTotal',
  due_needs_customer: 'pos.payment.dueNeedsCustomer',
} as const satisfies Record<PaymentIssue, string>;

export function PosView() {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session, can } = useAuth();
  const searchRef = useRef<HTMLInputElement>(null);
  const barcodeRef = useRef<HTMLInputElement>(null);
  const [cart, setCart] = useState(emptyCart);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [barcode, setBarcode] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stockIssues, setStockIssues] = useState<Record<number, string>>({});
  const [browseCategory, setBrowseCategory] = useState('');
  const [completed, setCompleted] = useState<Sale | null>(null);
  // Bumped after each completed sale, so an identical next cart gets a new key.
  const [saleCounter, setSaleCounter] = useState(0);

  const evaluation = useMemo(() => evaluateCart(cart), [cart]);
  // One key per distinct request, derived (not random per render): a double-click or
  // a retry after a network error re-sends the same key, so the server records the
  // sale only once. The session nonce and counter make each new sale's key unique.
  const [sessionNonce] = useState(() => crypto.randomUUID().replace(/-/g, ''));
  const idempotencyKey = evaluation.request
    ? saleIdempotencyKey(sessionNonce, saleCounter, evaluation.request)
    : null;

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setHighlight(0);
    }, 200);
    return () => {
      clearTimeout(timer);
    };
  }, [searchInput]);

  // F2: search, F4: barcode, Ctrl+Enter: complete the sale.
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'F2') {
        event.preventDefault();
        searchRef.current?.focus();
      } else if (event.key === 'F4') {
        event.preventDefault();
        barcodeRef.current?.focus();
      } else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        submit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  });

  const results = useQuery({
    queryKey: catalogKey(session?.tenant.id, 'pos-search', search),
    queryFn: ({ signal }) =>
      client.request('GET', `/products?${toQueryString({ search, pageSize: 8 })}`, {
        schema: productListResponseSchema,
        signal,
      }),
    enabled: search !== '',
  });
  const found = search === '' ? [] : (results.data?.items ?? []);
  // With nothing typed, show the shop's products to tap (tablets) by category.
  const categories = useCategories();
  const browse = useProducts({ categoryId: browseCategory, pageSize: 24 });

  function updateLines(update: (lines: CartLine[]) => CartLine[]) {
    setCart((current) => ({ ...current, lines: update(current.lines) }));
    setStockIssues({});
    setError(null);
  }

  function add(product: Product) {
    setCompleted(null);
    setNotice(null);
    updateLines((lines) => addToCart(lines, product));
  }

  async function scan(code: string) {
    const value = code.trim();
    if (value === '') return;
    setNotice(null);
    try {
      const list = await client.request(
        'GET',
        `/products?${toQueryString({ search: value, pageSize: 5 })}`,
        {
          schema: productListResponseSchema,
        },
      );
      const match = list.items.find((p) => p.barcode === value || p.sku === value.toUpperCase());
      if (match) {
        add(match);
        setBarcode('');
      } else {
        setNotice(t('pos.barcodeNotFound', { code: value }));
      }
    } catch (e) {
      setNotice(errorMessage(e, t));
    }
  }

  /** After a price change, reload every cart product so the screen matches the server. */
  async function refreshCartPrices() {
    const fresh = await Promise.all(
      cart.lines.map((line) =>
        client.request('GET', `/products/${line.product.id}`, { schema: productSchema }),
      ),
    );
    setCart((current) => ({
      ...current,
      lines: current.lines.map((line) => ({
        ...line,
        product: fresh.find((p) => p.id === line.product.id) ?? line.product,
      })),
    }));
  }

  const sale = useMutation({
    mutationFn: ({ body, key }: { body: unknown; key: string }) =>
      client.request('POST', '/sales', {
        body,
        schema: saleSchema,
        headers: { [IDEMPOTENCY_HEADER]: key },
      }),
    onSuccess: async (result) => {
      setCompleted(result);
      setCart(emptyCart);
      setSaleCounter((n) => n + 1);
      setSearchInput('');
      await queryClient.invalidateQueries({ queryKey: catalogKey(session?.tenant.id) });
      searchRef.current?.focus();
    },
    onError: async (e) => {
      if (e instanceof ApiRequestError && e.body?.error.code === 'INSUFFICIENT_STOCK') {
        const issues: Record<number, string> = {};
        for (const issue of e.body.error.issues ?? []) {
          const index = Number(/^lines\.(\d+)\./.exec(issue.path)?.[1]);
          const line = cart.lines[index];
          if (line) issues[index] = t('pos.insufficientStock', { name: line.product.name });
        }
        setStockIssues(issues);
        setError(Object.values(issues).join(' ') || errorMessage(e, t));
      } else if (e instanceof ApiRequestError && e.body?.error.code === 'CREDIT_LIMIT_EXCEEDED') {
        // The balance changed since the customer was picked: show the server's figures.
        setError(t('pos.credit.refusedByServer', { message: e.body.error.message }));
      } else if (e instanceof ApiRequestError && e.body?.error.code === 'TOTAL_MISMATCH') {
        setError(t('pos.pricesChanged'));
        await refreshCartPrices();
      } else {
        setError(errorMessage(e, t));
      }
    },
  });

  function submit() {
    if (!evaluation.request || !idempotencyKey || sale.isPending) return;
    setError(null);
    sale.mutate({ body: evaluation.request, key: idempotencyKey });
  }

  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlight((h) => Math.min(h + 1, Math.max(found.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      const product = found[highlight];
      if (product) {
        add(product);
        setSearchInput('');
      }
    } else if (event.key === 'Escape') {
      setSearchInput('');
    }
  }

  const issueText = (issue: LineIssue | null, line: CartLine): string | null => {
    if (issue === 'invalid_quantity') {
      return t('pos.invalidQuantity', { example: t(`pos.quantityHint.${line.product.unit}`) });
    }
    if (issue === 'invalid_discount') return t('pos.invalidDiscount');
    if (issue === 'discount_too_large') return t('pos.discountTooLarge');
    return null;
  };

  if (!can('sale:create')) {
    return <FormMessage kind="error">{t('error.forbidden')}</FormMessage>;
  }

  const totals = evaluation.totals;
  const setField = (field: keyof Omit<CartState, 'lines' | 'customer'>, value: string) => {
    setCart((c) => ({ ...c, [field]: value }));
    setError(null);
  };
  const cashChange = completed?.payments.find((p) => p.method === 'cash')?.changePoisha ?? null;

  const cashDue = evaluation.cashDuePoisha;
  const quickCash =
    cashDue !== null && cashDue > 0
      ? [
          cashDue,
          ...[10_000, 50_000, 100_000]
            .map((step) => Math.ceil(cashDue / step) * step)
            .filter((amount, i, all) => amount > cashDue && all.indexOf(amount) === i),
        ].slice(0, 4)
      : [];

  return (
    <div className="grid flex-1 grid-cols-1 md:h-dvh md:max-h-dvh md:grid-cols-[minmax(0,1fr)_23rem] md:grid-rows-1 md:overflow-hidden xl:grid-cols-[minmax(0,1fr)_24rem_23rem]">
      <h1 className="sr-only">{t('pos.title')}</h1>

      {/* Find: search, barcode, and products to tap */}
      <section className="flex min-h-0 flex-col" aria-label={t('pos.region.find')}>
        <div className="space-y-3 border-b bg-background px-4 pt-4 pb-3 sm:px-6">
          <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_15rem]">
            <div className="relative">
              <Label htmlFor="pos-search" className="sr-only">
                {t('pos.searchLabel')}
              </Label>
              <SearchIcon
                className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="pos-search"
                ref={searchRef}
                type="search"
                autoFocus
                autoComplete="off"
                placeholder={t('pos.searchPlaceholder')}
                className="h-11 rounded-lg bg-card pr-12 pl-11 text-base shadow-xs md:text-base"
                value={searchInput}
                role="combobox"
                aria-expanded={found.length > 0}
                aria-controls="pos-results"
                aria-activedescendant={
                  found[highlight] ? `pos-result-${String(highlight)}` : undefined
                }
                aria-keyshortcuts="F2"
                onChange={(e) => {
                  setSearchInput(e.target.value);
                }}
                onKeyDown={onSearchKey}
              />
              <Kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 border bg-background">
                F2
              </Kbd>
            </div>
            <div className="relative">
              <Label htmlFor="pos-barcode" className="sr-only">
                {t('pos.barcodeLabel')}
              </Label>
              <ScanBarcodeIcon
                className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="pos-barcode"
                ref={barcodeRef}
                autoComplete="off"
                inputMode="numeric"
                placeholder={t('pos.barcodePlaceholder')}
                className="h-11 rounded-lg bg-card pr-12 pl-11 font-mono shadow-xs"
                value={barcode}
                aria-keyshortcuts="F4"
                onChange={(e) => {
                  setBarcode(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void scan(barcode);
                  }
                }}
              />
              <Kbd className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 border bg-background">
                F4
              </Kbd>
            </div>
          </div>
          {notice ? <FormMessage kind="error">{notice}</FormMessage> : null}
          {search === '' ? (
            <div
              className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] sm:-mx-6 sm:px-6"
              role="group"
              aria-label={t('products.categoryFilter')}
            >
              <CategoryChip
                label={t('pos.allItems')}
                pressed={browseCategory === ''}
                onClick={() => {
                  setBrowseCategory('');
                }}
              />
              {categories.data?.items.map((c) => (
                <CategoryChip
                  key={c.id}
                  label={c.name}
                  pressed={browseCategory === c.id}
                  onClick={() => {
                    setBrowseCategory((current) => (current === c.id ? '' : c.id));
                  }}
                />
              ))}
            </div>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {search !== '' ? (
            <>
              <ul
                id="pos-results"
                role="listbox"
                aria-label={t('pos.region.find')}
                className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3"
              >
                {found.map((product, i) => (
                  <li
                    key={product.id}
                    id={`pos-result-${String(i)}`}
                    role="option"
                    aria-selected={i === highlight}
                    className="list-none"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      add(product);
                      setSearchInput('');
                    }}
                  >
                    <ProductTile
                      product={product}
                      highlighted={i === highlight}
                      inCart={cart.lines.some((l) => l.product.id === product.id)}
                    />
                  </li>
                ))}
              </ul>
              {found.length === 0 && !results.isPending ? (
                <EmptyState icon={SearchIcon} title={t('pos.noResults')} className="py-10" />
              ) : null}
            </>
          ) : browse.isPending ? (
            <div
              className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3"
              aria-hidden
            >
              {Array.from({ length: 12 }, (_, i) => (
                <Skeleton key={i} className="h-32 rounded-xl" />
              ))}
            </div>
          ) : (
            <ul
              aria-label={t('pos.browse')}
              className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3"
            >
              {browse.data?.items.map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    className="block h-full w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    aria-label={`${t('pos.addItem', { name: product.name })}, ${formatPoisha(product.pricePoisha)}`}
                    onClick={() => {
                      add(product);
                    }}
                  >
                    <ProductTile
                      product={product}
                      highlighted={false}
                      inCart={cart.lines.some((l) => l.product.id === product.id)}
                    />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <ShortcutBar />
      </section>

      <div className="flex min-h-0 flex-col border-t bg-card md:overflow-y-auto md:border-t-0 md:border-l xl:contents">
        {/* Cart */}
        <section
          className="flex shrink-0 flex-col xl:min-h-0 xl:shrink xl:overflow-y-auto xl:border-l xl:bg-card"
          aria-label={t('pos.region.cart')}
        >
          <div className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
            <h2 className="font-semibold tracking-tight">{t('pos.region.cart')}</h2>
            {cart.lines.length > 0 ? (
              <span className="rounded-full bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground tabular-nums">
                {t('pos.itemsCount', { count: cart.lines.length })}
              </span>
            ) : null}
            {cart.lines.length > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="ml-auto text-muted-foreground"
                onClick={() => {
                  setCart(emptyCart);
                  setStockIssues({});
                  setError(null);
                }}
              >
                <Trash2Icon aria-hidden />
                {t('pos.clear')}
              </Button>
            ) : null}
          </div>

          {completed ? (
            <div
              className="m-4 animate-in space-y-3 rounded-xl border border-success/30 bg-success/8 p-4 duration-300 fade-in-0 zoom-in-95"
              role="status"
            >
              <p className="flex items-center gap-2 font-semibold">
                <CircleCheckBigIcon className="size-5 text-success" aria-hidden />
                {t('pos.completed', { invoice: completed.invoiceNumber })}
              </p>
              {cashChange !== null ? (
                <p className="text-2xl font-semibold tracking-tight text-primary tabular-nums">
                  {t('pos.changeDue', { amount: formatPoisha(cashChange) })}
                </p>
              ) : null}
              {completed.duePoisha > 0 && completed.customer ? (
                <p className="text-sm">
                  {t('pos.dueRecorded', {
                    amount: formatPoisha(completed.duePoisha),
                    name: completed.customer.name,
                  })}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm">
                  <Link href={`/app/sales/${completed.id}/invoice`}>
                    <PrinterIcon aria-hidden />
                    {t('pos.printInvoice')}
                  </Link>
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="bg-card"
                  onClick={() => {
                    setCompleted(null);
                    searchRef.current?.focus();
                  }}
                >
                  {t('pos.newSale')}
                </Button>
              </div>
            </div>
          ) : null}

          {cart.lines.length === 0 ? (
            completed ? null : (
              <EmptyState
                icon={ShoppingBasketIcon}
                title={t('pos.cartEmptyTitle')}
                body={t('pos.cartEmpty')}
                className="py-10"
              />
            )
          ) : (
            <ul className="divide-y">
              {cart.lines.map((line, i) => {
                const issue = stockIssues[i] ?? issueText(evaluation.lineIssues[i] ?? null, line);
                const issueId = `pos-line-${String(i)}-issue`;
                return (
                  <li
                    key={line.product.id}
                    className={cn(
                      'group animate-in px-4 py-3 duration-200 fade-in-0 slide-in-from-top-1',
                      issue && 'bg-destructive/5',
                    )}
                  >
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{line.product.name}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {formatPoisha(line.product.pricePoisha)}{' '}
                          {t(`unit.${line.product.unit}.per`)} ·{' '}
                          {t('pos.inStock', {
                            quantity: `${formatDisplayQuantity(line.product.stockQuantity, line.product.unit)} ${t(`unit.${line.product.unit}.short`)}`,
                          })}
                        </p>
                      </div>
                      <p className="text-sm font-semibold tabular-nums">
                        {/* After the line discount only, as on the invoice; the sale discount shows in the totals. */}
                        {totals ? formatPoisha(totals.lines[i]?.netPoisha ?? 0) : '—'}
                      </p>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="-mr-1 text-muted-foreground"
                        aria-label={t('pos.remove', { name: line.product.name })}
                        onClick={() => {
                          updateLines((lines) => lines.filter((_, j) => j !== i));
                        }}
                      >
                        <XIcon />
                      </Button>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <Input
                        className="h-8 bg-background text-sm tabular-nums"
                        aria-label={t('pos.quantityLabel', { name: line.product.name })}
                        aria-describedby={issue ? issueId : undefined}
                        aria-invalid={issue ? true : undefined}
                        placeholder={t(`pos.quantityHint.${line.product.unit}`)}
                        value={line.quantityInput}
                        onChange={(e) => {
                          const value = e.target.value;
                          updateLines((lines) =>
                            lines.map((l, j) => (j === i ? { ...l, quantityInput: value } : l)),
                          );
                        }}
                      />
                      <Input
                        className="h-8 bg-background text-sm"
                        aria-label={t('pos.discountLabel', { name: line.product.name })}
                        placeholder={`${t('pos.col.discount')}: 10% / 5`}
                        value={line.discountInput}
                        onChange={(e) => {
                          const value = e.target.value;
                          updateLines((lines) =>
                            lines.map((l, j) => (j === i ? { ...l, discountInput: value } : l)),
                          );
                        }}
                      />
                    </div>
                    {issue ? (
                      <p id={issueId} className="mt-1.5 text-xs text-destructive" role="alert">
                        {issue}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Payment */}
        <section
          className="flex shrink-0 flex-col gap-4 border-t bg-muted/40 p-4 xl:min-h-0 xl:overflow-y-auto xl:border-t-0 xl:border-l"
          aria-label={t('pos.region.payment')}
        >
          <dl className="space-y-1.5 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <dt>{t('pos.subtotal')}</dt>
              <dd className="tabular-nums">{totals ? formatPoisha(totals.subtotalPoisha) : '—'}</dd>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <dt>{t('pos.discounts')}</dt>
              <dd className="tabular-nums">
                {totals ? formatPoisha(-totals.discountPoisha) : '—'}
              </dd>
            </div>
            <div className="flex justify-between text-muted-foreground">
              <dt>{t('pos.vatIncluded')}</dt>
              <dd className="tabular-nums">{totals ? formatPoisha(totals.taxPoisha) : '—'}</dd>
            </div>
            <div className="flex items-baseline justify-between border-t pt-2">
              <dt className="font-medium">{t('pos.total')}</dt>
              <dd
                className="text-2xl font-semibold tracking-tight tabular-nums"
                data-testid="pos-total"
              >
                {totals ? formatPoisha(totals.totalPoisha) : '—'}
              </dd>
            </div>
          </dl>

          <div className="grid gap-1.5">
            <Label htmlFor="pos-sale-discount" className="text-muted-foreground">
              {t('pos.saleDiscountLabel')}
            </Label>
            <Input
              id="pos-sale-discount"
              placeholder="10% / 50"
              className="h-9 bg-card"
              value={cart.saleDiscountInput}
              aria-invalid={evaluation.saleDiscountIssue ? true : undefined}
              aria-describedby={
                evaluation.saleDiscountIssue ? 'pos-sale-discount-error' : undefined
              }
              onChange={(e) => {
                setCart((c) => ({ ...c, saleDiscountInput: e.target.value }));
              }}
            />
            <FieldError
              id="pos-sale-discount"
              error={
                evaluation.saleDiscountIssue === 'invalid'
                  ? t('pos.invalidDiscount')
                  : evaluation.saleDiscountIssue
                    ? t('pos.saleDiscountTooLarge')
                    : undefined
              }
            />
          </div>

          <CustomerPicker
            customer={cart.customer}
            onChange={(customer) => {
              setCart((c) => ({ ...c, customer, overrideReason: '' }));
              setError(null);
            }}
          />

          <fieldset className="space-y-3 rounded-lg border bg-card p-3">
            <legend className="px-1 text-sm font-medium">{t('pos.payment.split')}</legend>
            <div className="grid grid-cols-2 gap-2">
              <PayField
                id="pos-card"
                label={t('pos.payment.card')}
                inputMode="decimal"
                value={cart.cardInput}
                onValue={(v) => {
                  setField('cardInput', v);
                }}
              />
              <PayField
                id="pos-card-ref"
                label={t('pos.payment.cardReference')}
                value={cart.cardReference}
                onValue={(v) => {
                  setField('cardReference', v);
                }}
              />
              <PayField
                id="pos-wallet"
                label={t('pos.payment.wallet')}
                inputMode="decimal"
                value={cart.walletInput}
                onValue={(v) => {
                  setField('walletInput', v);
                }}
              />
              <PayField
                id="pos-wallet-ref"
                label={t('pos.payment.walletReference')}
                placeholder={t('pos.payment.walletReferenceHint')}
                value={cart.walletReference}
                onValue={(v) => {
                  setField('walletReference', v);
                }}
              />
              <PayField
                id="pos-due"
                label={t('pos.payment.due')}
                inputMode="decimal"
                className="col-span-2"
                value={cart.dueInput}
                onValue={(v) => {
                  setField('dueInput', v);
                }}
              />
            </div>
            {evaluation.paymentIssue ? (
              <p className="text-sm text-destructive" role="alert">
                {t(PAYMENT_ISSUE_KEYS[evaluation.paymentIssue])}
              </p>
            ) : null}
          </fieldset>

          {evaluation.creditExceeded ? (
            <div
              className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-sm"
              role="alert"
            >
              <p className="text-destructive">
                {t('pos.credit.exceeded', {
                  after: formatPoisha(evaluation.creditExceeded.balanceAfterPoisha),
                  limit: formatPoisha(evaluation.creditExceeded.creditLimitPoisha),
                })}
              </p>
              {can('sale:credit-override') ? (
                <div className="grid gap-1.5">
                  <Label htmlFor="pos-override">{t('pos.credit.overrideReason')}</Label>
                  <Input
                    id="pos-override"
                    autoComplete="off"
                    className="h-9 bg-card"
                    aria-describedby="pos-override-hint"
                    value={cart.overrideReason}
                    onChange={(e) => {
                      setField('overrideReason', e.target.value);
                    }}
                  />
                  <FieldHint id="pos-override" hint={t('pos.credit.overrideHint')} />
                </div>
              ) : (
                <p>{t('pos.credit.askManager')}</p>
              )}
            </div>
          ) : null}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">{t('pos.cashToCollect')}</span>
              <span className="font-medium tabular-nums" data-testid="pos-cash-due">
                {evaluation.cashDuePoisha !== null ? formatPoisha(evaluation.cashDuePoisha) : '—'}
              </span>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pos-cash">{t('pos.cashReceived')}</Label>
              <Input
                id="pos-cash"
                inputMode="decimal"
                autoComplete="off"
                className="h-11 bg-card text-right text-lg font-medium tabular-nums md:text-lg"
                value={cart.cashInput}
                aria-invalid={evaluation.cashShort ? true : undefined}
                aria-describedby={evaluation.cashShort ? 'pos-cash-error' : undefined}
                onChange={(e) => {
                  setField('cashInput', e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              <FieldError
                id="pos-cash"
                error={evaluation.cashShort ? t('pos.cashShort') : undefined}
              />
            </div>
            {quickCash.length > 0 ? (
              <div className="flex gap-1.5" role="group" aria-label={t('pos.quickCash')}>
                {quickCash.map((amount, i) => (
                  <Button
                    key={amount}
                    type="button"
                    variant="outline"
                    size="xs"
                    className="h-7 flex-1 bg-card tabular-nums"
                    onClick={() => {
                      setField('cashInput', poishaToTakaString(amount));
                    }}
                  >
                    {i === 0 ? t('pos.exact') : formatPoisha(amount).replace(/\.00$/, '')}
                  </Button>
                ))}
              </div>
            ) : null}
            <div
              className={cn(
                'flex items-center justify-between rounded-lg px-3 py-2 text-sm',
                evaluation.changePoisha !== null ? 'bg-primary/10' : 'bg-muted',
              )}
            >
              <span>{t('pos.change')}</span>
              <span
                className="text-lg font-semibold text-primary tabular-nums"
                data-testid="pos-change"
              >
                {evaluation.changePoisha !== null ? formatPoisha(evaluation.changePoisha) : '—'}
              </span>
            </div>
          </div>

          {error ? <FormMessage kind="error">{error}</FormMessage> : null}
          <Button
            type="button"
            size="lg"
            className="h-12 w-full text-base shadow-sm transition-transform active:scale-[0.99]"
            disabled={!evaluation.request || sale.isPending}
            aria-label={sale.isPending ? t('pos.completing') : t('pos.complete')}
            aria-keyshortcuts="Control+Enter"
            onClick={submit}
          >
            {sale.isPending ? (
              <>
                <Loader2Icon className="animate-spin" aria-hidden />
                {t('pos.completing')}
              </>
            ) : (
              <>
                {t('pos.completeShort')}
                {totals ? (
                  <span className="tabular-nums opacity-90">
                    · {formatPoisha(totals.totalPoisha)}
                  </span>
                ) : null}
                <KbdGroup className="ml-auto hidden lg:inline-flex" aria-hidden>
                  <Kbd className="bg-primary-foreground/15 text-primary-foreground">Ctrl</Kbd>
                  <Kbd className="bg-primary-foreground/15 text-primary-foreground">↵</Kbd>
                </KbdGroup>
              </>
            )}
          </Button>
        </section>
      </div>
    </div>
  );
}

function PayField({
  id,
  label,
  value,
  onValue,
  className,
  inputMode,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onValue: (value: string) => void;
  className?: string;
  inputMode?: 'decimal';
  placeholder?: string;
}) {
  return (
    <div className={cn('grid gap-1', className)}>
      <Label htmlFor={id} className="text-xs font-normal text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        inputMode={inputMode}
        autoComplete="off"
        placeholder={placeholder}
        className="h-8 text-sm"
        value={value}
        onChange={(e) => {
          onValue(e.target.value);
        }}
      />
    </div>
  );
}

function CategoryChip({
  label,
  pressed,
  onClick,
}: {
  label: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className={cn(
        'h-8 shrink-0 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap outline-none',
        'transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
        pressed
          ? 'border-primary bg-primary text-primary-foreground'
          : 'bg-card text-muted-foreground hover:border-input hover:text-foreground',
      )}
    >
      {label}
    </button>
  );
}

/** One product as a tile: name, price per unit and stock left. */
function ProductTile({
  product,
  highlighted,
  inCart,
}: {
  product: Product;
  highlighted: boolean;
  inCart: boolean;
}) {
  const t = useT();
  const state = stockState(product);
  return (
    <span
      className={cn(
        'relative flex h-full cursor-pointer flex-col rounded-xl border bg-card p-3 shadow-xs',
        'transition-[transform,box-shadow,border-color] duration-150 ease-snappy',
        'hover:-translate-y-px hover:border-primary/40 hover:shadow-md active:translate-y-0 active:scale-[0.98]',
        highlighted && 'border-primary ring-2 ring-primary/30',
        inCart && 'border-primary/50 bg-secondary/40',
        state === 'out' && 'opacity-60',
      )}
    >
      <span className="line-clamp-2 text-sm leading-snug font-medium">{product.name}</span>
      <code className="mt-0.5 truncate font-mono text-[0.7rem] text-muted-foreground">
        {product.sku}
      </code>
      <span className="mt-auto pt-3">
        <span className="block text-base font-semibold tracking-tight tabular-nums">
          {formatPoisha(product.pricePoisha)}
          <span className="ml-1 text-xs font-normal text-muted-foreground">
            {t(`unit.${product.unit}.per`)}
          </span>
        </span>
        <span
          className={cn(
            'mt-1 flex items-center gap-1.5 text-xs',
            state === 'out'
              ? 'text-destructive'
              : state === 'low'
                ? 'text-warning-foreground'
                : 'text-muted-foreground',
          )}
        >
          <span
            aria-hidden
            className={cn(
              'size-1.5 rounded-full',
              state === 'out' ? 'bg-destructive' : state === 'low' ? 'bg-warning' : 'bg-success',
            )}
          />
          {product.stockQuantity > 0
            ? t('pos.inStock', { quantity: formatQuantity(t, product.stockQuantity, product.unit) })
            : t('pos.outOfStock')}
        </span>
      </span>
    </span>
  );
}

function ShortcutBar() {
  const t = useT();
  const items: readonly { keys: string[]; label: string }[] = [
    { keys: ['F2'], label: t('pos.kbd.search') },
    { keys: ['F4'], label: t('pos.kbd.scan') },
    { keys: ['↑', '↓'], label: t('pos.kbd.move') },
    { keys: ['↵'], label: t('pos.kbd.add') },
    { keys: ['Ctrl', '↵'], label: t('pos.kbd.complete') },
  ];
  return (
    <div
      className="hidden shrink-0 items-center gap-5 border-t bg-background px-6 py-2.5 text-xs text-muted-foreground lg:flex"
      role="note"
      aria-label={t('pos.shortcuts')}
    >
      {items.map((item) => (
        <span key={item.label} className="inline-flex items-center gap-1.5">
          <KbdGroup>
            {item.keys.map((key) => (
              <Kbd key={key} className="border bg-card">
                {key}
              </Kbd>
            ))}
          </KbdGroup>
          {item.label}
        </span>
      ))}
    </div>
  );
}

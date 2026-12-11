'use client';

import type { Permission } from '@dokanflow/shared';
import {
  ChartColumnIcon,
  HandCoinsIcon,
  LayoutDashboardIcon,
  Loader2Icon,
  LogOutIcon,
  MenuIcon,
  PackageIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  ReceiptTextIcon,
  ScanBarcodeIcon,
  SparklesIcon,
  TagsIcon,
  UserCogIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect, useState } from 'react';
import { Logo, LogoMark } from '@/components/brand/logo';
import { FormMessage } from '@/components/form/field';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useT } from '@/i18n/i18n';
import type { MessageKey } from '@/i18n/messages/en';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';

interface NavItem {
  href: string;
  label: MessageKey;
  icon: LucideIcon;
  permission?: Permission;
}

const NAV_GROUPS: readonly { label: MessageKey | null; items: readonly NavItem[] }[] = [
  { label: null, items: [{ href: '/app', label: 'nav.home', icon: LayoutDashboardIcon }] },
  {
    label: 'shell.group.sell',
    items: [
      { href: '/app/pos', label: 'nav.pos', icon: ScanBarcodeIcon, permission: 'sale:create' },
      { href: '/app/sales', label: 'nav.sales', icon: ReceiptTextIcon, permission: 'sale:read' },
    ],
  },
  {
    label: 'shell.group.people',
    items: [
      {
        href: '/app/customers',
        label: 'nav.customers',
        icon: UsersIcon,
        permission: 'customer:read',
      },
      { href: '/app/dues', label: 'nav.dues', icon: HandCoinsIcon, permission: 'customer:read' },
    ],
  },
  {
    label: 'shell.group.stock',
    items: [
      {
        href: '/app/products',
        label: 'nav.products',
        icon: PackageIcon,
        permission: 'catalog:read',
      },
      {
        href: '/app/categories',
        label: 'nav.categories',
        icon: TagsIcon,
        permission: 'catalog:read',
      },
    ],
  },
  {
    label: 'shell.group.shop',
    items: [
      {
        href: '/app/reports',
        label: 'nav.reports',
        icon: ChartColumnIcon,
        permission: 'report:read',
      },
      { href: '/app/staff', label: 'nav.staff', icon: UserCogIcon, permission: 'staff:read' },
    ],
  },
];

function isActive(pathname: string, href: string): boolean {
  return href === '/app'
    ? pathname === '/app'
    : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Wraps every signed-in page. Redirects to /login without a session and to
 * /change-password while a temporary password is in use. These redirects are a
 * convenience: the API enforces the same rules on every request.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const { status, session, client } = useAuth();
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [collapsedChoice, setCollapsedChoice] = useState<boolean | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const isPos = pathname.startsWith('/app/pos');
  // The POS starts with the rail collapsed for room; any explicit choice wins.
  const collapsed = collapsedChoice ?? isPos;

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
    else if (session?.user.mustChangePassword) router.replace('/change-password');
  }, [status, session, router]);

  if (status !== 'authenticated' || !session || session.user.mustChangePassword) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center gap-4" role="status">
        <LogoMark className="size-10 animate-pulse" />
        <span className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2Icon className="size-4 animate-spin" aria-hidden />
          {t('common.loading')}
        </span>
      </main>
    );
  }

  async function switchShop(tenantId: string) {
    setSwitching(true);
    setError(null);
    try {
      await client.switchTenant(tenantId);
      router.replace('/app');
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setSwitching(false);
    }
  }

  async function logout() {
    try {
      await client.logout();
    } finally {
      router.replace('/login');
    }
  }

  const shopControl = (compact: boolean) => (
    <ShopSwitcher
      compact={compact}
      switching={switching}
      onSwitch={(id) => {
        void switchShop(id);
      }}
    />
  );

  return (
    <div className="flex min-h-dvh">
      <a
        href="#content"
        className="sr-only z-50 rounded-md bg-primary px-3 py-2 text-sm text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        {t('shell.skipToContent')}
      </a>

      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground md:flex print:hidden',
          'transition-[width] duration-200 ease-snappy',
          collapsed ? 'w-16' : 'w-64',
        )}
      >
        <div className={cn('flex h-14 items-center px-3', collapsed && 'justify-center px-0')}>
          <Link
            href="/app"
            aria-label={t('app.name')}
            className="rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
          >
            <Logo collapsed={collapsed} />
          </Link>
        </div>

        <div className={cn('px-3 pb-2', collapsed && 'px-2')}>{shopControl(collapsed)}</div>

        <SidebarNav pathname={pathname} collapsed={collapsed} />

        <div
          className={cn(
            'mt-auto space-y-1 border-t border-sidebar-border p-3',
            collapsed && 'flex flex-col items-center px-2',
          )}
        >
          <UserChip collapsed={collapsed} />
          <div className={cn('flex items-center gap-1', collapsed && 'flex-col')}>
            <LogoutButton
              collapsed={collapsed}
              onLogout={() => {
                void logout();
              }}
            />
            <ThemeToggle className={cn(!collapsed && 'ml-auto')} />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={collapsed ? t('shell.expand') : t('shell.collapse')}
                  aria-expanded={!collapsed}
                  onClick={() => {
                    setCollapsedChoice(!collapsed);
                  }}
                >
                  {collapsed ? <PanelLeftOpenIcon /> : <PanelLeftCloseIcon />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="right">
                {collapsed ? t('shell.expand') : t('shell.collapse')}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur md:hidden print:hidden">
          <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" aria-label={t('shell.openMenu')}>
                <MenuIcon />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 gap-0 bg-sidebar p-0">
              <SheetTitle className="sr-only">{t('shell.navLabel')}</SheetTitle>
              <div className="flex h-14 items-center px-4">
                <Logo />
              </div>
              <div className="px-3 pb-2">{shopControl(false)}</div>
              <SidebarNav
                pathname={pathname}
                collapsed={false}
                onNavigate={() => {
                  setMobileOpen(false);
                }}
              />
              <div className="mt-auto space-y-2 border-t border-sidebar-border p-3">
                <UserChip collapsed={false} />
                <LogoutButton
                  collapsed={false}
                  onLogout={() => {
                    void logout();
                  }}
                />
              </div>
            </SheetContent>
          </Sheet>
          <Link href="/app" aria-label={t('app.name')} className="rounded-md">
            <Logo />
          </Link>
          <ThemeToggle className="ml-auto" />
        </header>

        {session.user.isDemo ? <DemoBanner /> : null}

        <main
          id="content"
          tabIndex={-1}
          className={cn(
            'flex min-w-0 flex-1 flex-col outline-none',
            !isPos &&
              'mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8 print:max-w-none print:p-0',
          )}
        >
          {switching ? (
            <p className="mb-4 text-sm text-muted-foreground" role="status">
              {t('nav.switchingShop')}
            </p>
          ) : null}
          {error ? (
            <FormMessage kind="error" className="mb-4">
              {error}
            </FormMessage>
          ) : null}
          {children}
        </main>
      </div>
    </div>
  );
}

function SidebarNav({
  pathname,
  collapsed,
  onNavigate,
}: {
  pathname: string;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const t = useT();
  const { can } = useAuth();
  const groups = NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => !item.permission || can(item.permission)),
  })).filter((group) => group.items.length > 0);

  return (
    <nav aria-label={t('shell.navLabel')} className="flex-1 overflow-y-auto px-3 py-2">
      {groups.map((group, index) => (
        <div key={group.label ?? 'top'} className={cn(index > 0 && 'mt-4')}>
          {group.label && !collapsed ? (
            <p className="mb-1 px-2 text-[0.7rem] font-medium tracking-wider text-muted-foreground uppercase">
              {t(group.label)}
            </p>
          ) : null}
          {group.label && collapsed ? (
            <div className="mx-auto mb-2 h-px w-6 bg-sidebar-border" />
          ) : null}
          <ul className="space-y-0.5">
            {group.items.map((item) => (
              <li key={item.href}>
                <NavLink
                  item={item}
                  active={isActive(pathname, item.href)}
                  collapsed={collapsed}
                  onNavigate={onNavigate}
                />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function NavLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  collapsed: boolean;
  onNavigate: (() => void) | undefined;
}) {
  const t = useT();
  const label = t(item.label);
  const Icon = item.icon;
  const link = (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      aria-label={collapsed ? label : undefined}
      onClick={onNavigate}
      className={cn(
        'relative flex h-9 items-center gap-3 rounded-md px-2 text-sm font-medium outline-none',
        'transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-sidebar-ring',
        active
          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
          : 'text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
        collapsed && 'justify-center px-0',
      )}
    >
      {active ? (
        <span
          aria-hidden
          className={cn(
            'absolute top-1.5 bottom-1.5 w-1 rounded-r-full bg-sidebar-primary',
            collapsed ? '-left-2' : '-left-3',
          )}
        />
      ) : null}
      <Icon
        className={cn('size-[1.1rem] shrink-0', active ? 'text-sidebar-primary' : 'opacity-80')}
        aria-hidden
      />
      {collapsed ? null : <span className="truncate">{label}</span>}
    </Link>
  );
  if (!collapsed) return link;
  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

/** A native select labelled "Shop" when the user has several shops; a label otherwise. */
function ShopSwitcher({
  compact,
  switching,
  onSwitch,
}: {
  compact: boolean;
  switching: boolean;
  onSwitch: (tenantId: string) => void;
}) {
  const t = useT();
  const { session } = useAuth();
  if (!session) return null;
  const badge = (
    <span
      aria-hidden
      className="flex size-8 shrink-0 items-center justify-center rounded-md bg-secondary text-xs font-semibold text-secondary-foreground"
    >
      {initials(session.tenant.name)}
    </span>
  );
  if (compact) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="mx-auto flex w-fit" tabIndex={0} aria-label={session.tenant.name}>
            {badge}
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">{session.tenant.name}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <div className="flex items-center gap-2.5 rounded-lg border border-sidebar-border bg-card p-1.5 shadow-xs">
      {badge}
      {session.memberships.length > 1 ? (
        <label className="min-w-0 flex-1">
          <span className="sr-only">{t('nav.shop')}</span>
          <NativeSelect
            className="[&_select]:h-8 [&_select]:border-0 [&_select]:bg-transparent [&_select]:pl-0 [&_select]:font-medium [&_select]:shadow-none dark:[&_select]:bg-transparent"
            value={session.tenant.id}
            disabled={switching}
            onChange={(e) => {
              onSwitch(e.target.value);
            }}
          >
            {session.memberships.map((m) => (
              <option key={m.tenantId} value={m.tenantId}>
                {m.tenantName}
              </option>
            ))}
          </NativeSelect>
        </label>
      ) : (
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{session.tenant.name}</span>
      )}
    </div>
  );
}

function UserChip({ collapsed }: { collapsed: boolean }) {
  const t = useT();
  const { session } = useAuth();
  if (!session) return null;
  const avatar = (
    <span
      className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
      aria-hidden
    >
      {initials(session.user.name)}
    </span>
  );
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex" tabIndex={0} aria-label={session.user.name}>
            {avatar}
          </span>
        </TooltipTrigger>
        <TooltipContent side="right">
          {session.user.name} · {t(`role.${session.role}`)}
        </TooltipContent>
      </Tooltip>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-2.5 px-1 py-1">
      {avatar}
      <span className="min-w-0">
        <span className="block truncate text-sm font-medium">{session.user.name}</span>
        <span className="block text-xs text-muted-foreground">{t(`role.${session.role}`)}</span>
      </span>
    </div>
  );
}

function LogoutButton({ collapsed, onLogout }: { collapsed: boolean; onLogout: () => void }) {
  const t = useT();
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={t('nav.logout')} onClick={onLogout}>
            <LogOutIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="right">{t('nav.logout')}</TooltipContent>
      </Tooltip>
    );
  }
  return (
    <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onLogout}>
      <LogOutIcon aria-hidden />
      {t('nav.logout')}
    </Button>
  );
}

function DemoBanner() {
  const t = useT();
  return (
    <div
      className="flex items-center justify-center gap-2 border-b border-primary/15 bg-secondary px-4 py-2 text-center text-xs text-secondary-foreground sm:text-sm print:hidden"
      role="note"
    >
      <SparklesIcon className="size-3.5 shrink-0" aria-hidden />
      {t('demo.banner')}
    </div>
  );
}

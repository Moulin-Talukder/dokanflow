'use client';

import {
  ArrowRightIcon,
  BadgeCheckIcon,
  BoxesIcon,
  CodeXmlIcon,
  DatabaseZapIcon,
  FingerprintIcon,
  HandCoinsIcon,
  LockKeyholeIcon,
  type LucideIcon,
  RepeatIcon,
  ScanBarcodeIcon,
  SmartphoneIcon,
  SparklesIcon,
  StoreIcon,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { ApiStatus } from '@/components/api-status';
import { Logo } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import type { MessageKey } from '@/i18n/messages/en';
import { useAuth } from '@/lib/auth/auth-provider';
import { publicEnv } from '@/lib/env';
import { cn } from '@/lib/utils';

const FEATURES: readonly { icon: LucideIcon; title: MessageKey; body: MessageKey }[] = [
  { icon: ScanBarcodeIcon, title: 'landing.feature.pos', body: 'landing.feature.posBody' },
  { icon: BoxesIcon, title: 'landing.feature.stock', body: 'landing.feature.stockBody' },
  { icon: HandCoinsIcon, title: 'landing.feature.dues', body: 'landing.feature.duesBody' },
  {
    icon: SmartphoneIcon,
    title: 'landing.feature.payments',
    body: 'landing.feature.paymentsBody',
  },
  { icon: StoreIcon, title: 'landing.feature.shops', body: 'landing.feature.shopsBody' },
  { icon: BadgeCheckIcon, title: 'landing.feature.roles', body: 'landing.feature.rolesBody' },
];

const ENGINEERING: readonly { icon: LucideIcon; title: MessageKey; body: MessageKey }[] = [
  { icon: DatabaseZapIcon, title: 'landing.eng.rls', body: 'landing.eng.rlsBody' },
  { icon: LockKeyholeIcon, title: 'landing.eng.locking', body: 'landing.eng.lockingBody' },
  { icon: RepeatIcon, title: 'landing.eng.idempotency', body: 'landing.eng.idempotencyBody' },
  { icon: FingerprintIcon, title: 'landing.eng.auth', body: 'landing.eng.authBody' },
];

const STACK: readonly { group: MessageKey; items: readonly string[] }[] = [
  {
    group: 'landing.stack.web',
    items: [
      'Next.js 16',
      'React 19',
      'TypeScript',
      'Tailwind CSS 4',
      'shadcn/ui',
      'TanStack Query',
    ],
  },
  {
    group: 'landing.stack.api',
    items: ['NestJS 12', 'Prisma 7', 'Zod 4', 'OpenAPI', 'BullMQ', 'Argon2'],
  },
  {
    group: 'landing.stack.data',
    items: [
      'PostgreSQL 18 + RLS',
      'Redis 8',
      'Docker Compose',
      'GitHub Actions',
      'Vitest',
      'Playwright',
    ],
  },
];

const SHOWCASE: readonly {
  image: string;
  title: MessageKey;
  body: MessageKey;
  points: readonly MessageKey[];
}[] = [
  {
    image: 'products',
    title: 'landing.show.stock',
    body: 'landing.show.stockBody',
    points: ['landing.show.stock1', 'landing.show.stock2', 'landing.show.stock3'],
  },
  {
    image: 'customer',
    title: 'landing.show.dues',
    body: 'landing.show.duesBody',
    points: ['landing.show.dues1', 'landing.show.dues2', 'landing.show.dues3'],
  },
];

/** A real screenshot in the visitor's theme: both are rendered, CSS shows one. */
function Screenshot({
  name,
  alt,
  priority = false,
  className,
}: {
  name: string;
  alt: string;
  priority?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border bg-card shadow-2xl ring-1 shadow-black/10 ring-black/5 dark:shadow-black/40',
        className,
      )}
    >
      <div className="flex h-7 items-center gap-1.5 border-b bg-muted/60 px-3" aria-hidden>
        <span className="size-2.5 rounded-full bg-[#ff5f57]" />
        <span className="size-2.5 rounded-full bg-[#febc2e]" />
        <span className="size-2.5 rounded-full bg-[#28c840]" />
      </div>
      <Image
        src={`/screenshots/${name}-light.png`}
        alt={alt}
        width={1440}
        height={900}
        priority={priority}
        sizes="(min-width: 1024px) 960px, 100vw"
        className="block h-auto w-full dark:hidden"
      />
      <Image
        src={`/screenshots/${name}-dark.png`}
        alt={alt}
        width={1440}
        height={900}
        priority={priority}
        sizes="(min-width: 1024px) 960px, 100vw"
        className="hidden h-auto w-full dark:block"
      />
    </div>
  );
}

export function Landing() {
  const t = useT();
  const { status } = useAuth();
  const signedIn = status === 'authenticated';
  const demoHref = publicEnv.NEXT_PUBLIC_DEMO_ENABLED ? '/login?demo=1' : '/register';
  const repo = publicEnv.NEXT_PUBLIC_REPO_URL;

  const primaryCta = signedIn ? (
    <Button asChild size="lg" className="h-11 px-6">
      <Link href="/app">
        {t('landing.openApp')}
        <ArrowRightIcon aria-hidden />
      </Link>
    </Button>
  ) : (
    <Button asChild size="lg" className="h-11 px-6">
      <Link href={demoHref}>
        <SparklesIcon aria-hidden />
        {t('landing.tryDemo')}
      </Link>
    </Button>
  );

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-40 border-b border-transparent bg-background/80 backdrop-blur supports-[backdrop-filter]:bg-background/70">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-4 sm:px-6">
          <Link href="/" aria-label={t('app.name')} className="rounded-md">
            <Logo />
          </Link>
          <nav
            aria-label={t('landing.nav')}
            className="ml-6 hidden items-center gap-6 text-sm text-muted-foreground md:flex"
          >
            <a href="#features" className="hover:text-foreground">
              {t('landing.nav.features')}
            </a>
            <a href="#engineering" className="hover:text-foreground">
              {t('landing.nav.engineering')}
            </a>
            <a href="#stack" className="hover:text-foreground">
              {t('landing.nav.stack')}
            </a>
          </nav>
          <div className="ml-auto flex items-center gap-1 sm:gap-2">
            <Button asChild variant="ghost" size="icon" className="hidden sm:inline-flex">
              <a
                href={repo}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('landing.github')}
              >
                <CodeXmlIcon />
              </a>
            </Button>
            <ThemeToggle />
            {signedIn ? (
              <Button asChild size="sm">
                <Link href="/app">{t('landing.openApp')}</Link>
              </Button>
            ) : (
              <>
                <Button asChild variant="ghost" size="sm">
                  <Link href="/login">{t('landing.login')}</Link>
                </Button>
                <Button asChild size="sm" className="hidden sm:inline-flex">
                  <Link href={demoHref}>{t('landing.tryDemo')}</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div
            aria-hidden
            className="absolute inset-x-0 -top-40 -z-10 mx-auto h-[36rem] max-w-5xl rounded-full bg-primary/15 blur-3xl dark:bg-primary/10"
          />
          <div
            aria-hidden
            className="absolute inset-0 -z-10 [background-image:linear-gradient(var(--border)_1px,transparent_1px),linear-gradient(90deg,var(--border)_1px,transparent_1px)] [background-size:44px_44px] [mask-image:radial-gradient(ellipse_at_top,black_30%,transparent_70%)] opacity-60"
          />
          <div className="mx-auto max-w-6xl px-4 pt-16 pb-12 text-center sm:px-6 sm:pt-24">
            <p className="mx-auto inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium shadow-xs">
              <span className="size-1.5 rounded-full bg-brand-coral" aria-hidden />
              {t('landing.eyebrow')}
              <span className="hidden font-bangla text-muted-foreground sm:inline" lang="bn">
                · {t('brand.taglineBn')}
              </span>
            </p>
            <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-6xl">
              {t('landing.title')}
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-lg text-pretty text-muted-foreground">
              {t('app.tagline')} {t('landing.lead')}
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              {primaryCta}
              <Button asChild variant="outline" size="lg" className="h-11 bg-card px-6">
                <a href={repo} target="_blank" rel="noopener noreferrer">
                  <CodeXmlIcon aria-hidden />
                  {t('landing.github')}
                </a>
              </Button>
            </div>
            {!signedIn ? (
              <p className="mt-4 text-sm text-muted-foreground">
                {t('landing.or')}{' '}
                <Link
                  href="/register"
                  className="font-medium text-primary underline-offset-4 hover:underline"
                >
                  {t('landing.register')}
                </Link>
              </p>
            ) : null}
          </div>
          <div className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
            <Screenshot name="pos" alt={t('landing.alt.pos')} priority />
          </div>
        </section>

        {/* Features */}
        <section id="features" className="scroll-mt-20 border-t bg-muted/30 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading
              eyebrow={t('landing.nav.features')}
              title={t('landing.features.title')}
              lead={t('landing.features.lead')}
            />
            <ul className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <li key={title} className="rounded-xl border bg-card p-5 shadow-xs">
                  <span className="flex size-10 items-center justify-center rounded-lg bg-secondary text-secondary-foreground">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <h3 className="mt-4 font-semibold">{t(title)}</h3>
                  <p className="mt-1.5 text-sm text-muted-foreground">{t(body)}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Showcase */}
        <section className="py-20" aria-label={t('landing.show.label')}>
          <div className="mx-auto max-w-6xl space-y-24 px-4 sm:px-6">
            {SHOWCASE.map((item, index) => (
              <div
                key={item.image}
                className="grid items-center gap-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
              >
                <div className={cn(index % 2 === 1 && 'lg:order-2')}>
                  <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                    {t(item.title)}
                  </h2>
                  <p className="mt-3 text-muted-foreground">{t(item.body)}</p>
                  <ul className="mt-6 space-y-3">
                    {item.points.map((point) => (
                      <li key={point} className="flex gap-3 text-sm">
                        <BadgeCheckIcon
                          className="mt-0.5 size-4 shrink-0 text-primary"
                          aria-hidden
                        />
                        {t(point)}
                      </li>
                    ))}
                  </ul>
                </div>
                <Screenshot name={item.image} alt={t(item.title)} />
              </div>
            ))}
          </div>
        </section>

        {/* Engineering */}
        <section id="engineering" className="scroll-mt-20 border-t bg-muted/30 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading
              eyebrow={t('landing.nav.engineering')}
              title={t('landing.eng.title')}
              lead={t('landing.eng.lead')}
            />
            <ul className="mt-12 grid gap-4 md:grid-cols-2">
              {ENGINEERING.map(({ icon: Icon, title, body }) => (
                <li key={title} className="flex gap-4 rounded-xl border bg-card p-5 shadow-xs">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <div>
                    <h3 className="font-semibold">{t(title)}</h3>
                    <p className="mt-1.5 text-sm text-muted-foreground">{t(body)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Tech stack */}
        <section id="stack" className="scroll-mt-20 py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading eyebrow={t('landing.nav.stack')} title={t('landing.stack.title')} />
            <div className="mt-12 grid gap-4 md:grid-cols-3">
              {STACK.map((group) => (
                <div key={group.group} className="rounded-xl border bg-card p-5 shadow-xs">
                  <h3 className="text-sm font-medium text-muted-foreground">{t(group.group)}</h3>
                  <ul className="mt-4 flex flex-wrap gap-2">
                    {group.items.map((item) => (
                      <li
                        key={item}
                        className="rounded-md border bg-background px-2.5 py-1 font-mono text-xs"
                      >
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Call to action */}
        <section className="px-4 pb-20 sm:px-6">
          <div className="relative mx-auto max-w-6xl overflow-hidden rounded-2xl bg-[oklch(0.3_0.06_165)] px-6 py-14 text-center text-white sm:px-12 dark:bg-[oklch(0.24_0.045_165)]">
            <div
              aria-hidden
              className="absolute -top-24 left-1/2 size-96 -translate-x-1/2 rounded-full bg-[oklch(0.62_0.14_160)] opacity-30 blur-3xl"
            />
            <h2 className="relative text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
              {t('landing.cta.title')}
            </h2>
            <p className="relative mx-auto mt-3 max-w-xl text-white/75">{t('landing.cta.lead')}</p>
            <div className="relative mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <Button
                asChild
                size="lg"
                className="h-11 bg-white px-6 text-[oklch(0.3_0.06_165)] hover:bg-white/90"
              >
                <Link href={signedIn ? '/app' : demoHref}>
                  {signedIn ? t('landing.openApp') : t('landing.tryDemo')}
                  <ArrowRightIcon aria-hidden />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                size="lg"
                className="h-11 border-white/30 bg-transparent px-6 text-white hover:bg-white/10 hover:text-white dark:bg-transparent"
              >
                <a href={repo} target="_blank" rel="noopener noreferrer">
                  <CodeXmlIcon aria-hidden />
                  {t('landing.github')}
                </a>
              </Button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1fr_22rem]">
          <div className="space-y-3">
            <Logo />
            <p className="max-w-sm text-sm text-muted-foreground">{t('landing.footer')}</p>
            <p className="text-xs text-muted-foreground">{t('login.footer')}</p>
          </div>
          <ApiStatus />
        </div>
      </footer>
    </div>
  );
}

function SectionHeading({
  eyebrow,
  title,
  lead,
}: {
  eyebrow: string;
  title: string;
  lead?: string;
}) {
  return (
    <div className="mx-auto max-w-2xl text-center">
      <p className="text-sm font-medium text-primary">{eyebrow}</p>
      <h2 className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">
        {title}
      </h2>
      {lead ? <p className="mt-4 text-muted-foreground">{lead}</p> : null}
    </div>
  );
}

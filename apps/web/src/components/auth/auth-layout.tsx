'use client';

import { formatPoisha } from '@dokanflow/shared';
import {
  CheckIcon,
  CoinsIcon,
  LockKeyholeIcon,
  ShieldCheckIcon,
  TrendingUpIcon,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Logo } from '@/components/brand/logo';
import { ThemeToggle } from '@/components/theme/theme-toggle';
import { useT } from '@/i18n/i18n';
import type { MessageKey } from '@/i18n/messages/en';

const TRUST: readonly { icon: LucideIcon; key: MessageKey }[] = [
  { icon: LockKeyholeIcon, key: 'login.trust.locking' },
  { icon: ShieldCheckIcon, key: 'login.trust.isolation' },
  { icon: CoinsIcon, key: 'login.trust.money' },
];

/** Split layout for the sign-in pages: the brand story beside the form. */
export function AuthLayout({
  title,
  lead,
  children,
  footer,
}: {
  title: string;
  lead?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const t = useT();
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <BrandPanel />
      <div className="flex flex-col px-4 py-6 sm:px-8">
        <div className="flex items-center justify-between">
          <Link href="/" aria-label={t('app.name')} className="rounded-md lg:invisible">
            <Logo />
          </Link>
          <ThemeToggle />
        </div>
        <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          {lead ? <div className="mt-1.5 text-sm text-muted-foreground">{lead}</div> : null}
          <div className="mt-8">{children}</div>
          {footer ? (
            <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>
          ) : null}
        </main>
        <p className="text-center text-xs text-muted-foreground">{t('login.footer')}</p>
      </div>
    </div>
  );
}

function BrandPanel() {
  const t = useT();
  return (
    <div className="relative hidden overflow-hidden bg-[oklch(0.3_0.06_165)] text-white lg:flex lg:flex-col dark:bg-[oklch(0.22_0.04_165)]">
      <div
        aria-hidden
        className="absolute inset-0 [background-image:linear-gradient(white_1px,transparent_1px),linear-gradient(90deg,white_1px,transparent_1px)] [background-size:32px_32px] opacity-[0.07]"
      />
      <div
        aria-hidden
        className="absolute -top-40 -right-32 size-[34rem] rounded-full bg-[oklch(0.62_0.14_160)] opacity-30 blur-3xl"
      />
      <div
        aria-hidden
        className="absolute -bottom-48 -left-24 size-[26rem] rounded-full bg-[oklch(0.75_0.15_75)] opacity-15 blur-3xl"
      />
      <div className="relative flex flex-1 flex-col p-10 xl:p-14">
        <Link href="/" aria-label={t('app.name')} className="w-fit rounded-md">
          <Logo tone="inverted" />
        </Link>
        <div className="mt-auto max-w-lg">
          <p className="font-bangla text-lg text-[oklch(0.88_0.08_162)]" lang="bn">
            {t('brand.taglineBn')}
          </p>
          <h2 className="mt-3 text-[2.1rem] leading-[1.15] font-semibold tracking-tight text-balance">
            {t('login.heroTitle')}
          </h2>
          <p className="mt-4 text-base text-white/75">{t('login.heroLead')}</p>
          <ul className="mt-8 space-y-3">
            {TRUST.map(({ icon: Icon, key }) => (
              <li key={key} className="flex items-start gap-3 text-sm text-white/85">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-white/10 ring-1 ring-white/15">
                  <Icon className="size-3.5" aria-hidden />
                </span>
                {t(key)}
              </li>
            ))}
          </ul>
        </div>
        <SampleCards />
      </div>
    </div>
  );
}

/** A sample receipt and today's sales: decorative, so hidden from assistive tech. */
function SampleCards() {
  const t = useT();
  const lines = [
    { name: 'Miniket Rice · 5 kg', amount: 39_000 },
    { name: 'Teer Soybean Oil 1 L × 2', amount: 39_000 },
    { name: 'Farm Eggs (dozen)', amount: 15_000 },
  ];
  return (
    <div className="relative mt-12 h-52" aria-hidden>
      <div className="absolute bottom-0 left-0 w-72 animate-in rounded-xl bg-white p-4 text-[oklch(0.22_0.012_70)] shadow-2xl shadow-black/30 duration-700 fade-in-0 slide-in-from-bottom-4">
        <div className="flex items-center justify-between text-xs text-[oklch(0.5_0.012_70)]">
          <span className="font-medium tracking-wide uppercase">{t('login.sample.receipt')}</span>
          <span className="font-mono">INV-000245</span>
        </div>
        <ul className="mt-3 space-y-1.5 text-sm">
          {lines.map((line) => (
            <li key={line.name} className="flex justify-between gap-4">
              <span className="truncate">{line.name}</span>
              <span className="tabular-nums">{formatPoisha(line.amount)}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex items-center justify-between border-t border-dashed border-[oklch(0.85_0.006_85)] pt-3">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[oklch(0.95_0.03_162)] px-2 py-0.5 text-xs font-medium text-[oklch(0.4_0.09_162)]">
            <CheckIcon className="size-3" />
            {t('login.sample.paid')}
          </span>
          <span className="text-base font-semibold tabular-nums">{formatPoisha(93_000)}</span>
        </div>
      </div>
      <div className="absolute right-0 bottom-20 w-56 animate-in rounded-xl border border-white/15 bg-white/10 p-4 shadow-xl backdrop-blur-md delay-150 duration-700 fill-mode-both fade-in-0 slide-in-from-bottom-6">
        <p className="text-xs text-white/70">{t('login.sample.today')}</p>
        <p className="mt-1 text-2xl font-semibold tabular-nums">{formatPoisha(1_864_000)}</p>
        <p className="mt-1 inline-flex items-center gap-1 text-xs text-[oklch(0.85_0.12_162)]">
          <TrendingUpIcon className="size-3.5" />
          {t('login.sample.vsYesterday', { change: '+12%' })}
        </p>
      </div>
    </div>
  );
}

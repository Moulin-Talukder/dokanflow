import { cn } from '@/lib/utils';

/**
 * The DokanFlow mark: a shop awning (dokan) above a rising line (flow) that ends in
 * a coral sun. Decorative by default; pass a label when it stands alone.
 */
export function LogoMark({ className, label }: { className?: string; label?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      className={cn('size-8 shrink-0', className)}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <rect width="32" height="32" rx="8" className="fill-primary" />
      <path
        d="M7 9.5A2.5 2.5 0 0 1 9.5 7h13A2.5 2.5 0 0 1 25 9.5V13a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0Z"
        className="fill-primary-foreground"
      />
      <path
        d="M8.5 24.5 13.5 20l3.5 2.5 5-4.5"
        fill="none"
        strokeWidth="2.25"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-primary-foreground"
      />
      <circle cx="23.5" cy="17.5" r="2.25" className="fill-brand-coral" />
    </svg>
  );
}

export function Wordmark({
  className,
  tone = 'default',
}: {
  className?: string;
  tone?: 'default' | 'inverted';
}) {
  return (
    <span
      className={cn(
        'text-[1.05rem] font-semibold tracking-tight',
        tone === 'inverted' && 'text-white',
        className,
      )}
    >
      Dokan
      <span className={tone === 'inverted' ? 'text-[oklch(0.85_0.12_162)]' : 'text-primary'}>
        Flow
      </span>
    </span>
  );
}

export function Logo({
  className,
  collapsed = false,
  tone = 'default',
}: {
  className?: string;
  collapsed?: boolean;
  tone?: 'default' | 'inverted';
}) {
  return (
    <span className={cn('inline-flex items-center gap-2.5', className)}>
      <LogoMark />
      {collapsed ? null : <Wordmark tone={tone} />}
    </span>
  );
}

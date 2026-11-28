import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  tone,
  className,
  testId,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: 'warning' | 'destructive' | 'success';
  className?: string;
  testId?: string;
}) {
  return (
    <div className={cn('rounded-xl border bg-card p-4 shadow-xs', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{label}</span>
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground',
            tone === 'warning' && 'bg-warning/15 text-warning-foreground',
            tone === 'destructive' && 'bg-destructive/10 text-destructive',
            tone === 'success' && 'bg-success/10 text-success',
          )}
          aria-hidden
        >
          <Icon className="size-3.5" />
        </span>
      </div>
      <p className="mt-2 text-2xl font-semibold tracking-tight tabular-nums" data-testid={testId}>
        {value}
      </p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

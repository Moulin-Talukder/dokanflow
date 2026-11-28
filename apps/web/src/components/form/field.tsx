import { CircleAlertIcon, CircleCheckIcon } from 'lucide-react';
import type { InputHTMLAttributes, ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  /** Classes for the wrapper (the input itself takes `className`). */
  wrapperClassName?: string;
}

/** A labelled input with hint and error text wired up for screen readers. */
export function Field({
  id,
  label,
  hint,
  error,
  wrapperClassName,
  className,
  ...input
}: FieldProps) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null]
    .filter(Boolean)
    .join(' ');
  return (
    <div className={cn('grid gap-2', wrapperClassName)}>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={cn('h-10', className)}
        {...input}
      />
      <FieldHint id={id} hint={hint} />
      <FieldError id={id} error={error} />
    </div>
  );
}

/** Hint text for a control, referenced by `aria-describedby="<id>-hint"`. */
export function FieldHint({ id, hint }: { id: string; hint?: ReactNode }) {
  if (!hint) return null;
  return (
    <p id={`${id}-hint`} className="text-xs text-muted-foreground">
      {hint}
    </p>
  );
}

/** Error text for a control, referenced by `aria-describedby="<id>-error"`. */
export function FieldError({ id, error }: { id: string; error?: string | undefined }) {
  if (!error) return null;
  return (
    <p id={`${id}-error`} className="text-sm text-destructive" role="alert">
      {error}
    </p>
  );
}

/** A form-level outcome: errors are announced immediately, successes politely. */
export function FormMessage({
  kind,
  children,
  className,
}: {
  kind: 'error' | 'success';
  children: ReactNode;
  className?: string;
}) {
  const Icon = kind === 'error' ? CircleAlertIcon : CircleCheckIcon;
  return (
    <div
      className={cn(
        'flex items-start gap-2.5 rounded-lg border px-3.5 py-2.5 text-sm animate-in fade-in-0 slide-in-from-top-1 duration-200',
        kind === 'error'
          ? 'border-destructive/30 bg-destructive/8 text-destructive'
          : 'border-success/30 bg-success/8 text-foreground',
        className,
      )}
      role={kind === 'error' ? 'alert' : 'status'}
    >
      <Icon
        className={cn('mt-0.5 size-4 shrink-0', kind === 'success' && 'text-success')}
        aria-hidden
      />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

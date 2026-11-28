'use client';

import { SearchIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/** A search field with an icon. The label stays for screen readers; the placeholder shows. */
export function SearchInput({
  id,
  label,
  className,
  trailing,
  ...input
}: ComponentProps<'input'> & { id: string; label: string; trailing?: ReactNode }) {
  return (
    <div className={cn('relative min-w-0', className)}>
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <SearchIcon
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden
      />
      <Input
        id={id}
        type="search"
        className={cn('h-9 pl-9', trailing ? 'pr-9' : null)}
        {...input}
      />
      {trailing ? (
        <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2">
          {trailing}
        </span>
      ) : null}
    </div>
  );
}

/** A native checkbox with its label, themed with the brand colour. */
export function FilterCheckbox({
  label,
  className,
  ...input
}: Omit<ComponentProps<'input'>, 'type'> & { label: string }) {
  return (
    <label
      className={cn(
        'inline-flex cursor-pointer items-center gap-2 text-sm select-none has-disabled:cursor-not-allowed has-disabled:opacity-60',
        className,
      )}
    >
      <input
        type="checkbox"
        className="size-4 rounded border-input accent-primary focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
        {...input}
      />
      {label}
    </label>
  );
}

/** The bar above a list: search and filters, wrapping on narrow screens. */
export function FilterBar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-3 border-b p-3 sm:flex-row sm:flex-wrap sm:items-center',
        className,
      )}
    >
      {children}
    </div>
  );
}

'use client';

import { changePasswordRequestSchema } from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Loader2Icon } from 'lucide-react';
import Link from 'next/link';
import { Field, FormMessage } from '@/components/form/field';
import { LogoMark } from '@/components/brand/logo';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage, fieldErrors } from '@/lib/error-message';
import { AuthLayout } from './auth-layout';

/** The shared request schema plus a confirmation field that never leaves the browser. */
const formSchema = changePasswordRequestSchema
  .and(z.object({ confirmPassword: z.string() }))
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ['confirmPassword'],
    message: 'changePassword.mismatch',
  });
type FormValues = z.infer<typeof formSchema>;

export function ChangePasswordForm() {
  const t = useT();
  const router = useRouter();
  const { client, status, session } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string>>({});
  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });
  const { errors, isSubmitting } = form.formState;

  useEffect(() => {
    if (status === 'anonymous') router.replace('/login');
  }, [status, router]);

  const onSubmit = form.handleSubmit(async ({ currentPassword, newPassword }) => {
    setError(null);
    setServerFieldErrors({});
    try {
      await client.changePassword({ currentPassword, newPassword });
      router.replace('/app');
    } catch (e) {
      const fields = fieldErrors(e);
      if (Object.keys(fields).length > 0) setServerFieldErrors(fields);
      else setError(errorMessage(e, t));
    }
  });

  if (status !== 'authenticated') {
    return (
      <main className="flex min-h-dvh items-center justify-center" role="status">
        <LogoMark className="size-10 animate-pulse" />
        <span className="sr-only">{t('common.loading')}</span>
      </main>
    );
  }

  // The public demo account keeps its password, so visitors cannot lock each other out.
  if (session?.user.isDemo) {
    return (
      <AuthLayout title={t('changePassword.title')}>
        <FormMessage kind="error">{t('demo.restricted')}</FormMessage>
        <Button asChild variant="outline" className="mt-4 w-full">
          <Link href="/app">{t('common.back')}</Link>
        </Button>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout
      title={t('changePassword.title')}
      lead={session?.user.mustChangePassword ? undefined : t('changePassword.lead')}
    >
      {session?.user.mustChangePassword ? (
        <FormMessage kind="error" className="mb-5">
          {t('changePassword.required')}
        </FormMessage>
      ) : null}
      <form className="space-y-5" onSubmit={(event) => void onSubmit(event)} noValidate>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        <Field
          id="currentPassword"
          type="password"
          label={t('changePassword.current')}
          autoComplete="current-password"
          error={translateMessage(
            t,
            errors.currentPassword?.message ?? serverFieldErrors.currentPassword,
          )}
          {...form.register('currentPassword')}
        />
        <Field
          id="newPassword"
          type="password"
          label={t('changePassword.new')}
          hint={t('register.passwordHint')}
          autoComplete="new-password"
          error={translateMessage(t, errors.newPassword?.message ?? serverFieldErrors.newPassword)}
          {...form.register('newPassword')}
        />
        <Field
          id="confirmPassword"
          type="password"
          label={t('changePassword.confirm')}
          autoComplete="new-password"
          error={translateMessage(t, errors.confirmPassword?.message)}
          {...form.register('confirmPassword')}
        />
        <Button type="submit" size="lg" className="h-10 w-full" disabled={isSubmitting}>
          {isSubmitting ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {isSubmitting ? t('common.loading') : t('changePassword.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

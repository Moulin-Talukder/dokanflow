'use client';

import { type RegisterRequest, registerRequestSchema } from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2Icon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Field, FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { AuthLayout } from './auth-layout';

export function RegisterForm() {
  const t = useT();
  const router = useRouter();
  const { client } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const form = useForm<RegisterRequest>({
    resolver: zodResolver(registerRequestSchema),
    defaultValues: { businessName: '', name: '', email: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await client.register(values);
      router.replace('/app');
    } catch (e) {
      setError(errorMessage(e, t, { 409: 'register.emailTaken' }));
    }
  });

  return (
    <AuthLayout
      title={t('register.title')}
      lead={t('register.lead')}
      footer={
        <>
          {t('register.haveAccount')}{' '}
          <Link
            href="/login"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('register.loginLink')}
          </Link>
        </>
      }
    >
      <form className="space-y-5" onSubmit={(event) => void onSubmit(event)} noValidate>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        <Field
          id="businessName"
          label={t('register.businessName')}
          autoComplete="organization"
          error={translateMessage(t, errors.businessName?.message)}
          {...form.register('businessName')}
        />
        <Field
          id="name"
          label={t('register.name')}
          autoComplete="name"
          error={translateMessage(t, errors.name?.message)}
          {...form.register('name')}
        />
        <Field
          id="email"
          type="email"
          label={t('register.email')}
          autoComplete="email"
          error={translateMessage(t, errors.email?.message)}
          {...form.register('email')}
        />
        <Field
          id="password"
          type="password"
          label={t('register.password')}
          hint={t('register.passwordHint')}
          autoComplete="new-password"
          error={translateMessage(t, errors.password?.message)}
          {...form.register('password')}
        />
        <Button type="submit" size="lg" className="h-10 w-full" disabled={isSubmitting}>
          {isSubmitting ? <Loader2Icon className="animate-spin" aria-hidden /> : null}
          {isSubmitting ? t('common.loading') : t('register.submit')}
        </Button>
      </form>
    </AuthLayout>
  );
}

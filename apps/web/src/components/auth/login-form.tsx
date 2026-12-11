'use client';

import { DEMO_ACCOUNT, type LoginRequest, loginRequestSchema } from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { EyeIcon, EyeOffIcon, Loader2Icon, SparklesIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { FieldError, FieldHint, FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { publicEnv } from '@/lib/env';
import { errorMessage } from '@/lib/error-message';
import { AuthLayout } from './auth-layout';

export function LoginForm() {
  const t = useT();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { client, status, session } = useAuth();
  const [error, setError] = useState<string | null>(null);
  const [showPassword, setShowPassword] = useState(false);
  const form = useForm<LoginRequest>({
    resolver: zodResolver(loginRequestSchema),
    defaultValues: { identifier: '', password: '' },
  });
  const { errors, isSubmitting } = form.formState;

  // Already signed in (e.g. restored from the refresh cookie): skip the form.
  useEffect(() => {
    if (status === 'authenticated' && session) {
      router.replace(session.user.mustChangePassword ? '/change-password' : '/app');
    }
  }, [status, session, router]);

  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      await client.login(values);
    } catch (e) {
      setError(errorMessage(e, t, { 401: 'login.invalid' }));
    }
  });

  const loginAsDemo = useCallback(() => {
    form.setValue('identifier', DEMO_ACCOUNT.email);
    form.setValue('password', DEMO_ACCOUNT.password);
    void onSubmit();
  }, [form, onSubmit]);

  // "Try the demo" on the landing page links to /login?demo=1: log straight in.
  const demoStarted = useRef(false);
  useEffect(() => {
    if (
      publicEnv.NEXT_PUBLIC_DEMO_ENABLED &&
      searchParams.get('demo') === '1' &&
      status === 'anonymous' &&
      !demoStarted.current
    ) {
      demoStarted.current = true;
      loginAsDemo();
    }
  }, [searchParams, status, loginAsDemo]);

  const identifierError = translateMessage(t, errors.identifier?.message);
  const passwordError = translateMessage(t, errors.password?.message);

  return (
    <AuthLayout
      title={t('login.welcome')}
      lead={t('login.lead')}
      footer={
        <>
          {t('login.noAccount')}{' '}
          <Link
            href="/register"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            {t('login.registerLink')}
          </Link>
        </>
      }
    >
      <form className="space-y-5" onSubmit={(event) => void onSubmit(event)} noValidate>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        <div className="grid gap-2">
          <Label htmlFor="identifier">{t('login.identifier')}</Label>
          <Input
            id="identifier"
            autoComplete="username"
            inputMode="email"
            className="h-10"
            aria-invalid={identifierError ? true : undefined}
            aria-describedby={
              identifierError ? 'identifier-hint identifier-error' : 'identifier-hint'
            }
            {...form.register('identifier')}
          />
          <FieldHint id="identifier" hint={t('login.identifierHint')} />
          <FieldError id="identifier" error={identifierError} />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="password">{t('login.password')}</Label>
          <div className="relative">
            <Input
              id="password"
              type={showPassword ? 'text' : 'password'}
              autoComplete="current-password"
              className="h-10 pr-11"
              aria-invalid={passwordError ? true : undefined}
              aria-describedby={passwordError ? 'password-error' : undefined}
              {...form.register('password')}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="absolute top-1 right-1 text-muted-foreground"
              aria-label={showPassword ? t('login.hideCharacters') : t('login.showCharacters')}
              aria-pressed={showPassword}
              onClick={() => {
                setShowPassword((s) => !s);
              }}
            >
              {showPassword ? <EyeOffIcon /> : <EyeIcon />}
            </Button>
          </div>
          <FieldError id="password" error={passwordError} />
        </div>

        <Button type="submit" size="lg" className="h-10 w-full" disabled={isSubmitting}>
          {isSubmitting ? (
            <>
              <Loader2Icon className="animate-spin" aria-hidden />
              {t('common.loading')}
            </>
          ) : (
            t('login.submit')
          )}
        </Button>
      </form>

      {publicEnv.NEXT_PUBLIC_DEMO_ENABLED ? (
        <section
          aria-labelledby="demo-title"
          className="mt-6 rounded-xl border border-dashed border-primary/40 bg-secondary/50 p-4"
        >
          <h2 id="demo-title" className="flex items-center gap-2 text-sm font-semibold">
            <SparklesIcon className="size-4 text-primary" aria-hidden />
            {t('demo.title')}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {t('demo.lead')} {t('demo.resets')}
          </p>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-muted-foreground">{t('demo.email')}</dt>
            <dd className="font-mono">{DEMO_ACCOUNT.email}</dd>
            <dt className="text-muted-foreground">{t('demo.password')}</dt>
            <dd className="font-mono">{DEMO_ACCOUNT.password}</dd>
          </dl>
          <Button
            type="button"
            variant="outline"
            className="mt-3 w-full bg-card"
            disabled={isSubmitting}
            onClick={loginAsDemo}
          >
            {t('demo.useAccount')}
          </Button>
        </section>
      ) : null}
    </AuthLayout>
  );
}

'use client';

import {
  type CreateCategoryRequest,
  categorySchema,
  createCategoryRequestSchema,
} from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQueryClient } from '@tanstack/react-query';
import { TagIcon, TagsIcon } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { EmptyState } from '@/components/common/empty-state';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { Field, FormMessage } from '@/components/form/field';
import { Button } from '@/components/ui/button';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';
import { catalogKey, useCategories } from './use-catalog';

export function CategoriesView() {
  const t = useT();
  const queryClient = useQueryClient();
  const { client, session, can } = useAuth();
  const categories = useCategories();
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const form = useForm<CreateCategoryRequest>({
    resolver: zodResolver(createCategoryRequestSchema),
    defaultValues: { name: '' },
  });

  return (
    <div className="max-w-3xl">
      <PageHeader
        title={t('categories.title')}
        back={{ href: '/app/products', label: t('nav.products') }}
      />
      <div className="grid items-start gap-6 md:grid-cols-[1fr_18rem]">
        <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
          {categories.isPending ? (
            <ListSkeleton rows={4} />
          ) : categories.isError ? (
            <div className="p-4">
              <FormMessage kind="error">{errorMessage(categories.error, t)}</FormMessage>
            </div>
          ) : categories.data.items.length === 0 ? (
            <EmptyState icon={TagsIcon} title={t('categories.empty')} />
          ) : (
            <ul className="divide-y">
              {categories.data.items.map((c) => (
                <li key={c.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                  <TagIcon className="size-4 text-muted-foreground" aria-hidden />
                  {c.name}
                </li>
              ))}
            </ul>
          )}
        </div>
        {can('catalog:write') ? (
          <Section id="add-category" title={t('categories.add')}>
            {message ? (
              <FormMessage kind={message.kind} className="mb-4">
                {message.text}
              </FormMessage>
            ) : null}
            <form
              className="space-y-4"
              noValidate
              onSubmit={(event) =>
                void form.handleSubmit(async (values) => {
                  setMessage(null);
                  try {
                    const created = await client.request('POST', '/categories', {
                      body: values,
                      schema: categorySchema,
                    });
                    form.reset();
                    await queryClient.invalidateQueries({
                      queryKey: catalogKey(session?.tenant.id),
                    });
                    setMessage({
                      kind: 'success',
                      text: t('categories.created', { name: created.name }),
                    });
                  } catch (e) {
                    setMessage({
                      kind: 'error',
                      text: errorMessage(e, t, { 409: 'categories.taken' }),
                    });
                  }
                })(event)
              }
            >
              <Field
                id="category-name"
                label={t('categories.name')}
                error={translateMessage(t, form.formState.errors.name?.message)}
                {...form.register('name')}
              />
              <Button type="submit" className="w-full" disabled={form.formState.isSubmitting}>
                {t('categories.add')}
              </Button>
            </form>
          </Section>
        ) : null}
      </div>
    </div>
  );
}

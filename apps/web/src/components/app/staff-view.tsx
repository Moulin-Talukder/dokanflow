'use client';

import {
  createStaffRequestSchema,
  resetStaffPasswordRequestSchema,
  type StaffMember,
  staffListResponseSchema,
  staffMemberSchema,
  staffRoleSchema,
} from '@dokanflow/shared';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { z } from 'zod';
import { UserPlusIcon, UsersIcon } from 'lucide-react';
import { EmptyState } from '@/components/common/empty-state';
import { ListSkeleton } from '@/components/common/loading';
import { PageHeader, Section } from '@/components/common/page-header';
import { Field, FormMessage } from '@/components/form/field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useT } from '@/i18n/i18n';
import { translateMessage } from '@/i18n/translate';
import { useAuth } from '@/lib/auth/auth-provider';
import { errorMessage } from '@/lib/error-message';

/**
 * Flat form fields, converted to the shared request shape: managers get an email,
 * cashiers a phone. Validation errors come back on the same field names.
 */
const addStaffFormSchema = z
  .object({
    role: staffRoleSchema,
    name: z.string(),
    email: z.string(),
    phone: z.string(),
    temporaryPassword: z.string(),
  })
  .transform(({ role, name, email, phone, temporaryPassword }) =>
    role === 'manager'
      ? { role, name, email, temporaryPassword }
      : { role, name, phone, temporaryPassword },
  )
  .pipe(createStaffRequestSchema);

type AddStaffInput = z.input<typeof addStaffFormSchema>;
type AddStaffOutput = z.output<typeof addStaffFormSchema>;

export function StaffView() {
  const t = useT();
  const { client, session, can } = useAuth();
  const staffKey = ['staff', session?.tenant.id];
  const staff = useQuery({
    queryKey: staffKey,
    queryFn: ({ signal }) =>
      client.request('GET', '/staff', { schema: staffListResponseSchema, signal }),
  });

  // The public demo account cannot manage staff (the API refuses it too).
  const demo = session?.user.isDemo === true;
  const canReset = can('staff:reset-password') && !demo;

  return (
    <div className="space-y-6">
      <PageHeader title={t('staff.title')} description={t('staff.lead')} />
      {demo ? <FormMessage kind="error">{t('demo.restricted')}</FormMessage> : null}
      <div className="overflow-hidden rounded-xl border bg-card shadow-xs">
        {staff.isPending ? (
          <ListSkeleton rows={3} />
        ) : staff.isError ? (
          <div className="p-4">
            <FormMessage kind="error">{errorMessage(staff.error, t)}</FormMessage>
          </div>
        ) : staff.data.items.length === 0 ? (
          <EmptyState icon={UsersIcon} title={t('staff.empty')} />
        ) : (
          <Table>
            <TableHeader className="bg-muted/50">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4" scope="col">
                  {t('staff.name')}
                </TableHead>
                <TableHead scope="col">{t('staff.role')}</TableHead>
                <TableHead scope="col">{t('staff.signIn')}</TableHead>
                <TableHead scope="col">{t('staff.status')}</TableHead>
                {canReset ? (
                  <TableHead scope="col" className="pr-4">
                    {t('staff.actions')}
                  </TableHead>
                ) : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.data.items.map((member) => (
                <StaffRow key={member.userId} member={member} canReset={canReset} />
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      {can('staff:create') && !demo ? <AddStaffForm /> : null}
    </div>
  );
}

function StaffRow({ member, canReset }: { member: StaffMember; canReset: boolean }) {
  const t = useT();
  const [resetting, setResetting] = useState(false);
  const resettable = member.role !== 'owner' && member.managedByThisShop;
  return (
    <>
      <TableRow>
        <TableCell className="py-3 pl-4">
          <span className="flex items-center gap-3">
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground"
            >
              {member.name
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase() ?? '')
                .join('')}
            </span>
            <span className="font-medium">{member.name}</span>
          </span>
        </TableCell>
        <TableCell>
          <Badge variant={member.role === 'owner' ? 'secondary' : 'outline'}>
            {t(`role.${member.role}`)}
          </Badge>
        </TableCell>
        <TableCell className="text-muted-foreground tabular-nums">
          {member.email ?? member.phone}
        </TableCell>
        <TableCell>
          {member.mustChangePassword ? (
            <Badge variant="warning">{t('staff.mustChange')}</Badge>
          ) : (
            <Badge variant="success">{t('staff.active')}</Badge>
          )}
        </TableCell>
        {canReset ? (
          <TableCell className="pr-4">
            {resettable ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-expanded={resetting}
                onClick={() => {
                  setResetting((v) => !v);
                }}
              >
                {t('staff.reset.action')}
              </Button>
            ) : member.role !== 'owner' ? (
              <span className="text-sm text-muted-foreground">{t('staff.reset.notAllowed')}</span>
            ) : null}
          </TableCell>
        ) : null}
      </TableRow>
      {resetting ? (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={5} className="bg-muted/30 px-4 py-4 whitespace-normal">
            <ResetPasswordForm
              member={member}
              onDone={() => {
                setResetting(false);
              }}
            />
          </TableCell>
        </TableRow>
      ) : null}
    </>
  );
}

function ResetPasswordForm({ member, onDone }: { member: StaffMember; onDone: () => void }) {
  const t = useT();
  const { client } = useAuth();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const form = useForm({
    resolver: zodResolver(resetStaffPasswordRequestSchema),
    defaultValues: { temporaryPassword: '' },
  });
  const mutation = useMutation({
    mutationFn: (temporaryPassword: string) =>
      client.request('POST', `/staff/${member.userId}/reset-password`, {
        body: { temporaryPassword },
      }),
    onSuccess: async () => {
      setMessage({ kind: 'success', text: t('staff.reset.done', { name: member.name }) });
      form.reset();
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
      onDone();
    },
    onError: (e) => {
      setMessage({ kind: 'error', text: errorMessage(e, t) });
    },
  });

  return (
    <form
      className="max-w-md space-y-3"
      noValidate
      onSubmit={(event) =>
        void form.handleSubmit((v) => {
          mutation.mutate(v.temporaryPassword);
        })(event)
      }
    >
      <Field
        id={`reset-${member.userId}`}
        type="text"
        autoComplete="off"
        label={t('staff.reset.title', { name: member.name })}
        error={translateMessage(t, form.formState.errors.temporaryPassword?.message)}
        {...form.register('temporaryPassword')}
      />
      {message ? <FormMessage kind={message.kind}>{message.text}</FormMessage> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={mutation.isPending}>
          {t('staff.reset.submit')}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t('common.cancel')}
        </Button>
      </div>
    </form>
  );
}

function AddStaffForm() {
  const t = useT();
  const { client } = useAuth();
  const queryClient = useQueryClient();
  const [message, setMessage] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const form = useForm<AddStaffInput, unknown, AddStaffOutput>({
    resolver: zodResolver(addStaffFormSchema),
    defaultValues: { role: 'cashier', name: '', email: '', phone: '', temporaryPassword: '' },
  });
  // useWatch (not form.watch) so the React Compiler can still optimise this component.
  const role = useWatch({ control: form.control, name: 'role' });
  const { errors } = form.formState;

  const mutation = useMutation({
    mutationFn: (body: AddStaffOutput) =>
      client.request('POST', '/staff', { body, schema: staffMemberSchema }),
    onSuccess: async (member) => {
      setMessage({ kind: 'success', text: t('staff.add.created', { name: member.name }) });
      form.reset({
        role: member.role === 'manager' ? 'manager' : 'cashier',
        name: '',
        email: '',
        phone: '',
        temporaryPassword: '',
      });
      await queryClient.invalidateQueries({ queryKey: ['staff'] });
    },
    onError: (e) => {
      setMessage({ kind: 'error', text: errorMessage(e, t, { 409: 'staff.add.taken' }) });
    },
  });

  return (
    <Section
      id="add-staff"
      title={
        <span className="flex items-center gap-2">
          <UserPlusIcon className="size-4 text-primary" aria-hidden />
          {t('staff.add.title')}
        </span>
      }
      description={t('staff.add.hint')}
      className="max-w-2xl"
    >
      {message ? (
        <FormMessage kind={message.kind} className="mb-4">
          {message.text}
        </FormMessage>
      ) : null}
      <form
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        onSubmit={(event) =>
          void form.handleSubmit((values) => {
            setMessage(null);
            mutation.mutate(values);
          })(event)
        }
      >
        <div className="grid gap-2">
          <Label htmlFor="staff-role">{t('staff.add.role')}</Label>
          <NativeSelect id="staff-role" className="[&_select]:h-10" {...form.register('role')}>
            <option value="cashier">{t('role.cashier')}</option>
            <option value="manager">{t('role.manager')}</option>
          </NativeSelect>
        </div>
        <Field
          id="staff-name"
          label={t('staff.add.name')}
          error={translateMessage(t, errors.name?.message)}
          {...form.register('name')}
        />
        {role === 'manager' ? (
          <Field
            id="staff-email"
            type="email"
            label={t('staff.add.email')}
            autoComplete="off"
            error={translateMessage(t, errors.email?.message)}
            {...form.register('email')}
          />
        ) : (
          <Field
            id="staff-phone"
            type="tel"
            label={t('staff.add.phone')}
            autoComplete="off"
            inputMode="tel"
            error={translateMessage(t, errors.phone?.message)}
            {...form.register('phone')}
          />
        )}
        <Field
          id="staff-password"
          type="text"
          autoComplete="off"
          label={t('staff.add.temporaryPassword')}
          hint={t('register.passwordHint')}
          error={translateMessage(t, errors.temporaryPassword?.message)}
          {...form.register('temporaryPassword')}
        />
        <div className="sm:col-span-2">
          <Button type="submit" disabled={mutation.isPending}>
            {t('staff.add.submit')}
          </Button>
        </div>
      </form>
    </Section>
  );
}

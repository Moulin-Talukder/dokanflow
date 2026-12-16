import { emailJobSchema } from '@dokanflow/server';
import { UnrecoverableError } from 'bullmq';
import type { JobContext, JobHandler } from '../context.js';
import { EmailSendError } from '../email/mailer.js';
import { emailPayloadSchema, renderEmail } from '../email/templates.js';

/** Longer than any send can take, so an older claim belongs to a process that died. */
const CLAIM_EXPIRES_MS = 3 * 60_000;

type Outcome = 'sent' | 'pending' | 'failed' | 'uncertain' | 'skipped';

/**
 * Sends one email from the outbox, at most once. The row is claimed ("sending") and
 * committed before talking to the mail server. If the outcome is then lost (a crash, or
 * a connection that broke after the message was handed over), the email is marked
 * "uncertain" and never sent again: a missing summary is better than a duplicate.
 */
export const emailHandler: JobHandler = {
  async run(context, data) {
    const { db, mailer, now, settings } = context;
    const job = emailJobSchema.parse(data);
    const { tenantId, deliveryId: id } = job;

    const claim = await db.forShop(tenantId, async (tx) => {
      const { count } = await tx.emailDelivery.updateMany({
        where: { id, tenantId, status: 'pending' },
        data: { status: 'sending', attempts: { increment: 1 }, claimedAt: now() },
      });
      const delivery = await tx.emailDelivery.findUnique({ where: { id, tenantId } });
      if (!delivery) throw new UnrecoverableError('Email not found in this shop');
      if (count === 0) return { claimed: false as const, delivery };
      // The address is read now, not when queued: the owner may have changed it or left.
      const owner = await tx.membership.findFirst({
        where: { tenantId, userId: delivery.userId, role: 'owner', user: { status: 'active' } },
        select: {
          user: { select: { email: true, isDemo: true } },
          tenant: { select: { name: true } },
        },
      });
      return { claimed: true as const, delivery, owner };
    });

    const finish = (status: Outcome, error: string | null = null) =>
      db.forShop(tenantId, (tx) =>
        tx.emailDelivery.updateMany({
          where: { id, tenantId, status: 'sending' },
          data: { status, error, ...(status === 'sent' ? { sentAt: now() } : {}) },
        }),
      );

    if (!claim.claimed) {
      if (claim.delivery.status !== 'sending') return { skipped: claim.delivery.status };
      const age = now().getTime() - (claim.delivery.claimedAt?.getTime() ?? 0);
      if (age < CLAIM_EXPIRES_MS) throw new Error('Another worker is sending this email');
      await finish('uncertain', 'The worker stopped while sending; not sent again');
      return { skipped: 'uncertain' };
    }

    if (!settings.emailEnabled) {
      await finish('skipped', 'Outgoing email is turned off');
      return { skipped: 'email off' };
    }
    const to = claim.owner?.user.email;
    if (!to) {
      await finish('skipped', 'The recipient no longer owns this shop');
      return { skipped: 'no owner' };
    }
    if (claim.owner?.user.isDemo && settings.production) {
      // The demo owner's address is not a real mailbox.
      await finish('skipped', 'Demo shops do not send email in production');
      return { skipped: 'demo' };
    }

    const content = renderEmail(
      emailPayloadSchema.parse(claim.delivery.payload),
      claim.owner?.tenant.name ?? '',
      settings.webUrl,
    );
    try {
      await mailer.send({
        to,
        ...content,
        messageId: `<${id}@${new URL(settings.webUrl).hostname}>`,
      });
    } catch (error) {
      const failure = error instanceof EmailSendError ? error.failure : 'retry';
      const message = error instanceof Error ? error.message : String(error);
      if (failure === 'retry') {
        await finish('pending', message);
        throw error;
      }
      await finish(failure === 'permanent' ? 'failed' : 'uncertain', message);
      throw new UnrecoverableError(
        failure === 'permanent' ? message : `${message} (may have been sent; not sent again)`,
      );
    }
    await finish('sent');
    return { sent: true };
  },

  async onExhausted({ db }: JobContext, data, error) {
    const { tenantId, deliveryId: id } = emailJobSchema.parse(data);
    const message = error.message.slice(0, 500);
    await db.forShop(tenantId, async (tx) => {
      await tx.emailDelivery.updateMany({
        where: { id, tenantId, status: 'pending' },
        data: { status: 'failed', error: message },
      });
      await tx.emailDelivery.updateMany({
        where: { id, tenantId, status: 'sending' },
        data: { status: 'uncertain', error: message },
      });
    });
  },
};
